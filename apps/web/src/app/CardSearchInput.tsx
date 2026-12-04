"use client";

import { useEffect, useId, useState, type ComponentPropsWithRef, type KeyboardEvent } from "react";
import { SEARCH_MIN_QUERY_LENGTH } from "@/lib/config";

type Props = Omit<ComponentPropsWithRef<"input">, "value" | "onChange" | "onSelect"> & {
  value: string;
  onValueChange: (value: string) => void;
  onSelect: (name: string) => void;
  setCode?: string;
  wrapperClassName?: string;
};

export function CardSearchInput({ value, onValueChange, onSelect, setCode, wrapperClassName, ...input }: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [result, setResult] = useState<{ query: string; setCode?: string; names: string[] } | null>(null);
  const query = value.trim();
  const names = open && result?.query === query && result.setCode === setCode ? result.names : [];

  useEffect(() => {
    if (!open || query.length < SEARCH_MIN_QUERY_LENGTH) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ q: query });
      if (setCode) params.set("set", setCode);
      try {
        const response = await fetch(`/api/search/suggestions?${params}`, { signal: controller.signal });
        const data: { names: string[] } = response.ok ? await response.json() : { names: [] };
        if (!controller.signal.aborted) setResult({ query, setCode, names: data.names });
      } catch {
        if (!controller.signal.aborted) setResult({ query, setCode, names: [] });
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, setCode]);

  function dismiss() {
    setOpen(false);
    setActive(-1);
  }

  function choose(name: string) {
    dismiss();
    onSelect(name);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && open && query.length >= SEARCH_MIN_QUERY_LENGTH) {
      event.preventDefault();
      dismiss();
    } else if (event.key === "Enter" && names[active]) {
      event.preventDefault();
      choose(names[active]);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!names.length) {
        setOpen(true);
        return;
      }
      event.preventDefault();
      const next = event.key === "ArrowDown" ? (active + 1) % names.length : active <= 0 ? names.length - 1 : active - 1;
      setActive(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
    }
  }

  return (
    <div className={`relative ${wrapperClassName ?? ""}`}>
      <input
        {...input}
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={names.length > 0}
        aria-controls={names.length ? listId : undefined}
        aria-activedescendant={names[active] ? `${listId}-${active}` : undefined}
        value={value}
        onChange={(event) => {
          setActive(-1);
          setOpen(true);
          onValueChange(event.target.value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={dismiss}
        onKeyDown={onKeyDown}
      />
      {names.length > 0 && (
        <ul id={listId} role="listbox" aria-label="Card suggestions"
          className="absolute inset-x-0 top-full z-40 mt-1 max-h-64 overflow-auto rounded-lg border border-subtle bg-surface py-1 text-left shadow-xl shadow-black/50">
          {names.map((name, index) => (
            <li key={name} id={`${listId}-${index}`} role="option" aria-selected={index === active}
              className={`cursor-pointer px-3 py-2 text-sm text-cream ${index === active ? "bg-accent/10 text-accent-light" : "hover:bg-muted"}`}
              onMouseDown={(event) => event.preventDefault()} onClick={() => choose(name)}>
              {name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
