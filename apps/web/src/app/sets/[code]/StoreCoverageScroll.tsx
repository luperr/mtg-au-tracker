"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

export function StoreCoverageScroll({ children }: { children: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [scroll, setScroll] = useState({ overflow: false, moreBelow: false });

  useEffect(() => {
    const panel = viewport.current;
    const content = list.current;
    if (!panel || !content) return;
    const measure = () => {
      const max = panel.scrollHeight - panel.clientHeight;
      const next = { overflow: max > 1, moreBelow: max - panel.scrollTop > 1 };
      setScroll((previous) => previous.overflow === next.overflow && previous.moreBelow === next.moreBelow ? previous : next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    observer.observe(content);
    panel.addEventListener("scroll", measure, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      panel.removeEventListener("scroll", measure);
    };
  }, []);

  function scrollStores() {
    const panel = viewport.current;
    if (!panel) return;
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    if (scroll.moreBelow) panel.scrollBy({ top: Math.round(panel.clientHeight * 0.85), behavior });
    else panel.scrollTo({ top: 0, behavior });
  }

  return (
    <div className="overflow-hidden rounded-lg border border-subtle bg-surface">
      <div className="relative">
        <div ref={viewport} role="region" aria-label="Stores ranked by in-stock coverage"
          tabIndex={scroll.overflow ? 0 : undefined}
          className="max-h-72 overflow-y-auto [scrollbar-color:var(--color-accent)_var(--color-muted)] [scrollbar-gutter:stable] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
          <ul ref={list} className="grid grid-cols-1 gap-2 p-2 sm:grid-cols-2 lg:grid-cols-3">
            {children}
          </ul>
        </div>
        {scroll.moreBelow && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-2 bottom-0 h-8 bg-gradient-to-t from-surface to-transparent" />
        )}
      </div>
      {scroll.overflow && (
        <button type="button" onClick={scrollStores} className="flex min-h-9 w-full items-center justify-center gap-2 border-t border-subtle bg-muted/50 px-3 py-2 text-xs text-accent-light hover:bg-muted hover:text-cream">
          <span aria-hidden="true">{scroll.moreBelow ? "↓" : "↑"}</span>
          {scroll.moreBelow ? "Scroll for more stores" : "Back to first stores"}
        </button>
      )}
    </div>
  );
}
