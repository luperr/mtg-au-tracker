"use client";

import { useRef, useState } from "react";
import { CardImage } from "@/app/CardImage";
import { useCardHover } from "@/app/CardPreview";

export function ChecklistCardName({ href, name, secondaryName, collectorNumber, imageUri }: {
  href: string;
  name: string;
  /** The oracle name, shown beneath when this entry is a reskin. */
  secondaryName?: string | null;
  collectorNumber: string;
  imageUri: string | null;
}) {
  const hover = useCardHover();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <>
      <a href={href} {...hover(imageUri, true)} className="font-medium text-cream hover:text-accent-light focus-visible:text-accent-light">
        {name}
      </a>
      {secondaryName && <span className="block text-xs text-cream-dim">{secondaryName}</span>}
      <div className="flex flex-wrap items-center gap-x-2 text-xs text-cream-dim">
        <span>#{collectorNumber}</span>
        {imageUri && (
          <button type="button"
            className="hidden min-h-7 items-center text-accent-light hover:text-cream [@media(hover:none)]:inline-flex"
            aria-label={`Preview ${name}`} aria-haspopup="dialog"
            onClick={() => { dialog.current?.showModal(); setOpen(true); }}>
            Preview
          </button>
        )}
      </div>
      {imageUri && (
        <dialog ref={dialog} aria-label={`Preview ${name}`} onClose={() => setOpen(false)}
          onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close(); }}
          className="m-auto max-h-[90dvh] w-[min(20rem,calc(100vw-2rem))] overflow-auto rounded-xl border border-subtle bg-surface text-cream shadow-2xl backdrop:bg-black/70">
          <div className="p-3">
            <button type="button" onClick={() => dialog.current?.close()}
              className="mb-2 block min-h-9 rounded-lg border border-subtle bg-muted px-3 text-sm hover:text-accent-light">
              Close preview
            </button>
            {open && <CardImage uri={imageUri} alt={name} sizes="(max-width: 352px) calc(100vw - 56px), 296px"
              className="block w-full rounded-lg" />}
          </div>
        </dialog>
      )}
    </>
  );
}
