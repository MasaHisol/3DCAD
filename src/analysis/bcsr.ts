// Assembled 3×3-block CSR stiffness for the voxel (8-node, 3 dof) elements.
//
// The matrix-free product (element by element, 24×24 per element) costs 576
// multiply-adds per element and scatters into the output. Assembled once into
// node blocks (≤ 27 neighbours per node on a grid) the product needs ≤ 243
// multiply-adds per node, reads x in node order and writes every output row
// exactly once — about 2-3× faster in JS and, because rows do not overlap,
// trivially split over threads (par.ts). Used for the fine operator of CG and
// for every multigrid level (mg.ts).

export interface Bcsr {
  /** Number of block rows (grid nodes). */
  n: number;
  rowPtr: Int32Array;
  col: Int32Array;
  /** 9 values per block, row-major. */
  val: Float64Array | Float32Array;
}

/**
 * Assemble Σ_e s_e · K_e. `mat(e)` returns the 24×24 element matrix (row-major)
 * and `scale(e)` its factor; elements with a zero factor are skipped.
 * `f32` stores the values in single precision (preconditioner levels).
 */
export function assembleBcsr(nNodes: number, conn: Int32Array, ne: number, mat: (e: number) => ArrayLike<number>, scale: (e: number) => number, f32 = false): Bcsr {
  // node -> elements
  const cnt = new Int32Array(nNodes + 1);
  for (let e = 0; e < ne; e++) if (scale(e)) for (let a = 0; a < 8; a++) cnt[conn[e * 8 + a] + 1]++;
  for (let i = 0; i < nNodes; i++) cnt[i + 1] += cnt[i];
  const ne2n = new Int32Array(cnt[nNodes]);
  const fill = cnt.slice(0, nNodes);
  for (let e = 0; e < ne; e++) if (scale(e)) for (let a = 0; a < 8; a++) ne2n[fill[conn[e * 8 + a]]++] = e;
  // structure: sorted neighbour list per node
  const rowPtr = new Int32Array(nNodes + 1);
  const mark = new Int32Array(nNodes).fill(-1);
  const tmp: number[] = [];
  const cols: number[][] = new Array(nNodes);
  let nnz = 0;
  for (let n = 0; n < nNodes; n++) {
    tmp.length = 0;
    for (let p = cnt[n]; p < cnt[n + 1]; p++) {
      const e = ne2n[p];
      for (let b = 0; b < 8; b++) {
        const m = conn[e * 8 + b];
        if (mark[m] !== n) (mark[m] = n), tmp.push(m);
      }
    }
    tmp.sort((a, b) => a - b);
    cols[n] = tmp.slice();
    nnz += tmp.length;
    rowPtr[n + 1] = nnz;
  }
  const col = new Int32Array(nnz);
  for (let n = 0; n < nNodes; n++) col.set(cols[n], rowPtr[n]);
  const val = f32 ? new Float32Array(nnz * 9) : new Float64Array(nnz * 9);
  const pos = new Int32Array(8);
  for (let e = 0; e < ne; e++) {
    const s = scale(e);
    if (!s) continue;
    const K = mat(e);
    for (let a = 0; a < 8; a++) {
      const r = conn[e * 8 + a];
      // column slots of the 8 element nodes in row r (binary search in the sorted row)
      for (let b = 0; b < 8; b++) {
        const c = conn[e * 8 + b];
        let lo = rowPtr[r], hi = rowPtr[r + 1] - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (col[mid] < c) lo = mid + 1;
          else hi = mid;
        }
        pos[b] = lo;
      }
      for (let i = 0; i < 3; i++) {
        const row = (a * 3 + i) * 24;
        for (let b = 0; b < 8; b++) {
          const o = pos[b] * 9 + i * 3;
          val[o] += s * K[row + b * 3];
          val[o + 1] += s * K[row + b * 3 + 1];
          val[o + 2] += s * K[row + b * 3 + 2];
        }
      }
    }
  }
  return { n: nNodes, rowPtr, col, val };
}

/** y[r] = (A x)[r] for block rows [r0, r1) (other rows untouched). */
export function bcsrRange(A: { rowPtr: Int32Array; col: Int32Array; val: ArrayLike<number> }, x: ArrayLike<number>, y: Float64Array, r0: number, r1: number) {
  const { rowPtr, col, val } = A;
  for (let r = r0; r < r1; r++) {
    let y0 = 0, y1 = 0, y2 = 0;
    for (let p = rowPtr[r], pe = rowPtr[r + 1]; p < pe; p++) {
      const c = col[p] * 3, o = p * 9;
      const x0 = x[c], x1 = x[c + 1], x2 = x[c + 2];
      y0 += val[o] * x0 + val[o + 1] * x1 + val[o + 2] * x2;
      y1 += val[o + 3] * x0 + val[o + 4] * x1 + val[o + 5] * x2;
      y2 += val[o + 6] * x0 + val[o + 7] * x1 + val[o + 8] * x2;
    }
    y[r * 3] = y0;
    y[r * 3 + 1] = y1;
    y[r * 3 + 2] = y2;
  }
}

export function bcsrMul(A: Bcsr, x: ArrayLike<number>, y: Float64Array) {
  bcsrRange(A, x, y, 0, A.n);
}

/** Bytes of an assembled matrix for `nNodes` grid nodes (≈ 27 blocks per node). */
export const bcsrBytes = (nNodes: number, f32 = false) => nNodes * 27 * (9 * (f32 ? 4 : 8) + 4);

/** Assemble only below this size (the element-by-element product needs no matrix storage). */
export const BCSR_MAX_BYTES = 600e6;
