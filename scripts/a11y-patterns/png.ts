/**
 * RFC-0052 §8's Chrome tier: a PNG decoder for Chrome's own screenshots (8-bit truecolour, with or
 * without alpha, not interlaced), so the focus check reads pixels without an image library.
 * Anything else is refused. Checksums are not verified: the bytes come from the local browser.
 */
import { inflateSync } from "node:zlib";
import type { Bitmap } from "./contrast.ts";

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

const u32 = (b: Uint8Array, at: number): number =>
  ((b[at] ?? 0) * 0x1000000 +
    ((b[at + 1] ?? 0) << 16) +
    ((b[at + 2] ?? 0) << 8) +
    (b[at + 3] ?? 0)) >>>
  0;

/** The Paeth predictor (PNG spec, filter type 4). */
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Undoes one scanline's filter in place, given the previous (unfiltered) line. */
function unfilter(type: number, line: Uint8Array, prev: Uint8Array, bpp: number): void {
  for (let i = 0; i < line.length; i++) {
    const a = i >= bpp ? (line[i - bpp] ?? 0) : 0;
    const b = prev[i] ?? 0;
    const c = i >= bpp ? (prev[i - bpp] ?? 0) : 0;
    const x = line[i] ?? 0;
    if (type === 1) line[i] = (x + a) & 0xff;
    else if (type === 2) line[i] = (x + b) & 0xff;
    else if (type === 3) line[i] = (x + ((a + b) >> 1)) & 0xff;
    else if (type === 4) line[i] = (x + paeth(a, b, c)) & 0xff;
    else if (type !== 0) throw new Error(`png: unknown filter ${type}`);
  }
}

interface Header {
  readonly width: number;
  readonly height: number;
  /** Bytes per pixel: 4 with alpha (colour type 6), 3 without (colour type 2). */
  readonly bpp: 3 | 4;
}

/** The header and the concatenated image data of a PNG's chunks. */
function chunks(bytes: Uint8Array): { header: Header; idat: Uint8Array } {
  let header: Header | undefined;
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 8 <= bytes.length; ) {
    const length = u32(bytes, at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === "IEND") break;
    if (type === "IDAT") idat.push(body);
    if (type === "IHDR") {
      const colorType = body[9];
      if (body[8] !== 8 || (colorType !== 2 && colorType !== 6) || body[12] !== 0)
        throw new Error("png: only 8-bit, non-interlaced RGB or RGBA");
      header = { width: u32(body, 0), height: u32(body, 4), bpp: colorType === 6 ? 4 : 3 };
    }
    at += 12 + length;
  }
  if (!header?.width || !header.height) throw new Error("png: no header");
  return { header, idat: Buffer.concat(idat) };
}

/** Decodes a PNG into RGBA pixels. */
export function decodePng(bytes: Uint8Array): Bitmap {
  if (!SIGNATURE.every((v, i) => bytes[i] === v)) throw new Error("png: not a PNG");
  const { header, idat } = chunks(bytes);
  const { width, height, bpp } = header;
  const raw = inflateSync(idat);
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) throw new Error("png: truncated");
  const data = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const line = Uint8Array.from(raw.subarray(start + 1, start + 1 + stride));
    unfilter(raw[start] ?? 0, line, prev, bpp);
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      data[o] = line[x * bpp] ?? 0;
      data[o + 1] = line[x * bpp + 1] ?? 0;
      data[o + 2] = line[x * bpp + 2] ?? 0;
      data[o + 3] = bpp === 4 ? (line[x * bpp + 3] ?? 255) : 255;
    }
    prev = line;
  }
  return { width, height, data };
}
