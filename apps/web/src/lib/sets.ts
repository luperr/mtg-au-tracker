import sql from "@/lib/db";
import { CACHE_REVALIDATE_HOUR } from "@/lib/config";
import { toFamilies, type SetFamily } from "@/lib/set-families";
import { ttlCached } from "@/lib/utils";

export type { SetFamily };

/**
 * Every set family, for the want list's "exclude sets" filter. One read of `sets`, cached in
 * memory for CACHE_REVALIDATE_HOUR — it changes when Scryfall adds a set.
 */
export const getSetFamilies = ttlCached(async (): Promise<SetFamily[]> => {
  // Alchemy sets are digital only: nothing to buy.
  const rows = await sql<{ set_code: string; set_name: string; parent_set_code: string | null; released_at: string }[]>`
    SELECT set_code, set_name, parent_set_code, released_at::text AS released_at
    FROM sets
    WHERE set_type IS DISTINCT FROM 'alchemy'
  `;
  return toFamilies([...rows]);
}, CACHE_REVALIDATE_HOUR * 1000);
