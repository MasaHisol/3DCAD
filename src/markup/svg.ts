// SVG drawing of markup items (shared by the live viewport overlay and the report
// screenshots): numbered pins with a leader to the anchor, screen-space strokes (freehand,
// arrow, revision cloud) shown in their saved view, dimension remarks and stamps.

import type { Vec3 } from "../core/types";
import { anchorPoint } from "./model";
import { STAMP_LABELS, type MarkupItem, type MarkupStroke } from "./types";

export interface Projector {
  w: number;
  h: number;
  /** Viewport pixel position of a model point (null: behind the camera). */
  project(p: Vec3): { x: number; y: number } | null;
}

export const STATUS_COLORS = { open: "#d32f2f", resolved: "#ef8f00", verified: "#2e7d32" } as const;
const LOST = "#757575";
const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
const f = (n: number) => n.toFixed(1);

function polyline(pts: [number, number][], w: number, h: number): string {
  return pts.map(([x, y]) => `${f(x * w)},${f(y * h)}`).join(" ");
}

/** Revision cloud (scalloped rectangle) between two corners in pixels. */
function cloudPath(x0: number, y0: number, x1: number, y1: number): string {
  const [l, r, t, b] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)];
  const pts: [number, number][] = [];
  const side = (ax: number, ay: number, bx: number, by: number) => {
    const n = Math.max(2, Math.round(Math.hypot(bx - ax, by - ay) / 18));
    for (let i = 0; i < n; i++) pts.push([ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n]);
  };
  side(l, t, r, t), side(r, t, r, b), side(r, b, l, b), side(l, b, l, t);
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[(i + 1) % pts.length];
    const rr = Math.max(4, Math.hypot(x - pts[i][0], y - pts[i][1]) / 2);
    d += ` A${f(rr)},${f(rr)} 0 0 1 ${f(x)},${f(y)}`;
  }
  return d;
}

/** Shape of a stroke (freehand / arrow / cloud) in pixels. */
export function strokeSvg(kind: string, s: MarkupStroke, w: number, h: number, color: string): string {
  const p = s.points;
  if (!p.length) return "";
  if (kind === "cloud" && p.length >= 2) {
    const a = p[0], b = p[p.length - 1];
    return `<path d="${cloudPath(a[0] * w, a[1] * h, b[0] * w, b[1] * h)}" fill="none" stroke="${color}" stroke-width="2"/>`;
  }
  if (kind === "arrow" && p.length >= 2) {
    const a = p[0], b = p[p.length - 1];
    const [x0, y0, x1, y1] = [a[0] * w, a[1] * h, b[0] * w, b[1] * h];
    const ang = Math.atan2(y1 - y0, x1 - x0);
    const head = (s2: number) => `${f(x1 - 14 * Math.cos(ang + s2))},${f(y1 - 14 * Math.sin(ang + s2))}`;
    return `<line x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}" stroke="${color}" stroke-width="2.5"/><polygon points="${f(x1)},${f(y1)} ${head(0.4)} ${head(-0.4)}" fill="${color}"/>`;
  }
  return `<polyline points="${polyline(p, w, h)}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
}

function itemSvg(it: MarkupItem, pr: Projector, inView: boolean, sel: boolean): string {
  const color = it.broken ? LOST : STATUS_COLORS[it.status];
  let out = "";
  if (inView && it.strokes) for (const s of it.strokes) out += strokeSvg(it.kind, s, pr.w, pr.h, color);
  if (it.dim) {
    const a = pr.project(it.dim.a), b = pr.project(it.dim.b);
    if (a && b) {
      out += `<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="${color}" stroke-width="2" stroke-dasharray="6 3"/>`;
      out += `<circle cx="${f(a.x)}" cy="${f(a.y)}" r="3" fill="${color}"/><circle cx="${f(b.x)}" cy="${f(b.y)}" r="3" fill="${color}"/>`;
      out += `<text x="${f((a.x + b.x) / 2)}" y="${f((a.y + b.y) / 2 - 6)}" fill="${color}" font-size="13" font-weight="bold" text-anchor="middle" class="markup-dim">${it.dim.value.toFixed(2)} mm</text>`;
    }
  }
  const ap = anchorPoint(it);
  let at = ap ? pr.project(ap) : null;
  if (!at && inView && it.strokes?.[0]?.points[0]) {
    const [x, y] = it.strokes[0].points[0];
    at = { x: x * pr.w, y: y * pr.h };
  }
  if (!at) return out;
  if (it.kind === "stamp" && it.stamp) {
    const sc = it.stamp === "approve" ? "#2e7d32" : "#c62828";
    out += `<g transform="translate(${f(at.x)},${f(at.y)}) rotate(-12)"><rect x="-38" y="-16" width="76" height="32" rx="4" fill="rgba(255,255,255,.7)" stroke="${sc}" stroke-width="3"/><text x="0" y="7" fill="${sc}" font-size="18" font-weight="bold" text-anchor="middle" class="markup-stamp">${STAMP_LABELS[it.stamp]}</text></g>`;
  }
  const px = at.x + 22, py = at.y - 22;
  out += `<line x1="${f(at.x)}" y1="${f(at.y)}" x2="${f(px)}" y2="${f(py)}" stroke="${color}" stroke-width="1.5"${it.broken ? ' stroke-dasharray="3 2"' : ""}/><circle cx="${f(at.x)}" cy="${f(at.y)}" r="2.5" fill="${color}"/>`;
  out += `<g class="markup-pin${it.broken ? " lost" : ""}${sel ? " sel" : ""}" data-markup="${esc(it.id)}" style="pointer-events:auto;cursor:pointer"><circle cx="${f(px)}" cy="${f(py)}" r="${sel ? 13 : 11}" fill="${color}" stroke="${sel ? "#1565c0" : "#fff"}" stroke-width="${sel ? 3 : 2}"/><text x="${f(px)}" y="${f(py + 4.5)}" fill="#fff" font-size="12" font-weight="bold" text-anchor="middle">${it.broken ? "!" : it.no}</text><title>${esc(`${it.no}. ${it.text}`)}</title></g>`;
  return out;
}

export function markupSvg(items: readonly MarkupItem[], pr: Projector, inView: (it: MarkupItem) => boolean, highlight: string | null, draft: { kind: string; stroke: MarkupStroke } | null): string {
  let out = "";
  for (const it of items) out += itemSvg(it, pr, inView(it), it.id === highlight);
  if (draft) out += strokeSvg(draft.kind, draft.stroke, pr.w, pr.h, "#1565c0");
  return out;
}
