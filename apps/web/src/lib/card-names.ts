/**
 * Which name leads and which sits beneath it. A reskinned printing (Godzilla, Star Trek,
 * Secret Lair) is known by the name printed on it, with the card's oracle name beneath.
 * Display only: ids, slugs, matching and analytics stay on the oracle name.
 */
export function cardNames(name: string, flavorName?: string | null): { primary: string; secondary: string | null } {
  return flavorName && flavorName !== name
    ? { primary: flavorName, secondary: name }
    : { primary: name, secondary: null };
}
