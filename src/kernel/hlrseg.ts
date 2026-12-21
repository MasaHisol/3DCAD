// Drawing-view projection: one exact hidden-line removal (HLRBRep_Algo) for all
// shapes of a view, converted edge by edge into tagged 2D segments.
//
// Compared with replicad's drawProjection this
// - keeps every projected edge (no blueprint stitching, which could drop short
//   or dangling pieces and turned exact circles into re-fitted curves),
// - reads lines / circles / arcs exactly from the edge geometry (centre and
//   radius come from the curve, not from a 3-point fit),
// - tags assembly edges with their placement through the algorithm's shape
//   selection after a single Hide(), instead of one extra HLR per placement,
// - includes smooth (tangent, G1) edges and silhouettes, visible and hidden.

import * as R from "replicad";
import type { TopoDS_Shape } from "replicad-opencascadejs";
import type { Vec3 } from "../core/types";
import type { Seg2 } from "./protocol";

type P2 = [number, number];

/**
 * Adaptive polyline of a free-form 2D curve (ellipse, B-spline): split until the
 * chord deviates less than `tol` mm from the curve (drawings stay smooth when zoomed).
 */
export function sampleCurve(at: (t: number) => P2, t0: number, t1: number, tol = 0.01, maxPts = 600): P2[] {
  const out: P2[] = [];
  const pt = (t: number): P2 => {
    const v = at(t);
    return [v[0], v[1]];
  };
  const dev = (a: P2, b: P2, m: P2) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
    return l < 1e-12 ? Math.hypot(m[0] - a[0], m[1] - a[1]) : Math.abs((m[0] - a[0]) * dy - (m[1] - a[1]) * dx) / l;
  };
  const rec = (ta: number, a: P2, tb: number, b: P2, depth: number) => {
    const tm = (ta + tb) / 2, m = pt(tm);
    // also probe the quarter points so an S-shaped span is not taken for straight
    const q1 = pt((ta + tm) / 2), q3 = pt((tm + tb) / 2);
    if (depth < 12 && out.length < maxPts && Math.max(dev(a, b, m), dev(a, b, q1), dev(a, b, q3)) > tol) {
      rec(ta, a, tm, m, depth + 1);
      rec(tm, m, tb, b, depth + 1);
    } else out.push(b);
  };
  // start from 8 spans so closed curves (first = last point) are handled
  const n = 8;
  let ta = t0, a = pt(t0);
  out.push(a);
  for (let i = 1; i <= n; i++) {
    const tb = t0 + ((t1 - t0) * i) / n, b = pt(tb);
    rec(ta, a, tb, b, 0);
    ta = tb;
    a = b;
  }
  return out;
}

const TAU = 2 * Math.PI;
const normAng = (x: number) => ((x % TAU) + TAU) % TAU;

/** One projected (planar, z = 0) edge -> segment. */
function edgeSeg(edge: TopoDS_Shape, tag: number): Seg2 | null {
  const O = R.getOC();
  const e = O.TopoDS.Edge(edge);
  O.BRepLib.BuildCurves3d(e);
  const c = new O.BRepAdaptor_Curve(e);
  try {
    const t0 = c.FirstParameter(), t1 = c.LastParameter();
    const at = (t: number): P2 => {
      const p = c.Value(t);
      const r: P2 = [p.X(), p.Y()];
      p.delete();
      return r;
    };
    const type = c.GetType();
    if (type === O.GeomAbs_CurveType.GeomAbs_Line) {
      const a = at(t0), b = at(t1);
      return Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-9 ? { t: "line", a, b, tag } : null;
    }
    if (type === O.GeomAbs_CurveType.GeomAbs_Circle) {
      const circ = c.Circle();
      const loc = circ.Location();
      const cc: P2 = [loc.X(), loc.Y()];
      const r = circ.Radius();
      loc.delete();
      circ.delete();
      if (r < 1e-9) return null;
      if (Math.abs(t1 - t0 - TAU) < 1e-7) return { t: "circle", c: cc, r, tag };
      const ang = (p: P2) => Math.atan2(p[1] - cc[1], p[0] - cc[0]);
      let a0 = ang(at(t0)), a1 = ang(at(t1));
      // counter-clockwise from a0 to a1, passing through the mid point
      if (normAng(ang(at((t0 + t1) / 2)) - a0) > normAng(a1 - a0)) [a0, a1] = [a1, a0];
      return { t: "arc", c: cc, r, a0, a1, tag };
    }
    const pts = sampleCurve(at, t0, t1);
    if (pts.length < 2) return null;
    // a circle / ellipse seen edge-on projects to a straight line
    return straight(pts, tag) ?? { t: "poly", pts, tag };
  } finally {
    c.delete();
  }
}

const EPS = 1e-6;

/** Collinear point list -> line between its extreme points (null: really curved). */
function straight(pts: P2[], tag: number): Seg2 | null {
  let a = pts[0], b = pts[0], far = 0;
  for (const p of pts) {
    const d = Math.hypot(p[0] - a[0], p[1] - a[1]);
    if (d > far) (far = d), (b = p);
  }
  for (const p of pts) {
    const d = Math.hypot(p[0] - b[0], p[1] - b[1]);
    if (d > far) (far = d), (a = p);
  }
  if (far < 1e-9) return null;
  const ux = (b[0] - a[0]) / far, uy = (b[1] - a[1]) / far;
  for (const p of pts) if (Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux) > 1e-7) return null;
  return { t: "line", a: [a[0], a[1]], b: [b[0], b[1]], tag };
}

/** Parts of line `h` not covered by the collinear lines in `cover`. */
function subtractLines(h: Extract<Seg2, { t: "line" }>, cover: Extract<Seg2, { t: "line" }>[]): Extract<Seg2, { t: "line" }>[] {
  const L = Math.hypot(h.b[0] - h.a[0], h.b[1] - h.a[1]);
  const ux = (h.b[0] - h.a[0]) / L, uy = (h.b[1] - h.a[1]) / L;
  const along = (p: P2) => (p[0] - h.a[0]) * ux + (p[1] - h.a[1]) * uy;
  const off = (p: P2) => Math.abs((p[0] - h.a[0]) * uy - (p[1] - h.a[1]) * ux);
  const iv: [number, number][] = [];
  for (const c of cover) {
    if (off(c.a) > EPS || off(c.b) > EPS) continue;
    const s0 = along(c.a), s1 = along(c.b);
    iv.push([Math.min(s0, s1), Math.max(s0, s1)]);
  }
  if (!iv.length) return [h];
  iv.sort((p, q) => p[0] - q[0]);
  const out: Extract<Seg2, { t: "line" }>[] = [];
  let t = 0;
  const pt = (s: number): P2 => [h.a[0] + ux * s, h.a[1] + uy * s];
  for (const [s0, s1] of iv) {
    if (s0 > t + EPS) out.push({ t: "line", a: pt(t), b: pt(Math.min(s0, L)), tag: h.tag });
    t = Math.max(t, s1);
    if (t >= L - EPS) break;
  }
  if (t < L - EPS) out.push({ t: "line", a: pt(t), b: pt(L), tag: h.tag });
  return out.filter((x) => Math.hypot(x.b[0] - x.a[0], x.b[1] - x.a[1]) > EPS);
}

const sameCircle = (a: { c: P2; r: number }, b: { c: P2; r: number }) => Math.abs(a.r - b.r) < EPS && Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]) < EPS;

/**
 * Hidden lines that lie on visible ones (back edges behind front edges, the far
 * half of a rim seen edge-on, a through hole's bottom rim) and duplicate hidden
 * lines are removed: they would draw dashes over solid lines.
 */
export function cleanHidden(visible: Seg2[], hidden: Seg2[]): Seg2[] {
  const vl = visible.filter((s): s is Extract<Seg2, { t: "line" }> => s.t === "line");
  const vc = visible.filter((s): s is Extract<Seg2, { t: "circle" }> => s.t === "circle");
  const out: Seg2[] = [];
  const keptLines: Extract<Seg2, { t: "line" }>[] = [];
  for (const h of hidden) {
    if (h.t === "line") {
      for (const piece of subtractLines(h, vl)) {
        const rest = subtractLines(piece, keptLines);
        keptLines.push(...rest);
        out.push(...rest);
      }
    } else if (h.t === "circle" || h.t === "arc") {
      if (vc.some((c) => sameCircle(c, h))) continue;
      if (h.t === "circle" && out.some((o) => o.t === "circle" && sameCircle(o, h))) continue;
      out.push(h);
    } else out.push(h);
  }
  return out;
}

function collect(s: TopoDS_Shape | null, tag: number, out: Seg2[]) {
  if (!s || s.IsNull()) return;
  for (const e of R.iterTopo(s, "edge")) {
    const seg = edgeSeg(e, tag);
    if (seg) out.push(seg);
  }
}

/** Projects tagged shapes onto the view plane (x along xAxis, y = dir × xAxis) with exact HLR. */
export function projectSegments(items: { shape: R.AnyShape; tag: number }[], dir: Vec3, xAxis: Vec3, withHidden = true): { visible: Seg2[]; hidden: Seg2[] } {
  const visible: Seg2[] = [], hidden: Seg2[] = [];
  if (!items.length) return { visible, hidden };
  const O = R.getOC();
  const algo = new O.HLRBRep_Algo();
  const ax = new O.gp_Ax2(new O.gp_Pnt(0, 0, 0), new O.gp_Dir(...dir), new O.gp_Dir(...xAxis));
  const proj = new O.HLRAlgo_Projector(ax);
  try {
    for (const it of items) algo.Add(it.shape.wrapped, 0);
    algo.Projector(proj);
    algo.Update();
    algo.Hide();
    const pick = (h: InstanceType<typeof O.HLRBRep_HLRToShape>, f: (h: InstanceType<typeof O.HLRBRep_HLRToShape>) => TopoDS_Shape): TopoDS_Shape | null => {
      try {
        return f(h);
      } catch {
        return null;
      }
    };
    const one = items.length === 1;
    for (let i = 0; i < (one ? 1 : items.length); i++) {
      if (!one) algo.Select(i + 1);
      const tag = items[i].tag;
      const h = new O.HLRBRep_HLRToShape(algo);
      try {
        // sharp edges, smooth (tangent) edges, silhouettes
        for (const f of [(x: typeof h) => x.VCompound(), (x: typeof h) => x.Rg1LineVCompound(), (x: typeof h) => x.OutLineVCompound()]) collect(pick(h, f), tag, visible);
        if (withHidden) for (const f of [(x: typeof h) => x.HCompound(), (x: typeof h) => x.Rg1LineHCompound(), (x: typeof h) => x.OutLineHCompound()]) collect(pick(h, f), -1, hidden);
      } finally {
        h.delete();
      }
    }
  } finally {
    proj.delete();
    ax.delete();
    algo.delete();
  }
  return { visible, hidden: cleanHidden(visible, hidden) };
}
