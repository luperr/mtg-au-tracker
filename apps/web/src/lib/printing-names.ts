import { unstable_cache } from "next/cache";
import { SCRYFALL_USER_AGENT } from "./config";

/** Alternate display names belong to the exact Scryfall printing. */
export const getPrintingNames = unstable_cache(async (ids: string[]): Promise<Record<string, string>> => {
  const names: Record<string, string> = {};
  for (let start = 0; start < ids.length; start += 75) {
    const response = await fetch("https://api.scryfall.com/cards/collection", {
      method: "POST",
      headers: { "User-Agent": SCRYFALL_USER_AGENT, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ identifiers: ids.slice(start, start + 75).map((id) => ({ id })) }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error("Scryfall printing names unavailable");
    const result = await response.json() as { data: { id: string; flavor_name?: string }[] };
    for (const card of result.data) if (card.flavor_name) names[card.id] = card.flavor_name;
    if (start + 75 < ids.length) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return names;
}, ["printing-display-names"], { revalidate: 86400 });
