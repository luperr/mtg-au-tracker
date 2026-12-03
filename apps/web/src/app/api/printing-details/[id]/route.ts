import { NextRequest, NextResponse } from "next/server";
import { withApiGuard } from "@/lib/api-helpers";
import { createRateLimiter } from "@/lib/rate-limit";
import { SCRYFALL_USER_AGENT, RATE_LIMIT_READ_PER_MINUTE } from "@/lib/config";

const checkRateLimit = createRateLimiter(RATE_LIMIT_READ_PER_MINUTE, 60_000);

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiGuard(req, checkRateLimit, "printing-details", async () => {
    const { id } = await params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: "Invalid printing" }, { status: 400 });
    }
    const response = await fetch(`https://api.scryfall.com/cards/${id}`, {
      headers: { "User-Agent": SCRYFALL_USER_AGENT, Accept: "application/json" },
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return NextResponse.json({ error: "Printing unavailable" }, { status: 502 });
    type Face = { name: string; type_line: string; colors?: string[]; mana_cost?: string; oracle_text?: string; flavor_text?: string; power?: string; toughness?: string; loyalty?: string };
    const card = await response.json() as Face & { card_faces?: Face[]; cmc: number; color_identity: string[] };
    const detail = (face: Face) => ({
      name: face.name, typeLine: face.type_line, colours: face.colors ?? [],
      manaCost: face.mana_cost ?? "", rules: face.oracle_text ?? "", flavour: face.flavor_text ?? "",
      power: face.power, toughness: face.toughness, loyalty: face.loyalty,
    });
    return NextResponse.json({ manaValue: card.cmc, colorIdentity: card.color_identity,
      front: detail(card.card_faces?.[0] ?? card), back: card.card_faces?.[1] ? detail(card.card_faces[1]) : null },
      { headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" } });
  });
}
