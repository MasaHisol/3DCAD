// Topology optimisation (Inventor 「形状ジェネレータ」/ Fusion "Generative"
// light): minimum compliance for a target volume fraction with the SIMP
// method on the voxel model.
//
//   E(x) = E · (xmin + (1 - xmin) x^p),  p = 3
//   sensitivity filter (Sigmund 1999), optimality-criteria update.
//
// Elements next to supports and loaded faces are kept solid (non-design
// space). The density field is turned into a smooth closed surface with
// surface nets for display / STL export.

import { assembleLoads, buildGrid, buildOperator, CORNERS, type FeaBoundary, type FeaMaterial, type FeaMesh, type FeaOptions } from "./fea";

export type Axis = "x" | "y" | "z";

export interface TopoOptions {
  /** Target fraction of the original volume (0.05 – 0.95). */
  volFrac: number;
  iterations?: number;
  penal?: number;
  /** Filter radius in elements. */
  filterR?: number;
  /** Sensitivity filter (Sigmund 1997, default) or density filter (Bruns & Tortorelli 2001). */
  filter?: "sensitivity" | "density";
  /** Optimality criteria (default) or the method of moving asymptotes (Svanberg 1987). */
  update?: "oc" | "mma";
  /** Mirror planes through the part centre (normal axis). */
  symmetry?: Axis[];
  /** Minimum member size (mm): widens the filter to about half of it. */
  minMember?: number;
  /** Extrusion constraint: constant cross-section along this axis. */
  extrusion?: Axis;
  /** Draw (casting / moulding) direction: no undercuts when pulling the tool along +axis. */
  draw?: Axis;
  /** Taubin smoothing passes on the result surface (default 4). */
  smooth?: number;
}

export interface TopoResult {
  h: number;
  origin: [number, number, number];
  dims: [number, number, number];
  used: Uint8Array;
  /** Element densities on the full grid (nx·ny·nz), 0 outside the part. */
  density: Float32Array;
  /** Nodal densities (for smooth display / iso-surface). */
  nodal: Float32Array;
  /** Compliance history (N·mm). */
  history: number[];
  /** Volume fraction per iteration. */
  volumeHistory: number[];
  volumeFraction: number;
  /** Optimised compliance / compliance of the full design. */
  stiffnessRatio: number;
  elements: number;
  iterations: number;
  converged: boolean;
  /** Iso-surface of the optimised shape (world mm). */
  surface: { positions: Float32Array; indices: Uint32Array };
}

const AX: Record<Axis, number> = { x: 0, y: 1, z: 2 };

export function solveTopology(mesh: FeaMesh, bc: FeaBoundary, mat: FeaMaterial, opt: FeaOptions, topt: TopoOptions, progress?: (it: number, change: number) => void): TopoResult {
  const G = buildGrid(mesh, opt);
  const { nx, ny, nz, ne, conn, elems } = G;
  const phi0 = Float64Array.from(G.phi as ArrayLike<number>);
  const { fixed, F } = assembleLoads(G, bc, mat, opt);
  // non-design space: next to supports and applied loads (self weight / thermal loads act everywhere)
  const Fapplied = bc.gravity || bc.thermal ? assembleLoads(G, { ...bc, gravity: undefined, thermal: undefined }, mat, opt).F : F;
  const p = topt.penal ?? 3, xmin = 1e-3;
  const vf = Math.min(0.95, Math.max(0.05, topt.volFrac));
  const maxIt = topt.iterations ?? 40;
  const densityFilter = topt.filter === "density";
  // passive (always solid): elements touching supports or loaded nodes
  const passive = new Uint8Array(ne);
  for (let e = 0; e < ne; e++)
    for (let n = 0; n < 8; n++) {
      const node = conn[e * 8 + n];
      if (fixed[node] || Fapplied[node * 3] || Fapplied[node * 3 + 1] || Fapplied[node * 3 + 2]) passive[e] = 1;
    }
  const x = new Float64Array(ne).fill(vf);
  for (let e = 0; e < ne; e++) if (passive[e]) x[e] = 1;
  // filter neighbourhoods on the grid
  const R = Math.max(topt.filterR ?? 1.5, topt.minMember ? topt.minMember / (2 * G.h) + 0.5 : 0);
  const rr = Math.ceil(R);
  const index = new Int32Array(nx * ny * nz).fill(-1);
  const ijk = (e: number): [number, number, number] => [elems[e * 3], elems[e * 3 + 1], elems[e * 3 + 2]];
  for (let e = 0; e < ne; e++) index[(elems[e * 3 + 2] * ny + elems[e * 3 + 1]) * nx + elems[e * 3]] = e;
  const at = (a: number, b: number, c: number) => (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz ? -1 : index[(c * ny + b) * nx + a]);
  const nbr: { e: number; w: number }[][] = [];
  const Ws = new Float64Array(ne);
  for (let e = 0; e < ne; e++) {
    const [i, j, k] = ijk(e);
    const list: { e: number; w: number }[] = [];
    for (let dk = -rr; dk <= rr; dk++)
      for (let dj = -rr; dj <= rr; dj++)
        for (let di = -rr; di <= rr; di++) {
          const f = at(i + di, j + dj, k + dk);
          if (f < 0) continue;
          const w = R - Math.hypot(di, dj, dk);
          if (w > 0) list.push({ e: f, w }), (Ws[e] += w);
        }
    nbr.push(list);
  }
  // ---- manufacturing constraints: groups of elements that share one density
  const parent = Int32Array.from({ length: ne }, (_, i) => i);
  const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a])));
  const join = (a: number, b: number) => {
    if (a < 0 || b < 0 || passive[a] || passive[b]) return;
    parent[find(a)] = find(b);
  };
  const dimsN = [nx, ny, nz];
  for (let e = 0; e < ne; e++) {
    const q = ijk(e);
    for (const s of topt.symmetry ?? []) {
      const m = [...q] as [number, number, number];
      m[AX[s]] = dimsN[AX[s]] - 1 - q[AX[s]];
      join(e, at(...m));
    }
    if (topt.extrusion) {
      const m = [...q] as [number, number, number];
      m[AX[topt.extrusion]] += 1;
      join(e, at(...m));
    }
  }
  const groups = new Map<number, number[]>();
  for (let e = 0; e < ne; e++) if (!passive[e]) {
    const r = find(e);
    const g = groups.get(r);
    if (g) g.push(e);
    else groups.set(r, [e]);
  }
  const multi = [...groups.values()].filter((g) => g.length > 1);
  const average = (v: Float64Array) => {
    for (const g of multi) {
      let s = 0;
      for (const e of g) s += v[e];
      s /= g.length;
      for (const e of g) v[e] = s;
    }
  };
  // draw direction: columns along the axis, density may only fall going against the pull (+axis)
  const columns: number[][] = [];
  if (topt.draw) {
    const a = AX[topt.draw];
    const o = [0, 1, 2].filter((k) => k !== a);
    const byKey = new Map<number, number[]>();
    for (let e = 0; e < ne; e++) {
      const q = ijk(e);
      const key = q[o[0]] * 100003 + q[o[1]];
      const c = byKey.get(key);
      if (c) c.push(e);
      else byKey.set(key, [e]);
    }
    for (const c of byKey.values()) columns.push(c.sort((u, v) => ijk(u)[a] - ijk(v)[a]));
  }
  /** Projection onto the manufacturable designs (inside the volume bisection, so the volume stays exact). */
  const project = (v: Float64Array) => {
    average(v);
    // pulling along +axis: material below must be at least as dense as above (no undercut cavities)
    for (const c of columns) for (let t = c.length - 2; t >= 0; t--) if (!passive[c[t]]) v[c[t]] = Math.max(v[c[t]], v[c[t + 1]]);
    for (let e = 0; e < ne; e++) if (passive[e]) v[e] = 1;
  };
  project(x);
  const filt = (v: Float64Array, out: Float64Array) => {
    for (let e = 0; e < ne; e++) {
      if (passive[e]) {
        out[e] = 1;
        continue;
      }
      let s = 0;
      for (const { e: f, w } of nbr[e]) s += w * v[f];
      out[e] = s / Ws[e];
    }
  };
  const xPhys = new Float64Array(ne);
  const phys = (v: Float64Array, out: Float64Array) => (densityFilter ? filt(v, out) : out.set(v));
  phys(x, xPhys);
  const totalV = phi0.reduce((s, v) => s + v, 0);
  const history: number[] = [], volumeHistory: number[] = [];
  let KE: Float64Array | null = null;
  let c0 = 0, it = 0, change = 1;
  const ue = new Float64Array(24);
  // successive designs change little: start each solve from the previous displacements
  // and use a looser tolerance inside the loop (the sensitivities do not need 1e-6)
  let uPrev: Float64Array | undefined;
  const solveWith = (xx: Float64Array, tol = 1e-6) => {
    const phi = Float64Array.from(phi0, (v, e) => v * (xmin + (1 - xmin) * xx[e] ** p));
    const op = buildOperator({ ...G, phi: phi as unknown as number[] }, mat, opt, fixed);
    KE = op.KE;
    uPrev = op.solve(F, undefined, tol, uPrev).u;
    return uPrev;
  };
  // reference: the full (all solid) design
  {
    const u = solveWith(new Float64Array(ne).fill(1));
    for (let i = 0; i < F.length; i++) c0 += F[i] * u[i];
  }
  const dc = new Float64Array(ne), dcx = new Float64Array(ne), dvx = new Float64Array(ne);
  const xn = new Float64Array(ne), xnPhys = new Float64Array(ne);
  // MMA state
  const x1 = new Float64Array(x), x2 = new Float64Array(x), L = new Float64Array(ne), U = new Float64Array(ne);
  const move = 0.2;
  for (; it < maxIt; it++) {
    const u = solveWith(xPhys, 1e-4);
    let c = 0;
    for (let i = 0; i < F.length; i++) c += F[i] * u[i];
    history.push(c);
    let vol0 = 0;
    for (let e = 0; e < ne; e++) vol0 += xPhys[e] * phi0[e];
    volumeHistory.push(vol0 / totalV);
    // element strain energy -> sensitivities w.r.t. the physical densities
    for (let e = 0; e < ne; e++) {
      for (let n = 0; n < 8; n++) for (let k = 0; k < 3; k++) ue[n * 3 + k] = u[conn[e * 8 + n] * 3 + k];
      let se = 0;
      for (let a = 0; a < 24; a++) {
        let s = 0;
        for (let b = 0; b < 24; b++) s += KE![a * 24 + b] * ue[b];
        se += ue[a] * s;
      }
      dc[e] = -p * (1 - xmin) * xPhys[e] ** (p - 1) * se * phi0[e];
    }
    if (densityFilter) {
      // chain rule through the (symmetric) density filter
      for (let e = 0; e < ne; e++) {
        let s = 0, v = 0;
        for (const { e: f, w } of nbr[e]) if (!passive[f]) (s += (w * dc[f]) / Ws[f]), (v += (w * phi0[f]) / Ws[f]);
        dcx[e] = s;
        dvx[e] = Math.max(v, 1e-12);
      }
    } else {
      // heuristic sensitivity filter
      for (let e = 0; e < ne; e++) {
        let s = 0;
        for (const { e: f, w } of nbr[e]) s += w * x[f] * dc[f];
        dcx[e] = s / (Math.max(x[e], 1e-3) * Ws[e]);
        dvx[e] = phi0[e];
      }
    }
    average(dcx);
    average(dvx);
    if (topt.update === "mma") {
      // asymptotes (Svanberg 1987 / 2007 defaults)
      for (let e = 0; e < ne; e++) {
        if (it < 2) (L[e] = x[e] - 0.5 * (1 - xmin)), (U[e] = x[e] + 0.5 * (1 - xmin));
        else {
          const sg = (x[e] - x1[e]) * (x1[e] - x2[e]);
          const g = sg > 0 ? 1.2 : sg < 0 ? 0.7 : 1;
          L[e] = x[e] - g * (x1[e] - L[e]);
          U[e] = x[e] + g * (U[e] - x1[e]);
          L[e] = Math.min(x[e] - 0.01 * (1 - xmin), Math.max(x[e] - 10 * (1 - xmin), L[e]));
          U[e] = Math.max(x[e] + 0.01 * (1 - xmin), Math.min(x[e] + 10 * (1 - xmin), U[e]));
        }
      }
    }
    // primal update for a volume multiplier lm; the multiplier is found by bisection
    const update = (lm: number) => {
      for (let e = 0; e < ne; e++) {
        if (passive[e]) {
          xn[e] = 1;
          continue;
        }
        const lo = Math.max(xmin, x[e] - move), hi = Math.min(1, x[e] + move);
        if (topt.update === "mma") {
          const df = dcx[e], dg = dvx[e] / (vf * totalV);
          const ux = U[e] - x[e], xl = x[e] - L[e];
          const P = ux * ux * (Math.max(df, 0) + 0.001 * Math.abs(df) + lm * dg) + 1e-9;
          const Q = xl * xl * (Math.max(-df, 0) + 0.001 * Math.abs(df)) + 1e-9;
          const sp = Math.sqrt(P), sq = Math.sqrt(Q);
          const xs = (sp * L[e] + sq * U[e]) / (sp + sq);
          const alpha = Math.max(lo, L[e] + 0.1 * xl), beta = Math.min(hi, U[e] - 0.1 * ux);
          xn[e] = Math.min(beta, Math.max(alpha, xs));
        } else {
          const b = Math.sqrt(Math.max(0, -dcx[e]) / (lm * dvx[e] || 1e-30));
          xn[e] = Math.max(lo, Math.min(hi, x[e] * b));
        }
      }
      project(xn);
      phys(xn, xnPhys);
      let vol = 0;
      for (let e = 0; e < ne; e++) vol += xnPhys[e] * phi0[e];
      return vol;
    };
    let l1 = 0, l2 = topt.update === "mma" ? 1e9 * Math.max(c, 1) : 1e12;
    for (let n = 0; n < 200 && (l2 - l1) / (l1 + l2) > 1e-6; n++) {
      const lm = (l1 + l2) / 2;
      if (update(lm) > vf * totalV) l1 = lm;
      else l2 = lm;
    }
    update(l2);
    change = 0;
    for (let e = 0; e < ne; e++) change = Math.max(change, Math.abs(xn[e] - x[e]));
    x2.set(x1);
    x1.set(x);
    x.set(xn);
    xPhys.set(xnPhys);
    if (progress) progress(it, change);
    if (change < 0.01 && it > 5) {
      it++;
      break;
    }
  }
  // outputs on the full grid
  const density = new Float32Array(nx * ny * nz);
  for (let e = 0; e < ne; e++) density[(elems[e * 3 + 2] * ny + elems[e * 3 + 1]) * nx + elems[e * 3]] = xPhys[e];
  const NX = nx + 1, NY = ny + 1, NZ = nz + 1;
  const nodal = new Float32Array(NX * NY * NZ), cnt = new Float32Array(NX * NY * NZ);
  for (let e = 0; e < ne; e++)
    for (let n = 0; n < 8; n++) {
      const node = conn[e * 8 + n];
      nodal[node] += xPhys[e];
      cnt[node] += 1;
    }
  // nodes on the part boundary are averaged with the (empty) outside so the surface closes
  for (let i = 0; i < nodal.length; i++) if (cnt[i]) nodal[i] /= 8;
  let vol = 0;
  for (let e = 0; e < ne; e++) vol += xPhys[e] * phi0[e];
  const cFinal = history[history.length - 1] ?? c0;
  return {
    h: G.h,
    origin: G.origin,
    dims: G.dims,
    used: G.used,
    density,
    nodal,
    history,
    volumeHistory,
    volumeFraction: vol / totalV,
    stiffnessRatio: c0 / cFinal,
    elements: ne,
    iterations: it,
    converged: change < 0.01,
    surface: smoothSurface(surfaceNets(nodal, [NX, NY, NZ], G.origin, G.h, 0.5), topt.smooth ?? 4),
  };
}

/**
 * Taubin λ/μ smoothing (no shrinkage) of an indexed triangle surface: removes the
 * voxel staircase of the iso-surface while keeping the volume.
 */
export function smoothSurface(s: { positions: Float32Array; indices: Uint32Array }, passes: number): { positions: Float32Array; indices: Uint32Array } {
  if (passes <= 0) return s;
  const nv = s.positions.length / 3;
  const adj: Set<number>[] = Array.from({ length: nv }, () => new Set<number>());
  const ix = s.indices;
  for (let t = 0; t < ix.length; t += 3)
    for (let q = 0; q < 3; q++) {
      const a = ix[t + q], b = ix[t + ((q + 1) % 3)];
      adj[a].add(b);
      adj[b].add(a);
    }
  let P = Float32Array.from(s.positions);
  const step = (f: number) => {
    const Q = new Float32Array(P.length);
    for (let v = 0; v < nv; v++) {
      const n = adj[v].size;
      for (let k = 0; k < 3; k++) {
        if (!n) {
          Q[v * 3 + k] = P[v * 3 + k];
          continue;
        }
        let m = 0;
        for (const w of adj[v]) m += P[w * 3 + k];
        Q[v * 3 + k] = P[v * 3 + k] + f * (m / n - P[v * 3 + k]);
      }
    }
    P = Q;
  };
  for (let i = 0; i < passes; i++) step(0.5), step(-0.53);
  return { positions: P, indices: s.indices };
}

/**
 * Surface nets: one vertex per cell crossing the iso level (mean of the
 * edge crossings), one quad per grid edge with a sign change. The field is
 * treated as 0 outside the grid, so the surface is closed.
 */
export function surfaceNets(field: Float32Array, dims: [number, number, number], origin: [number, number, number], h: number, iso: number): { positions: Float32Array; indices: Uint32Array } {
  const [NX, NY, NZ] = dims;
  const val = (i: number, j: number, k: number) => (i < 0 || j < 0 || k < 0 || i >= NX || j >= NY || k >= NZ ? 0 : field[(k * NY + j) * NX + i]);
  // cells span samples (i..i+1); include one padding cell on every side
  const CX = NX + 1, CY = NY + 1, CZ = NZ + 1;
  const cellIndex = (i: number, j: number, k: number) => ((k + 1) * CY + (j + 1)) * CX + (i + 1);
  const vid = new Int32Array(CX * CY * CZ).fill(-1);
  const pos: number[] = [];
  const EDGES: [number, number][] = [
    [0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  for (let k = -1; k < NZ; k++)
    for (let j = -1; j < NY; j++)
      for (let i = -1; i < NX; i++) {
        const v = CORNERS.map(([a, b, c]) => val(i + a, j + b, k + c));
        let inside = 0;
        for (const s of v) if (s > iso) inside++;
        if (inside === 0 || inside === 8) continue;
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (const [a, b] of EDGES) {
          const va = v[a], vb = v[b];
          if (va > iso === vb > iso) continue;
          const t = (iso - va) / (vb - va);
          const pa = CORNERS[a], pb = CORNERS[b];
          sx += pa[0] + t * (pb[0] - pa[0]);
          sy += pa[1] + t * (pb[1] - pa[1]);
          sz += pa[2] + t * (pb[2] - pa[2]);
          n++;
        }
        vid[cellIndex(i, j, k)] = pos.length / 3;
        pos.push(origin[0] + (i + sx / n) * h, origin[1] + (j + sy / n) * h, origin[2] + (k + sz / n) * h);
      }
  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, a, d, c);
    else idx.push(a, b, c, a, c, d);
  };
  for (let k = -1; k < NZ; k++)
    for (let j = -1; j < NY; j++)
      for (let i = -1; i < NX; i++) {
        const s0 = val(i, j, k) > iso;
        // an edge from sample (i,j,k) along +x is shared by the 4 cells (i, j-1..j, k-1..k)
        if (j >= 0 && k >= 0 && s0 !== val(i + 1, j, k) > iso)
          quad(vid[cellIndex(i, j - 1, k - 1)], vid[cellIndex(i, j, k - 1)], vid[cellIndex(i, j, k)], vid[cellIndex(i, j - 1, k)], !s0);
        if (i >= 0 && k >= 0 && s0 !== val(i, j + 1, k) > iso)
          quad(vid[cellIndex(i - 1, j, k - 1)], vid[cellIndex(i - 1, j, k)], vid[cellIndex(i, j, k)], vid[cellIndex(i, j, k - 1)], !s0);
        if (i >= 0 && j >= 0 && s0 !== val(i, j, k + 1) > iso)
          quad(vid[cellIndex(i - 1, j - 1, k)], vid[cellIndex(i, j - 1, k)], vid[cellIndex(i, j, k)], vid[cellIndex(i - 1, j, k)], !s0);
      }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
