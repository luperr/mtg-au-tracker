"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CardSearchInput } from "@/app/CardSearchInput";

export function CatalogueSearchForm({ setCode, setPath, params, initialQuery, clearHref, buttonClassName }: {
  setCode: string;
  setPath: string;
  params: [string, string][];
  initialQuery: string;
  clearHref: string;
  buttonClassName: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const router = useRouter();

  function select(name: string) {
    setQuery(name);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const next = new URLSearchParams(params);
    next.set("q", name);
    router.push(`${setPath}?${next}#set-cards`);
  }

  return (
    <form action={`${setPath}#set-cards`} role="search" className="flex w-full min-w-0 items-center gap-1.5 sm:mr-auto sm:w-auto sm:flex-1">
      {params.map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
      <CardSearchInput type="search" name="q" setCode={setCode} aria-label="Search this catalogue"
        placeholder="Search this catalogue…" value={query} onValueChange={setQuery} onSelect={select} maxLength={120}
        wrapperClassName="min-w-24 flex-1"
        className="h-9 w-full rounded-lg border border-subtle bg-muted px-3 text-sm text-cream placeholder:text-cream-dim focus:border-accent focus:outline-none" />
      <button type="submit" className={buttonClassName}>Search</button>
      {initialQuery && (
        <a href={clearHref} className="inline-flex h-9 items-center rounded-lg border border-subtle bg-muted px-3 text-xs font-medium text-accent-light hover:border-accent-border hover:bg-accent/10">
          Clear
        </a>
      )}
    </form>
  );
}
