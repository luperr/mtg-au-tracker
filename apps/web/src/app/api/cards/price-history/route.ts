import { NextRequest, NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { sql, getCardPriceHistory } from "@/lib/db";
import { withApiGuard } from "@/lib/api-helpers";
import { createRateLimiter } from "@/lib/rate-limit";
import { RATE_LIMIT_READ_PER_MINUTE } from "@/lib/config";

const checkRateLimit = createRateLimiter(RATE_LIMIT_READ_PER_MINUTE, 60_000);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const printingId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:_foil|_etched)?$/i;
const getHistory = unstable_cache(async (cardId: string, printing: string) => {
  const [owner] = await sql<{ id: string }[]>`SELECT id FROM printings WHERE id = ${printing} AND card_id = ${cardId}`;
  return owner ? getCardPriceHistory(cardId, printing) : null;
}, ["exact-printing-price-history"], { revalidate: 3600 });

export async function GET(req: NextRequest) {
  return withApiGuard(req, checkRateLimit, "printing-price-history", async () => {
    const cardId = req.nextUrl.searchParams.get("cardId") ?? "";
    const printing = req.nextUrl.searchParams.get("printing") ?? "";
    if (!uuid.test(cardId) || !printingId.test(printing)) return NextResponse.json({ error: "Invalid card or printing" }, { status: 400 });
    const history = await getHistory(cardId, printing);
    if (!history) return NextResponse.json({ error: "Printing not found for this card" }, { status: 404 });
    return NextResponse.json(history, { headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" } });
  });
}
