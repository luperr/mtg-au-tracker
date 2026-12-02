/**
 * CardMatcher — matches scraped store listings to Scryfall printings in the DB.
 *
 * Strategy:
 *   0. Set+collector — set code + collector number + finish (confidence 1.0)
 *        Uniquely identifies a Scryfall printing. Used whenever the store provides
 *        a collector number (e.g. MTG Mate, Gameology, Good Games via SKU).
 *        Only trusted when the printing's name agrees with the scraped name — a
 *        store's collector number can be wrong (Raptor once listed Strike It Rich
 *        as MH2 #12, which is Esper Sentinel), and the name is the cross-check.
 *
 *   1–3. Elimination pipeline — gather all candidates by name, then narrow:
 *        a. by set code  (never zeros out — only applies if result is non-empty)
 *        b. by finish/foil
 *        c. by treatment (borderless / showcase / extendedart / fullart)
 *        Confidence is scored by how many candidates remain after narrowing.
 *
 *   4. Front-face — DFC front face name (e.g. "Delver of Secrets") (confidence 0.65→0.5)
 *   5. Fuzzy      — Levenshtein distance ≤ 2 on normalised name    (confidence 0.5+)
 *   6. Unmatched  — saved to unmatched_cards table for review
 *
 * Build the index once per scrape run (loads all printings from DB into memory),
 * then call match() for each scraped card — no further DB queries.
 */

import { eq } from "drizzle-orm";
import { db, schema } from "../lib/db.js";
import { normalizeName, normalizeSetName, stripVariant, levenshteinDistance } from "@mtg-au/shared";
import type { ScrapedCard } from "@mtg-au/shared";
import { logger } from "../lib/logger.js";

const log = logger.child({ component: "card-matcher" });

// Art Series cards are skipped at Scryfall import (layout "art_series"), so the
// index never holds one. Once "(Art Series)" is stripped from the name, a listing
// like "Yawgmoth, Thran Physician (Art Series) [Art Series: Modern Horizons]"
// name-matches the real card, and a 50c art card becomes that card's cheapest
// price. Reject them outright: there is no correct printing to find. Shopify's
// mapProduct also tests the full title, since some title parsers strip the
// marker before the name gets here.
export const ART_CARD = /\bart[\s-](series|card)\b/i;

function isArtCard(card: ScrapedCard): boolean {
  return ART_CARD.test(card.rawName) || (card.setName !== null && ART_CARD.test(card.setName));
}

export interface MatchResult {
  printingId: string | null;
  matchType: "set_collector" | "exact" | "name_foil" | "name_only" | "front_face" | "fuzzy" | "unmatched";
  confidence: number;
}

interface IndexEntry {
  printingId: string;
  language: string;
  setCode: string;
  collectorNumber: string;
  isFoil: boolean;
  finish: "nonfoil" | "foil" | "etched";
  borderColor: string | null;
  frameEffects: string[];
}

export class CardMatcher {
  // Primary index: "${setCode}:${collectorNumber}:${foil}" → printing + its name keys
  // Uniquely identifies a printing — O(1) lookup, no ambiguity. The name keys let
  // L0 reject a hit whose collector number points at a different card.
  private setCollectorIndex = new Map<string, { printingId: string; nameKey: string; frontKey: string | null }>();

  // Fallback index: normalizedName → list of matching printings
  // Used when a store doesn't provide a collector number.
  private nameIndex = new Map<string, IndexEntry[]>();

  // Front-face index: normalizedFrontFaceName → list of matching printings
  // For DFC cards only (e.g. "delver of secrets" → printings for
  // "Delver of Secrets // Insectile Aberration"). Used when a store lists
  // only the front face name without the back face.
  private frontFaceIndex = new Map<string, IndexEntry[]>();

  // Set name → set code index built from the DB.
  // Allows stores that provide a human-readable set name (Good Games) to benefit
  // from set-based matching without a static alias table.
  private setNameIndex = new Map<string, string>(); // normalizedSetName → setCode

  /**
   * Load all printings from the DB and build both lookup indexes.
   * Call once before running match() on any cards.
   */
  async build(): Promise<void> {
    const rows = await db
      .select({
        id: schema.printings.id,
        language: schema.printings.language,
        setCode: schema.printings.setCode,
        setName: schema.printings.setName,
        collectorNumber: schema.printings.collectorNumber,
        isFoil: schema.printings.isFoil,
        finish: schema.printings.finish,
        borderColor: schema.printings.borderColor,
        frameEffects: schema.printings.frameEffects,
        cardName: schema.cards.name,
      })
      .from(schema.printings)
      .innerJoin(schema.cards, eq(schema.printings.cardId, schema.cards.id));

    for (const row of rows) {
      this.addEntry(
        row.id,
        row.setCode,
        row.setName,
        row.collectorNumber,
        row.isFoil,
        (row.finish as "nonfoil" | "foil" | "etched" | null) ?? null,
        row.borderColor,
        row.frameEffects,
        row.cardName,
        row.language ?? "en",
      );
    }

    log.info(
      { printings: rows.length, unique_names: this.nameIndex.size },
      "Card matcher index built",
    );
  }

  /**
   * Populate indexes from a plain array — no DB required.
   * Used only in unit tests.
   */
  buildForTesting(entries: {
    id: string;
    setCode: string;
    setName: string;
    collectorNumber: string;
    isFoil: boolean;
    finish?: "nonfoil" | "foil" | "etched";
    borderColor?: string | null;
    frameEffects?: string[];
    cardName: string;
    language?: string;
  }[]): void {
    for (const row of entries) {
      this.addEntry(
        row.id,
        row.setCode,
        row.setName,
        row.collectorNumber,
        row.isFoil,
        row.finish ?? null,
        row.borderColor ?? null,
        row.frameEffects ?? [],
        row.cardName,
        row.language ?? "en",
      );
    }
  }

  private addEntry(
    id: string,
    setCode: string,
    setName: string,
    collectorNumber: string,
    isFoil: boolean,
    finish: "nonfoil" | "foil" | "etched" | null,
    borderColor: string | null,
    frameEffects: string[],
    cardName: string,
    language = "en",
  ): void {
    const resolvedFinish = finish ?? (isFoil ? "foil" : "nonfoil");
    const nameKey = normalizeName(cardName);
    const frontKey = cardName.includes(" // ") ? normalizeName(cardName.split(" // ")[0]) : null;

    // Primary: set + collector + finish → exact printing (finish string avoids etched/foil collision)
    this.setCollectorIndex.set(`${setCode}:${collectorNumber}:${resolvedFinish}:${language}`, { printingId: id, nameKey, frontKey });

    // Set name → code (e.g. "FINAL FANTASY" → "fin")
    // Last writer wins — fine since each setCode maps to one canonical setName.
    this.setNameIndex.set(normalizeSetName(setName), setCode);

    const entry: IndexEntry = {
      printingId: id,
      language,
      setCode,
      collectorNumber,
      isFoil,
      finish: resolvedFinish,
      borderColor,
      frameEffects,
    };

    // Name → candidates list, sorted by collector number ascending so regular
    // printings (low numbers) are preferred over borderless/showcase/extended-art
    // variants (which Scryfall assigns high collector numbers).
    const byName = this.nameIndex.get(nameKey) ?? [];
    byName.push(entry);
    byName.sort(byCollectorNumber);
    this.nameIndex.set(nameKey, byName);

    // Front-face index: DFC cards also indexed by front face name alone.
    // e.g. "Delver of Secrets // Insectile Aberration" → key "delver of secrets"
    if (frontKey) {
      const byFront = this.frontFaceIndex.get(frontKey) ?? [];
      byFront.push(entry);
      this.frontFaceIndex.set(frontKey, byFront);
    }
  }

  /**
   * Match a scraped card to a printing in the index.
   * Returns the best match found, or { printingId: null, matchType: "unmatched" }.
   */
  match(card: ScrapedCard, exactPrinting = false): MatchResult {
    if (isArtCard(card)) return { printingId: null, matchType: "unmatched", confidence: 0 };

    const setAliases: Record<string, string> = {
      "Commander: Teenage Mutant Ninja Turtles": "tmc",
      "Universes Beyond: Warhammer 40,000": "40k",
      "Universes Beyond: Assassin's Creed": "acr",
      "Commander: FINAL FANTASY": "fic",
      "Commander: Marvel Super Heroes": "msc",
      "Commander: Modern Horizons 3": "m3c",
      "Commander: Reality Fracture": "frc",
      "Strixhaven: Mystical Archives": "sta",
      "The List Reprints": "plst",
      "Marvel Universe Eternal-Legal": "mar",
      "Secrets of Strixhaven": "soa",
    };
    const resolvedSetCode = card.setCode
      ?? (card.setName ? setAliases[card.setName] : null)
      ?? (card.setName ? (this.setNameIndex.get(normalizeSetName(card.setName)) ?? null) : null);

    const normalizedName = normalizeName(stripVariant(card.rawName));

    // ── L0: set + collector + finish ─────────────────────────────────────────
    // A hit whose name disagrees is held back rather than discarded: it only loses
    // if the name identifies some other card below. Listings titled by flavour name
    // alone ("Godzilla, King of the Monsters" for Zilortha) name nothing in the
    // index — printings carry no flavor_name — so the collector number is then the
    // best evidence we have.
    let disputedHit: string | null = null;
    if (resolvedSetCode && card.collectorNumber) {
      const cardFinish = card.finish ?? (card.isFoil ? "foil" : "nonfoil");
      const setKey = `${resolvedSetCode}:${card.collectorNumber}:${cardFinish}:${card.language ?? "en"}`;
      const hit = this.setCollectorIndex.get(setKey) ?? (exactPrinting
        ? this.setCollectorIndex.get(`${resolvedSetCode}:${card.collectorNumber.replace(/^0+(?=\d)/, "")}:${cardFinish}:${card.language ?? "en"}`)
        : undefined);
      if (hit) {
        // Distance ≤ 2 tolerates store typos/punctuation, same as the fuzzy fallback.
        // Whole-word containment covers listings that prefix a flavour name to the
        // real one ("Tidus, Zanarkand Fayth Thrasios, Triton Hero") and DFCs listed
        // by front face. "foil" is dropped from both sides: stores inject it mid-name
        // ("Herald of Eternal Foil Dawn"), and it can't be stripped at parse time
        // because some real names contain it ("Lavinia, Foil to Conspiracy").
        const scraped = withoutFoil(normalizedName);
        const indexed = withoutFoil(hit.nameKey);
        const front = hit.frontKey && withoutFoil(hit.frontKey);
        const nameAgrees = levenshteinDistance(scraped, indexed) <= 2
          || ` ${scraped} `.includes(` ${indexed} `)
          || (front !== null && ` ${scraped} `.includes(` ${front} `));
        const exactName = normalizedName === hit.nameKey || normalizedName === hit.frontKey;
        const exactId = !card.scryfallId || hit.printingId.split("_")[0] === card.scryfallId;
        if (exactPrinting ? exactName && exactId : nameAgrees) {
          return { printingId: hit.printingId, matchType: "set_collector", confidence: 1.0 };
        }
        disputedHit = hit.printingId;
      }
    }

    if (exactPrinting) {
      if (resolvedSetCode && !card.collectorNumber) {
        const finish = card.finish ?? (card.isFoil ? "foil" : "nonfoil");
        const candidates = (this.nameIndex.get(normalizedName) ?? []).filter((entry) =>
          entry.setCode === resolvedSetCode && entry.finish === finish && entry.language === (card.language ?? "en") &&
          (!card.treatment || byTreatment(card.treatment)(entry)) &&
          (!card.scryfallId || entry.printingId.split("_")[0] === card.scryfallId));
        if (candidates.length === 1) {
          return { printingId: candidates[0].printingId, matchType: "exact", confidence: 1 };
        }
      }
      return { printingId: null, matchType: "unmatched", confidence: 0 };
    }
    if (card.language && card.language !== "en") return { printingId: null, matchType: "unmatched", confidence: 0 };
    const result = this.matchByName(card, normalizedName, resolvedSetCode);
    if (disputedHit) {
      if (result.printingId) {
        log.debug(
          { set: resolvedSetCode, collector_number: card.collectorNumber, scraped_name: normalizedName },
          "Collector number points at a different card — using name match",
        );
        return result;
      }
      return { printingId: disputedHit, matchType: "set_collector", confidence: 0.9 };
    }
    return result;
  }

  /** Name-driven levels: exact name, DFC front face, then fuzzy. */
  private matchByName(card: ScrapedCard, normalizedName: string, resolvedSetCode: string | null): MatchResult {
    // ── Name lookup ───────────────────────────────────────────────────────────
    const byName = this.nameIndex.get(normalizedName)?.filter((entry) => entry.language === "en");

    if (byName?.length) {
      return this.eliminationMatch(byName, card, resolvedSetCode, "exact", "name_foil");
    }

    // ── Front-face fallback (DFC) ─────────────────────────────────────────────
    const byFrontFace = this.frontFaceIndex.get(normalizedName)?.filter((entry) => entry.language === "en");
    if (byFrontFace?.length) {
      return this.eliminationMatch(byFrontFace, card, resolvedSetCode, "front_face", "front_face");
    }

    // ── Fuzzy fallback (Levenshtein ≤ 2) ─────────────────────────────────────
    let bestDist = 3;
    let bestCandidates: IndexEntry[] | null = null;
    for (const [key, entries] of this.nameIndex) {
      if (Math.abs(key.length - normalizedName.length) >= bestDist) continue;
      const dist = levenshteinDistance(normalizedName, key);
      if (dist < bestDist) {
        bestDist = dist;
        bestCandidates = entries.filter((entry) => entry.language === "en");
      }
    }
    if (bestCandidates?.length) {
      const byFoil = card.finish
        ? bestCandidates.filter((c) => c.finish === card.finish)
        : bestCandidates.filter((c) => c.isFoil === card.isFoil);
      const match = byFoil[0] ?? bestCandidates[0];
      return { printingId: match.printingId, matchType: "fuzzy", confidence: Math.max(0.5, 1 - bestDist * 0.2) };
    }

    return { printingId: null, matchType: "unmatched", confidence: 0 };
  }

  /**
   * Elimination pipeline: narrow a candidate pool using every available signal,
   * never zeroing out. Returns the best match with a confidence score.
   *
   * matchTypeWithSet / matchTypeWithoutSet control what matchType is reported
   * so callers can distinguish exact (name+set) from front_face paths.
   */
  private eliminationMatch(
    candidates: IndexEntry[],
    card: ScrapedCard,
    resolvedSetCode: string | null,
    matchTypeWithSet: MatchResult["matchType"],
    matchTypeWithoutSet: MatchResult["matchType"],
  ): MatchResult {
    const initial = candidates.length;
    let pool = candidates;

    // 1. Narrow by set
    const setApplied = resolvedSetCode !== null;
    if (setApplied) {
      pool = narrow(pool, (e) => e.setCode === resolvedSetCode);
    }

    // 2. Narrow by finish/foil
    pool = narrow(pool, card.finish
      ? (e) => e.finish === card.finish
      : (e) => e.isFoil === card.isFoil,
    );

    // 3. Narrow by treatment (borderless / showcase / extendedart / fullart)
    const treatment = card.treatment;
    if (treatment) {
      pool = narrow(pool, byTreatment(treatment));
    }

    const final = pool.length;
    const matchType = setApplied ? matchTypeWithSet : matchTypeWithoutSet === "front_face" ? "front_face" : (final === 1 ? "name_foil" : "name_only");
    const confidence = scoreConfidence(initial, final, { set: setApplied, treatment: treatment !== undefined });

    return { printingId: pool[0].printingId, matchType, confidence };
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function withoutFoil(normalized: string): string {
  return normalized.replace(/\bfoil\b/g, "").replace(/\s+/g, " ").trim();
}

function byCollectorNumber(a: IndexEntry, b: IndexEntry): number {
  const an = parseInt(a.collectorNumber, 10);
  const bn = parseInt(b.collectorNumber, 10);
  if (isNaN(an) && isNaN(bn)) return 0;
  if (isNaN(an)) return 1;
  if (isNaN(bn)) return -1;
  return an - bn;
}

/**
 * Apply filter to candidates — if the result would be empty, return the
 * original pool unchanged. This ensures we never zero out by over-filtering.
 */
function narrow(candidates: IndexEntry[], filter: (e: IndexEntry) => boolean): IndexEntry[] {
  const filtered = candidates.filter(filter);
  return filtered.length > 0 ? filtered : candidates;
}

/**
 * Returns a filter that matches a printing's visual treatment against a
 * canonical treatment tag extracted from the store title.
 */
function byTreatment(treatment: string): (e: IndexEntry) => boolean {
  return (e: IndexEntry) => {
    if (treatment === "borderless")  return e.borderColor === "borderless";
    if (treatment === "showcase")    return e.frameEffects.includes("showcase");
    if (treatment === "extendedart") return e.frameEffects.includes("extendedart");
    if (treatment === "fullart")     return e.frameEffects.includes("fullart");
    return true; // unknown treatment → don't filter
  };
}

/**
 * Confidence score based on how many candidates remain after elimination
 * and which signals were available.
 */
function scoreConfidence(
  initial: number,
  final: number,
  signals: { set: boolean; treatment: boolean },
): number {
  if (final === 1) {
    if (signals.set) return 1.0;   // set+finish narrowed to a unique printing — unambiguous
    if (signals.treatment) return 0.95; // treatment alone narrowed without set
    return 0.85; // name + finish uniquely identified one printing, no set signal
  }
  // Multiple candidates remain — grade by reduction and signals used
  if (signals.set) return final <= 3 ? 0.75 : 0.65;
  const reduction = 1 - final / initial;
  return Math.max(0.5, 0.6 + reduction * 0.1);
}
