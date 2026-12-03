import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import { withApiGuard } from "@/lib/api-helpers";
import { createRateLimiter } from "@/lib/rate-limit";
import { RATE_LIMIT_READ_PER_MINUTE } from "@/lib/config";

const checkRateLimit = createRateLimiter(RATE_LIMIT_READ_PER_MINUTE, 60_000);
const printingId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:_foil|_etched)?$/i;
const MAX_IDS = 200;

/**
 * The names printed on reskinned printings, by printing id.
 *
 * The want list is client-side (localStorage) and knows each item's printing, so it asks for
 * the names of exactly the printings it is showing. Returning only flavour names keeps the
 * payload small, and the caller falls back to the oracle name it already has.
 */
export async function GET(req: NextRequest) {
  return withApiGuard(req, checkRateLimit, "printing-names", async (req) => {
    const ids = (req.nextUrl.searchParams.get("ids") ?? "").split(",").map((id) => id.trim()).filter(Boolean);
    if (!ids.length) return NextResponse.json({ names: {} });
    if (ids.length > MAX_IDS || ids.some((id) => !printingId.test(id))) {
      return NextResponse.json({ error: "Invalid printing ids" }, { status: 400 });
    }
    const rows = await sql<{ id: string; flavor_name: string }[]>`
      SELECT id, flavor_name FROM printings
      WHERE id = ANY(${ids}::text[]) AND flavor_name IS NOT NULL
    `;
    return NextResponse.json({ names: Object.fromEntries(rows.map((row) => [row.id, row.flavor_name])) },
      { headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" } });
  });
}
