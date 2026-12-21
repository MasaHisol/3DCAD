// 段階 4 「図面の比較」: pure comparison of two drawing revisions.
//  - geometry: two rasterised pages of equal size; ink present in only one of them (outside a
//    small position tolerance) is "removed" (red, only in A) or "added" (green, only in B), like
//    the 3D comparison's added / removed volumes (src/compare). Changed regions are clusters of
//    differing cells.
//  - annotations of the app's drawings: matched by id; dimension values (and tolerances / text)
//    compared, so a changed dimension is listed with its old and new value.

import type { DimAnno, DrawingDoc, Anno } from "../types";
import { dimText, dimValue } from "../geom";

// ---------------------------------------------------------------- raster ---

export interface RasterDiff {
  width: number;
  height: number;
  /** RGBA overlay: unchanged ink grey, removed red, added green, background white. */
  rgba: Uint8ClampedArray;
  added: number;
  removed: number;
  same: number;
  /** Changed regions in px: [x, y, w, h], largest first. */
  regions: [number, number, number, number][];
}

const ink = (d: Uint8ClampedArray, i: number, thr: number) => {
  const a = d[i + 3] / 255;
  const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) * a + 255 * (1 - a);
  return lum < thr;
};

/** Binary ink mask dilated by `r` px (square). */
function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return m;
  const tmp = new Uint8Array(m.length), out = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) {
    // forward / backward passes for a sliding max
    let last = -1e9;
    for (let x = 0; x < w; x++) {
      if (m[y * w + x]) last = x;
      if (x - last <= r) tmp[y * w + x] = 1;
    }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      if (m[y * w + x]) last = x;
      if (last - x <= r) tmp[y * w + x] = 1;
    }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) last = y;
      if (y - last <= r) out[y * w + x] = 1;
    }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) last = y;
      if (last - y <= r) out[y * w + x] = 1;
    }
  }
  return out;
}

/**
 * Compares two RGBA images of the same size. `tolPx`: ink moved by up to this many px counts as
 * unchanged (anti-aliasing, rounding). `cell`: size of the grid used to group changes into regions.
 */
export function diffRaster(a: Uint8ClampedArray, b: Uint8ClampedArray, width: number, height: number, opt: { tolPx?: number; threshold?: number; cell?: number } = {}): RasterDiff {
  const tol = opt.tolPx ?? 2, thr = opt.threshold ?? 160, cell = opt.cell ?? 16;
  const n = width * height;
  const ma = new Uint8Array(n), mb = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    ma[i] = ink(a, i * 4, thr) ? 1 : 0;
    mb[i] = ink(b, i * 4, thr) ? 1 : 0;
  }
  const da = dilate(ma, width, height, tol), db = dilate(mb, width, height, tol);
  const rgba = new Uint8ClampedArray(n * 4);
  const gw = Math.ceil(width / cell), gh = Math.ceil(height / cell);
  const grid = new Uint32Array(gw * gh);
  let added = 0, removed = 0, same = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    let c: [number, number, number] = [255, 255, 255];
    if (ma[i] && !db[i]) (c = [220, 38, 38]), removed++;
    else if (mb[i] && !da[i]) (c = [22, 163, 74]), added++;
    else if (ma[i] || mb[i]) (c = [170, 170, 170]), same++;
    if (c[0] !== 255 && c[0] !== 170) grid[Math.floor(i / width / cell) * gw + Math.floor((i % width) / cell)]++;
    rgba[o] = c[0];
    rgba[o + 1] = c[1];
    rgba[o + 2] = c[2];
    rgba[o + 3] = 255;
  }
  // connected changed cells (8-neighbourhood) → regions; single noisy px ignored
  const seen = new Uint8Array(gw * gh);
  const regions: [number, number, number, number, number][] = [];
  for (let s = 0; s < grid.length; s++) {
    if (seen[s] || grid[s] < 2) continue;
    let x0 = gw, y0 = gh, x1 = -1, y1 = -1, count = 0;
    const st = [s];
    seen[s] = 1;
    while (st.length) {
      const k = st.pop()!;
      const gx = k % gw, gy = Math.floor(k / gw);
      (x0 = Math.min(x0, gx)), (y0 = Math.min(y0, gy)), (x1 = Math.max(x1, gx)), (y1 = Math.max(y1, gy));
      count += grid[k];
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = gx + dx, ny = gy + dy;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const q = ny * gw + nx;
          if (!seen[q] && grid[q] >= 2) (seen[q] = 1), st.push(q);
        }
    }
    regions.push([x0 * cell, y0 * cell, Math.min(width, (x1 + 1) * cell) - x0 * cell, Math.min(height, (y1 + 1) * cell) - y0 * cell, count]);
  }
  regions.sort((p, q) => q[4] - p[4]);
  return { width, height, rgba, added, removed, same, regions: regions.map(([x, y, w, h]) => [x, y, w, h]) };
}

// ----------------------------------------------------------- annotations ---

export interface AnnoChange {
  sheet: string;
  id: string;
  change: "added" | "removed" | "changed";
  /** Kind of annotation (寸法, 注記 …). */
  label: string;
  before?: string;
  after?: string;
  /** Numeric dimension values when both exist. */
  valueBefore?: number;
  valueAfter?: number;
}

const ANNO_LABEL: Record<Anno["type"], string> = {
  dim: "寸法",
  note: "注記",
  surface: "表面性状",
  gdt: "幾何公差",
  datum: "データム",
  balloon: "風船",
  centerline: "中心線",
  holetable: "穴テーブル",
  ordinate: "座標寸法",
  weld: "溶接記号",
};

/** Text a reader sees for an annotation (dimension value with tolerance, note text …). */
export function annoText(a: Anno): string {
  switch (a.type) {
    case "dim": {
      const t = dimText(a);
      return t.main + (t.upper !== undefined ? ` (${t.upper} / ${t.lower ?? ""})` : "");
    }
    case "note":
      return a.text;
    default: {
      // content only: moving an annotation is not a change
      const skip = new Set(["id", "pos", "x", "y", "leader", "at"]);
      return JSON.stringify(Object.entries(a).filter(([k]) => !skip.has(k)));
    }
  }
}

const round = (v: number) => Math.round(v * 1e4) / 1e4;

/** Annotation changes from drawing A to drawing B (sheets matched by id, annotations by id). */
export function diffAnnotations(a: DrawingDoc, b: DrawingDoc): AnnoChange[] {
  const out: AnnoChange[] = [];
  const sheetsA = new Map(a.sheets.map((s) => [s.id, s]));
  for (const sb of b.sheets) {
    const sa = sheetsA.get(sb.id);
    const ma = new Map((sa?.annos ?? []).map((x) => [x.id, x]));
    const mb = new Map(sb.annos.map((x) => [x.id, x]));
    for (const [id, nb] of mb) {
      const na = ma.get(id);
      if (!na) {
        out.push({ sheet: sb.name, id, change: "added", label: ANNO_LABEL[nb.type], after: annoText(nb), valueAfter: nb.type === "dim" ? round(dimValue(nb)) : undefined });
        continue;
      }
      if (na.type === "dim" && nb.type === "dim") {
        const va = round(dimValue(na as DimAnno)), vb = round(dimValue(nb));
        const ta = annoText(na), tb = annoText(nb);
        if (va !== vb || ta !== tb) out.push({ sheet: sb.name, id, change: "changed", label: ANNO_LABEL.dim, before: ta, after: tb, valueBefore: va, valueAfter: vb });
        continue;
      }
      const ta = annoText(na), tb = annoText(nb);
      if (na.type !== nb.type || ta !== tb) out.push({ sheet: sb.name, id, change: "changed", label: ANNO_LABEL[nb.type], before: ta, after: tb });
    }
    for (const [id, na] of ma) if (!mb.has(id)) out.push({ sheet: sb.name, id, change: "removed", label: ANNO_LABEL[na.type], before: annoText(na), valueBefore: na.type === "dim" ? round(dimValue(na)) : undefined });
  }
  for (const sa of a.sheets) if (!b.sheets.some((s) => s.id === sa.id)) for (const na of sa.annos) out.push({ sheet: sa.name, id: na.id, change: "removed", label: ANNO_LABEL[na.type], before: annoText(na) });
  // dimensions first, then by sheet
  return out.sort((p, q) => Number(q.label === "寸法") - Number(p.label === "寸法"));
}
