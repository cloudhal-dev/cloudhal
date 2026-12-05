/**
 * RFC-0052 §8's Chrome tier: visible focus, measured. The same box is captured focused and not
 * focused; a focus indicator is the pixels whose colour changes by at least 3:1 between the two
 * (WCAG 2.2 SC 2.4.13, https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html). For an
 * outline drawn outside the control, the unfocused pixel is the adjacent background, so this is
 * also the indicator's contrast against what it sits on (SC 1.4.11). Pure.
 */

export type Rgb = readonly [number, number, number];

/** Decoded RGBA pixels, row by row. */
export interface Bitmap {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

const channel = (v: number): number => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** WCAG relative luminance of an sRGB colour (0–255 channels). */
export function luminance([r, g, b]: Rgb): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio, 1 to 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** A pixel composited over white (screenshots are opaque; this only guards a transparent one). */
function pixel(bmp: Bitmap, i: number): Rgb {
  const d = bmp.data;
  const a = (d[i + 3] ?? 255) / 255;
  const over = (v: number) => Math.round((v ?? 0) * a + 255 * (1 - a));
  return [over(d[i] ?? 0), over(d[i + 1] ?? 0), over(d[i + 2] ?? 0)];
}

/**
 * The fewest changed pixels that count as an indicator around a `width` × `height` control: a
 * 1 CSS px ring along its perimeter (screenshots are taken at a device scale factor of 1). WCAG
 * 2.4.13 asks for twice that; the tier checks presence, not the AAA size.
 */
export function minIndicatorPixels(width: number, height: number): number {
  return Math.max(4, Math.round(2 * (width + height)));
}

export interface FocusVerdict {
  readonly ok: boolean;
  /** Pixels that changed by at least `min`:1. */
  readonly pixels: number;
  /** The largest change found, as a ratio. */
  readonly best: number;
  readonly needs: number;
}

/**
 * Compares the same region focused and unfocused. Passes when at least `needs` pixels change by
 * `min`:1 or more. Bitmaps of different sizes compare their common top-left area.
 */
export function focusIndicator(
  focused: Bitmap,
  unfocused: Bitmap,
  needs: number,
  min = 3,
): FocusVerdict {
  const width = Math.min(focused.width, unfocused.width);
  const height = Math.min(focused.height, unfocused.height);
  let pixels = 0;
  let best = 1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const ratio = contrastRatio(
        pixel(focused, (y * focused.width + x) * 4),
        pixel(unfocused, (y * unfocused.width + x) * 4),
      );
      if (ratio > best) best = ratio;
      if (ratio >= min) pixels++;
    }
  return { ok: pixels >= needs, pixels, best, needs };
}
