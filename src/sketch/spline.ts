// Sketch splines: interpolating curves through the user's points. The curve is a
// uniform Catmull-Rom spline, i.e. a C1 chain of cubic Béziers (one per span),
// which the kernel builds exactly (cubic Bézier edges → OCC BSpline). End
// tangents use reflected phantom points. Also: evaluation, splitting,
// curvature and the curvature comb.

import type { Vec2 } from "../core/types";

/** Cubic Bézier [start, control 1, control 2, end]. */
export type Bez = [Vec2, Vec2, Vec2, Vec2];

const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const mul = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k];
const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Bézier spans of the spline through `P` (≥ 2 distinct points). */
export function splineBeziers(P: Vec2[], closed = false): Bez[] {
  const n = P.length;
  if (n < 2) return [];
  // closed: the last point repeats the first, phantom points wrap around
  const wrap = closed && n > 3;
  const at = (i: number): Vec2 =>
    i < 0 ? (wrap ? P[n - 2] : sub(mul(P[0], 2), P[1])) : i >= n ? (wrap ? P[1] : sub(mul(P[n - 1], 2), P[n - 2])) : P[i];
  const out: Bez[] = [];
  for (let i = 0; i + 1 < n; i++) {
    const p0 = at(i - 1), p1 = P[i], p2 = P[i + 1], p3 = at(i + 2);
    out.push([p1, add(p1, mul(sub(p2, p0), 1 / 6)), sub(p2, mul(sub(p3, p1), 1 / 6)), p2]);
  }
  return out;
}

export function bezPoint(b: Bez, t: number): Vec2 {
  const s = 1 - t;
  const k0 = s * s * s, k1 = 3 * s * s * t, k2 = 3 * s * t * t, k3 = t * t * t;
  return [k0 * b[0][0] + k1 * b[1][0] + k2 * b[2][0] + k3 * b[3][0], k0 * b[0][1] + k1 * b[1][1] + k2 * b[2][1] + k3 * b[3][1]];
}

export function bezD1(b: Bez, t: number): Vec2 {
  const s = 1 - t;
  const d0 = sub(b[1], b[0]), d1 = sub(b[2], b[1]), d2 = sub(b[3], b[2]);
  return [3 * (s * s * d0[0] + 2 * s * t * d1[0] + t * t * d2[0]), 3 * (s * s * d0[1] + 2 * s * t * d1[1] + t * t * d2[1])];
}

export function bezD2(b: Bez, t: number): Vec2 {
  const a = add(sub(b[2], mul(b[1], 2)), b[0]), c = add(sub(b[3], mul(b[2], 2)), b[1]);
  return [6 * ((1 - t) * a[0] + t * c[0]), 6 * ((1 - t) * a[1] + t * c[1])];
}

/** Signed curvature (1/mm, positive = turning left). */
export function bezCurvature(b: Bez, t: number): number {
  const d = bezD1(b, t), dd = bezD2(b, t);
  const l = Math.hypot(d[0], d[1]);
  return l < 1e-12 ? 0 : (d[0] * dd[1] - d[1] * dd[0]) / (l * l * l);
}

/** The part of a Bézier between t0 and t1 (de Casteljau). */
export function bezSplit(b: Bez, t0: number, t1: number): Bez {
  const left = (q: Bez, t: number): Bez => {
    const ab = lerp(q[0], q[1], t), bc = lerp(q[1], q[2], t), cd = lerp(q[2], q[3], t);
    const abc = lerp(ab, bc, t), bcd = lerp(bc, cd, t);
    return [q[0], ab, abc, lerp(abc, bcd, t)];
  };
  const right = (q: Bez, t: number): Bez => {
    const ab = lerp(q[0], q[1], t), bc = lerp(q[1], q[2], t), cd = lerp(q[2], q[3], t);
    const abc = lerp(ab, bc, t), bcd = lerp(bc, cd, t);
    return [lerp(abc, bcd, t), bcd, cd, q[3]];
  };
  let q = t1 < 1 ? left(b, t1) : b;
  if (t0 > 0) q = right(q, t0 / t1);
  return q;
}

/** Sample points of the whole spline (`per` points per span). */
export function splinePolyline(P: Vec2[], per = 24, closed = false): Vec2[] {
  const bs = splineBeziers(P, closed);
  if (!bs.length) return P.slice();
  const out: Vec2[] = [bs[0][0]];
  for (const b of bs) for (let k = 1; k <= per; k++) out.push(bezPoint(b, k / per));
  return out;
}

export interface CurvatureComb {
  /** Comb teeth: curve point → point + normal × curvature × scale. */
  teeth: [Vec2, Vec2][];
  /** Envelope through the tooth tips. */
  envelope: Vec2[];
  /** Largest |curvature| (1/mm) and the minimum radius there. */
  maxCurvature: number;
  minRadius: number;
}

/** Curvature comb of the spline through `P` (`scale` mm per 1/mm of curvature). */
export function curvatureComb(P: Vec2[], scale: number, per = 16, closed = false): CurvatureComb {
  const teeth: [Vec2, Vec2][] = [];
  let maxK = 0;
  for (const b of splineBeziers(P, closed))
    for (let k = 0; k <= per; k++) {
      const t = k / per;
      const p = bezPoint(b, t), d = bezD1(b, t);
      const l = Math.hypot(d[0], d[1]) || 1;
      const kap = bezCurvature(b, t);
      maxK = Math.max(maxK, Math.abs(kap));
      // the comb is drawn on the outside of the bend (opposite the centre of curvature)
      const nrm: Vec2 = [d[1] / l, -d[0] / l];
      teeth.push([p, add(p, mul(nrm, kap * scale))]);
    }
  return { teeth, envelope: teeth.map((t) => t[1]), maxCurvature: maxK, minRadius: maxK > 1e-12 ? 1 / maxK : Infinity };
}

/** Closest parameter on a Bézier to `p` (global search + Newton). */
export function bezClosest(b: Bez, p: Vec2): { t: number; d: number } {
  let bt = 0, bd = Infinity;
  for (let k = 0; k <= 32; k++) {
    const q = bezPoint(b, k / 32);
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < bd) (bd = d), (bt = k / 32);
  }
  for (let it = 0; it < 12; it++) {
    const q = bezPoint(b, bt), d1 = bezD1(b, bt), d2 = bezD2(b, bt);
    const r = sub(q, p);
    const f = r[0] * d1[0] + r[1] * d1[1];
    const df = d1[0] * d1[0] + d1[1] * d1[1] + r[0] * d2[0] + r[1] * d2[1];
    if (Math.abs(df) < 1e-14) break;
    bt = Math.min(1, Math.max(0, bt - f / df));
  }
  const q = bezPoint(b, bt);
  return { t: bt, d: Math.hypot(q[0] - p[0], q[1] - p[1]) };
}
