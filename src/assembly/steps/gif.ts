// Animated GIF encoder (GIF89a, LZW) — written for this project (no external
// code). One global 256-colour palette from a popularity histogram of the
// first frame(s); pixels map to the nearest palette entry (cached per 4-bit
// RGB cell). Infinite loop, per-frame delay in 1/100 s.

export interface GifFrame {
  /** RGBA, width × height × 4 */
  data: Uint8ClampedArray | Uint8Array;
}

class Bytes {
  buf: number[] = [];
  byte(b: number) {
    this.buf.push(b & 255);
  }
  word(w: number) {
    this.byte(w);
    this.byte(w >> 8);
  }
  str(s: string) {
    for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i));
  }
}

/** Palette (≤ 256 RGB triples) from the most common 4-bit cells of the samples. */
export function buildPalette(frames: GifFrame[]): number[][] {
  const count = new Map<number, [number, number, number, number]>();
  for (const f of frames)
    for (let i = 0; i < f.data.length; i += 4 * 3) {
      const r = f.data[i], g = f.data[i + 1], b = f.data[i + 2];
      const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const e = count.get(k) ?? [0, 0, 0, 0];
      e[0] += r;
      e[1] += g;
      e[2] += b;
      e[3]++;
      count.set(k, e);
    }
  const pal = [...count.values()].sort((a, b) => b[3] - a[3]).slice(0, 256).map((e) => [Math.round(e[0] / e[3]), Math.round(e[1] / e[3]), Math.round(e[2] / e[3])]);
  while (pal.length < 2) pal.push([0, 0, 0]);
  return pal;
}

function indexer(pal: number[][]) {
  const cache = new Map<number, number>();
  return (r: number, g: number, b: number) => {
    const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let best = cache.get(k);
    if (best === undefined) {
      let bd = Infinity;
      best = 0;
      for (let i = 0; i < pal.length; i++) {
        const d = (pal[i][0] - r) ** 2 + (pal[i][1] - g) ** 2 + (pal[i][2] - b) ** 2;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      cache.set(k, best);
    }
    return best;
  };
}

/** GIF LZW compression of colour indices into data sub-blocks. */
export function lzw(indices: Uint8Array, minCode: number, out: Bytes) {
  const clear = 1 << minCode, eoi = clear + 1;
  let size = minCode + 1, next = eoi + 1;
  let dict = new Map<number, number>();
  let acc = 0, bits = 0;
  const block: number[] = [];
  const emit = (code: number) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) {
      block.push(acc & 255);
      acc >>>= 8;
      bits -= 8;
      if (block.length === 255) {
        out.byte(255);
        for (const b of block) out.byte(b);
        block.length = 0;
      }
    }
  };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const c = indices[i];
    const key = (prefix << 8) | c;
    const hit = dict.get(key);
    if (hit !== undefined) {
      prefix = hit;
      continue;
    }
    emit(prefix);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > 1 << size && size < 12) size++;
    } else {
      emit(clear);
      dict = new Map();
      size = minCode + 1;
      next = eoi + 1;
    }
    prefix = c;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) block.push(acc & 255);
  if (block.length) {
    out.byte(block.length);
    for (const b of block) out.byte(b);
  }
  out.byte(0);
}

export function encodeGif(width: number, height: number, frames: GifFrame[], delayCs = 5, palette?: number[][]): Uint8Array<ArrayBuffer> {
  const pal = palette ?? buildPalette(frames.filter((_, i) => i % Math.max(1, Math.floor(frames.length / 4)) === 0));
  let bitsPer = 1;
  while (1 << bitsPer < pal.length) bitsPer++;
  const o = new Bytes();
  o.str("GIF89a");
  o.word(width);
  o.word(height);
  o.byte(0x80 | ((bitsPer - 1) << 4) | (bitsPer - 1));
  o.byte(0);
  o.byte(0);
  for (let i = 0; i < 1 << bitsPer; i++) {
    const c = pal[i] ?? [0, 0, 0];
    o.byte(c[0]);
    o.byte(c[1]);
    o.byte(c[2]);
  }
  // NETSCAPE2.0 loop forever
  o.byte(0x21);
  o.byte(0xff);
  o.byte(11);
  o.str("NETSCAPE2.0");
  o.byte(3);
  o.byte(1);
  o.word(0);
  o.byte(0);
  const idx = indexer(pal);
  const px = new Uint8Array(width * height);
  for (const f of frames) {
    o.byte(0x21);
    o.byte(0xf9);
    o.byte(4);
    o.byte(0);
    o.word(delayCs);
    o.byte(0);
    o.byte(0);
    o.byte(0x2c);
    o.word(0);
    o.word(0);
    o.word(width);
    o.word(height);
    o.byte(0);
    for (let i = 0, j = 0; i < px.length; i++, j += 4) px[i] = idx(f.data[j], f.data[j + 1], f.data[j + 2]);
    const minCode = Math.max(2, bitsPer);
    o.byte(minCode);
    lzw(px, minCode, o);
  }
  o.byte(0x3b);
  return new Uint8Array(o.buf);
}
