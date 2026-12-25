// Sparse direct solver: Cholesky L Lᵀ of a symmetric positive (semi-)definite
// matrix with a nested-dissection fill-reducing ordering.
//
// Written from the textbook algorithms (George & Liu; Davis, "Direct Methods
// for Sparse Linear Systems", ch. 4): elimination tree, row patterns by
// "ereach", up-looking numeric factorisation. Nested dissection by BFS level
// structures from a pseudo-peripheral node suits FE meshes (2D: fill
// O(n log n)); small subgraphs are ordered by minimum degree.
//
// Used by the adaptive 2D analysis (adaptive.ts), small 3D models
// (solver: "direct") and the coarsest multigrid level.

export interface SymCsr {
  n: number;
  /** Full symmetric pattern (both triangles), sorted or not. */
  ptr: Int32Array;
  idx: Int32Array;
  val: Float64Array;
}

/** Builder: accumulate (i, j, v) of a symmetric matrix (both triangles are added). */
export class SymBuilder {
  private rows: Map<number, number>[];
  constructor(readonly n: number) {
    this.rows = Array.from({ length: n }, () => new Map());
  }
  /** a(i,j) += v and a(j,i) += v (once when i === j). */
  add(i: number, j: number, v: number) {
    if (i < 0 || j < 0 || !v) return;
    const r = this.rows[i];
    r.set(j, (r.get(j) ?? 0) + v);
    if (i !== j) {
      const c = this.rows[j];
      c.set(i, (c.get(i) ?? 0) + v);
    }
  }
  /** Add a full (non-symmetrised) entry: callers that loop over all (i, j) of an element matrix. */
  addFull(i: number, j: number, v: number) {
    if (i < 0 || j < 0 || !v) return;
    const r = this.rows[i];
    r.set(j, (r.get(j) ?? 0) + v);
  }
  build(): SymCsr {
    const ptr = new Int32Array(this.n + 1);
    for (let i = 0; i < this.n; i++) ptr[i + 1] = ptr[i] + this.rows[i].size;
    const idx = new Int32Array(ptr[this.n]), val = new Float64Array(ptr[this.n]);
    for (let i = 0; i < this.n; i++) {
      let p = ptr[i];
      for (const [j, v] of [...this.rows[i]].sort((a, b) => a[0] - b[0])) (idx[p] = j), (val[p++] = v);
    }
    return { n: this.n, ptr, idx, val };
  }
}

/** Symmetric matrix–vector product. */
export function symMul(A: SymCsr, x: ArrayLike<number>, y: Float64Array) {
  for (let i = 0; i < A.n; i++) {
    let s = 0;
    for (let p = A.ptr[i]; p < A.ptr[i + 1]; p++) s += A.val[p] * x[A.idx[p]];
    y[i] = s;
  }
}

// ------------------------------------------------------------ ordering ---

/** Minimum degree on a small graph (explicit elimination graph; fine below a few hundred nodes). */
function minDegree(nodes: number[], adj: (v: number) => ArrayLike<number>, inSet: Int32Array, tag: number): number[] {
  const local = new Map<number, Set<number>>();
  for (const v of nodes) local.set(v, new Set<number>());
  // symmetric even if the pattern is not
  for (const v of nodes)
    for (const w of Array.from(adj(v)))
      if (w !== v && inSet[w] === tag) {
        local.get(v)!.add(w);
        local.get(w)!.add(v);
      }
  const out: number[] = [];
  while (local.size) {
    let best = -1, bd = Infinity;
    for (const [v, s] of local) if (s.size < bd) (bd = s.size), (best = v);
    const nb = [...local.get(best)!];
    for (const a of nb) {
      const sa = local.get(a)!;
      sa.delete(best);
      for (const b of nb) if (b !== a) sa.add(b);
    }
    local.delete(best);
    out.push(best);
  }
  return out;
}

/**
 * Nested-dissection permutation: perm[k] = original index of the k-th unknown.
 * `adj(v)` lists the neighbours of v (any order, may include v).
 */
export function nestedDissection(n: number, adj: (v: number) => ArrayLike<number>, leaf = 64): Int32Array {
  const perm = new Int32Array(n);
  let pos = n; // separators fill from the back, subgraphs before them
  const inSet = new Int32Array(n).fill(-1);
  const level = new Int32Array(n).fill(-1);
  let tag = 0;
  // explicit stack of subgraphs; a separator is placed after both halves
  type Task = { nodes: number[] } | { sep: number[] };
  const stack: Task[] = [];
  // connected components of the whole graph
  {
    const seen = new Uint8Array(n);
    for (let s = 0; s < n; s++) {
      if (seen[s]) continue;
      const comp = [s];
      seen[s] = 1;
      for (let h = 0; h < comp.length; h++)
        for (const w of Array.from(adj(comp[h])))
          if (!seen[w]) (seen[w] = 1), comp.push(w);
      stack.push({ nodes: comp });
    }
  }
  const bfs = (start: number, t: number, nodes: number[]) => {
    for (const v of nodes) level[v] = -1;
    const order = [start];
    level[start] = 0;
    for (let h = 0; h < order.length; h++) {
      const v = order[h];
      for (const w of Array.from(adj(v))) if (inSet[w] === t && level[w] < 0) (level[w] = level[v] + 1), order.push(w);
    }
    return order;
  };
  while (stack.length) {
    const task = stack.pop()!;
    if ("sep" in task) {
      for (let i = task.sep.length - 1; i >= 0; i--) perm[--pos] = task.sep[i];
      continue;
    }
    const nodes = task.nodes;
    const t = ++tag;
    for (const v of nodes) inSet[v] = t;
    if (nodes.length <= leaf) {
      const md = minDegree(nodes, adj, inSet, t);
      for (let i = md.length - 1; i >= 0; i--) perm[--pos] = md[i];
      continue;
    }
    // pseudo-peripheral start: repeat BFS from the last (deepest) node
    let order = bfs(nodes[0], t, nodes);
    for (let r = 0; r < 2; r++) {
      const far = order[order.length - 1];
      const o2 = bfs(far, t, nodes);
      const d1 = level[order[order.length - 1]];
      order = o2;
      if (level[o2[o2.length - 1]] <= d1) break;
    }
    if (order.length < nodes.length) {
      // disconnected subgraph: split into the reached part and the rest
      const reached = new Set(order);
      stack.push({ nodes: order }, { nodes: nodes.filter((v) => !reached.has(v)) });
      continue;
    }
    const depth = level[order[order.length - 1]];
    if (depth < 2) {
      const md = minDegree(nodes, adj, inSet, t);
      for (let i = md.length - 1; i >= 0; i--) perm[--pos] = md[i];
      continue;
    }
    // separator: the level holding the median node; then shrink it to the nodes touching the far side
    const mid = level[order[order.length >> 1]];
    const sepL = Math.min(Math.max(mid, 1), depth - 1);
    const A: number[] = [], B: number[] = [], S: number[] = [];
    for (const v of order) {
      const l = level[v];
      if (l < sepL) A.push(v);
      else if (l > sepL) B.push(v);
      else {
        let touchesB = false;
        for (const w of Array.from(adj(v))) if (inSet[w] === t && level[w] > sepL) touchesB = true;
        if (touchesB) S.push(v);
        else A.push(v);
      }
    }
    // positions fill from the back: the separator (popped first) gets the last ones
    stack.push({ nodes: A }, { nodes: B }, { sep: S });
  }
  return perm;
}

// ------------------------------------------------------- factorisation ---

export interface Cholesky {
  n: number;
  perm: Int32Array;
  /** L by columns, diagonal first. */
  Lp: Int32Array;
  Li: Int32Array;
  Lx: Float64Array;
  /** Unknowns dropped as (numerically) singular: zero in the solution. */
  dropped: number;
  nnzL: number;
}

/** Symbolic + numeric Cholesky of A (full symmetric pattern). */
export function cholesky(A: SymCsr, perm?: Int32Array): Cholesky {
  const n = A.n;
  const P = perm ?? nestedDissection(n, (v) => A.idx.subarray(A.ptr[v], A.ptr[v + 1]));
  const pinv = new Int32Array(n);
  for (let k = 0; k < n; k++) pinv[P[k]] = k;
  // C = P A Pᵀ, upper part by columns: column k holds rows i ≤ k
  const cp = new Int32Array(n + 1);
  for (let j = 0; j < n; j++) {
    const pj = pinv[j];
    for (let p = A.ptr[j]; p < A.ptr[j + 1]; p++) if (pinv[A.idx[p]] <= pj) cp[pj + 1]++;
  }
  for (let k = 0; k < n; k++) cp[k + 1] += cp[k];
  const ci = new Int32Array(cp[n]), cx = new Float64Array(cp[n]);
  {
    const w = cp.slice(0, n);
    for (let j = 0; j < n; j++) {
      const pj = pinv[j];
      for (let p = A.ptr[j]; p < A.ptr[j + 1]; p++) {
        const pi = pinv[A.idx[p]];
        if (pi <= pj) {
          ci[w[pj]] = pi;
          cx[w[pj]++] = A.val[p];
        }
      }
    }
  }
  // elimination tree (with path compression through `anc`)
  const parent = new Int32Array(n).fill(-1), anc = new Int32Array(n).fill(-1);
  for (let k = 0; k < n; k++)
    for (let p = cp[k]; p < cp[k + 1]; p++) {
      let i = ci[p];
      while (i !== -1 && i < k) {
        const next = anc[i];
        anc[i] = k;
        if (next === -1) {
          parent[i] = k;
          break;
        }
        i = next;
      }
    }
  // column counts: row k of L touches the columns on the etree paths from its entries up to k
  const flag = new Int32Array(n).fill(-1);
  const colCount = new Int32Array(n).fill(1);
  for (let k = 0; k < n; k++) {
    flag[k] = k;
    for (let p = cp[k]; p < cp[k + 1]; p++)
      for (let i = ci[p]; flag[i] !== k; i = parent[i]) {
        colCount[i]++;
        flag[i] = k;
      }
  }
  const Lp = new Int32Array(n + 1);
  for (let k = 0; k < n; k++) Lp[k + 1] = Lp[k] + colCount[k];
  const nnzL = Lp[n];
  const Li = new Int32Array(nnzL), Lx = new Float64Array(nnzL);
  const next = Lp.slice(0, n); // next free slot per column
  const x = new Float64Array(n);
  const stack = new Int32Array(n), path = new Int32Array(n);
  flag.fill(-1);
  let maxDiag = 0;
  for (let k = 0; k < n; k++) for (let p = cp[k]; p < cp[k + 1]; p++) if (ci[p] === k) maxDiag = Math.max(maxDiag, Math.abs(cx[p]));
  let dropped = 0;
  for (let k = 0; k < n; k++) {
    // pattern of row k (topological order) and scatter of column k of C
    let top = n;
    flag[k] = k;
    for (let p = cp[k]; p < cp[k + 1]; p++) {
      let i = ci[p];
      x[i] += cx[p];
      let len = 0;
      for (; flag[i] !== k; i = parent[i]) {
        path[len++] = i;
        flag[i] = k;
      }
      while (len > 0) stack[--top] = path[--len];
    }
    let d = x[k];
    x[k] = 0;
    for (; top < n; top++) {
      const i = stack[top];
      const lii = Lx[Lp[i]];
      const lki = Number.isFinite(lii) ? x[i] / lii : 0;
      x[i] = 0;
      for (let p = Lp[i] + 1, pe = next[i]; p < pe; p++) x[Li[p]] -= Lx[p] * lki;
      d -= lki * lki;
      const q = next[i]++;
      Li[q] = k;
      Lx[q] = lki;
    }
    // a (numerically) zero pivot is a rigid mode: drop the unknown (infinite pivot -> zero solution)
    const q = next[k]++;
    Li[q] = k;
    if (d > maxDiag * 1e-13) Lx[q] = Math.sqrt(d);
    else {
      Lx[q] = Infinity;
      dropped++;
    }
  }
  return { n, perm: P, Lp, Li, Lx, dropped, nnzL };
}

/** x = A⁻¹ b with a factor from cholesky(). */
export function cholSolve(f: Cholesky, b: ArrayLike<number>, out?: Float64Array): Float64Array {
  const { n, perm, Lp, Li, Lx } = f;
  const y = new Float64Array(n);
  for (let k = 0; k < n; k++) y[k] = b[perm[k]];
  // L y = b
  for (let j = 0; j < n; j++) {
    const d = Lx[Lp[j]];
    const v = Number.isFinite(d) ? y[j] / d : 0;
    y[j] = v;
    if (v) for (let p = Lp[j] + 1; p < Lp[j + 1]; p++) y[Li[p]] -= Lx[p] * v;
  }
  // Lᵀ x = y
  for (let j = n - 1; j >= 0; j--) {
    let s = y[j];
    for (let p = Lp[j] + 1; p < Lp[j + 1]; p++) s -= Lx[p] * y[Li[p]];
    const d = Lx[Lp[j]];
    y[j] = Number.isFinite(d) ? s / d : 0;
  }
  const x = out ?? new Float64Array(n);
  for (let k = 0; k < n; k++) x[perm[k]] = y[k];
  return x;
}

/** Fill of the factor without computing it (memory check before a direct solve). */
export function choleskyNnz(A: SymCsr, perm?: Int32Array): { nnzL: number; perm: Int32Array } {
  const n = A.n;
  const P = perm ?? nestedDissection(n, (v) => A.idx.subarray(A.ptr[v], A.ptr[v + 1]));
  const pinv = new Int32Array(n);
  for (let k = 0; k < n; k++) pinv[P[k]] = k;
  const parent = new Int32Array(n).fill(-1), anc = new Int32Array(n).fill(-1), flag = new Int32Array(n).fill(-1);
  // etree, column by column of the permuted upper triangle
  const rowsOf: number[][] = Array.from({ length: n }, () => []);
  for (let j = 0; j < n; j++) for (let p = A.ptr[j]; p < A.ptr[j + 1]; p++) if (pinv[A.idx[p]] < pinv[j]) rowsOf[pinv[j]].push(pinv[A.idx[p]]);
  let nnz = n;
  for (let k = 0; k < n; k++) {
    for (const i0 of rowsOf[k]) {
      let i = i0;
      while (i !== -1 && i < k) {
        const nx = anc[i];
        anc[i] = k;
        if (nx === -1) {
          parent[i] = k;
          break;
        }
        i = nx;
      }
    }
    flag[k] = k;
    for (const i0 of rowsOf[k]) for (let i = i0; flag[i] !== k; i = parent[i]) (flag[i] = k), nnz++;
  }
  return { nnzL: nnz, perm: P };
}

/** Scalar symmetric matrix of the free dofs of a 3×3-block CSR matrix; map[dof] = unknown or -1. */
export function blockToSym(A: { n: number; rowPtr: Int32Array; col: Int32Array; val: ArrayLike<number> }, free: Uint8Array): { S: SymCsr; map: Int32Array } {
  const map = new Int32Array(A.n * 3).fill(-1);
  let n = 0;
  for (let i = 0; i < map.length; i++) if (free[i]) map[i] = n++;
  const ptr = new Int32Array(n + 1);
  for (let r = 0; r < A.n; r++)
    for (let a = 0; a < 3; a++) {
      const row = map[r * 3 + a];
      if (row < 0) continue;
      let c = 0;
      for (let p = A.rowPtr[r]; p < A.rowPtr[r + 1]; p++) for (let b = 0; b < 3; b++) if (map[A.col[p] * 3 + b] >= 0) c++;
      ptr[row + 1] = c;
    }
  for (let i = 0; i < n; i++) ptr[i + 1] += ptr[i];
  const idx = new Int32Array(ptr[n]), val = new Float64Array(ptr[n]);
  for (let r = 0; r < A.n; r++)
    for (let a = 0; a < 3; a++) {
      const row = map[r * 3 + a];
      if (row < 0) continue;
      let q = ptr[row];
      for (let p = A.rowPtr[r]; p < A.rowPtr[r + 1]; p++)
        for (let b = 0; b < 3; b++) {
          const c = map[A.col[p] * 3 + b];
          if (c >= 0) (idx[q] = c), (val[q++] = A.val[p * 9 + a * 3 + b]);
        }
    }
  return { S: { n, ptr, idx, val }, map };
}
