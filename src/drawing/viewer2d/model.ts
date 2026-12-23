// 段階 4 「DWG・PDF 図面の表示」: the document model of the 2D drawing viewer and its pure maths
// (view transform, fit / zoom, distance measurement with calibration, DXF → 2D page).
// No DOM here so it is unit-tested directly.

import { parseDxf } from "../../io/dxf";

export type Pt = [number, number];

/** One page in page units, y down. */
export interface Page2D {
  width: number;
  height: number;
  /** Vector content (DXF): drawn directly at any zoom. */
  paths?: Pt[][];
  texts?: { x: number; y: number; h: number; text: string }[];
  /** Raster content (PDF, SVG): rendered at `pxPerUnit` (cached by the viewer). */
  render?: (pxPerUnit: number) => Promise<HTMLCanvasElement>;
  /** Snap points for measuring (end points, centres). */
  snaps?: Pt[];
}

export interface Doc2D {
  name: string;
  kind: "pdf" | "dxf" | "svg";
  pageCount: number;
  page(i: number): Promise<Page2D>;
  /** Paper millimetres per page unit (PDF 1 pt = 25.4 / 72 mm; DXF per $INSUNITS). */
  mmPerUnit: number;
  /** Unit name of the page coordinates shown to the user. */
  unitLabel: string;
  dispose?(): void;
}

// ------------------------------------------------------------- transform ---

/** Screen = page * zoom + pan (px). */
export interface ViewXf {
  zoom: number;
  pan: Pt;
}

export const toScreen = (v: ViewXf, p: Pt): Pt => [p[0] * v.zoom + v.pan[0], p[1] * v.zoom + v.pan[1]];
export const toPage = (v: ViewXf, s: Pt): Pt => [(s[0] - v.pan[0]) / v.zoom, (s[1] - v.pan[1]) / v.zoom];

/** Whole page centred in a `w`×`h` px area with a margin. */
export function fitView(page: { width: number; height: number }, w: number, h: number, margin = 16): ViewXf {
  const zoom = Math.max(1e-6, Math.min((w - 2 * margin) / Math.max(page.width, 1e-9), (h - 2 * margin) / Math.max(page.height, 1e-9)));
  return { zoom, pan: [(w - page.width * zoom) / 2, (h - page.height * zoom) / 2] };
}

/** Zoom by `factor` keeping the page point under screen point `s` fixed. */
export function zoomAt(v: ViewXf, s: Pt, factor: number, min = 1e-4, max = 1e4): ViewXf {
  const zoom = Math.min(max, Math.max(min, v.zoom * factor));
  const p = toPage(v, s);
  return { zoom, pan: [s[0] - p[0] * zoom, s[1] - p[1] * zoom] };
}

// --------------------------------------------------------------- measure ---

/**
 * Real length per page unit: paper mm per unit × drawing scale factor (real / paper).
 * `scale` comes from the drawing scale (1:2 → 2) or a calibration.
 */
export function realPerUnit(mmPerUnit: number, scale: number): number {
  return mmPerUnit * scale;
}

export const distance = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Scale factor (real / paper) so that the page distance `a`→`b` reads `known` mm. */
export function calibrate(a: Pt, b: Pt, known: number, mmPerUnit: number): number {
  const d = distance(a, b) * mmPerUnit;
  if (!(d > 1e-12) || !(known > 0)) throw new Error("校正する 2 点と既知の寸法を指定してください");
  return known / d;
}

/** "1:2" / "2:1" / "1/2" / "0.5" → real-per-paper factor (1:2 means the part is twice the paper size). */
export function parseScale(s: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/.exec(s);
  if (m) {
    const a = parseFloat(m[1]), b = parseFloat(m[2]);
    return a > 0 && b > 0 ? b / a : null;
  }
  const v = parseFloat(s);
  return v > 0 ? v : null;
}

/** Nearest snap point within `tolPx` screen px, else the point itself. */
export function snapPoint(v: ViewXf, snaps: readonly Pt[] | undefined, p: Pt, tolPx = 8): Pt {
  if (!snaps?.length) return p;
  let best: Pt | null = null, bd = tolPx / v.zoom;
  for (const s of snaps) {
    const d = distance(s, p);
    if (d <= bd) (bd = d), (best = s);
  }
  return best ? [best[0], best[1]] : p;
}

// ------------------------------------------------------------------- DXF ---

/** $INSUNITS → mm per drawing unit (0 unitless → mm). */
const INSUNITS_MM: Record<number, number> = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000, 8: 0.0000254, 9: 0.0254, 10: 914.4, 13: 0.001, 14: 100 };

/** TEXT / MTEXT of the ENTITIES section (position, height, string; MTEXT formatting stripped). */
function dxfTexts(text: string): { x: number; y: number; h: number; text: string }[] {
  const lines = text.split(/\r?\n/);
  const out: { x: number; y: number; h: number; text: string }[] = [];
  let section = "";
  let cur: { type: string; x: number; y: number; h: number; s: string } | null = null;
  const flush = () => {
    if (cur && (cur.type === "TEXT" || cur.type === "MTEXT") && cur.s) {
      const s = cur.type === "MTEXT" ? cur.s.replace(/\\P/g, " ").replace(/\\[A-Za-z][^;]*;/g, "").replace(/[{}]/g, "") : cur.s;
      out.push({ x: cur.x, y: cur.y, h: cur.h || 2.5, text: s });
    }
    cur = null;
  };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const c = parseInt(lines[i].trim(), 10), v = lines[i + 1].trim();
    if (c === 0 && v === "SECTION") {
      section = lines[i + 3]?.trim() ?? "";
      continue;
    }
    if (c === 0) {
      flush();
      if (v === "ENDSEC") section = "";
      else if (section === "ENTITIES") cur = { type: v, x: 0, y: 0, h: 0, s: "" };
      continue;
    }
    if (!cur) continue;
    if (c === 10) cur.x = parseFloat(v);
    else if (c === 20) cur.y = parseFloat(v);
    else if (c === 40) cur.h = parseFloat(v);
    else if (c === 1 || c === 3) cur.s += lines[i + 1].replace(/\r$/, "");
  }
  flush();
  return out;
}

/** Arc / circle as a polyline (counter-clockwise a0 → a1, radians). */
function arcPts(c: Pt, r: number, a0: number, a1: number): Pt[] {
  while (a1 <= a0) a1 += 2 * Math.PI;
  const n = Math.max(8, Math.ceil(((a1 - a0) / (2 * Math.PI)) * 72));
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)] as Pt;
  });
}

/** DXF text → one vector page (y flipped to page coordinates, origin at the drawing's bounds). */
export function dxfPage(text: string): { page: Page2D; mmPerUnit: number; unitLabel: string; skipped: Record<string, number> } {
  const { entities, skipped } = parseDxf(text);
  delete skipped.TEXT;
  delete skipped.MTEXT;
  const pts = new Map<string, Pt>();
  for (const e of entities) if (e.type === "point") pts.set(e.id, [e.x, e.y]);
  const raw: Pt[][] = [];
  const snaps: Pt[] = [];
  for (const e of entities) {
    if (e.type === "line") {
      const a = pts.get(e.p1), b = pts.get(e.p2);
      if (a && b) raw.push([a, b]), snaps.push(a, b);
    } else if (e.type === "circle") {
      const c = pts.get(e.c);
      if (c) raw.push(arcPts(c, e.r, 0, 2 * Math.PI)), snaps.push(c);
    } else if (e.type === "arc") {
      const c = pts.get(e.c), a = pts.get(e.p1), b = pts.get(e.p2);
      if (c && a && b) raw.push(arcPts(c, distance(c, a), Math.atan2(a[1] - c[1], a[0] - c[0]), Math.atan2(b[1] - c[1], b[0] - c[0]))), snaps.push(c, a, b);
    }
  }
  const texts = dxfTexts(text);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (p: Pt) => ((x0 = Math.min(x0, p[0])), (y0 = Math.min(y0, p[1])), (x1 = Math.max(x1, p[0])), (y1 = Math.max(y1, p[1])));
  for (const pl of raw) for (const p of pl) grow(p);
  for (const t of texts) grow([t.x, t.y]), grow([t.x + t.h * t.text.length * 0.7, t.y + t.h]);
  if (!Number.isFinite(x0)) (x0 = 0), (y0 = 0), (x1 = 100), (y1 = 100);
  const m = Math.max(x1 - x0, y1 - y0) * 0.05 || 1;
  (x0 -= m), (y0 -= m), (x1 += m), (y1 += m);
  const tr = (p: Pt): Pt => [p[0] - x0, y1 - p[1]];
  const units = parseInt(/\$INSUNITS\s*\r?\n\s*70\s*\r?\n\s*(\d+)/.exec(text)?.[1] ?? "0", 10);
  const mmPerUnit = INSUNITS_MM[units] ?? 1;
  return {
    page: {
      width: x1 - x0,
      height: y1 - y0,
      paths: raw.map((pl) => pl.map(tr)),
      texts: texts.map((t) => ({ ...t, ...{ x: t.x - x0, y: y1 - t.y } })),
      snaps: snaps.map(tr),
    },
    mmPerUnit,
    unitLabel: mmPerUnit === 25.4 ? "inch" : "mm",
    skipped,
  };
}

/** A DXF drawing as a one-page 2D document. */
export function dxfDoc(name: string, text: string): Doc2D & { skipped: Record<string, number> } {
  const r = dxfPage(text);
  return { name, kind: "dxf", pageCount: 1, page: async () => r.page, mmPerUnit: r.mmPerUnit, unitLabel: r.unitLabel, skipped: r.skipped };
}
