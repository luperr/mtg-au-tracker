"use client";

import { useMemo, useState } from "react";
import { Dropdown, OptionItem } from "@/app/Dropdown";
import type { CatalogSet } from "@/lib/set-catalog";

const PAGE_SIZE = 40;
const control = "min-h-10 w-full rounded-lg border border-subtle bg-muted px-3 py-2 text-sm text-cream focus:border-accent focus:outline-none";
const SORTS = [
  { value: "release", label: "Newest first" },
  { value: "name", label: "Name A–Z" },
  { value: "size", label: "Most cards" },
] as const;

function typeLabel(type: string) {
  return type.replace(/(^|_)(\w)/g, (_match, prefix: string, letter: string) => (prefix ? " " : "") + letter.toUpperCase());
}

function groupSets(sets: CatalogSet[]) {
  const byCode = new Map(sets.map((set) => [set.code, set]));
  const children = new Map<string | null, CatalogSet[]>();
  for (const set of sets) {
    const parent = set.parentCode && byCode.has(set.parentCode) ? set.parentCode : null;
    const siblings = children.get(parent) ?? [];
    siblings.push(set);
    children.set(parent, siblings);
  }
  const seen = new Set<string>();
  const rows: { set: CatalogSet; depth: number }[] = [];
  function append(set: CatalogSet, depth: number) {
    if (seen.has(set.code)) return;
    seen.add(set.code);
    rows.push({ set, depth });
    for (const child of children.get(set.code) ?? []) append(child, depth + 1);
  }
  for (const root of children.get(null) ?? []) append(root, 0);
  for (const set of sets) append(set, 0);
  return rows;
}

export function SetCatalog({ sets }: { sets: CatalogSet[] }) {
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [sort, setSort] = useState<(typeof SORTS)[number]>(SORTS[0]);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const types = useMemo(() => [...new Set(sets.flatMap((set) => set.type ? [set.type] : []))]
    .sort((a, b) => typeLabel(a).localeCompare(typeLabel(b))), [sets]);
  const grouped = useMemo(() => groupSets(sets), [sets]);
  const query = search.trim().toLowerCase();
  const rows = useMemo(() => {
    if (!query && !type && sort.value === "release") return grouped;
    const filtered = sets.filter((set) => (!type || set.type === type) &&
      (!query || set.name.toLowerCase().includes(query) || set.code.includes(query)));
    if (sort.value === "name") filtered.sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code));
    if (sort.value === "size") filtered.sort((a, b) => b.cardCount - a.cardCount || a.name.localeCompare(b.name));
    return filtered.map((set) => ({ set, depth: 0 }));
  }, [grouped, query, sets, sort, type]);
  const typeName = type ? typeLabel(type) : "All types";

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[auto_1fr] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <input type="search" className={`${control} col-span-2 sm:col-span-1`} aria-label="Find a set"
          placeholder="Find a set by name or code…" value={search}
          onChange={(e) => { setSearch(e.target.value); setLimit(PAGE_SIZE); }} />
        <Dropdown label={typeName} ariaLabel={`Set type: ${typeName}`} active={Boolean(type)} closeOnSelect>
          <div className="max-h-64 overflow-y-auto py-1">
            {["", ...types].map((value) => (
              <OptionItem key={value} label={value ? typeLabel(value) : "All types"} checked={type === value}
                onClick={() => { setType(value); setLimit(PAGE_SIZE); }} />
            ))}
          </div>
        </Dropdown>
        <div className="justify-self-end">
          <Dropdown label={sort.label} ariaLabel={`Sort sets: ${sort.label}`} active={sort.value !== "release"} align="right" closeOnSelect>
            <div className="py-1">
              {SORTS.map((option) => (
                <OptionItem key={option.value} label={option.label} checked={sort.value === option.value}
                  onClick={() => { setSort(option); setLimit(PAGE_SIZE); }} />
              ))}
            </div>
          </Dropdown>
        </div>
      </div>

      <p role="status" className="text-xs text-cream-dim">
        {rows.length.toLocaleString()} {rows.length === 1 ? "set" : "sets"}
      </p>
      {rows.length ? (
        <div className="overflow-hidden rounded-lg border border-subtle bg-surface">
          <div aria-hidden="true" className="grid grid-cols-[minmax(0,1fr)_4rem] gap-3 border-b border-subtle bg-muted/40 px-3 py-2 text-xs text-cream-dim sm:grid-cols-[minmax(0,1fr)_7rem_4rem]">
            <span>Set</span><span className="hidden sm:block">Released</span><span className="text-right">Cards</span>
          </div>
          <ul className="divide-y divide-subtle/60">
            {rows.slice(0, limit).map(({ set, depth }) => (
              <li key={set.code}>
                <a href={`/sets/${set.code}`} className="grid min-h-12 grid-cols-[minmax(0,1fr)_4rem] items-center gap-3 px-3 py-2 hover:bg-muted/60 focus-visible:bg-muted/60 sm:grid-cols-[minmax(0,1fr)_7rem_4rem]">
                  <span className="flex min-w-0 items-center gap-2.5" style={{ paddingInlineStart: `${Math.min(depth, 3) * 0.85}rem` }}>
                    {set.iconUri ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={set.iconUri} alt="" loading="lazy" width={19} height={19} className="shrink-0 [filter:invert(62%)_sepia(16%)_saturate(748%)_hue-rotate(149deg)]" />
                    ) : <span className="w-[19px] shrink-0" />}
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-cream">{set.name}</span>
                      <span className="text-xs text-cream-dim">{set.code.toUpperCase()}{set.type && ` · ${typeLabel(set.type)}`}
                        <span className="sm:hidden"> · {set.releasedAt}</span>
                      </span>
                    </span>
                  </span>
                  <time dateTime={set.releasedAt} className="hidden text-xs text-cream-dim tabular-nums sm:block">{set.releasedAt}</time>
                  <span className="text-right text-sm text-cream-dim tabular-nums">{set.cardCount.toLocaleString()}<span className="sr-only"> cards</span></span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : <p className="rounded-lg border border-subtle bg-surface px-4 py-8 text-center text-sm text-cream-dim">No matching sets.</p>}
      {limit < rows.length && (
        <div className="text-center">
          <button type="button" onClick={() => setLimit(limit + PAGE_SIZE)}
            className="rounded-lg border border-subtle bg-muted px-4 py-2 text-sm text-cream-dim hover:border-accent-border hover:text-cream">
            Show more sets
          </button>
        </div>
      )}
    </div>
  );
}
