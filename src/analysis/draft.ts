// Draft and undercut analysis (段階 6 専用フィーチャ: 勾配・アンダーカット解析) on the
// display meshes: every B-rep face is classified by its draft angle against the
// pull direction, and faces that cannot be seen from the pull direction (+ or −)
// are reported as undercuts.

type Vec3 = [number, number, number];

export type DraftClass = "positive" | "negative" | "insufficient" | "straddle" | "undercut";

export interface DraftMesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  faceRanges: Int32Array;
}

export interface DraftOptions {
  /** Pull direction (normalised internally). */
  pull: Vec3;
  /** Minimum draft angle (deg). */
  threshold: number;
  /** Also look for undercuts (ray casts). */
  undercut?: boolean;
}

export interface DraftFace {
  body: number;
  face: number;
  cls: DraftClass;
  /** Smallest / largest draft angle on the face (deg, + = towards the pull direction). */
  min: number;
  max: number;
  area: number;
}

export interface DraftResult {
  faces: DraftFace[];
  /** Per body: per-vertex RGB colours. */
  colors: Float32Array[];
  area: Record<DraftClass, number>;
}

export const DRAFT_COLORS: Record<DraftClass, Vec3> = {
  positive: [0.2, 0.7, 0.3],
  negative: [0.25, 0.45, 0.9],
  insufficient: [0.95, 0.8, 0.15],
  straddle: [0.85, 0.45, 0.9],
  undercut: [0.9, 0.2, 0.2],
};

export const DRAFT_LABELS: Record<DraftClass, string> = {
  positive: "正の勾配 (+方向へ抜ける)",
  negative: "負の勾配 (−方向へ抜ける)",
  insufficient: "勾配不足",
  straddle: "またがり (分割が必要)",
  undercut: "アンダーカット",
};

const RAD = 180 / Math.PI;

/** Draft angle (deg) of a unit normal: 90° − angle to the pull direction, signed. */
export function draftAngle(n: Vec3, pull: Vec3): number {
  const c = Math.max(-1, Math.min(1, n[0] * pull[0] + n[1] * pull[1] + n[2] * pull[2]));
  return Math.asin(c) * RAD;
}

interface Tri {
  a: number;
  b: number;
  c: number;
  P: Float32Array;
}

/** Ray (o, d) – triangle distance (Möller–Trumbore), or -1. */
function rayTri(o: Vec3, d: Vec3, t: Tri): number {
  const P = t.P, a = t.a, b = t.b, c = t.c;
  const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
  const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return -1;
  const inv = 1 / det;
  const tx = o[0] - P[a], ty = o[1] - P[a + 1], tz = o[2] - P[a + 2];
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return -1;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < 0 || u + v > 1) return -1;
  return (e2x * qx + e2y * qy + e2z * qz) * inv;
}

/** Uniform grid of triangles projected on the plane ⟂ pull, for the undercut rays. */
class Grid {
  private cells = new Map<string, Tri[]>();
  private size: number;
  constructor(tris: Tri[], private u: Vec3, private v: Vec3, span: number) {
    this.size = Math.max(span / Math.max(8, Math.sqrt(tris.length)), 1e-6);
    for (const t of tris) {
      let lo0 = Infinity, lo1 = Infinity, hi0 = -Infinity, hi1 = -Infinity;
      for (const i of [t.a, t.b, t.c]) {
        const p: Vec3 = [t.P[i], t.P[i + 1], t.P[i + 2]];
        const s = this.proj(p);
        lo0 = Math.min(lo0, s[0]), hi0 = Math.max(hi0, s[0]), lo1 = Math.min(lo1, s[1]), hi1 = Math.max(hi1, s[1]);
      }
      for (let x = Math.floor(lo0 / this.size); x <= Math.floor(hi0 / this.size); x++)
        for (let y = Math.floor(lo1 / this.size); y <= Math.floor(hi1 / this.size); y++) {
          const k = `${x},${y}`;
          let l = this.cells.get(k);
          if (!l) this.cells.set(k, (l = []));
          l.push(t);
        }
    }
  }
  private proj(p: Vec3): [number, number] {
    return [p[0] * this.u[0] + p[1] * this.u[1] + p[2] * this.u[2], p[0] * this.v[0] + p[1] * this.v[1] + p[2] * this.v[2]];
  }
  query(p: Vec3): Tri[] {
    const s = this.proj(p);
    return this.cells.get(`${Math.floor(s[0] / this.size)},${Math.floor(s[1] / this.size)}`) ?? [];
  }
}

function perp(n: Vec3): Vec3 {
  const a: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const c: Vec3 = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
  const l = Math.hypot(...c);
  return [c[0] / l, c[1] / l, c[2] / l];
}

export function draftAnalysis(meshes: DraftMesh[], opt: DraftOptions): DraftResult {
  const l = Math.hypot(...opt.pull) || 1;
  const d: Vec3 = [opt.pull[0] / l, opt.pull[1] / l, opt.pull[2] / l];
  const thr = Math.abs(opt.threshold);
  // a face facing (or facing away from) the pull direction is parting / top: its angle is ±90°
  const tris: Tri[] = [];
  let span = 1e-6;
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) {
    for (let i = 0; i < m.indices.length; i += 3) tris.push({ a: m.indices[i] * 3, b: m.indices[i + 1] * 3, c: m.indices[i + 2] * 3, P: m.positions });
    for (let i = 0; i < m.positions.length; i += 3)
      for (let k = 0; k < 3; k++) (lo[k] = Math.min(lo[k], m.positions[i + k])), (hi[k] = Math.max(hi[k], m.positions[i + k]));
  }
  if (tris.length) span = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-6);
  const u = perp(d);
  const v: Vec3 = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
  const grid = opt.undercut ? new Grid(tris, u, v, span) : null;
  const eps = span * 1e-5;
  const blocked = (o: Vec3, dir: Vec3, self: Tri): boolean => {
    for (const t of grid!.query(o)) {
      if (t === self) continue;
      const s = rayTri(o, dir, t);
      if (s > eps) return true;
    }
    return false;
  };
  const faces: DraftFace[] = [];
  const area: Record<DraftClass, number> = { positive: 0, negative: 0, insufficient: 0, straddle: 0, undercut: 0 };
  const colors = meshes.map((m) => new Float32Array(m.positions.length));
  meshes.forEach((m, bi) => {
    const P = m.positions, N = m.normals;
    for (let fi = 0; fi * 2 < m.faceRanges.length; fi++) {
      const start = m.faceRanges[fi * 2], count = m.faceRanges[fi * 2 + 1];
      let mn = Infinity, mx = -Infinity, a = 0, under = 0;
      for (let k = start; k < start + count; k += 3) {
        const ia = m.indices[k] * 3, ib = m.indices[k + 1] * 3, ic = m.indices[k + 2] * 3;
        const n: Vec3 = [N[ia] + N[ib] + N[ic], N[ia + 1] + N[ib + 1] + N[ic + 1], N[ia + 2] + N[ib + 2] + N[ic + 2]];
        const nl = Math.hypot(...n) || 1;
        const ang = draftAngle([n[0] / nl, n[1] / nl, n[2] / nl], d);
        mn = Math.min(mn, ang);
        mx = Math.max(mx, ang);
        const e1: Vec3 = [P[ib] - P[ia], P[ib + 1] - P[ia + 1], P[ib + 2] - P[ia + 2]];
        const e2: Vec3 = [P[ic] - P[ia], P[ic + 1] - P[ia + 1], P[ic + 2] - P[ia + 2]];
        const ta = Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]) / 2;
        a += ta;
        if (grid && Math.abs(ang) > 0.5) {
          const c: Vec3 = [(P[ia] + P[ib] + P[ic]) / 3, (P[ia + 1] + P[ib + 1] + P[ic + 1]) / 3, (P[ia + 2] + P[ib + 2] + P[ic + 2]) / 3];
          const dir: Vec3 = ang > 0 ? d : [-d[0], -d[1], -d[2]];
          if (blocked(c, dir, { a: ia, b: ib, c: ic, P })) under += ta;
        }
      }
      if (!count) continue;
      let cls: DraftClass;
      if (under > a * 0.5) cls = "undercut";
      else if (mn >= thr) cls = "positive";
      else if (mx <= -thr) cls = "negative";
      else if (mn > -thr && mx < thr) cls = "insufficient";
      else if (mn <= -thr && mx >= thr) cls = "straddle";
      else cls = "insufficient";
      faces.push({ body: bi, face: fi, cls, min: mn, max: mx, area: a });
      area[cls] += a;
      const col = DRAFT_COLORS[cls];
      for (let k = start; k < start + count; k++) {
        const vi = m.indices[k] * 3;
        colors[bi][vi] = col[0];
        colors[bi][vi + 1] = col[1];
        colors[bi][vi + 2] = col[2];
      }
    }
  });
  return { faces, colors, area };
}
