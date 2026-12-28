// 3-axis CAM: cutters and the drop-cutter query on a triangle mesh.
//
// Decision (docs/cam-3axis.md): the roadmap names OpenCAMLib (LGPL-2.1). Its
// upstream build is a C++ library with Boost / Python bindings, and there is no
// maintained WASM build that could be shipped as a separately loadable,
// user-replaceable file; building one here (emscripten + Boost) is not
// reproducible in this environment. The algorithms we need are therefore
// implemented in TypeScript, following the same published methods (drop-cutter
// against vertices, facets and edges; waterline as the level set of the CL
// surface). No OpenCAMLib code is included.
//
// Coordinates: world mm, the tool axis is +Z. A cutter is described by its
// radius R and corner radius r (flat: r = 0, ball: r = R, bull nose: 0 < r < R);
// the torus ring radius is a = R - r. Heights are those of the tool tip
// (lowest point of the cutter).

export type CutterKind = "flat" | "ball" | "bull";

export interface Cutter {
  kind: CutterKind;
  /** Diameter (mm). */
  d: number;
  /** Corner radius (bull nose; ignored for flat / ball). */
  cr?: number;
}

export interface CutterShape {
  R: number;
  r: number;
  a: number;
}

export function shapeOf(c: Cutter, allowance = 0): CutterShape {
  const R = c.d / 2;
  const r0 = c.kind === "ball" ? R : c.kind === "flat" ? 0 : Math.min(R, Math.max(0, c.cr ?? 0));
  // stock to leave: offset the cutter (ball centre stays, every radius grows by the allowance)
  const r = r0 + allowance;
  return { R: R + allowance, r, a: R - r0 };
}

/** Height of the cutter's lower surface above the tip at radial distance d (Infinity outside). */
export function profile(s: CutterShape, d: number): number {
  if (d <= s.a) return 0;
  if (d > s.R + 1e-12) return Infinity;
  const t = Math.min(s.r, d - s.a);
  return s.r - Math.sqrt(Math.max(0, s.r * s.r - t * t));
}

/** Triangle mesh with an XY bucket grid for the drop-cutter queries. */
export class TriIndex {
  readonly tri: Float64Array;
  readonly nrm: Float64Array;
  readonly n: number;
  readonly min: [number, number, number] = [Infinity, Infinity, Infinity];
  readonly max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  private cs: number;
  private gx: number;
  private gy: number;
  private cells: Int32Array[];
  private stamp: Uint32Array;
  private tick = 1;

  constructor(positions: ArrayLike<number>, indices: ArrayLike<number>, cell?: number) {
    this.n = indices.length / 3;
    this.tri = new Float64Array(this.n * 9);
    this.nrm = new Float64Array(this.n * 3);
    for (let t = 0; t < this.n; t++) {
      for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) {
        const val = positions[indices[t * 3 + v] * 3 + k];
        this.tri[t * 9 + v * 3 + k] = val;
        this.min[k] = Math.min(this.min[k], val);
        this.max[k] = Math.max(this.max[k], val);
      }
      const T = this.tri, o = t * 9;
      const ux = T[o + 3] - T[o], uy = T[o + 4] - T[o + 1], uz = T[o + 5] - T[o + 2];
      const vx = T[o + 6] - T[o], vy = T[o + 7] - T[o + 1], vz = T[o + 8] - T[o + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      // the cutter comes from above: use the upward normal
      const s = nz < 0 ? -1 / l : 1 / l;
      nx *= s;
      ny *= s;
      nz *= s;
      this.nrm.set([nx, ny, nz], t * 3);
    }
    const span = Math.max(this.max[0] - this.min[0], this.max[1] - this.min[1], 1e-6);
    this.cs = cell ?? Math.max(span / 128, Math.sqrt((span * span) / Math.max(1, this.n)) * 1.5);
    this.gx = Math.max(1, Math.ceil((this.max[0] - this.min[0]) / this.cs) + 1);
    this.gy = Math.max(1, Math.ceil((this.max[1] - this.min[1]) / this.cs) + 1);
    const lists: number[][] = Array.from({ length: this.gx * this.gy }, () => []);
    for (let t = 0; t < this.n; t++) {
      const o = t * 9;
      const x0 = Math.min(this.tri[o], this.tri[o + 3], this.tri[o + 6]), x1 = Math.max(this.tri[o], this.tri[o + 3], this.tri[o + 6]);
      const y0 = Math.min(this.tri[o + 1], this.tri[o + 4], this.tri[o + 7]), y1 = Math.max(this.tri[o + 1], this.tri[o + 4], this.tri[o + 7]);
      const [i0, j0] = this.cellOf(x0, y0), [i1, j1] = this.cellOf(x1, y1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) lists[j * this.gx + i].push(t);
    }
    this.cells = lists.map((l) => Int32Array.from(l));
    this.stamp = new Uint32Array(this.n);
  }

  private cellOf(x: number, y: number): [number, number] {
    const i = Math.min(this.gx - 1, Math.max(0, Math.floor((x - this.min[0]) / this.cs)));
    const j = Math.min(this.gy - 1, Math.max(0, Math.floor((y - this.min[1]) / this.cs)));
    return [i, j];
  }

  /** Calls `f` once for every triangle whose XY box may come within `rad` of (x, y). */
  near(x: number, y: number, rad: number, f: (t: number) => void) {
    if (x + rad < this.min[0] || x - rad > this.max[0] || y + rad < this.min[1] || y - rad > this.max[1]) return;
    const [i0, j0] = this.cellOf(x - rad, y - rad), [i1, j1] = this.cellOf(x + rad, y + rad);
    const tk = ++this.tick;
    if (tk === 0xffffffff) (this.stamp.fill(0), (this.tick = 1));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++)
        for (const t of this.cells[j * this.gx + i]) {
          if (this.stamp[t] === tk) continue;
          this.stamp[t] = tk;
          f(t);
        }
  }

  /** Highest surface point straight below / above (x, y), -Infinity when off the part. */
  surfaceZ(x: number, y: number): number {
    let z = -Infinity;
    this.near(x, y, 0, (t) => {
      const o = t * 9, T = this.tri;
      const w = bary(T[o], T[o + 1], T[o + 3], T[o + 4], T[o + 6], T[o + 7], x, y);
      if (w) z = Math.max(z, w[0] * T[o + 2] + w[1] * T[o + 5] + w[2] * T[o + 8]);
    });
    return z;
  }
}

/** Barycentric coordinates of (x, y) in the XY projection of a triangle (null when outside). */
function bary(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, x: number, y: number): [number, number, number] | null {
  const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(det) < 1e-14) return null;
  const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
  const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
  const l3 = 1 - l1 - l2;
  const e = -1e-9;
  return l1 >= e && l2 >= e && l3 >= e ? [l1, l2, l3] : null;
}

/**
 * Drop-cutter: the lowest tip height at (x, y) at which the cutter touches the
 * mesh without penetrating it (-Infinity when nothing is below the cutter).
 * Vertex, facet and edge contacts are tested for every triangle near the tool.
 * Along an edge the touch height f(t) = z(t) - r + sqrt(r² - (d(t) - a)₊²) is
 * concave, so a golden-section search finds the exact maximum.
 */
export function dropCutter(ix: TriIndex, s: CutterShape, x: number, y: number): number {
  let best = -Infinity;
  const T = ix.tri, N = ix.nrm;
  const vert = (px: number, py: number, pz: number) => {
    const h = profile(s, Math.hypot(px - x, py - y));
    return h === Infinity ? -Infinity : pz - h;
  };
  ix.near(x, y, s.R, (t) => {
    const o = t * 9;
    // no contact with this triangle can be higher than its highest vertex
    if (Math.max(T[o + 2], T[o + 5], T[o + 8]) <= best) return;
    // vertices
    for (let v = 0; v < 3; v++) best = Math.max(best, vert(T[o + v * 3], T[o + v * 3 + 1], T[o + v * 3 + 2]));
    // facet
    const nx = N[t * 3], ny = N[t * 3 + 1], nz = N[t * 3 + 2];
    if (nz > 1e-9) {
      const nxy = Math.hypot(nx, ny);
      let px = x, py = y;
      if (nxy > 1e-12) {
        px = x - (s.a * nx) / nxy - s.r * nx;
        py = y - (s.a * ny) / nxy - s.r * ny;
      }
      const w = bary(T[o], T[o + 1], T[o + 3], T[o + 4], T[o + 6], T[o + 7], px, py);
      if (w) {
        const zp = w[0] * T[o + 2] + w[1] * T[o + 5] + w[2] * T[o + 8];
        best = Math.max(best, zp + s.r * nz - s.r);
      }
    }
    // edges
    for (let e = 0; e < 3; e++) {
      const a = o + e * 3, b = o + ((e + 1) % 3) * 3;
      const ax = T[a], ay = T[a + 1], az = T[a + 2];
      if (Math.max(az, T[b + 2]) <= best) continue;
      const dx = T[b] - ax, dy = T[b + 1] - ay, dz = T[b + 2] - az;
      // part of the edge within R of the tool axis (XY)
      const A = dx * dx + dy * dy;
      if (A < 1e-18) continue;
      const fx = ax - x, fy = ay - y;
      const B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - s.R * s.R;
      const disc = B * B - 4 * A * C;
      if (disc <= 0) continue;
      const sq = Math.sqrt(disc);
      let t0 = (-B - sq) / (2 * A), t1 = (-B + sq) / (2 * A);
      t0 = Math.max(0, t0);
      t1 = Math.min(1, t1);
      if (t0 >= t1) continue;
      if (s.r === 0) {
        // flat end: the touch height is linear along the clipped edge -> its ends
        best = Math.max(best, az + t0 * dz, az + t1 * dz);
        continue;
      }
      if (s.a === 0) {
        // ball: sphere touching the edge line, closed form
        const Lr = Math.sqrt(A + dz * dz), ux = dx / Lr, uy = dy / Lr, uz = dz / Lr;
        const k = fx * -ux + fy * -uy; // (C - A)·u without the height part (C - A = (-fx, -fy, h))
        const qa = 1 - uz * uz, qb = -2 * k * uz, qc = fx * fx + fy * fy - k * k - s.R * s.R;
        const D = qb * qb - 4 * qa * qc;
        if (qa < 1e-12 || D < 0) continue;
        const hgt = (-qb + Math.sqrt(D)) / (2 * qa);
        const tl = (k + hgt * uz) / Lr;
        if (tl >= 0 && tl <= 1) best = Math.max(best, az + hgt - s.R);
        continue;
      }
      const f = (u: number) => vert(ax + u * dx, ay + u * dy, az + u * dz);
      const g = 0.6180339887498949;
      let lo = t0, hi = t1;
      let c = hi - g * (hi - lo), d = lo + g * (hi - lo);
      let fc = f(c), fd = f(d);
      for (let k = 0; k < 40 && hi - lo > 1e-7; k++) {
        if (fc < fd) (lo = c), (c = d), (fc = fd), (d = lo + g * (hi - lo)), (fd = f(d));
        else (hi = d), (d = c), (fd = fc), (c = hi - g * (hi - lo)), (fc = f(c));
      }
      best = Math.max(best, fc, fd, f(t0), f(t1));
    }
  });
  return best;
}
