// DXF underlay (DXF 下絵): a DXF drawing shown under the sketch as faint
// reference lines to trace over. It is not sketch geometry (no profiles, no
// constraints); its end points are offered as snap points.

import type { SketchUnderlay, SkPoint } from "../core/types";
import { parseDxf } from "../io/dxf";
import { entityPolyline } from "../viewer/sketchRender";

const MAX_SEGS = 50000;

export function underlayFromDxf(name: string, text: string): SketchUnderlay | null {
  const { entities } = parseDxf(text);
  const pts = new Map<string, SkPoint>();
  for (const e of entities) if (e.type === "point") pts.set(e.id, e);
  const segs: SketchUnderlay["segs"] = [];
  for (const e of entities) {
    if (e.type === "point") continue;
    const poly = entityPolyline(e, pts);
    for (let i = 1; i < poly.length && segs.length < MAX_SEGS; i++) segs.push([poly[i - 1][0], poly[i - 1][1], poly[i][0], poly[i][1]]);
  }
  return segs.length ? { name, segs, visible: true } : null;
}

/** Distinct end points of the underlay (snap targets). */
export function underlaySnapPoints(u: SketchUnderlay | undefined): [number, number][] {
  if (!u || u.visible === false) return [];
  const seen = new Set<string>();
  const out: [number, number][] = [];
  for (const [x1, y1, x2, y2] of u.segs)
    for (const p of [[x1, y1], [x2, y2]] as [number, number][]) {
      const k = `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
      if (!seen.has(k)) seen.add(k), out.push(p);
    }
  return out;
}
