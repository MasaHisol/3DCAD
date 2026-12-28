// Stock removal simulation on a heightfield (Z-map) and verification of the
// toolpaths against the design model: exact gouge check with the drop-cutter
// along every feed move, overcut / remaining material from the simulated stock.
import { dropCutter, profile, shapeOf, type Cutter, type TriIndex } from "./cutter";
import type { Move, StockBox } from "./ops";

export interface HeightField {
  x0: number;
  y0: number;
  res: number;
  nx: number;
  ny: number;
  /** Stock top at each sample (row-major). */
  z: Float32Array;
}

export function makeStock(stock: StockBox, maxCells = 160000): HeightField {
  const w = stock.max[0] - stock.min[0], d = stock.max[1] - stock.min[1];
  const res = Math.max(0.05, Math.sqrt((w * d) / maxCells));
  const nx = Math.max(2, Math.ceil(w / res) + 1), ny = Math.max(2, Math.ceil(d / res) + 1);
  return { x0: stock.min[0], y0: stock.min[1], res: w / (nx - 1) || res, nx, ny, z: new Float32Array(nx * ny).fill(stock.max[2]) };
}

/**
 * Sweeps the cutter along the moves and lowers the heightfield to the
 * cutter's lower surface. Returns the number of rapid moves that touched
 * the stock (crash warning).
 */
export function simulate(hf: HeightField, cutter: Cutter, moves: Move[]): { rapidHits: number } {
  const s = shapeOf(cutter);
  const { res, nx, ny, x0, y0, z } = hf;
  const k = Math.ceil(s.R / res);
  const kern: { di: number; dj: number }[] = [];
  for (let dj = -k - 1; dj <= k + 1; dj++) for (let di = -k - 1; di <= k + 1; di++) if (Math.hypot(di, dj) * res <= s.R + res) kern.push({ di, dj });
  let rapidHits = 0;
  for (let m = 1; m < moves.length; m++) {
    const a = moves[m - 1].p, b = moves[m].p;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(L / (res * 0.5)));
    let hit = false;
    for (let q = 0; q <= n; q++) {
      const t = q / n;
      const x = a[0] + t * (b[0] - a[0]), y = a[1] + t * (b[1] - a[1]), tz = a[2] + t * (b[2] - a[2]);
      const ci = Math.round((x - x0) / res), cj = Math.round((y - y0) / res);
      if (ci < -k || cj < -k || ci > nx + k || cj > ny + k) continue;
      for (const { di, dj } of kern) {
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
        // exact profile at the sample (not at the snapped centre)
        const hh = profile(s, Math.hypot(x0 + i * res - x, y0 + j * res - y));
        if (hh === Infinity) continue;
        const zz = tz + hh;
        const c = j * nx + i;
        if (zz < z[c] - 1e-6) {
          if (moves[m].rapid && z[c] - zz > 0.01) hit = true;
          z[c] = zz;
        }
      }
    }
    if (hit) rapidHits++;
  }
  return { rapidHits };
}

export interface GougeReport {
  /** Sampled points checked. */
  checked: number;
  /** Points where the tool is below the drop-cutter height by more than the tolerance. */
  gouges: number;
  /** Smallest clearance tip - CL (mm; negative = gouge). */
  minClearance: number;
  worst: [number, number, number] | null;
}

/** Exact gouge check: every feed move, sampled, against the drop-cutter height of the design model. */
export function checkGouge(ix: TriIndex, cutter: Cutter, moves: Move[], tol = 0.01): GougeReport {
  const s = shapeOf(cutter);
  const step = Math.max(0.05, s.R / 4);
  let checked = 0, gouges = 0, minC = Infinity;
  let worst: [number, number, number] | null = null;
  for (let m = 1; m < moves.length; m++) {
    const a = moves[m - 1].p, b = moves[m].p;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let q = m === 1 ? 0 : 1; q <= n; q++) {
      const t = q / n;
      const x = a[0] + t * (b[0] - a[0]), y = a[1] + t * (b[1] - a[1]), z = a[2] + t * (b[2] - a[2]);
      const cl = dropCutter(ix, s, x, y);
      if (cl === -Infinity) continue;
      checked++;
      const c = z - cl;
      if (c < minC) (minC = c), (worst = [x, y, z]);
      if (c < -tol) gouges++;
    }
  }
  return { checked, gouges, minClearance: minC === Infinity ? 0 : minC, worst };
}

export interface StockCompare {
  /** Cells cut below the design surface (overcut). */
  overcut: number;
  maxOvercut: number;
  /** Largest material left above the design surface (mm). */
  maxRemaining: number;
  /** Fraction of the part area within `nearNet` of the design surface. */
  nearNetFraction: number;
  /** Per-sample colours (r, g, b) for the stock display. */
  colors: Float32Array;
}

/**
 * Compares the simulated stock with the design surface (vertical sampling):
 * red = overcut, green = on size, yellow → orange = material left.
 */
export function compareStock(hf: HeightField, ix: TriIndex, nearNet: number, tol = 0.02): StockCompare {
  const { nx, ny, x0, y0, res, z } = hf;
  const colors = new Float32Array(nx * ny * 3);
  let overcut = 0, maxO = 0, maxR = 0, near = 0, part = 0;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      const d = ix.surfaceZ(x0 + i * res, y0 + j * res);
      let col: [number, number, number];
      if (d === -Infinity) col = [0.55, 0.62, 0.72];
      else {
        part++;
        const rem = z[c] - d;
        if (rem < -tol) {
          overcut++;
          maxO = Math.max(maxO, -rem);
          col = [0.9, 0.15, 0.12];
        } else {
          maxR = Math.max(maxR, rem);
          if (rem <= nearNet) (near++, (col = [0.25, 0.75, 0.35]));
          else {
            const t = Math.min(1, (rem - nearNet) / 2);
            col = [0.95, 0.85 - 0.4 * t, 0.2];
          }
        }
      }
      colors.set(col, c * 3);
    }
  return { overcut, maxOvercut: maxO, maxRemaining: maxR, nearNetFraction: part ? near / part : 0, colors };
}

/** Triangle mesh of the heightfield top (for display). */
export function heightMesh(hf: HeightField): { positions: Float32Array; indices: Uint32Array } {
  const { nx, ny, x0, y0, res, z } = hf;
  const positions = new Float32Array(nx * ny * 3);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) positions.set([x0 + i * res, y0 + j * res, z[j * nx + i]], (j * nx + i) * 3);
  const indices = new Uint32Array((nx - 1) * (ny - 1) * 6);
  let t = 0;
  for (let j = 0; j < ny - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx + 1, d = a + nx;
      indices.set([a, b, c, a, c, d], t);
      t += 6;
    }
  return { positions, indices };
}
