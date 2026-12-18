// Best-fit alignment (ICP, point-to-point with Horn's closed-form rotation) of version B onto
// version A — for imported meshes that do not share a coordinate system.
import { TriangleBVH } from "../viewer/bvh";
import type { TriMesh } from "./mesh";

/** Column-major 4x4 rigid transform. */
export type Mat4 = number[];

const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Largest eigenvector of a symmetric 4x4 matrix (Jacobi rotations). */
function maxEigenvector(S: number[][]): number[] {
  const A = S.map((r) => [...r]);
  const V: number[][] = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += A[p][q] ** 2;
    if (off < 1e-20) break;
    for (let p = 0; p < 4; p++)
      for (let q = p + 1; q < 4; q++) {
        if (Math.abs(A[p][q]) < 1e-30) continue;
        const th = (A[q][q] - A[p][p]) / (2 * A[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < 4; k++) {
          const akp = A[k][p], akq = A[k][q];
          A[k][p] = c * akp - s * akq;
          A[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 4; k++) {
          const apk = A[p][k], aqk = A[q][k];
          A[p][k] = c * apk - s * aqk;
          A[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 4; k++) {
          const vkp = V[k][p], vkq = V[k][q];
          V[k][p] = c * vkp - s * vkq;
          V[k][q] = s * vkp + c * vkq;
        }
      }
  }
  let best = 0;
  for (let i = 1; i < 4; i++) if (A[i][i] > A[best][best]) best = i;
  return V.map((r) => r[best]);
}

/** Rigid transform minimising Σ|R·p + t − q|² (Horn 1987). */
export function fitRigid(P: number[][], Q: number[][]): Mat4 {
  const n = P.length;
  if (n < 3) return [...IDENTITY];
  const cp = [0, 0, 0], cq = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) (cp[k] += P[i][k] / n), (cq[k] += Q[i][k] / n);
  const M = [0, 1, 2].map(() => [0, 0, 0]);
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) M[a][b] += (P[i][a] - cp[a]) * (Q[i][b] - cq[b]);
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = M;
  const N = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ];
  const [w, x, y, z] = maxEigenvector(N);
  const R = [
    [w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z],
  ];
  const t = [0, 1, 2].map((r) => cq[r] - (R[r][0] * cp[0] + R[r][1] * cp[1] + R[r][2] * cp[2]));
  return [R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, t[0], t[1], t[2], 1];
}

export function mulMat(a: Mat4, b: Mat4): Mat4 {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}

const apply = (m: Mat4, p: number[]) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];

/**
 * Aligns `b` onto `a`: starts from matching centroids, then iterates closest-point matching.
 * Returns the transform to apply to B and the final RMS distance of the samples.
 */
export function icpAlign(a: TriMesh, b: TriMesh, opts: { iterations?: number; samples?: number } = {}): { matrix: Mat4; rms: number } {
  const bvh = new TriangleBVH(a.positions, a.indices);
  const nb = b.positions.length / 3;
  const step = Math.max(1, Math.floor(nb / (opts.samples ?? 2000)));
  const pts: number[][] = [];
  for (let v = 0; v < nb; v += step) pts.push([b.positions[v * 3], b.positions[v * 3 + 1], b.positions[v * 3 + 2]]);
  const centroid = (p: ArrayLike<number>) => {
    const c = [0, 0, 0], n = p.length / 3 || 1;
    for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) c[k] += p[i + k] / n;
    return c;
  };
  const ca = centroid(a.positions), cb = centroid(b.positions);
  let m: Mat4 = [...IDENTITY];
  m[12] = ca[0] - cb[0];
  m[13] = ca[1] - cb[1];
  m[14] = ca[2] - cb[2];
  let rms = Infinity;
  for (let it = 0; it < (opts.iterations ?? 30); it++) {
    const P: number[][] = [], Q: number[][] = [];
    let s = 0;
    for (const p of pts) {
      const q = apply(m, p);
      const c = bvh.closestPoint(q);
      if (!c) continue;
      P.push(q);
      Q.push(c.point);
      s += c.d2;
    }
    const r = Math.sqrt(s / (P.length || 1));
    if (Math.abs(rms - r) < 1e-9) {
      rms = r;
      break;
    }
    rms = r;
    m = mulMat(fitRigid(P, Q), m);
  }
  return { matrix: m, rms };
}
