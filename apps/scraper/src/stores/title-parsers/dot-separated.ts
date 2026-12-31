/**
 * "dot-separated" dialect — Cards on Cards on Cards.
 *
 * Name, set and finish split by " · ", the last two optional. Real titles, all
 * pulled from the live Storefront API:
 *
 *   "Scalding Tarn (Extended Art) · Modern Horizons 2"
 *   "Shang-Chi, Master of Kung Fu (Borderless) (0396) · Marvel Super Heroes · Foil"
 *   "The First Sliver (Foil Etched) (Retro Frame) · Modern Horizons · Etched Foil"
 *   "Underworld Breach · Foil"                    — no set: matched by name only
 *   "Rodolf Duskbringer (signed by artist Billy Christian) · PSA 10 graded"
 *
 * The collector number is there only when the store has several versions to tell
 * apart. Every product has one "Default Title" variant, which mapProduct() reads
 * as Near Mint, so the condition has to come from the "cond-nm" tag here.
 */

import { stripVariant } from "@mtg-au/shared";
import type { ShopifyProduct, DialectTitleResult } from "../shopify-types.js";
import { unpadCollector } from "../../lib/utils.js";

/** "Foil", "Surge Foil", "Etched Foil" — a whole segment, so never a card or set name. */
const FINISH_SEGMENT = /^(?:\w+ )?foil$/i;
/** Priced for the slab or the signature, not the card. */
const GRADED_OR_SIGNED = /\b(?:graded|PSA|BGS|CGC)\b|\(signed\b/i;
const COLLECTOR = /\((\d{1,4})[a-z]?\)/i;

/** Returns null when the listing isn't an ordinary Near Mint single. */
export function parseDotSeparatedTitle(product: ShopifyProduct): DialectTitleResult | null {
  // Also drops the store's bundles, which carry no condition tag.
  if (!product.tags.includes("cond-nm")) return null;
  if (GRADED_OR_SIGNED.test(product.title)) return null;

  const [rawName, ...rest] = product.title.split(" · ").map((s) => s.trim());
  const finish = FINISH_SEGMENT.test(rest.at(-1) ?? "") ? rest.pop()! : null;
  const setName = rest.at(-1) || null;
  if (setName && /^art series\b/i.test(setName)) return null;

  // Double-faced tokens aren't labelled as tokens ("Spirit // Cat (0001) Doubled-Sided"),
  // and token numbering overlaps the set's own: Foundations #1 is a $40 card. Without
  // the number the name has to match, which a token's doesn't.
  const collector = rawName.includes("//") ? null : COLLECTOR.exec(rawName);
  return {
    cardName: stripVariant(rawName) || rawName,
    setCode: null,
    setName,
    collectorNumber: collector ? unpadCollector(collector[1]) : null,
    titleFoil: finish !== null,
    titleFinish: finish === null ? "nonfoil" : /etched/i.test(finish) ? "etched" : "foil",
    treatment: null,
  };
}
