/**
 * Which name leads, and which sits beneath it.
 *
 * A reskinned printing — Star Trek, Godzilla, Jurassic World, Final Fantasy, Secret Lair —
 * prints its own name (Scryfall's `flavor_name`) while the card keeps its oracle name for
 * rules and identity. A collector looking at that printing expects the printed name as the
 * title and the oracle name beneath it; the catalogues and the card page follow that.
 *
 * Presentation only: ids, slugs, matching and aggregation stay on the oracle card.
 */
export type CardNames = { primary: string; secondary: string | null };

export function cardNames(name: string, flavorName?: string | null): CardNames {
  const alternate = flavorName?.trim();
  if (!alternate || alternate === name) return { primary: name, secondary: null };
  return { primary: alternate, secondary: name };
}
