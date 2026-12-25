// 段階 7 DFM: geometric queries on display meshes — a BVH for ray casts in any direction,
// per-face statistics, local wall thickness and the sharp concave edges between faces.

type Vec3 = [number, number, number];

export interface DfmFaceInfo {
  type: string;
  normal: Vec3;
  center: Vec3;
  axis?: { origin: Vec3; dir: Vec3; radius: number };
}

export interface DfmMesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  faceRanges: Int32Array;
  faces: DfmFaceInfo[];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const V3 = { sub, dot, cross, len, norm };

/** One triangle of the model with its body / face. */
export interface Tri {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  n: Vec3;
  area: number;
  body: number;
  face: number;
}

interface Node {
  lo: Vec3;
  hi: Vec3;
  l?: Node;
  r?: Node;
  tris?: Tri[];
}

export interface Hit {
  t: number;
  tri: Tri;
}

/** Bounding volume hierarchy over the triangles of all bodies. */
export class Bvh {
  readonly root: Node;
  constructor(readonly tris: Tri[]) {
    this.root = this.build(tris, 0);
  }
  private build(ts: Tri[], depth: number): Node {
    const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const t of ts)
      for (const p of [t.a, t.b, t.c])
        for (let k = 0; k < 3; k++) (lo[k] = Math.min(lo[k], p[k])), (hi[k] = Math.max(hi[k], p[k]));
    if (ts.length <= 8 || depth > 40) return { lo, hi, tris: ts };
    const ax = [0, 1, 2].reduce((m, k) => (hi[k] - lo[k] > hi[m] - lo[m] ? k : m), 0);
    const c = (t: Tri) => t.a[ax] + t.b[ax] + t.c[ax];
    const s = [...ts].sort((p, q) => c(p) - c(q));
    const mid = s.length >> 1;
    return { lo, hi, l: this.build(s.slice(0, mid), depth + 1), r: this.build(s.slice(mid), depth + 1) };
  }
  /** Nearest hit along o + t·d (t > tMin), optionally skipping triangles. */
  cast(o: Vec3, d: Vec3, tMin = 1e-6, skip?: (t: Tri) => boolean): Hit | null {
    let best: Hit | null = null;
    const inv: Vec3 = [1 / d[0], 1 / d[1], 1 / d[2]];
    const stack: Node[] = [this.root];
    while (stack.length) {
      const n = stack.pop()!;
      let t0 = tMin, t1 = best ? best.t : Infinity;
      let miss = false;
      for (let k = 0; k < 3 && !miss; k++) {
        let a = (n.lo[k] - o[k]) * inv[k], b = (n.hi[k] - o[k]) * inv[k];
        if (Number.isNaN(a) || Number.isNaN(b)) {
          if (o[k] < n.lo[k] || o[k] > n.hi[k]) miss = true;
          continue;
        }
        if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a - 1e-9);
        t1 = Math.min(t1, b + 1e-9);
        if (t0 > t1) miss = true;
      }
      if (miss) continue;
      if (n.tris) {
        for (const tri of n.tris) {
          if (skip?.(tri)) continue;
          const t = rayTri(o, d, tri);
          if (t > tMin && (!best || t < best.t)) best = { t, tri };
        }
      } else stack.push(n.l!, n.r!);
    }
    return best;
  }
}

function rayTri(o: Vec3, d: Vec3, t: Tri): number {
  const e1 = sub(t.b, t.a), e2 = sub(t.c, t.a);
  const p = cross(d, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-14) return -1;
  const inv = 1 / det;
  const s = sub(o, t.a);
  const u = dot(s, p) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return -1;
  const q = cross(s, e1);
  const v = dot(d, q) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return -1;
  return dot(e2, q) * inv;
}

export interface FaceStat {
  body: number;
  face: number;
  info: DfmFaceInfo;
  area: number;
  /** Area-weighted centroid (may lie off a curved face). */
  centroid: Vec3;
  tris: Tri[];
  lo: Vec3;
  hi: Vec3;
}

export interface MeshModel {
  bodies: DfmMesh[];
  tris: Tri[];
  faces: FaceStat[];
  bvh: Bvh;
  lo: Vec3;
  hi: Vec3;
  diag: number;
}

export function meshModel(bodies: DfmMesh[]): MeshModel {
  const tris: Tri[] = [];
  const faces: FaceStat[] = [];
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  bodies.forEach((m, bi) => {
    const P = m.positions, I = m.indices;
    const v = (i: number): Vec3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
    for (let f = 0; f < m.faceRanges.length / 2; f++) {
      const st = m.faceRanges[2 * f], cnt = m.faceRanges[2 * f + 1];
      const ft: Tri[] = [];
      let area = 0;
      const c: Vec3 = [0, 0, 0];
      const flo: Vec3 = [Infinity, Infinity, Infinity], fhi: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (let k = st; k + 2 < st + cnt; k += 3) {
        const a = v(I[k]), b = v(I[k + 1]), cc = v(I[k + 2]);
        const cr = cross(sub(b, a), sub(cc, a));
        const ar = len(cr) / 2;
        if (ar < 1e-12) continue;
        const tri: Tri = { a, b, c: cc, n: norm(cr), area: ar, body: bi, face: f };
        // orient by the mesh normals (outward)
        const vn: Vec3 = [m.normals[3 * I[k]] + m.normals[3 * I[k + 1]] + m.normals[3 * I[k + 2]], m.normals[3 * I[k] + 1] + m.normals[3 * I[k + 1] + 1] + m.normals[3 * I[k + 2] + 1], m.normals[3 * I[k] + 2] + m.normals[3 * I[k + 1] + 2] + m.normals[3 * I[k + 2] + 2]];
        if (dot(vn, tri.n) < 0) tri.n = [-tri.n[0], -tri.n[1], -tri.n[2]];
        ft.push(tri);
        tris.push(tri);
        area += ar;
        for (let q = 0; q < 3; q++) {
          c[q] += ((a[q] + b[q] + cc[q]) / 3) * ar;
          for (const p of [a, b, cc]) (flo[q] = Math.min(flo[q], p[q])), (fhi[q] = Math.max(fhi[q], p[q]));
        }
      }
      for (let q = 0; q < 3; q++) (lo[q] = Math.min(lo[q], flo[q])), (hi[q] = Math.max(hi[q], fhi[q]));
      faces.push({ body: bi, face: f, info: m.faces[f] ?? { type: "UNKNOWN", normal: [0, 0, 1], center: [0, 0, 0] }, area, centroid: area > 0 ? [c[0] / area, c[1] / area, c[2] / area] : [0, 0, 0], tris: ft, lo: flo, hi: fhi });
    }
  });
  return { bodies, tris, faces, bvh: new Bvh(tris), lo, hi, diag: len(sub(hi, lo)) };
}

const tc = (t: Tri): Vec3 => [(t.a[0] + t.b[0] + t.c[0]) / 3, (t.a[1] + t.b[1] + t.c[1]) / 3, (t.a[2] + t.b[2] + t.c[2]) / 3];
export const triCentroid = tc;

/** Up to n of the face's largest triangles (sample points). */
export function samples(f: FaceStat, n = 6): Tri[] {
  if (f.tris.length <= n) return f.tris;
  return [...f.tris].sort((a, b) => b.area - a.area).slice(0, n);
}

function perpPair(n: Vec3): [Vec3, Vec3] {
  const a: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = norm(cross(n, a));
  return [u, cross(n, u)];
}

/**
 * Local wall thickness at a surface point with outward normal n: the smallest of the
 * distance through the material along −n, the depth reached by rays tilted 30° from −n
 * (projected on n — near an inscribed-ball estimate, so a thin rib behind a wall does not
 * count as thick) and the narrowest width across (rays ±u, ±v just inside the surface), so
 * a rib's top face measures the rib, not its height.
 */
export function localThickness(m: MeshModel, p: Vec3, n: Vec3): { t: number; normal: number; width: number; hits: Hit[] } {
  const eps = Math.max(1e-4, m.diag * 1e-5);
  const o: Vec3 = [p[0] - n[0] * eps, p[1] - n[1] * eps, p[2] - n[2] * eps];
  const back: Vec3 = [-n[0], -n[1], -n[2]];
  const h = m.bvh.cast(o, back, 0);
  const tn = h ? h.t + eps : Infinity;
  const [u, v] = perpPair(n);
  let tc = Infinity;
  const c30 = Math.cos(Math.PI / 6), s30 = 0.5;
  for (const w of [u, v, [-u[0], -u[1], -u[2]] as Vec3, [-v[0], -v[1], -v[2]] as Vec3]) {
    const d: Vec3 = [back[0] * c30 + w[0] * s30, back[1] * c30 + w[1] * s30, back[2] * c30 + w[2] * s30];
    const hh = m.bvh.cast(o, d, 0);
    // only the opposite wall counts (a hit on a side face near an edge is not a thickness)
    if (hh && dot(hh.tri.n, n) < -0.7) tc = Math.min(tc, hh.t * c30 + eps);
  }
  const inset = Math.min(tn / 2, Math.max(eps * 10, m.diag * 1e-3));
  const q: Vec3 = [p[0] - n[0] * inset, p[1] - n[1] * inset, p[2] - n[2] * inset];
  let width = Infinity;
  const hits: Hit[] = [];
  for (const w of [u, v]) {
    const a = m.bvh.cast(q, w, 0), b = m.bvh.cast(q, [-w[0], -w[1], -w[2]], 0);
    if (a && b && a.t + b.t < width) {
      width = a.t + b.t;
      hits.length = 0;
      hits.push(a, b);
    }
  }
  return { t: Math.min(tn, tc, width), normal: Math.min(tn, tc), width, hits };
}

/** Sample points spread over a face (about n, area-proportional, inside its triangles). */
export function facePoints(f: FaceStat, n = 24): { p: Vec3; tri: Tri }[] {
  const out: { p: Vec3; tri: Tri }[] = [];
  for (const t of f.tris) {
    const want = Math.max(1, Math.round((t.area / (f.area || 1)) * n));
    const L = Math.max(1, Math.ceil((Math.sqrt(8 * want + 1) - 1) / 2));
    for (let i = 0; i < L; i++)
      for (let j = 0; j < L - i; j++) {
        const a = (i + 1 / 3) / L, b = (j + 1 / 3) / L, c = 1 - a - b;
        out.push({ p: [t.a[0] * c + t.b[0] * a + t.c[0] * b, t.a[1] * c + t.b[1] * a + t.c[1] * b, t.a[2] * c + t.b[2] * a + t.c[2] * b], tri: t });
      }
  }
  return out;
}

/** Whether the ray from a face point along d leaves the model (nothing in the way). */
export function visible(m: MeshModel, tri: Tri, d: Vec3): boolean {
  const eps = Math.max(1e-4, m.diag * 1e-5);
  const c = tc(tri);
  const o: Vec3 = [c[0] + tri.n[0] * eps + d[0] * eps, c[1] + tri.n[1] * eps + d[1] * eps, c[2] + tri.n[2] * eps + d[2] * eps];
  return !m.bvh.cast(o, d, 0, (t) => t.body === tri.body && t.face === tri.face && dot(t.n, d) > 0.999);
}

export interface SharpEdge {
  body: number;
  faces: [number, number];
  a: Vec3;
  b: Vec3;
  dir: Vec3;
  length: number;
  /** Concave (internal) corner: the faces meet at < 180° on the material side' complement. */
  concave: boolean;
  /** Angle between the face normals (deg; 0 = tangent). */
  angle: number;
}

/**
 * Straight edges between two faces of a body, found from shared boundary segments of the
 * tessellation. Segments of one face pair are merged; only the longest straight run is kept.
 */
export function sharpEdges(m: MeshModel, minAngle = 30): SharpEdge[] {
  const q = (p: Vec3) => p.map((v) => Math.round(v * 1e4)).join(",");
  const out: SharpEdge[] = [];
  m.bodies.forEach((_, bi) => {
    const seg = new Map<string, { face: number; tri: Tri; a: Vec3; b: Vec3 }[]>();
    for (const f of m.faces) {
      if (f.body !== bi) continue;
      for (const t of f.tris)
        for (const [a, b] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]] as [Vec3, Vec3][]) {
          const ka = q(a), kb = q(b);
          const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
          let l = seg.get(k);
          if (!l) seg.set(k, (l = []));
          l.push({ face: f.face, tri: t, a, b });
        }
    }
    const pairs = new Map<string, { f: [number, number]; segs: { a: Vec3; b: Vec3; t1: Tri; t2: Tri }[] }>();
    for (const l of seg.values()) {
      if (l.length !== 2 || l[0].face === l[1].face) continue;
      const [x, y] = l[0].face < l[1].face ? [l[0], l[1]] : [l[1], l[0]];
      const k = `${x.face}|${y.face}`;
      let p = pairs.get(k);
      if (!p) pairs.set(k, (p = { f: [x.face, y.face], segs: [] }));
      p.segs.push({ a: x.a, b: x.b, t1: x.tri, t2: y.tri });
    }
    for (const p of pairs.values()) {
      // group collinear segments by direction
      const s0 = p.segs[0];
      const dir = norm(sub(s0.b, s0.a));
      const straight = p.segs.filter((s) => Math.abs(dot(norm(sub(s.b, s.a)), dir)) > 0.999);
      if (!straight.length) continue;
      let tMin = Infinity, tMax = -Infinity;
      for (const s of straight)
        for (const pt of [s.a, s.b]) {
          const t = dot(sub(pt, s0.a), dir);
          (tMin = Math.min(tMin, t)), (tMax = Math.max(tMax, t));
        }
      const n1 = s0.t1.n, n2 = s0.t2.n;
      const ang = (Math.acos(Math.max(-1, Math.min(1, dot(n1, n2)))) * 180) / Math.PI;
      if (ang < minAngle) continue;
      // concave when face 2 lies on the outer side of face 1
      const c2 = tc(s0.t2), mid: Vec3 = [(s0.a[0] + s0.b[0]) / 2, (s0.a[1] + s0.b[1]) / 2, (s0.a[2] + s0.b[2]) / 2];
      const concave = dot(sub(c2, mid), n1) > 1e-9;
      const a: Vec3 = [s0.a[0] + dir[0] * tMin, s0.a[1] + dir[1] * tMin, s0.a[2] + dir[2] * tMin];
      const b: Vec3 = [s0.a[0] + dir[0] * tMax, s0.a[1] + dir[1] * tMax, s0.a[2] + dir[2] * tMax];
      out.push({ body: bi, faces: p.f, a, b, dir, length: tMax - tMin, concave, angle: ang });
    }
  });
  return out;
}
