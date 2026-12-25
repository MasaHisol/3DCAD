// 段階 7 板金の自動処理: nesting (板取り). True-shape bottom-left fill: parts (largest first)
// are tried at every allowed rotation on a grid of positions scanned bottom-up, left to right;
// the first position whose outline keeps the spacing from every placed part and the sheet
// margin wins (lowest, then leftmost over the rotations), and is then slid down / left in
// fine steps. The clearance test is exact on the polygons (segment distance + containment),
// so parts interlock in each other's concavities. New sheets are opened as needed.

import type { Vec2 } from "../core/types";
import { polyArea } from "./flatDxf";

export interface NestPart {
  id: string;
  name: string;
  /** Outer contour (any orientation). */
  outline: Vec2[];
  /** Net area (outer minus holes), for the utilisation. */
  area?: number;
  qty: number;
}

export interface NestOptions {
  sheet: { w: number; h: number };
  /** Gap between parts (mm). */
  spacing: number;
  /** Margin to the sheet edge (mm). */
  margin: number;
  /** Allowed rotations (deg). */
  rotations: number[];
  maxSheets?: number;
  /** Coarse grid step (mm); default from the part size. */
  step?: number;
}

export interface Placement {
  part: string;
  copy: number;
  sheet: number;
  rot: number;
  /** Translation applied after rotating the original outline about its origin. */
  dx: number;
  dy: number;
  poly: Vec2[];
}

export interface NestResult {
  placements: Placement[];
  sheets: number;
  unplaced: { part: string; copy: number }[];
  /** Part area / sheet area per used sheet, and over all used sheets. */
  utilisation: number[];
  total: number;
  /** Part area / area of the used rectangle (up to the highest part) on each sheet. */
  usedUtilisation: number[];
}

type BB = [number, number, number, number];

function bbox(p: Vec2[]): BB {
  const b: BB = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of p) (b[0] = Math.min(b[0], x)), (b[1] = Math.min(b[1], y)), (b[2] = Math.max(b[2], x)), (b[3] = Math.max(b[3], y));
  return b;
}

function rotate(p: Vec2[], deg: number): Vec2[] {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return p.map(([x, y]) => [c * x - s * y, s * x + c * y]);
}

function segDist(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number {
  if (segsCross(a, b, c, d)) return 0;
  return Math.min(ptSeg(a, c, d), ptSeg(b, c, d), ptSeg(c, a, b), ptSeg(d, a, b));
}
function ptSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy || 1e-18;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
function orient(a: Vec2, b: Vec2, c: Vec2) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}
function segsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = orient(c, d, a), d2 = orient(c, d, b), d3 = orient(a, b, c), d4 = orient(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
export function pointInPoly(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Smallest distance between two polygons (0 when they overlap or one contains the other). */
export function polyDistance(A: Vec2[], B: Vec2[]): number {
  if (pointInPoly(A[0], B) || pointInPoly(B[0], A)) return 0;
  let m = Infinity;
  for (let i = 0; i < A.length; i++) {
    const a = A[i], b = A[(i + 1) % A.length];
    for (let j = 0; j < B.length; j++) {
      const d = segDist(a, b, B[j], B[(j + 1) % B.length]);
      if (d < m) {
        m = d;
        if (m === 0) return 0;
      }
    }
  }
  return m;
}

interface Placed {
  poly: Vec2[];
  bb: BB;
}

interface Shape {
  rot: number;
  poly: Vec2[]; // rotated, moved so its bbox starts at (0, 0)
  w: number;
  h: number;
  ox: number; // translation applied to the rotated original to normalise
  oy: number;
}

function shapes(outline: Vec2[], rots: number[]): Shape[] {
  return rots.map((rot) => {
    const p = rotate(outline, rot);
    const b = bbox(p);
    return { rot, poly: p.map(([x, y]) => [x - b[0], y - b[1]] as Vec2), w: b[2] - b[0], h: b[3] - b[1], ox: -b[0], oy: -b[1] };
  });
}

function fits(sh: Shape, x: number, y: number, placed: Placed[], o: NestOptions): boolean {
  const { w: W, h: H } = o.sheet;
  if (x < o.margin - 1e-9 || y < o.margin - 1e-9 || x + sh.w > W - o.margin + 1e-9 || y + sh.h > H - o.margin + 1e-9) return false;
  const bb: BB = [x, y, x + sh.w, y + sh.h];
  let poly: Vec2[] | null = null;
  for (const p of placed) {
    if (bb[0] > p.bb[2] + o.spacing || bb[2] < p.bb[0] - o.spacing || bb[1] > p.bb[3] + o.spacing || bb[3] < p.bb[1] - o.spacing) continue;
    poly ??= sh.poly.map(([u, v]) => [u + x, v + y] as Vec2);
    if (polyDistance(poly, p.poly) < o.spacing - 1e-6) return false;
  }
  return true;
}

/** Bottom-left position of a shape on a sheet, or null. */
function findSpot(sh: Shape, placed: Placed[], o: NestOptions, step: number): [number, number] | null {
  const { w: W, h: H } = o.sheet;
  for (let y = o.margin; y + sh.h <= H - o.margin + 1e-9; y += step)
    for (let x = o.margin; x + sh.w <= W - o.margin + 1e-9; x += step) {
      if (!fits(sh, x, y, placed, o)) continue;
      // compact: slide down, then left, alternately, with shrinking steps
      let px = x, py = y;
      for (let s = step / 2; s >= step / 64; s /= 2) {
        let moved = true;
        while (moved) {
          moved = false;
          if (fits(sh, px, py - s, placed, o)) (py -= s), (moved = true);
          else if (fits(sh, px - s, py, placed, o)) (px -= s), (moved = true);
        }
      }
      return [px, py];
    }
  return null;
}

export async function nest(parts: NestPart[], o: NestOptions, progress?: (f: number) => void | Promise<void>): Promise<NestResult> {
  const items: { p: NestPart; copy: number; area: number; shapes: Shape[] }[] = [];
  for (const p of parts) {
    const area = p.area ?? Math.abs(polyArea(p.outline));
    const shs = shapes(p.outline, o.rotations.length ? o.rotations : [0]);
    for (let c = 0; c < p.qty; c++) items.push({ p, copy: c + 1, area, shapes: shs });
  }
  items.sort((a, b) => b.area - a.area);
  const sheets: Placed[][] = [];
  const placements: Placement[] = [];
  const unplaced: NestResult["unplaced"] = [];
  const maxSheets = o.maxSheets ?? 20;
  const partArea: number[] = [];
  let n = 0;
  for (const it of items) {
    const minDim = Math.min(...it.shapes.map((s) => Math.min(s.w, s.h)));
    const step = o.step ?? Math.max(1, Math.min(minDim / 4, Math.max(o.sheet.w, o.sheet.h) / 120));
    let done = false;
    for (let si = 0; si <= sheets.length && si < maxSheets && !done; si++) {
      const placed = sheets[si] ?? [];
      let best: { sh: Shape; x: number; y: number } | null = null;
      for (const sh of it.shapes) {
        const spot = findSpot(sh, placed, o, step);
        if (spot && (!best || spot[1] < best.y - 1e-6 || (Math.abs(spot[1] - best.y) <= 1e-6 && spot[0] < best.x))) best = { sh, x: spot[0], y: spot[1] };
      }
      if (!best) continue;
      if (!sheets[si]) (sheets[si] = []), (partArea[si] = 0);
      const poly = best.sh.poly.map(([u, v]) => [u + best!.x, v + best!.y] as Vec2);
      sheets[si].push({ poly, bb: bbox(poly) });
      partArea[si] += it.area;
      placements.push({ part: it.p.id, copy: it.copy, sheet: si, rot: best.sh.rot, dx: best.sh.ox + best.x, dy: best.sh.oy + best.y, poly });
      done = true;
    }
    if (!done) unplaced.push({ part: it.p.id, copy: it.copy });
    if (progress) await progress(++n / items.length);
  }
  const A = o.sheet.w * o.sheet.h;
  const utilisation = sheets.map((_, i) => partArea[i] / A);
  const usedUtilisation = sheets.map((pl, i) => {
    const top = Math.max(...pl.map((p) => p.bb[3])) + o.margin;
    return partArea[i] / (o.sheet.w * Math.min(o.sheet.h, top));
  });
  const total = sheets.length ? partArea.reduce((a, b) => a + b, 0) / (A * sheets.length) : 0;
  return { placements, sheets: sheets.length, unplaced, utilisation, total, usedUtilisation };
}

/** Smallest distance between any two placed parts on the same sheet (Infinity with < 2 parts). */
export function minGap(r: NestResult): number {
  let m = Infinity;
  for (let i = 0; i < r.placements.length; i++)
    for (let j = i + 1; j < r.placements.length; j++) {
      const a = r.placements[i], b = r.placements[j];
      if (a.sheet === b.sheet) m = Math.min(m, polyDistance(a.poly, b.poly));
    }
  return m;
}
