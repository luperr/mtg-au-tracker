import type { Metadata } from "next";
import { connection } from "next/server";
import { getSetCatalog } from "@/lib/set-catalog";
import { SetCatalog } from "./SetCatalog";

export const metadata: Metadata = { title: "Browse Sets — Scrymarket" };

export default async function SetsPage() {
  await connection();
  const sets = await getSetCatalog();
  return (
    <section aria-labelledby="sets-heading" className="space-y-5">
      <header>
        <h1 id="sets-heading" className="text-2xl font-bold text-cream sm:text-3xl">Browse Sets</h1>
        <p className="mt-1 text-sm text-cream-dim">Pick a Scryfall set to see which Australian stores have its cards in stock.</p>
      </header>
      <SetCatalog sets={sets} />
    </section>
  );
}
