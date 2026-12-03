"use client";

import { useState, useRef, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Shared styling for dropdown buttons and filter chips.
 */
export function pillClass(active: boolean, shape: "rounded-full" | "rounded-lg" = "rounded-full"): string {
  return `${shape} border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors shrink-0 ${
    active
      ? "border-accent bg-accent/10 text-accent-light"
      : "border-subtle bg-muted/60 text-cream-dim hover:border-cream-dim/40 hover:text-cream"
  }`;
}

export function Dropdown({
  label,
  ariaLabel,
  active,
  align = "left",
  rounded = false,
  closeOnSelect = false,
  buttonClassName,
  children,
}: {
  label: string;
  ariaLabel?: string;
  active?: boolean;
  align?: "left" | "right";
  rounded?: boolean;
  closeOnSelect?: boolean;
  buttonClassName?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  function closeAndFocus() {
    setOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!open || !closeOnSelect) return;
    const option = panelRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
      ?? panelRef.current?.querySelector<HTMLButtonElement>("button");
    option?.focus({ preventScroll: true });
  }, [open, closeOnSelect]);

  // Close on click outside — must check both the button and the portal panel
  useEffect(() => {
    if (!open) return;
    function handler(e: MouseEvent) {
      const target = e.target as Node;
      if (
        buttonRef.current?.contains(target) ||
        panelRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  // Reposition the panel whenever it opens or the window scrolls/resizes
  useEffect(() => {
    if (!open || !buttonRef.current) return;

    function reposition() {
      if (!buttonRef.current) return;
      const rect = buttonRef.current.getBoundingClientRect();
      const top = rect.bottom + window.scrollY + 4;
      const style: React.CSSProperties = { top };
      if (align === "right") {
        const panelWidth = panelRef.current?.offsetWidth ?? 190;
        style.left = rect.right + window.scrollX - panelWidth;
      } else {
        style.left = rect.left + window.scrollX;
      }
      setPanelStyle(style);
    }

    reposition();
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [open, align]);

  return (
    <div
      className="relative shrink-0"
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape") return;
        event.stopPropagation();
        closeAndFocus();
      }}
    >
      <button
        ref={buttonRef}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`flex items-center gap-1.5 ${pillClass(!!active, rounded ? "rounded-full" : "rounded-lg")} ${buttonClassName ?? ""}`}
      >
        {label}
        <span aria-hidden="true" className="text-[9px] opacity-50">{open ? "▲" : "▼"}</span>
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            onClick={(event) => {
              if (closeOnSelect && (event.target as Element).closest("button")) closeAndFocus();
            }}
            style={{ ...panelStyle, position: "absolute", zIndex: 9999, minWidth: 190 }}
            className="rounded-lg border border-subtle bg-surface shadow-xl shadow-black/50"
          >
            {children}
          </div>,
          document.body
        )}
    </div>
  );
}

export function OptionItem({
  label,
  checked,
  onClick,
  type = "radio",
  trailing,
}: {
  label: string;
  checked: boolean;
  onClick: () => void;
  type?: "radio" | "check";
  /** Right-aligned extra, e.g. a facet count. */
  trailing?: ReactNode;
}) {
  return (
    <button
      aria-pressed={checked}
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors hover:bg-muted ${
        checked ? "text-cream" : "text-cream-dim"
      }`}
    >
      <span
        className={`w-3 h-3 ${type === "radio" ? "rounded-full" : "rounded"} border shrink-0 ${
          checked ? "border-accent bg-accent" : "border-subtle"
        }`}
      />
      <span className="flex-1">{label}</span>
      {trailing}
    </button>
  );
}
