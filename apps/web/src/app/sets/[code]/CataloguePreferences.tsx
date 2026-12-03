"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

const keys = ["view", "density", "sort", "direction", "coverage"] as const;

export function CataloguePreferences() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    try {
      const next = new URLSearchParams(params);
      const explicit = keys.some((key) => params.has(key)) || params.has("prefs");
      if (!explicit) {
        const saved = new URLSearchParams(localStorage.getItem("catalogue-preferences") ?? "");
        for (const key of keys) if (saved.has(key)) next.set(key, saved.get(key)!);
        if (next.toString() !== params.toString()) {
          next.set("prefs", "1");
          router.replace(`${pathname}?${next}#set-cards`, { scroll: false });
          return;
        }
      }
      const saved = new URLSearchParams();
      for (const key of keys) if (params.has(key)) saved.set(key, params.get(key)!);
      localStorage.setItem("catalogue-preferences", saved.toString());
    } catch { /* Browser storage can be disabled. */ }
  }, [params, pathname, router]);
  return null;
}
