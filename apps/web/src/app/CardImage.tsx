import Image from "next/image";
import { MTG_CARD_ASPECT_RATIO } from "@/lib/config";
import { CARD_IMAGE_HEIGHT, CARD_IMAGE_WIDTH, cardImageProps } from "@/lib/card-image";

/**
 * Card art through Next's image optimizer, served as resized WebP from our domain (see
 * "Card images" in CLAUDE.md). A blank card-shaped box when there's no image.
 *
 * Give `sizes` for art that scales with the layout (tiles), or `width` in CSS px for art drawn
 * at a fixed size (thumbnails, the card page, popups) — fixed widths list only the 1x/2x files.
 * `priority` only for what's on screen at load; it preloads at high priority.
 *
 * `foil` (the printing's `isFoil`, true for etched too) lays the foil sheen over the art, so
 * every surface that shows a foil printing marks it the same way. `className` and `style` size
 * and place the art's box (`.card-art`); the image fills it. Every image gets that box, foil or
 * not, so layout is one path and toggling foil on the same art doesn't remount the image.
 */
export function CardImage({
  uri, alt, sizes, width, className = "", style, priority = false, rendition = "normal", foil = false,
}: {
  uri: string | null;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
  priority?: boolean;
  rendition?: "normal" | "small";
  foil?: boolean;
} & ({ sizes: string; width?: never } | { width: number; sizes?: never })) {
  const box = { aspectRatio: MTG_CARD_ASPECT_RATIO, ...style };
  if (!uri) return <div className={`bg-muted ${className}`} style={box} />;
  const w = width ?? CARD_IMAGE_WIDTH;
  return (
    <span className={`card-art ${className}`} style={box}>
      <Image
        {...cardImageProps(uri, rendition)}
        alt={alt}
        width={w}
        height={Math.round((w * CARD_IMAGE_HEIGHT) / CARD_IMAGE_WIDTH)}
        sizes={sizes}
        priority={priority}
        className="size-full rounded-[inherit] object-cover"
      />
      {foil && <span className="foil-sheen" aria-hidden="true" />}
    </span>
  );
}
