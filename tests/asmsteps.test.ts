import { describe, expect, it } from "vitest";
import { cameraAt, frameTimes, offsetsAt, stepAt, totalDuration, type AsmStep } from "../src/assembly/steps/model";
import { encodeGif } from "../src/assembly/steps/gif";
import { workInstructionHtml } from "../src/assembly/steps/doc";

const step = (id: string, comps: string[], dir: [number, number, number], extra: Partial<AsmStep> = {}): AsmStep => ({ id, name: id, note: "", comps, dir, dist: 100, duration: 1, camera: null, orbit: 0, ...extra });

describe("assembly steps timeline", () => {
  const steps = [step("a", ["c1"], [0, 0, 1]), step("b", ["c2", "c3"], [1, 0, 0], { duration: 2, orbit: 90 })];
  it("components move in one step at a time", () => {
    expect(totalDuration(steps)).toBe(3);
    expect(stepAt(steps, 1.5)).toEqual({ index: 1, s: 0.25 });
    const o0 = offsetsAt(steps, 0);
    expect(o0.get("c1")).toEqual([0, 0, 100]);
    expect(o0.get("c2")).toEqual([100, 0, 0]);
    const o1 = offsetsAt(steps, 1.0001);
    expect(o1.get("c1")![2]).toBeCloseTo(0);
    expect(o1.get("c2")![0]).toBeCloseTo(100, 1);
    expect(offsetsAt(steps, 3).get("c3")![0]).toBeCloseTo(0);
    expect(frameTimes(steps, 10).length).toBe(31);
  });
  it("camera interpolates and orbits about Z", () => {
    const start = { target: [0, 0, 0] as [number, number, number], quat: [0, 0, 0, 1] as [number, number, number, number], height: 100 };
    const s2 = [step("a", ["c1"], [0, 0, 1], { camera: { ...start, height: 200 } }), step("b", ["c2"], [1, 0, 0], { orbit: 180 })];
    expect(cameraAt(s2, 0.5, start).height).toBeCloseTo(150);
    const end = cameraAt(s2, 2, start);
    // 180° about Z: quaternion (0, 0, ±1, 0)
    expect(Math.abs(end.quat[2])).toBeCloseTo(1);
    expect(end.height).toBeCloseTo(200);
  });
  it("work instruction HTML lists every step with its image", () => {
    const html = workInstructionHtml("台", steps, ["data:image/png;base64,AA", "data:image/png;base64,BB"], (id) => `部品${id}`);
    expect(html).toContain("手順 2: b");
    expect(html).toContain("部品c3");
    expect(html.match(/<img /g)!.length).toBe(2);
  });
});

/** Minimal GIF decoder (first image) to check the encoder. */
function decodeGif(b: Uint8Array) {
  let p = 6;
  const w = b[p] | (b[p + 1] << 8), h = b[p + 2] | (b[p + 3] << 8);
  const flags = b[p + 4];
  p += 7;
  const pal: number[][] = [];
  const n = 1 << ((flags & 7) + 1);
  for (let i = 0; i < n; i++, p += 3) pal.push([b[p], b[p + 1], b[p + 2]]);
  const frames: number[][] = [];
  while (b[p] !== 0x3b) {
    if (b[p] === 0x21) {
      p += 2;
      while (b[p]) p += b[p] + 1;
      p++;
      continue;
    }
    p += 10; // image descriptor
    const min = b[p++];
    const data: number[] = [];
    while (b[p]) {
      for (let i = 1; i <= b[p]; i++) data.push(b[p + i]);
      p += b[p] + 1;
    }
    p++;
    // LZW decode
    const clear = 1 << min, eoi = clear + 1;
    let size = min + 1, dict: number[][] = [], prev: number[] | null = null;
    const reset = () => {
      dict = Array.from({ length: clear + 2 }, (_, i) => [i]);
      size = min + 1;
      prev = null;
    };
    reset();
    const out: number[] = [];
    let acc = 0, bits = 0, k = 0;
    for (;;) {
      while (bits < size) {
        acc |= (data[k++] ?? 0) << bits;
        bits += 8;
      }
      const code = acc & ((1 << size) - 1);
      acc >>>= size;
      bits -= size;
      if (code === clear) {
        reset();
        continue;
      }
      if (code === eoi) break;
      let entry: number[];
      if (code < dict.length) entry = dict[code];
      else entry = [...prev!, prev![0]];
      out.push(...entry);
      if (prev) dict.push([...prev, entry[0]]);
      prev = entry;
      if (dict.length === 1 << size && size < 12) size++;
    }
    frames.push(out);
  }
  return { w, h, pal, frames };
}

describe("GIF encoder", () => {
  it("round-trips pixels through LZW (including the 4096-code reset)", () => {
    const w = 251, h = 163;
    const mk = (seed: number) => {
      const d = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        const v = (i * 7 + seed * 13 + ((i * i) % 11)) % 6;
        d.set([v * 40, 255 - v * 40, (v * 90) % 256, 255], i * 4);
      }
      return d;
    };
    const frames = [mk(0), mk(1), mk(2)];
    const gif = encodeGif(w, h, frames.map((data) => ({ data })), 10);
    expect(String.fromCharCode(...gif.slice(0, 6))).toBe("GIF89a");
    expect(gif[gif.length - 1]).toBe(0x3b);
    const dec = decodeGif(gif);
    expect(dec.frames.length).toBe(3);
    dec.frames.forEach((idx, f) => {
      expect(idx.length).toBe(w * h);
      for (let i = 0; i < w * h; i += 37) {
        const c = dec.pal[idx[i]];
        expect([c[0], c[1], c[2]]).toEqual(Array.from(frames[f].slice(i * 4, i * 4 + 3)));
      }
    });
  });
});
