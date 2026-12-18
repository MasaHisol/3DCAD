// Deviation map: signed distance of each vertex of version B to the surface of version A
// (positive: outside A = material added, negative: inside A = material removed).
import { TriangleBVH } from "../viewer/bvh";
import type { TriMesh } from "./mesh";

export interface DeviationResult {
  /** Signed distance per vertex of B (mm). */
  values: Float32Array;
  min: number;
  max: number;
  /** Largest absolute deviation. */
  maxAbs: number;
  /** Root mean square deviation. */
  rms: number;
}

/** Odd number of crossings of a fixed skew ray: the point is inside the closed mesh. */
function inside(bvh: TriangleBVH, p: ArrayLike<number>): boolean {
  const d = [0.5773, 0.5774, 0.5775];
  const n = Math.hypot(d[0], d[1], d[2]);
  return bvh.raycast(p, [d[0] / n, d[1] / n, d[2] / n], 1e-9).length % 2 === 1;
}

/** Signed distance of each vertex of `b` to the surface of `a` (both world space). */
export function deviation(a: TriMesh, b: TriMesh, bvhA = new TriangleBVH(a.positions, a.indices)): DeviationResult {
  const n = b.positions.length / 3;
  const values = new Float32Array(n);
  let min = Infinity, max = -Infinity, sum = 0;
  const p = [0, 0, 0];
  for (let v = 0; v < n; v++) {
    p[0] = b.positions[v * 3];
    p[1] = b.positions[v * 3 + 1];
    p[2] = b.positions[v * 3 + 2];
    const c = bvhA.closestPoint(p);
    let d = c ? Math.sqrt(c.d2) : 0;
    if (d > 1e-6 && inside(bvhA, p)) d = -d;
    values[v] = d;
    if (d < min) min = d;
    if (d > max) max = d;
    sum += d * d;
  }
  if (!n) min = max = 0;
  return { values, min, max, maxAbs: Math.max(Math.abs(min), Math.abs(max)), rms: n ? Math.sqrt(sum / n) : 0 };
}

/**
 * Colour of a deviation (rainbow blue → green → red over [-range, range]); values within
 * ±tol are grey (inside the tolerance band).
 */
export function heatColor(d: number, range: number, tol: number, out: number[] = [0, 0, 0]): number[] {
  if (Math.abs(d) <= tol) {
    out[0] = out[1] = out[2] = 0.72;
    return out;
  }
  const t = Math.max(0, Math.min(1, (d / (range || 1) + 1) / 2));
  // blue (0) - cyan - green (0.5) - yellow - red (1)
  const stops = [
    [0.15, 0.3, 0.95],
    [0.1, 0.8, 0.95],
    [0.2, 0.8, 0.3],
    [0.95, 0.85, 0.15],
    [0.9, 0.2, 0.15],
  ];
  const f = t * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(f)), u = f - i;
  for (let k = 0; k < 3; k++) out[k] = stops[i][k] + (stops[i + 1][k] - stops[i][k]) * u;
  return out;
}

/** Per-vertex colours (r, g, b) of a deviation field. */
export function heatColors(values: Float32Array, range: number, tol: number): Float32Array {
  const out = new Float32Array(values.length * 3);
  const c = [0, 0, 0];
  for (let i = 0; i < values.length; i++) {
    heatColor(values[i], range, tol, c);
    out.set(c, i * 3);
  }
  return out;
}
