// 3-axis CAM operations: roughing (level clearing with stock to leave),
// parallel (zigzag) finishing, waterline finishing and outline contour.
// Every path is built from exact drop-cutter heights (cutter.ts), so the tool
// never goes below the cutter-location surface of the design model.
import { dropCutter, shapeOf, type Cutter, type TriIndex } from "./cutter";

export type P3 = [number, number, number];
export type Move = { rapid: boolean; p: P3 };

export type MillOpKind = "rough" | "parallel" | "waterline" | "contour";

export interface MillOp {
  kind: MillOpKind;
  /** Tool id in the library. */
  tool: string;
  /** Distance between passes (mm). */
  stepover: number;
  /** Distance between Z levels (mm, rough / waterline / contour). */
  stepdown: number;
  /** Stock to leave on the model (mm). */
  allowance: number;
  /** Parallel: pass direction (0 = along X, 90 = along Y). */
  angle?: number;
  enabled?: boolean;
}

export interface StockBox {
  min: P3;
  max: P3;
}

export interface OpContext {
  ix: TriIndex;
  cutter: Cutter;
  stock: StockBox;
  /** Absolute rapid plane (above the stock). */
  safeZ: number;
  /** Lowest tip height allowed (bottom of the model / fixture plane). */
  floorZ: number;
  /** Cancel / progress hook (fraction of this operation). */
  tick?: (f: number) => void;
}

/** Tip height function of the real tool with stock to leave (never below the floor). */
export function clFunction(c: OpContext, allowance: number): (x: number, y: number) => number {
  const s = shapeOf(c.cutter, allowance);
  return (x, y) => Math.max(c.floorZ, dropCutter(c.ix, s, x, y) + allowance);
}

class Path {
  moves: Move[] = [];
  private down = false;
  constructor(private safeZ: number) {}
  private at(): P3 | null {
    return this.moves.length ? this.moves[this.moves.length - 1].p : null;
  }
  /** Rapid over to (x, y), plunge to z (feed for the last mm). */
  enter(p: P3) {
    if (this.down) this.retract();
    const a = this.at();
    if (!a || a[2] < this.safeZ - 1e-9) this.moves.push({ rapid: true, p: [a ? a[0] : p[0], a ? a[1] : p[1], this.safeZ] });
    this.moves.push({ rapid: true, p: [p[0], p[1], this.safeZ] });
    this.moves.push({ rapid: true, p: [p[0], p[1], Math.min(this.safeZ, p[2] + 1)] });
    this.moves.push({ rapid: false, p: [...p] });
    this.down = true;
  }
  feed(p: P3) {
    this.moves.push({ rapid: false, p: [...p] });
  }
  retract() {
    const a = this.at();
    if (a && a[2] < this.safeZ) this.moves.push({ rapid: true, p: [a[0], a[1], this.safeZ] });
    this.down = false;
  }
  /** Polyline with collinear points dropped (tolerance tol). */
  poly(pts: P3[], tol = 0.002) {
    if (!pts.length) return;
    const out = simplify(pts, tol);
    this.enter(out[0]);
    for (let i = 1; i < out.length; i++) this.feed(out[i]);
  }
}

/** Collinear reduction (3D): drops points while every skipped point stays within tol of the chord. */
export function simplify(p: P3[], tol: number): P3[] {
  if (p.length < 3) return p;
  const dev = (a: P3, b: P3, q: P3) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const L = Math.hypot(dx, dy, dz) || 1;
    const cx = (q[1] - a[1]) * dz - (q[2] - a[2]) * dy, cy = (q[2] - a[2]) * dx - (q[0] - a[0]) * dz, cz = (q[0] - a[0]) * dy - (q[1] - a[1]) * dx;
    return Math.hypot(cx, cy, cz) / L;
  };
  const out: P3[] = [p[0]];
  let s = 0;
  while (s < p.length - 1) {
    let e = s + 1;
    // extend the chord s -> e + 1 while all points in between stay on it (window capped)
    while (e + 1 < p.length && e + 1 - s < 400) {
      let ok = true;
      for (let k = s + 1; k <= e && ok; k++) ok = dev(p[s], p[e + 1], p[k]) <= tol;
      if (!ok) break;
      e++;
    }
    out.push(p[e]);
    s = e;
  }
  return out;
}

/** Chord tolerance (mm): straight moves between CL points may not dip below the CL surface by more. */
export const CHORD_TOL = 0.002;

/** Inserts CL points where the straight move between two points would dip below the CL surface. */
function refineLine(pts: P3[], cl: (x: number, y: number) => number): P3[] {
  const out: P3[] = [];
  const rec = (a: P3, b: P3, depth: number) => {
    const m: P3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0];
    m[2] = cl(m[0], m[1]);
    // also probe the quarter points (a dip need not show at the midpoint)
    const q1x = (3 * a[0] + b[0]) / 4, q1y = (3 * a[1] + b[1]) / 4, q2x = (a[0] + 3 * b[0]) / 4, q2y = (a[1] + 3 * b[1]) / 4;
    const dip = Math.max(m[2] - (a[2] + b[2]) / 2, cl(q1x, q1y) - (3 * a[2] + b[2]) / 4, cl(q2x, q2y) - (a[2] + 3 * b[2]) / 4);
    if (depth < 10 && dip > CHORD_TOL && Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-4) {
      rec(a, m, depth + 1);
      out.push(m);
      rec(m, b, depth + 1);
    }
  };
  for (let i = 0; i < pts.length; i++) {
    if (i) rec(pts[i - 1], pts[i], 0);
    out.push(pts[i]);
  }
  return out;
}

/** Same for a waterline chord at height z: push the inserted point out to the free side. */
function refineLoop(pts: P3[], cl: (x: number, y: number) => number, z: number, g: number): P3[] {
  const out: P3[] = [];
  const free = (x: number, y: number) => cl(x, y) <= z + 1e-9;
  const rec = (a: P3, b: P3, depth: number) => {
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (depth >= 8 || L < 1e-4) return;
    let bad = false;
    for (const t of [0.25, 0.5, 0.75]) if (!free(a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))) bad = true;
    if (!bad) return;
    const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
    const dir = free(mx + nx * g, my + ny * g) ? 1 : free(mx - nx * g, my - ny * g) ? -1 : 0;
    if (!dir) return;
    let lo = 0, hi = g;
    for (let k = 0; k < 16; k++) {
      const t = (lo + hi) / 2;
      if (free(mx + dir * nx * t, my + dir * ny * t)) hi = t;
      else lo = t;
    }
    const m: P3 = [mx + dir * nx * hi, my + dir * ny * hi, z];
    rec(a, m, depth + 1);
    out.push(m);
    rec(m, b, depth + 1);
  };
  for (let i = 0; i < pts.length; i++) {
    if (i) rec(pts[i - 1], pts[i], 0);
    out.push(pts[i]);
  }
  return out;
}

const range = (a: number, b: number, step: number) => {
  const n = Math.max(1, Math.ceil((b - a) / step - 1e-9));
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
};

/** Parallel (zigzag) finishing over the stock area. */
export function parallelFinish(c: OpContext, op: MillOp): Move[] {
  const cl = clFunction(c, op.allowance);
  const R = c.cutter.d / 2;
  const alongY = (op.angle ?? 0) === 90;
  const ds = Math.max(0.05, Math.min(R / 4, op.stepover, 0.5));
  const [u0, u1] = alongY ? [c.stock.min[1], c.stock.max[1]] : [c.stock.min[0], c.stock.max[0]];
  const [v0, v1] = alongY ? [c.stock.min[0], c.stock.max[0]] : [c.stock.min[1], c.stock.max[1]];
  const us = range(u0, u1, ds), vs = range(v0, v1, Math.max(0.01, op.stepover));
  const path = new Path(c.safeZ);
  const xy = (u: number, v: number): [number, number] => (alongY ? [v, u] : [u, v]);
  const pts: P3[] = [];
  vs.forEach((v, j) => {
    const row = j % 2 ? [...us].reverse() : us;
    if (j > 0) {
      // link to the next pass along the boundary, following the surface
      const [px, py] = xy(row[0], vs[j - 1]), [qx, qy] = xy(row[0], v);
      for (const t of range(0, 1, ds / Math.max(1e-9, Math.hypot(qx - px, qy - py)))) {
        const x = px + t * (qx - px), y = py + t * (qy - py);
        pts.push([x, y, cl(x, y)]);
      }
    }
    for (const u of row) {
      const [x, y] = xy(u, v);
      pts.push([x, y, cl(x, y)]);
    }
    c.tick?.((j + 1) / vs.length);
  });
  path.poly(refineLine(pts, cl), CHORD_TOL / 2);
  path.retract();
  return path.moves;
}

/** Sampled CL heights on a grid (row-major, nx × ny). */
interface ClGrid {
  x0: number;
  y0: number;
  g: number;
  nx: number;
  ny: number;
  z: Float64Array;
}

function clGrid(c: OpContext, cl: (x: number, y: number) => number, g: number, margin: number, tick?: (f: number) => void): ClGrid {
  const x0 = Math.min(c.stock.min[0], c.ix.min[0]) - margin, y0 = Math.min(c.stock.min[1], c.ix.min[1]) - margin;
  const x1 = Math.max(c.stock.max[0], c.ix.max[0]) + margin, y1 = Math.max(c.stock.max[1], c.ix.max[1]) + margin;
  const nx = Math.ceil((x1 - x0) / g) + 1, ny = Math.ceil((y1 - y0) / g) + 1;
  const z = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) z[j * nx + i] = cl(x0 + i * g, y0 + j * g);
    tick?.((j + 1) / ny);
  }
  return { x0, y0, g, nx, ny, z };
}

/**
 * Waterline loops at height z: the level set CL(x, y) = z of the CL surface
 * (marching squares). Each crossing is refined on its grid edge with the exact
 * drop-cutter and kept on the free side (CL <= z), so the loop never gouges.
 */
function waterlineLoops(G: ClGrid, cl: (x: number, y: number) => number, z: number): P3[][] {
  const { nx, ny, g, x0, y0 } = G;
  const inside = (i: number, j: number) => G.z[j * nx + i] > z + 1e-9;
  const pts = new Map<number, P3>();
  // edge keys: horizontal (i,j)-(i+1,j) -> 2*(j*nx+i); vertical (i,j)-(i,j+1) -> 2*(j*nx+i)+1
  const point = (key: number): P3 => {
    let p = pts.get(key);
    if (p) return p;
    const id = key >> 1, vert = key & 1;
    const i = id % nx, j = Math.floor(id / nx);
    let ax = x0 + i * g, ay = y0 + j * g;
    let bx = ax + (vert ? 0 : g), by = ay + (vert ? g : 0);
    // a: material side, b: free side
    if (!inside(i, j)) [ax, ay, bx, by] = [bx, by, ax, ay];
    for (let k = 0; k < 14; k++) {
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      if (cl(mx, my) > z + 1e-9) (ax = mx), (ay = my);
      else (bx = mx), (by = my);
    }
    p = [bx, by, z];
    pts.set(key, p);
    return p;
  };
  const adj = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  };
  for (let j = 0; j < ny - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const c0 = inside(i, j), c1 = inside(i + 1, j), c2 = inside(i + 1, j + 1), c3 = inside(i, j + 1);
      const code = (c0 ? 1 : 0) | (c1 ? 2 : 0) | (c2 ? 4 : 0) | (c3 ? 8 : 0);
      if (code === 0 || code === 15) continue;
      const S = 2 * (j * nx + i), E = 2 * (j * nx + i + 1) + 1, N = 2 * ((j + 1) * nx + i), W = 2 * (j * nx + i) + 1;
      const e: number[] = [];
      if (c0 !== c1) e.push(S);
      if (c1 !== c2) e.push(E);
      if (c3 !== c2) e.push(N);
      if (c0 !== c3) e.push(W);
      if (e.length === 2) link(e[0], e[1]);
      else if (e.length === 4) {
        // saddle: decide by the centre value
        const mid = (G.z[j * nx + i] + G.z[j * nx + i + 1] + G.z[(j + 1) * nx + i + 1] + G.z[(j + 1) * nx + i]) / 4 > z;
        if (mid === c0) link(S, E), link(N, W);
        else link(S, W), link(E, N);
      }
    }
  const loops: P3[][] = [];
  const seen = new Set<number>();
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const loop: number[] = [start];
    seen.add(start);
    let prev = -1, cur = start;
    for (;;) {
      const nb = (adj.get(cur) ?? []).find((k) => k !== prev && !seen.has(k));
      if (nb === undefined) break;
      seen.add(nb);
      loop.push(nb);
      prev = cur;
      cur = nb;
    }
    const closed = (adj.get(cur) ?? []).includes(start) && loop.length > 2;
    const P = loop.map(point);
    if (closed) P.push(P[0]);
    if (P.length > 1) loops.push(P);
  }
  return loops;
}

const area = (l: P3[]) => {
  let a = 0;
  for (let i = 0; i + 1 < l.length; i++) a += l[i][0] * l[i + 1][1] - l[i + 1][0] * l[i][1];
  return Math.abs(a) / 2;
};

function levels(top: number, bottom: number, step: number, includeTop: boolean): number[] {
  const out: number[] = [];
  const n = Math.max(1, Math.ceil((top - bottom) / Math.max(step, 1e-3) - 1e-9));
  for (let k = includeTop ? 0 : 1; k <= n; k++) out.push(top - ((top - bottom) * k) / n);
  return out;
}

/** Waterline (all loops) or contour (outermost loop only) finishing. */
export function waterline(c: OpContext, op: MillOp, outerOnly = false): Move[] {
  const cl = clFunction(c, op.allowance);
  const R = c.cutter.d / 2;
  const g = Math.max(0.1, Math.min(R / 3, op.stepover || R / 3, 0.5));
  const G = clGrid(c, cl, g, R + 2 * g, (f) => c.tick?.(f * 0.5));
  const path = new Path(c.safeZ);
  const top = c.ix.max[2] + op.allowance;
  const zs = levels(top, c.floorZ, op.stepdown, false).filter((z) => z < top - 1e-6);
  zs.forEach((z, n) => {
    let loops = waterlineLoops(G, cl, z).filter((l) => l.length > 2);
    if (outerOnly && loops.length) loops = [loops.reduce((a, b) => (area(b) > area(a) ? b : a))];
    for (const l of loops) path.poly(refineLoop(l, cl, z, g), CHORD_TOL / 2);
    path.retract();
    c.tick?.(0.5 + (0.5 * (n + 1)) / zs.length);
  });
  return path.moves;
}

/** Roughing: Z levels of zigzag clearing, leaving `allowance` on the model. */
export function rough(c: OpContext, op: MillOp): Move[] {
  const cl = clFunction(c, op.allowance);
  const R = c.cutter.d / 2;
  const so = Math.max(0.05, op.stepover);
  const ds = Math.max(0.1, Math.min(R / 2, so) / 2);
  // tool centres up to one radius outside the stock so its side walls are cleared too
  const xs = range(c.stock.min[0] - R, c.stock.max[0] + R, ds);
  const ys = range(c.stock.min[1] - R, c.stock.max[1] + R, so);
  const H = ys.map((y, j) => {
    c.tick?.((0.6 * (j + 1)) / ys.length);
    return xs.map((x) => cl(x, y));
  });
  const path = new Path(c.safeZ);
  const zs = levels(c.stock.max[2], c.floorZ, op.stepdown, false);
  zs.forEach((z, n) => {
    ys.forEach((y, j) => {
      const order = j % 2 ? xs.map((_, i) => xs.length - 1 - i) : xs.map((_, i) => i);
      let run: P3[] = [];
      const flush = () => {
        if (run.length > 1) path.poly(run);
        else if (run.length) path.retract();
        run = [];
      };
      for (const i of order) {
        if (H[j][i] <= z + 1e-9) run.push([xs[i], y, z]);
        else flush();
      }
      flush();
    });
    path.retract();
    c.tick?.(0.6 + (0.4 * (n + 1)) / zs.length);
  });
  return path.moves;
}

export function generateOp(c: OpContext, op: MillOp): Move[] {
  if (op.kind === "rough") return rough(c, op);
  if (op.kind === "parallel") return parallelFinish(c, op);
  return waterline(c, op, op.kind === "contour");
}
