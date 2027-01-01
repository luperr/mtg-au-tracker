/**
 * Resolves the set names stores print to Scryfall's.
 *
 * BinderPOS-style stores use TCGplayer's names ("Commander: Innistrad: Midnight Hunt",
 * "Universes Beyond: Fallout") where Scryfall has "Midnight Hunt Commander" and
 * "Fallout". The renames are regular enough to derive, so a new set normally needs
 * nothing here; SET_ALIASES holds the ones that aren't.
 */

import { normalizeSetName } from "@mtg-au/shared";

/** Names the rules below don't derive, keyed by what they produce, normalised. */
const SET_ALIASES: Record<string, string> = {
  "the list reprints": "The List",
  "ikoria promos": "Ikoria: Lair of Behemoths Promos",
  "strixhaven promos": "Strixhaven: School of Mages Promos",
  "strixhaven mystical archives": "Strixhaven Mystical Archive",
  "secret lair drop series": "Secret Lair Drop",
  "marvel universe eternal": "Marvel Universe",
  "universes beyond warhammer 40 000": "Warhammer 40,000 Commander",
  "streets of new capenna commander": "New Capenna Commander",
  "adventures in the forgotten realms commander": "Forgotten Realms Commander",
  "teenage mutant ninja turtles commander": "Teenage Mutant Ninja Turtles Eternal",
};

/** Set code for a store's set name, or null. `index` maps normalised Scryfall names to codes. */
export function resolveSetName(name: string, index: ReadonlyMap<string, string>): string | null {
  const exact = index.get(normalizeSetName(name));
  if (exact) return exact;

  const derived = name
    .replace(/^[[(](.*)[\])]$/, "$1") // "[Promo Pack: Bloomburrow Promos]"
    .replace(/\s*\([A-Z0-9]{2,6}\)$/, "") // "Magic 2015 (M15)"
    .replace(/^(Mythic Edition):.*$/i, "$1") // one set, not the three it was sold alongside
    .replace(/^Commander:\s*(.+)$/i, "$1 Commander")
    .replace(/^Promo Pack:\s*(.+?)(?: Promos)?$/i, "$1 Promos")
    .replace(/:?\s*Eternal\s*-\s*Legal$/i, " Eternal");
  const renamed = SET_ALIASES[normalizeSetName(derived)] ?? derived;

  // Scryfall often drops the leading part: "Innistrad: Midnight Hunt Commander" is
  // "Midnight Hunt Commander", "Star Trek: Stardates" is "Stardates". Only at a colon,
  // so an unknown "Marvel Legends" can't shrink to the 1994 set "Legends".
  const segments = renamed.split(/:\s*/);
  for (let i = 0; i < segments.length; i++) {
    // Never drop the part that says it isn't the main set.
    if (i > 0 && /\b(?:commander|pack)$/i.test(segments[i - 1])) return null;
    const code = index.get(normalizeSetName(segments.slice(i).join(" ")));
    if (code) return code;
  }
  return null;
}
