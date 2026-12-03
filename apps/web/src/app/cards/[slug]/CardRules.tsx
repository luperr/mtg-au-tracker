"use client";

import { useEffect, useState } from "react";
import { ColorSymbols } from "@/app/ColorSymbols";
import { ManaText } from "@/app/ManaText";
import type { CardRow } from "@/lib/db";

type Detail = { name: string; typeLine: string; colours: string[]; manaCost: string; rules: string; flavour: string; power?: string; toughness?: string; loyalty?: string };
type Faces = { front: Detail; back: Detail | null; manaValue: number; colorIdentity: string[] };
const colourNames: Record<string, string> = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" };

export function CardRules({ card, printingId, flipped, title, subtitle }: {
  card: CardRow; printingId: string | undefined; flipped: boolean;
  /** The name printed on the shown printing, when it differs from the oracle name. */
  title?: string; subtitle?: string | null;
}) {
  const id = printingId?.split("_")[0];
  const [loaded, setLoaded] = useState<{ id: string; faces: Faces } | null>(null);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/printing-details/${id}?details=3`, { signal: controller.signal });
        if (response.ok) {
          const faces: Faces = await response.json();
          if (!controller.signal.aborted) setLoaded({ id, faces });
        }
      } catch { /* Keep the imported Scryfall rules available during an outage. */ }
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [id]);
  const faces = loaded && loaded.id === id ? loaded.faces : null;
  const detail: Detail = (flipped ? faces?.back : faces?.front) ?? {
    name: card.name, typeLine: card.type_line, colours: card.colors,
    manaCost: card.mana_cost ?? "", rules: card.oracle_text ?? "", flavour: "",
  };
  const colours = detail.colours.length ? detail.colours.map((colour) => colourNames[colour] ?? colour).join(", ") : "Colourless";
  const identity = faces?.colorIdentity.length ? faces.colorIdentity.map((colour) => colourNames[colour] ?? colour).join(", ") : "Colourless";
  const differs = faces && [...detail.colours].sort().join() !== [...faces.colorIdentity].sort().join();
  return (
    <div className="divide-y divide-subtle/50">
      <div className="pb-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h1 className="text-2xl font-bold text-cream sm:text-3xl">{title ?? card.name}</h1>
          {detail.manaCost && (
            <span aria-label="Mana cost" tabIndex={0} title={faces ? `Mana value: ${faces.manaValue}` : undefined} className="inline-flex items-center text-sm">
              <ManaText text={detail.manaCost} />
            </span>
          )}
        </div>
        {subtitle && <p className="mt-0.5 text-sm text-cream-dim">{subtitle}</p>}
      </div>
      <div className="py-3">
        <div className="flex flex-wrap items-center gap-2 text-cream-dim">
          <span>{detail.typeLine}</span>
          <span role="img" aria-label={colours} title={colours}><span aria-hidden="true"><ColorSymbols colors={detail.colours} size={16} /></span></span>
          <span className="text-xs">{colours}</span>
        </div>
        {differs && <p aria-label="Color identity" className="mt-1 text-xs text-cream-dim">Colour identity · {identity}</p>}
      </div>
      {detail.rules && (
        <div aria-label="Card rules text" className="space-y-2 py-3 text-sm leading-relaxed text-cream">
          {detail.rules.split("\n").map((paragraph, index) => <p key={index}><ManaText text={paragraph} /></p>)}
        </div>
      )}
      {detail.flavour && <p aria-label="Card flavour text" className="whitespace-pre-line py-3 text-sm italic leading-relaxed text-cream-dim">{detail.flavour}</p>}
      {detail.power !== undefined && detail.toughness !== undefined && (
        <p aria-label="Power and toughness" className="py-3 text-sm text-cream">{detail.power}/{detail.toughness}</p>
      )}
      {detail.loyalty !== undefined && <p className="py-3 text-sm text-cream">Loyalty · {detail.loyalty}</p>}
    </div>
  );
}
