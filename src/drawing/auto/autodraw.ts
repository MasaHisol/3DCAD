// 図面の自動作成: one command that lays out the views of the current part
// (front / top / right + iso, a section A-A instead of the right view when the
// part has holes or other internal features), scales them to the sheet and
// dimensions them (自動寸法 + whatever the checker still finds missing).

import { uid } from "../../core/document";
import type { Vec2 } from "../../core/types";
import type { ViewGeometry } from "../../kernel/protocol";
import { checkSheet } from "../check/rules";
import type { DrawingEnv } from "../env";
import { projectedFrame, sectionFrame } from "../geom";
import { ORIENTS, SCALES, sheetSize, type DimAnno, type DView, type Sheet } from "../types";

/** Room kept around each view for dimensions (sheet mm). */
export const DIM_MARGIN = 24;

export interface LayoutIn {
  front: [number, number];
  upper: [number, number];
  right: [number, number];
  iso: [number, number];
  sheet: [number, number];
}

export interface LayoutOut {
  scale: number;
  isoScale: number;
  /** Top-left of each view's box on the sheet. */
  front: Vec2;
  upper: Vec2;
  right: Vec2;
  iso: Vec2;
}

/** Third-angle layout: upper view above the front view, right view to its right, iso view top right. */
export function planLayout(L: LayoutIn): LayoutOut {
  const M = DIM_MARGIN;
  const [W, H] = L.sheet;
  const [fw, fh] = L.front, [, th] = L.upper, [rw] = L.right, [iw, ih] = L.iso;
  const left = 15, top = 12;
  const orthoW = (W - 2 * left) * 0.7, orthoH = H - 2 * top;
  const scale = SCALES.find((s) => (fw + rw) * s + 4 * M <= orthoW && (th + fh) * s + 4 * M <= orthoH) ?? SCALES[SCALES.length - 1];
  const upper: Vec2 = [left + M, top + M];
  const front: Vec2 = [left + M, top + M + th * scale + 2 * M];
  const right: Vec2 = [front[0] + fw * scale + 2 * M, front[1]];
  const isoX = right[0] + rw * scale + M + 10;
  const isoW = W - 15 - isoX, isoH = H - 12 - 60 - top - 10;
  const isoScale = SCALES.find((s) => s <= scale && iw * s <= isoW && ih * s <= isoH) ?? SCALES[SCALES.length - 1];
  return { scale, isoScale, front, upper, right, iso: [isoX, top + 10] };
}

/** Does the front view show internal features (holes, pockets → hidden lines or circles)? */
export function needsSection(g: ViewGeometry): boolean {
  return g.hidden.length > 0 || g.visible.some((q) => q.t === "circle");
}

/**
 * Vertical cutting line of the front view (the section replaces the right
 * side view): through the column with the most hole centres, else through
 * hole centres of the top view, else the first pair of hidden vertical edges (a hole seen from the side), else
 * the middle.
 */
export function sectionCut(g: ViewGeometry, top?: ViewGeometry): [Vec2, Vec2] {
  const [x0, y0, x1, y1] = g.bounds;
  const isC = (q: ViewGeometry["visible"][number]) => q.t === "circle";
  // holes seen from above (top view x = front view x) when the front view shows none
  const src = g.visible.some(isC) ? g : (top ?? g);
  const circles = src.visible.filter((q): q is Extract<ViewGeometry["visible"][number], { t: "circle" }> => q.t === "circle");
  const cols = new Map<string, number>();
  for (const c of circles) cols.set(c.c[0].toFixed(3), (cols.get(c.c[0].toFixed(3)) ?? 0) + 1);
  const mid = (x0 + x1) / 2;
  const best = [...cols].sort((a, b) => b[1] - a[1] || Math.abs(Number(a[0]) - mid) - Math.abs(Number(b[0]) - mid))[0];
  let x = (x0 + x1) / 2;
  if (best) x = Number(best[0]);
  else {
    const xs = [...new Set(g.hidden.flatMap((q) => (q.t === "line" && Math.abs(q.a[0] - q.b[0]) < 1e-6 ? [+q.a[0].toFixed(4)] : [])))].sort((a, b) => a - b);
    if (xs.length >= 2) x = (xs[0] + xs[1]) / 2;
  }
  const ext = Math.max(2, (y1 - y0) * 0.08);
  return [
    [x, y1 + ext],
    [x, y0 - ext],
  ];
}

export interface AutoDrawResult {
  views: number;
  dims: number;
  section: boolean;
  missing: number;
}

/** Builds the active sheet from scratch for the current part. */
export async function autoDraw(d: DrawingEnv): Promise<AutoDrawResult> {
  const si = d.activeSheet;
  const store = d.store;
  const base: DView = { id: uid("v"), kind: "base", ...ORIENTS.front, label: ORIENTS.front.label, scale: 1, x: 100, y: 150, hidden: true, centerMarks: true };
  const proj = (side: "top" | "right" | "iso"): DView => ({ id: uid("v"), label: side === "iso" ? "等角図" : "", kind: "projected", parent: base.id, ...projectedFrame(base, side, 1, 1), scale: 1, x: 0, y: 0, hidden: side !== "iso", centerMarks: side !== "iso" });
  const upper = proj("top"), iso = proj("iso");
  let right = proj("right");
  store.mutate("図面の自動作成", (doc) => {
    const sh = doc.drawing!.sheets[si];
    sh.views = [base, upper, right, iso];
    sh.annos = [];
    sh.partsList = d.source === "assembly" ? (sh.partsList ?? { x: 0, y: 0 }) : sh.partsList;
  });
  await d.refresh(true);
  const gb = d.geom.get(base.id);
  if (!gb) return { views: 0, dims: 0, section: false, missing: 0 };
  // section A-A instead of the right side view when the part has internal features
  let section = false;
  if (needsSection(gb)) {
    const [a, b] = sectionCut(gb, d.geom.get(upper.id));
    const letter = String.fromCharCode(65 + (d.doc.nextLetter % 26));
    // look like the right side view (same frame, so it stays aligned with the front view)
    const flip = sectionFrame(base, a, b, true).dir[0] > 0;
    const sec: DView = { id: uid("v"), label: `${letter}-${letter}`, kind: "section", parent: base.id, dir: right.dir, xAxis: right.xAxis, scale: 1, x: 0, y: 0, hidden: false, centerMarks: true, section: { a, b, flip } };
    store.patch((doc) => {
      const sh = doc.drawing!.sheets[si];
      sh.views = sh.views.map((v) => (v.id === right.id ? sec : v));
      doc.drawing!.nextLetter++;
    }, "drawing-silent");
    right = sec;
    section = true;
    await d.refresh();
  }
  const size = (v: DView): [number, number] => {
    const g = d.geom.get(v.id);
    return g ? [g.bounds[2] - g.bounds[0], g.bounds[3] - g.bounds[1]] : [0, 0];
  };
  const sheet = d.doc.sheets[si];
  const L = planLayout({ front: size(base), upper: size(upper), right: size(right), iso: size(iso), sheet: sheetSize(sheet) });
  store.patch((doc) => {
    const sh = doc.drawing!.sheets[si];
    const put = (id: string, p: Vec2, s: number) => {
      const v = sh.views.find((x) => x.id === id);
      const g = d.geom.get(id);
      if (!v || !g) return;
      v.scale = s;
      v.x = p[0] - g.bounds[0] * s;
      v.y = p[1] + g.bounds[3] * s;
    };
    put(base.id, L.front, L.scale);
    put(upper.id, L.upper, L.scale);
    put(right.id, L.right, L.scale);
    put(iso.id, L.iso, L.isoScale);
    // projections stay aligned with the front view
    const f = sh.views.find((x) => x.id === base.id)!;
    const u = sh.views.find((x) => x.id === upper.id);
    const r = sh.views.find((x) => x.id === right.id);
    if (u) u.x = f.x;
    if (r) r.y = f.y;
  }, "drawing-silent");
  await d.refresh();
  // dimensions: the automatic dimensions, then whatever the checker still misses
  d.autoDimension(si);
  let missing = 0;
  for (let pass = 0; pass < 3; pass++) {
    const fixes = checkSheet({ doc: d.doc, sheet: d.doc.sheets[si], geom: d.geom }).flatMap((f) => (f.cat === "missing" && f.fix ? [f.fix] : []));
    missing = fixes.length;
    if (!fixes.length) break;
    store.patch((doc) => doc.drawing!.sheets[si].annos.push(...fixes.map((x): DimAnno => ({ ...x, id: uid("a") }))), "drawing-silent");
  }
  d.arrangeDimensions(si, true);
  missing = checkSheet({ doc: d.doc, sheet: d.doc.sheets[si], geom: d.geom }).filter((f) => f.cat === "missing").length;
  d.render();
  const sh: Sheet = d.doc.sheets[si];
  return { views: sh.views.length, dims: sh.annos.filter((a) => a.type === "dim").length, section, missing };
}
