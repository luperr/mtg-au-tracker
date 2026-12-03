"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type HTMLAttributes, type ReactNode } from "react";
import { CardImage } from "@/app/CardImage";
import { CARD_IMAGE_HEIGHT, CARD_IMAGE_WIDTH } from "@/lib/card-image";

const WIDTH = 244;

type Placement = "beside" | "cursor-left";
type PointerPosition = { clientX: number; clientY: number };

function computePopupPos(rect: DOMRect, popupW: number, popupH: number, placement: Placement, pointer?: PointerPosition) {
  const cursor = placement === "cursor-left" ? pointer : undefined;
  const rightEdge = document.documentElement.clientWidth - popupW - 8;
  const gap = cursor ? 12 : 8;
  const onLeft = (cursor?.clientX ?? rect.left) - popupW - gap;
  const onRight = (cursor?.clientX ?? rect.right) + gap;
  const preferred = placement === "cursor-left"
    ? (onLeft >= 8 ? onLeft : onRight)
    : (onRight <= rightEdge ? onRight : onLeft);

  const midY = cursor?.clientY ?? (rect.top + rect.height / 2);
  return {
    top: Math.max(8, Math.min(midY - popupH / 2, window.innerHeight - popupH - 8)),
    left: Math.max(8, Math.min(preferred, rightEdge)),
  };
}

type HoverProps = Pick<HTMLAttributes<HTMLElement>, "onMouseEnter" | "onMouseMove" | "onMouseLeave" | "onFocus" | "onBlur">;

const CardHoverContext = createContext<{ hover: (uri: string | null, foil?: boolean) => HoverProps; hide: () => void }>({
  hover: () => ({}),
  hide: () => {},
});

/**
 * One card-image popup for a list, shown on card names and thumbnails.
 * Spread `useCardHover()(imageUri, isFoil)` onto anything that should preview a card.
 */
export function CardPreviewProvider({ children, placement = "beside" }: { children: ReactNode; placement?: Placement }) {
  const [preview, setPreview] = useState<{ uri: string; foil: boolean; top: number; left: number; width: number } | null>(null);
  const hide = useCallback(() => setPreview(null), []);

  const hover = useCallback((uri: string | null, foil = false): HoverProps => {
    if (!uri) return {};
    const position = (anchor: HTMLElement, pointer?: PointerPosition) => {
      const width = Math.max(1, Math.min(WIDTH, document.documentElement.clientWidth - 16,
        Math.floor((window.innerHeight - 16) * CARD_IMAGE_WIDTH / CARD_IMAGE_HEIGHT)));
      const height = Math.round(width * CARD_IMAGE_HEIGHT / CARD_IMAGE_WIDTH);
      return { uri, foil, width, ...computePopupPos(anchor.getBoundingClientRect(), width, height, placement, pointer) };
    };
    return {
      onMouseEnter: (event) => setPreview(position(event.currentTarget, event)),
      onMouseMove: placement === "cursor-left" ? (event) => {
        const next = position(event.currentTarget, event);
        setPreview((current) => current?.uri === uri ? next : current);
      } : undefined,
      onMouseLeave: (event) => {
        if (document.activeElement !== event.currentTarget) hide();
      },
      onFocus: (event) => setPreview(position(event.currentTarget)),
      onBlur: hide,
    };
  }, [hide, placement]);

  const visible = preview !== null;
  useEffect(() => {
    if (!visible) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") hide();
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [visible, hide]);

  const value = useMemo(() => ({ hover, hide }), [hover, hide]);

  return (
    <CardHoverContext.Provider value={value}>
      {children}
      {preview && (
        <CardImage
          uri={preview.uri}
          foil={preview.foil}
          alt=""
          width={preview.width}
          priority
          className="fixed z-50 pointer-events-none rounded-xl shadow-2xl shadow-black/80 border border-subtle"
          style={{ top: preview.top, left: preview.left, width: preview.width }}
        />
      )}
    </CardHoverContext.Provider>
  );
}

export const useCardHover = () => useContext(CardHoverContext).hover;

/** For things that unmount under the pointer (a closing menu), which never fire mouseleave. */
export const useHideCardPreview = () => useContext(CardHoverContext).hide;
