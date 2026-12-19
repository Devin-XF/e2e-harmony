/** Screenshot masking: a display capture decoded with @swc/anyfiles-image, its secure regions painted black, encoded again. */
import { decode, encode } from '@swc/anyfiles-image';
import type { Rect } from './layout.ts';

const PNG_INPUT = { formats: ['png'], orientation: 'ignore' } as const;
const PNG_OUTPUT = { format: 'png', filter: 'adaptive' } as const;

/** An 8-bit RGBA image, rows top to bottom. */
interface Rgba {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** How far each mask reaches past its field, in image pixels, so a box off by a fraction of a pixel is still covered. */
const MASK_MARGIN = 2;

/** The PNG header's size: the width and height a capture reports, read without decoding it. */
export function pngSize(bytes: Uint8Array): { readonly width: number; readonly height: number } | undefined {
  if (bytes.length < 24) return undefined;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!signature.every((byte, index) => bytes[index] === byte)) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) return undefined;
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * The capture with every `rect` (in image pixels) painted opaque black.
 * Bytes with no rect to paint come back as they are, and a capture that is
 * not a PNG is `undefined`, which withholds the screenshot rather than
 * showing a secret.
 */
export async function maskedPng(bytes: Uint8Array, rects: readonly Rect[]): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const size = pngSize(bytes);
  if (size === undefined) return undefined;
  if (rects.length === 0) return new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const decoded = await decode(new Uint8Array(bytes), PNG_INPUT);
  const image: Rgba = { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength) };
  paint(image, rects);
  const encoded = await encode(image, PNG_OUTPUT);
  return new Uint8Array(encoded.buffer, encoded.byteOffset, encoded.byteLength);
}

/** The part of `box` on an image of `size`, widened to whole pixels. */
function clip(size: { readonly width: number; readonly height: number }, box: Rect): { x: number; y: number; width: number; height: number } | undefined {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(size.width, Math.ceil(box.x + box.width));
  const y1 = Math.min(size.height, Math.ceil(box.y + box.height));
  return x1 <= x0 || y1 <= y0 ? undefined : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function paint(image: Rgba, rects: readonly Rect[]): void {
  for (const rect of rects) {
    const kept = clip(image, { x: rect.x - MASK_MARGIN, y: rect.y - MASK_MARGIN, width: rect.width + MASK_MARGIN * 2, height: rect.height + MASK_MARGIN * 2 });
    if (kept === undefined) continue;
    const row = new Uint8Array(kept.width * 4);
    // Opaque black: the alpha channel of a capture may be transparent, which would show through.
    for (let at = 3; at < row.length; at += 4) row[at] = 255;
    for (let y = kept.y; y < kept.y + kept.height; y += 1) image.data.set(row, (y * image.width + kept.x) * 4);
  }
}
