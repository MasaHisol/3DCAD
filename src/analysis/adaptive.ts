// Adaptive finite element analysis of plates (plane stress), with steady heat
// conduction and thermal stress.
//
// The voxel solver (fea.ts) uses one element size everywhere. For plates
// (extruded, constant thickness) the stress field is two-dimensional, so the
// part is analysed on its mid-plane with 6-node quadratic triangles and the
// mesh is refined where the error is large:
//   1. solve (sparse direct Cholesky, sparseChol.ts),
//   2. estimate the error per element with the Zienkiewicz–Zhu recovery
//      (nodal averaged stress σ* vs. element stress σh, energy norm),
//   3. mark the elements that carry the largest part of the error (Dörfler),
//   4. refine them by longest-edge bisection (Rivara, conforming) + Delaunay flips,
// until the relative error reaches the target or the limits are hit.
// Boundary midpoints follow the true curve when the domain gives a projection,
// so curved holes are captured exactly (isoparametric edges).

import { ShapeUtils, Vector2 } from "three";
import { cholesky, cholSolve, type SymCsr } from "./sparseChol";

export type P2 = [number, number];

export interface Domain2D {
  /** Outer boundary first, then the holes (any orientation). */
  loops: P2[][];
  /** Tag per loop segment (segment i runs from point i to i + 1). */
  tags?: (string | null)[][];
  /** Exact boundary: move a new point of segment `seg` of `loop` onto the curve. */
  project?: (loop: number, seg: number, p: P2) => P2;
}

export interface Bc2D {
  /** Fixed displacement components on the tagged edges. */
  supports: { tag: string; ux: boolean; uy: boolean }[];
  /** Loads on tagged edges: total force (N) spread by length, or pressure (MPa) against the outward normal. */
  loads: { tag: string; force?: P2; pressure?: number }[];
  /** Steady heat conduction, then thermal strain (thermal stress). */
  thermal?: {
    /** W/(m·K) and 1/K, as THERMAL_MATERIALS. */
    k: number;
    alpha: number;
    Tref: number;
    temperature: { tag: string; T: number }[];
    /** Total heat input (W) on the tagged edges. */
    flux: { tag: string; Q: number }[];
    /** Film coefficient W/(m²·K), ambient °C. */
    convection: { tag: string; hc: number; Tamb: number }[];
  };
}

export interface AdaptiveOptions {
  E: number;
  nu: number;
  thickness: number;
  /** Target relative error in the energy norm (%). */
  targetError?: number;
  maxIterations?: number;
  maxElements?: number;
  /** Fraction of the estimated error the marked elements carry (Dörfler, 0..1). */
  theta?: number;
  /** Initial element size (default: 1/12 of the larger side). */
  h0?: number;
}

export interface AdaptiveStep {
  elements: number;
  dofs: number;
  /** Estimated relative error (energy norm, %). */
  errorPct: number;
  maxVm: number;
  maxS1: number;
  maxDisp: number;
  ms: number;
}

export interface AdaptiveResult {
  steps: AdaptiveStep[];
  converged: boolean;
  /** Final mesh: vertex coordinates (x, y), corner triangles. */
  xy: Float64Array;
  tris: Int32Array;
  /** Per vertex: recovered von Mises / max principal stress, displacement (ux, uy), temperature. */
  vm: Float32Array;
  s1: Float32Array;
  disp: Float32Array;
  T?: Float32Array;
  /** Per triangle: relative error indicator (η_e / max η). */
  eta: Float32Array;
  maxVm: number;
  maxS1: number;
  /** Location of the max principal stress. */
  peak: P2;
  thickness: number;
}

// ------------------------------------------------------------- mesh ---

interface BEdge {
  loop: number;
  seg: number;
  tag: string | null;
}

const key = (a: number, b: number) => (a < b ? a * 67108864 + b : b * 67108864 + a);

class TriMesh {
  x: number[] = [];
  t: number[] = []; // 3 per triangle, CCW
  edges = new Map<number, number[]>();
  bnd = new Map<number, BEdge>();
  constructor(private project?: Domain2D["project"]) {}

  get nt() {
    return this.t.length / 3;
  }
  addPoint(p: P2) {
    this.x.push(p[0], p[1]);
    return this.x.length / 2 - 1;
  }
  private link(i: number) {
    for (let k = 0; k < 3; k++) {
      const kk = key(this.t[i * 3 + k], this.t[i * 3 + ((k + 1) % 3)]);
      const l = this.edges.get(kk);
      if (l) l.push(i);
      else this.edges.set(kk, [i]);
    }
  }
  private unlink(i: number) {
    for (let k = 0; k < 3; k++) {
      const kk = key(this.t[i * 3 + k], this.t[i * 3 + ((k + 1) % 3)]);
      const l = this.edges.get(kk)!;
      l.splice(l.indexOf(i), 1);
      if (!l.length) this.edges.delete(kk);
    }
  }
  addTri(a: number, b: number, c: number) {
    this.t.push(a, b, c);
    this.link(this.nt - 1);
    return this.nt - 1;
  }
  private setTri(i: number, a: number, b: number, c: number) {
    this.unlink(i);
    this.t[i * 3] = a;
    this.t[i * 3 + 1] = b;
    this.t[i * 3 + 2] = c;
    this.link(i);
  }
  len2(a: number, b: number) {
    const dx = this.x[a * 2] - this.x[b * 2], dy = this.x[a * 2 + 1] - this.x[b * 2 + 1];
    return dx * dx + dy * dy;
  }
  /** Local index k of the longest edge (t[k], t[k+1]); ties broken by the edge key so neighbours agree. */
  longest(i: number) {
    let best = 0, bl = -1, bk = -1;
    for (let k = 0; k < 3; k++) {
      const a = this.t[i * 3 + k], b = this.t[i * 3 + ((k + 1) % 3)];
      const l = this.len2(a, b), kk = key(a, b);
      if (l > bl * (1 + 1e-12) || (Math.abs(l - bl) <= bl * 1e-12 && kk > bk)) (best = k), (bl = l), (bk = kk);
    }
    return best;
  }
  private other(i: number, a: number, b: number) {
    const l = this.edges.get(key(a, b));
    return l ? (l[0] === i ? (l[1] ?? -1) : l[0]) : -1;
  }
  private midpoint(a: number, b: number): number {
    const m: P2 = [(this.x[a * 2] + this.x[b * 2]) / 2, (this.x[a * 2 + 1] + this.x[b * 2 + 1]) / 2];
    const be = this.bnd.get(key(a, b));
    const p = be && this.project ? this.project(be.loop, be.seg, m) : m;
    const id = this.addPoint(p);
    if (be) {
      this.bnd.delete(key(a, b));
      this.bnd.set(key(a, id), be);
      this.bnd.set(key(id, b), be);
    }
    return id;
  }
  /** Split triangle i on its local edge k at vertex m. */
  private split(i: number, k: number, m: number) {
    const a = this.t[i * 3 + k], b = this.t[i * 3 + ((k + 1) % 3)], c = this.t[i * 3 + ((k + 2) % 3)];
    this.setTri(i, a, m, c);
    this.addTri(m, b, c);
  }
  /** Conforming longest-edge bisection of triangle i (refines the neighbours first where needed). */
  bisect(i: number, depth = 0) {
    for (let guard = 0; guard < 64; guard++) {
      const k = this.longest(i);
      const a = this.t[i * 3 + k], b = this.t[i * 3 + ((k + 1) % 3)];
      const n = this.other(i, a, b);
      if (n >= 0) {
        const kn = this.longest(n);
        const na = this.t[n * 3 + kn], nb = this.t[n * 3 + ((kn + 1) % 3)];
        if (key(na, nb) !== key(a, b)) {
          if (depth < 200) this.bisect(n, depth + 1);
          continue; // the neighbour changed: look again
        }
        const m = this.midpoint(a, b);
        this.split(n, kn, m);
        this.split(i, k, m);
      } else this.split(i, k, this.midpoint(a, b));
      return;
    }
  }
  private angle(o: number, p: number, q: number) {
    const ax = this.x[p * 2] - this.x[o * 2], ay = this.x[p * 2 + 1] - this.x[o * 2 + 1];
    const bx = this.x[q * 2] - this.x[o * 2], by = this.x[q * 2 + 1] - this.x[o * 2 + 1];
    return Math.atan2(Math.abs(ax * by - ay * bx), ax * bx + ay * by);
  }
  /** Lawson flips towards the (constrained) Delaunay triangulation. */
  flips(maxPasses = 6) {
    for (let pass = 0; pass < maxPasses; pass++) {
      let flipped = 0;
      for (const [kk, l] of [...this.edges]) {
        if (l.length !== 2 || this.bnd.has(kk)) continue;
        const [t1, t2] = l;
        // t1 = (a, b, c) with a -> b, t2 = (b, a, d)
        let k1 = -1;
        for (let k = 0; k < 3; k++) if (key(this.t[t1 * 3 + k], this.t[t1 * 3 + ((k + 1) % 3)]) === kk) k1 = k;
        if (k1 < 0) continue;
        const a = this.t[t1 * 3 + k1], b = this.t[t1 * 3 + ((k1 + 1) % 3)], c = this.t[t1 * 3 + ((k1 + 2) % 3)];
        let d = -1;
        for (let k = 0; k < 3; k++) {
          const v = this.t[t2 * 3 + k];
          if (v !== a && v !== b) d = v;
        }
        if (d < 0) continue;
        if (this.angle(c, a, b) + this.angle(d, a, b) <= Math.PI + 1e-9) continue;
        // new triangles (a, d, c), (d, b, c) must stay positive (convex quad)
        if (this.area(a, d, c) <= 0 || this.area(d, b, c) <= 0) continue;
        this.setTri(t1, a, d, c);
        this.setTri(t2, d, b, c);
        flipped++;
      }
      if (!flipped) break;
    }
  }
  area(a: number, b: number, c: number) {
    const x = this.x;
    return ((x[b * 2] - x[a * 2]) * (x[c * 2 + 1] - x[a * 2 + 1]) - (x[c * 2] - x[a * 2]) * (x[b * 2 + 1] - x[a * 2 + 1])) / 2;
  }
}

/** Initial triangulation of the domain (ear clipping), refined to size h0, Delaunay flips. */
function initialMesh(dom: Domain2D, h0: number): TriMesh {
  const M = new TriMesh(dom.project);
  const loopStart: number[] = [];
  for (const loop of dom.loops) {
    loopStart.push(M.x.length / 2);
    for (const p of loop) M.addPoint(p);
  }
  dom.loops.forEach((loop, li) => {
    for (let s = 0; s < loop.length; s++) M.bnd.set(key(loopStart[li] + s, loopStart[li] + ((s + 1) % loop.length)), { loop: li, seg: s, tag: dom.tags?.[li]?.[s] ?? null });
  });
  const v2 = (l: P2[]) => l.map((p) => new Vector2(p[0], p[1]));
  const faces = ShapeUtils.triangulateShape(v2(dom.loops[0]), dom.loops.slice(1).map(v2));
  for (const [a, b, c] of faces) {
    if (M.area(a, b, c) > 0) M.addTri(a, b, c);
    else if (M.area(a, c, b) > 0) M.addTri(a, c, b);
  }
  if (!M.nt) throw new Error("断面を三角形分割できませんでした");
  M.flips();
  const h2 = h0 * h0;
  for (let pass = 0; pass < 40; pass++) {
    let any = false;
    for (let i = 0; i < M.nt; i++) {
      const k = M.longest(i);
      if (M.len2(M.t[i * 3 + k], M.t[i * 3 + ((k + 1) % 3)]) > h2) (M.bisect(i), (any = true));
    }
    M.flips();
    if (!any) break;
  }
  return M;
}

// ------------------------------------------------------------ T6 FE ---

// 6-point Gauss rule on the triangle (degree 4): [ξ, η, w] (weights sum to 1/2)
const G6: [number, number, number][] = (() => {
  const a = 0.445948490915965, b = 0.091576213509771, wa = 0.223381589678011 / 2, wb = 0.109951743655322 / 2;
  return [[a, a, wa], [1 - 2 * a, a, wa], [a, 1 - 2 * a, wa], [b, b, wb], [1 - 2 * b, b, wb], [b, 1 - 2 * b, wb]];
})();
/** Natural coordinates of the 6 nodes (corners 0-2, mids 01, 12, 20). */
const NODE_XI: P2[] = [[0, 0], [1, 0], [0, 1], [0.5, 0], [0.5, 0.5], [0, 0.5]];

function shape(xi: number, eta: number) {
  const l1 = 1 - xi - eta, l2 = xi, l3 = eta;
  const N = [l1 * (2 * l1 - 1), l2 * (2 * l2 - 1), l3 * (2 * l3 - 1), 4 * l1 * l2, 4 * l2 * l3, 4 * l3 * l1];
  const dxi = [-(4 * l1 - 1), 4 * l2 - 1, 0, 4 * (l1 - l2), 4 * l3, -4 * l3];
  const deta = [-(4 * l1 - 1), 0, 4 * l3 - 1, -4 * l2, 4 * l2, 4 * (l1 - l3)];
  return { N, dxi, deta };
}

/** Shape functions and x/y derivatives at (ξ, η) for element nodes (6 × [x, y]). */
function geom(X: number[], xi: number, eta: number) {
  const { N, dxi, deta } = shape(xi, eta);
  let j11 = 0, j12 = 0, j21 = 0, j22 = 0;
  for (let i = 0; i < 6; i++) {
    j11 += dxi[i] * X[i * 2];
    j12 += dxi[i] * X[i * 2 + 1];
    j21 += deta[i] * X[i * 2];
    j22 += deta[i] * X[i * 2 + 1];
  }
  const det = j11 * j22 - j12 * j21;
  const dx = new Array<number>(6), dy = new Array<number>(6);
  for (let i = 0; i < 6; i++) {
    dx[i] = (j22 * dxi[i] - j12 * deta[i]) / det;
    dy[i] = (-j21 * dxi[i] + j11 * deta[i]) / det;
  }
  return { N, dx, dy, det };
}

interface Fe {
  nV: number;
  nN: number;
  /** 6 node ids per triangle. */
  en: Int32Array;
  xy: Float64Array;
  /** Edge (corner key) -> mid node id. */
  mid: Map<number, number>;
}

function buildFe(M: TriMesh, project?: Domain2D["project"]): Fe {
  const nV = M.x.length / 2, nt = M.nt;
  const mid = new Map<number, number>();
  const pts: number[] = M.x.slice();
  const en = new Int32Array(nt * 6);
  for (let i = 0; i < nt; i++)
    for (let k = 0; k < 3; k++) {
      const a = M.t[i * 3 + k], b = M.t[i * 3 + ((k + 1) % 3)];
      en[i * 6 + k] = a;
      const kk = key(a, b);
      let m = mid.get(kk);
      if (m === undefined) {
        let p: P2 = [(pts[a * 2] + pts[b * 2]) / 2, (pts[a * 2 + 1] + pts[b * 2 + 1]) / 2];
        const be = M.bnd.get(kk);
        if (be && project) p = project(be.loop, be.seg, p);
        m = pts.length / 2;
        pts.push(p[0], p[1]);
        mid.set(kk, m);
      }
      en[i * 6 + 3 + k] = m;
    }
  return { nV, nN: pts.length / 2, en, xy: Float64Array.from(pts), mid };
}

/** Assembled symmetric matrix over `ndof` unknowns from element dof lists (m per element). */
function assemble(ndof: number, edofs: Int32Array, m: number, ne: number, emat: (e: number) => Float64Array) {
  // pattern: dof -> touching elements -> dofs
  const cnt = new Int32Array(ndof + 1);
  for (let e = 0; e < ne; e++) for (let a = 0; a < m; a++) cnt[edofs[e * m + a] + 1]++;
  for (let i = 0; i < ndof; i++) cnt[i + 1] += cnt[i];
  const list = new Int32Array(cnt[ndof]);
  const fill = cnt.slice(0, ndof);
  for (let e = 0; e < ne; e++) for (let a = 0; a < m; a++) list[fill[edofs[e * m + a]]++] = e;
  const ptr = new Int32Array(ndof + 1);
  const mark = new Int32Array(ndof).fill(-1);
  const rows: Int32Array[] = new Array(ndof);
  const tmp: number[] = [];
  for (let d = 0; d < ndof; d++) {
    tmp.length = 0;
    for (let p = cnt[d]; p < cnt[d + 1]; p++) {
      const e = list[p];
      for (let b = 0; b < m; b++) {
        const c = edofs[e * m + b];
        if (mark[c] !== d) (mark[c] = d), tmp.push(c);
      }
    }
    rows[d] = Int32Array.from(tmp).sort();
    ptr[d + 1] = ptr[d] + tmp.length;
  }
  const idx = new Int32Array(ptr[ndof]);
  for (let d = 0; d < ndof; d++) idx.set(rows[d], ptr[d]);
  const val = new Float64Array(ptr[ndof]);
  const find = (r: number, c: number) => {
    let lo = ptr[r], hi = ptr[r + 1] - 1;
    while (lo < hi) {
      const md = (lo + hi) >> 1;
      if (idx[md] < c) lo = md + 1;
      else hi = md;
    }
    return lo;
  };
  for (let e = 0; e < ne; e++) {
    const K = emat(e);
    for (let a = 0; a < m; a++) {
      const r = edofs[e * m + a];
      for (let b = 0; b < m; b++) {
        const v = K[a * m + b];
        if (v) val[find(r, edofs[e * m + b])] += v;
      }
    }
  }
  return { n: ndof, ptr, idx, val, find };
}

/** Solve A x = f with x[i] = fixedVal[i] where fixed[i]; returns the full vector. */
function solveConstrained(A: SymCsr, f: Float64Array, fixed: Uint8Array, fixedVal: Float64Array) {
  const n = A.n;
  const map = new Int32Array(n).fill(-1);
  let nf = 0;
  for (let i = 0; i < n; i++) if (!fixed[i]) map[i] = nf++;
  const ptr = new Int32Array(nf + 1);
  const b = new Float64Array(nf);
  for (let i = 0; i < n; i++) {
    if (map[i] < 0) continue;
    let c = 0, s = f[i];
    for (let p = A.ptr[i]; p < A.ptr[i + 1]; p++) {
      const j = A.idx[p];
      if (map[j] >= 0) c++;
      else s -= A.val[p] * fixedVal[j];
    }
    ptr[map[i] + 1] = c;
    b[map[i]] = s;
  }
  for (let i = 0; i < nf; i++) ptr[i + 1] += ptr[i];
  const idx = new Int32Array(ptr[nf]), val = new Float64Array(ptr[nf]);
  for (let i = 0; i < n; i++) {
    if (map[i] < 0) continue;
    let q = ptr[map[i]];
    for (let p = A.ptr[i]; p < A.ptr[i + 1]; p++) if (map[A.idx[p]] >= 0) (idx[q] = map[A.idx[p]]), (val[q++] = A.val[p]);
  }
  const fac = cholesky({ n: nf, ptr, idx, val });
  const xs = cholSolve(fac, b);
  const x = Float64Array.from(fixedVal);
  for (let i = 0; i < n; i++) if (map[i] >= 0) x[i] = xs[map[i]];
  return { x, dropped: fac.dropped };
}

/** Boundary edges of the FE mesh with their tag: [a, mid, b] node ids, outward normal, length. */
function boundaryEdges(M: TriMesh, fe: Fe) {
  const out: { a: number; m: number; b: number; tag: string | null }[] = [];
  for (let i = 0; i < M.nt; i++)
    for (let k = 0; k < 3; k++) {
      const a = M.t[i * 3 + k], b = M.t[i * 3 + ((k + 1) % 3)];
      const be = M.bnd.get(key(a, b));
      if (be) out.push({ a, m: fe.mid.get(key(a, b))!, b, tag: be.tag });
    }
  return out;
}

/** 3-node (quadratic) edge integration: ∫ N_i g ds with a callback per point; returns per node weights. */
const EDGE_G: [number, number][] = [[-Math.sqrt(3 / 5), 5 / 9], [0, 8 / 9], [Math.sqrt(3 / 5), 5 / 9]];
function edgePoints(xy: Float64Array, a: number, m: number, b: number) {
  return EDGE_G.map(([s, w]) => {
    const N = [(s * (s - 1)) / 2, 1 - s * s, (s * (s + 1)) / 2];
    const dN = [s - 0.5, -2 * s, s + 0.5];
    const ids = [a, m, b];
    let tx = 0, ty = 0;
    for (let i = 0; i < 3; i++) (tx += dN[i] * xy[ids[i] * 2]), (ty += dN[i] * xy[ids[i] * 2 + 1]);
    const J = Math.hypot(tx, ty);
    // CCW boundary traversal (a -> b inside a CCW triangle): outward normal = (ty, -tx)
    return { N, ids, w: w * J, n: [ty / J, -tx / J] as P2 };
  });
}

// ------------------------------------------------------ one analysis ---

function analyse(M: TriMesh, dom: Domain2D, bc: Bc2D, o: AdaptiveOptions) {
  const fe = buildFe(M, dom.project);
  const ne = M.nt, nN = fe.nN, t = o.thickness;
  const E = o.E, nu = o.nu;
  const c0 = E / (1 - nu * nu);
  const D = [c0, c0 * nu, 0, c0 * nu, c0, 0, 0, 0, (c0 * (1 - nu)) / 2];
  const elX = (e: number) => {
    const X = new Array<number>(12);
    for (let i = 0; i < 6; i++) (X[i * 2] = fe.xy[fe.en[e * 6 + i] * 2]), (X[i * 2 + 1] = fe.xy[fe.en[e * 6 + i] * 2 + 1]);
    return X;
  };
  const bed = boundaryEdges(M, fe);

  // ---- steady conduction (mm, W): k/1000 W/(mm·K), h/1e6 W/(mm²·K)
  let T: Float64Array | undefined;
  const th = bc.thermal;
  if (th) {
    const kc = th.k / 1000;
    const edT = new Int32Array(ne * 6);
    edT.set(fe.en);
    const conv = new Map<string, { hc: number; Tamb: number }>(th.convection.map((c) => [c.tag, { hc: c.hc / 1e6, Tamb: c.Tamb }]));
    const Kt = assemble(nN, edT, 6, ne, (e) => {
      const X = elX(e), K = new Float64Array(36);
      for (const [xi, eta, w] of G6) {
        const g = geom(X, xi, eta), s = w * g.det * t * kc;
        for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) K[a * 6 + b] += s * (g.dx[a] * g.dx[b] + g.dy[a] * g.dy[b]);
      }
      return K;
    });
    const f = new Float64Array(nN);
    const lenOf = (tag: string) => bed.filter((b) => b.tag === tag).reduce((s, b) => s + edgePoints(fe.xy, b.a, b.m, b.b).reduce((q, p) => q + p.w, 0), 0);
    for (const fl of th.flux) {
      const L = lenOf(fl.tag);
      if (!L) continue;
      const q = fl.Q / (L * t);
      for (const b of bed) if (b.tag === fl.tag) for (const p of edgePoints(fe.xy, b.a, b.m, b.b)) for (let i = 0; i < 3; i++) f[p.ids[i]] += p.N[i] * q * p.w * t;
    }
    for (const b of bed) {
      const c = b.tag ? conv.get(b.tag) : undefined;
      if (!c) continue;
      for (const p of edgePoints(fe.xy, b.a, b.m, b.b))
        for (let i = 0; i < 3; i++) {
          f[p.ids[i]] += p.N[i] * c.hc * c.Tamb * p.w * t;
          for (let j = 0; j < 3; j++) Kt.val[Kt.find(p.ids[i], p.ids[j])] += p.N[i] * p.N[j] * c.hc * p.w * t;
        }
    }
    const fixT = new Uint8Array(nN), valT = new Float64Array(nN);
    for (const tb of th.temperature) for (const b of bed) if (b.tag === tb.tag) for (const n of [b.a, b.m, b.b]) (fixT[n] = 1), (valT[n] = tb.T);
    if (!th.temperature.length && !th.convection.length) throw new Error("温度固定または対流の辺が必要です");
    T = solveConstrained(Kt, f, fixT, valT).x;
  }

  // ---- elasticity
  const ed = new Int32Array(ne * 12);
  for (let e = 0; e < ne; e++) for (let i = 0; i < 6; i++) (ed[e * 12 + i * 2] = fe.en[e * 6 + i] * 2), (ed[e * 12 + i * 2 + 1] = fe.en[e * 6 + i] * 2 + 1);
  const F = new Float64Array(nN * 2);
  const Bmat = (g: ReturnType<typeof geom>) => {
    // rows εx, εy, γxy; 12 columns
    const B = new Float64Array(36);
    for (let i = 0; i < 6; i++) {
      B[i * 2] = g.dx[i];
      B[12 + i * 2 + 1] = g.dy[i];
      B[24 + i * 2] = g.dy[i];
      B[24 + i * 2 + 1] = g.dx[i];
    }
    return B;
  };
  const DB = (B: Float64Array) => {
    const out = new Float64Array(36);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 12; c++) out[r * 12 + c] = D[r * 3] * B[c] + D[r * 3 + 1] * B[12 + c] + D[r * 3 + 2] * B[24 + c];
    return out;
  };
  const K = assemble(nN * 2, ed, 12, ne, (e) => {
    const X = elX(e), Ke = new Float64Array(144);
    for (const [xi, eta, w] of G6) {
      const g = geom(X, xi, eta);
      const B = Bmat(g), db = DB(B), s = w * g.det * t;
      for (let a = 0; a < 12; a++) for (let b = 0; b < 12; b++) Ke[a * 12 + b] += s * (B[a] * db[b] + B[12 + a] * db[12 + b] + B[24 + a] * db[24 + b]);
      if (T && th) {
        // thermal strain load ∫ Bᵀ D ε0, ε0 = α ΔT (1, 1, 0)
        let dT = 0;
        for (let i = 0; i < 6; i++) dT += g.N[i] * T[fe.en[e * 6 + i]];
        const e0 = th.alpha * (dT - th.Tref);
        const s0 = [(D[0] + D[1]) * e0, (D[3] + D[4]) * e0, 0];
        for (let a = 0; a < 12; a++) F[ed[e * 12 + a]] += s * (B[a] * s0[0] + B[12 + a] * s0[1]);
      }
    }
    return Ke;
  });
  for (const ld of bc.loads) {
    const edges = bed.filter((b) => b.tag === ld.tag);
    const pts = edges.map((b) => edgePoints(fe.xy, b.a, b.m, b.b));
    const L = pts.reduce((s, ps) => s + ps.reduce((q, p) => q + p.w, 0), 0);
    if (!L) continue;
    for (const ps of pts)
      for (const p of ps) {
        const tr: P2 = ld.force ? [ld.force[0] / L, ld.force[1] / L] : [-(ld.pressure ?? 0) * p.n[0] * t, -(ld.pressure ?? 0) * p.n[1] * t];
        for (let i = 0; i < 3; i++) (F[p.ids[i] * 2] += p.N[i] * tr[0] * p.w), (F[p.ids[i] * 2 + 1] += p.N[i] * tr[1] * p.w);
      }
  }
  const fixed = new Uint8Array(nN * 2);
  for (const s of bc.supports)
    for (const b of bed)
      if (b.tag === s.tag)
        for (const n of [b.a, b.m, b.b]) {
          if (s.ux) fixed[n * 2] = 1;
          if (s.uy) fixed[n * 2 + 1] = 1;
        }
  const sol = solveConstrained(K, F, fixed, new Float64Array(nN * 2));
  if (sol.dropped) throw new Error("拘束が不足しています (部品が動ける向きがあります)。固定する辺を増やしてください");
  const u = sol.x;

  // ---- stresses: element values at the nodes -> averaged (σ*), ZZ error per element
  const sig = (e: number, X: number[], xi: number, eta: number, out: number[]) => {
    const g = geom(X, xi, eta);
    const B = Bmat(g);
    let ex = 0, ey = 0, gxy = 0;
    for (let a = 0; a < 12; a++) {
      const v = u[ed[e * 12 + a]];
      ex += B[a] * v;
      ey += B[12 + a] * v;
      gxy += B[24 + a] * v;
    }
    if (T && th) {
      let dT = 0;
      for (let i = 0; i < 6; i++) dT += g.N[i] * T[fe.en[e * 6 + i]];
      const e0 = th.alpha * (dT - th.Tref);
      ex -= e0;
      ey -= e0;
    }
    out[0] = D[0] * ex + D[1] * ey;
    out[1] = D[3] * ex + D[4] * ey;
    out[2] = D[8] * gxy;
    return g;
  };
  const acc = new Float64Array(nN * 3), wsum = new Float64Array(nN);
  const s = [0, 0, 0];
  for (let e = 0; e < ne; e++) {
    const X = elX(e);
    const A = Math.abs(M.area(M.t[e * 3], M.t[e * 3 + 1], M.t[e * 3 + 2]));
    for (let i = 0; i < 6; i++) {
      sig(e, X, NODE_XI[i][0], NODE_XI[i][1], s);
      const n = fe.en[e * 6 + i];
      for (let k = 0; k < 3; k++) acc[n * 3 + k] += s[k] * A;
      wsum[n] += A;
    }
  }
  for (let n = 0; n < nN; n++) if (wsum[n]) for (let k = 0; k < 3; k++) acc[n * 3 + k] /= wsum[n];
  const comp = [1 / E, -nu / E, 0, -nu / E, 1 / E, 0, 0, 0, (2 * (1 + nu)) / E];
  const eta2 = new Float64Array(ne);
  let U = 0, err = 0;
  for (let e = 0; e < ne; e++) {
    const X = elX(e);
    for (const [xi, et, w] of G6) {
      const g = sig(e, X, xi, et, s);
      const d = [0, 0, 0];
      for (let i = 0; i < 6; i++) {
        const n = fe.en[e * 6 + i];
        for (let k = 0; k < 3; k++) d[k] += g.N[i] * acc[n * 3 + k];
      }
      for (let k = 0; k < 3; k++) d[k] -= s[k];
      const q = (v: number[]) => v[0] * (comp[0] * v[0] + comp[1] * v[1]) + v[1] * (comp[3] * v[0] + comp[4] * v[1]) + v[2] * comp[8] * v[2];
      const sw = w * g.det * t;
      eta2[e] += q(d) * sw;
      U += q(s) * sw;
    }
    err += eta2[e];
  }
  const errorPct = 100 * Math.sqrt(err / (U + err || 1));
  return { fe, u, T, acc, eta2, errorPct };
}

const vmOf = (sx: number, sy: number, txy: number) => Math.sqrt(sx * sx - sx * sy + sy * sy + 3 * txy * txy);
const s1Of = (sx: number, sy: number, txy: number) => (sx + sy) / 2 + Math.hypot((sx - sy) / 2, txy);

/** Adaptive plane-stress (and thermal stress) analysis; `progress` gets every finished step. */
export function solveAdaptive(dom: Domain2D, bc: Bc2D, o: AdaptiveOptions, progress?: (s: AdaptiveStep) => void): AdaptiveResult {
  const target = o.targetError ?? 2, maxIt = o.maxIterations ?? 12, maxEl = o.maxElements ?? 40000, theta = o.theta ?? 0.4;
  let lo: P2 = [Infinity, Infinity], hi: P2 = [-Infinity, -Infinity];
  for (const l of dom.loops) for (const p of l) (lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1])]), (hi = [Math.max(hi[0], p[0]), Math.max(hi[1], p[1])]);
  const M = initialMesh(dom, o.h0 ?? Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 12);
  const steps: AdaptiveStep[] = [];
  let last: ReturnType<typeof analyse>;
  let converged = false;
  for (let it = 0; ; it++) {
    const t0 = performance.now();
    last = analyse(M, dom, bc, o);
    const { fe, u, acc, errorPct } = last;
    let maxVm = 0, maxS1 = -Infinity, maxDisp = 0;
    for (let n = 0; n < fe.nN; n++) {
      maxVm = Math.max(maxVm, vmOf(acc[n * 3], acc[n * 3 + 1], acc[n * 3 + 2]));
      maxS1 = Math.max(maxS1, s1Of(acc[n * 3], acc[n * 3 + 1], acc[n * 3 + 2]));
      maxDisp = Math.max(maxDisp, Math.hypot(u[n * 2], u[n * 2 + 1]));
    }
    const step = { elements: M.nt, dofs: fe.nN * 2, errorPct, maxVm, maxS1, maxDisp, ms: 0 };
    if (errorPct <= target) converged = true;
    if (converged || it + 1 >= maxIt || M.nt >= maxEl) {
      step.ms = performance.now() - t0;
      steps.push(step);
      progress?.(step);
      break;
    }
    // Dörfler marking: the largest indicators that carry `theta` of the total error
    const order = Array.from(last.eta2.keys()).sort((a, b) => last.eta2[b] - last.eta2[a]);
    const total = last.eta2.reduce((a, b) => a + b, 0);
    const marked: number[] = [];
    let sum = 0;
    for (const e of order) {
      if (sum >= theta * total || marked.length + M.nt >= maxEl) break;
      marked.push(e);
      sum += last.eta2[e];
    }
    // bisect each marked triangle (ids stay valid: a split keeps one half under the old id)
    for (const e of marked) M.bisect(e);
    M.flips(2);
    step.ms = performance.now() - t0;
    steps.push(step);
    progress?.(step);
  }
  const { fe, u, T, acc, eta2 } = last!;
  const nV = fe.nV;
  const vm = new Float32Array(nV), s1 = new Float32Array(nV), disp = new Float32Array(nV * 2);
  let maxVm = 0, maxS1 = -Infinity, peak: P2 = [0, 0];
  for (let n = 0; n < fe.nN; n++) {
    const v = vmOf(acc[n * 3], acc[n * 3 + 1], acc[n * 3 + 2]), p = s1Of(acc[n * 3], acc[n * 3 + 1], acc[n * 3 + 2]);
    maxVm = Math.max(maxVm, v);
    if (p > maxS1) (maxS1 = p), (peak = [fe.xy[n * 2], fe.xy[n * 2 + 1]]);
    if (n < nV) {
      vm[n] = v;
      s1[n] = p;
      disp[n * 2] = u[n * 2];
      disp[n * 2 + 1] = u[n * 2 + 1];
    }
  }
  let em = 0;
  for (const v of eta2) em = Math.max(em, v);
  const eta = Float32Array.from(eta2, (v) => Math.sqrt(v / (em || 1)));
  return {
    steps, converged, xy: Float64Array.from(M.x), tris: Int32Array.from(M.t), vm, s1, disp,
    T: T ? Float32Array.from(T.subarray(0, nV)) : undefined, eta, maxVm, maxS1, peak, thickness: o.thickness,
  };
}
