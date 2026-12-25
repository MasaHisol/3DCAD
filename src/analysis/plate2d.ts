// Plate (constant-thickness, extruded) part -> 2D plane-stress problem for the
// adaptive analysis (adaptive.ts): outline loops from the top face, boundary
// tags from the side faces the supports / loads / thermal conditions were put on.

import type { FeaBoundary, FeaMesh } from "./fea";
import type { ThermalBoundary } from "./advanced";
import type { Bc2D, Domain2D, P2 } from "./adaptive";

export interface PlateProblem {
  dom: Domain2D;
  bc: Bc2D;
  thickness: number;
  /** In-plane axes (indices into x, y, z) and the thickness axis. */
  axes: [number, number, number];
  /** Out-of-plane load components that the plane-stress model ignores (N). */
  ignoredForce: number;
}

/** Throws (Japanese message) when the part is not a plate of constant thickness. */
export function plateProblem(mesh: FeaMesh, bc: FeaBoundary, thermal?: { bc: ThermalBoundary; k: number; alpha: number; Tref: number }): PlateProblem {
  const P = mesh.positions, I = mesh.indices;
  const nt = I.length / 3;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) (lo[k] = Math.min(lo[k], P[i + k])), (hi[k] = Math.max(hi[k], P[i + k]));
  const ext = [0, 1, 2].map((k) => hi[k] - lo[k]);
  const ax = ext.indexOf(Math.min(...ext));
  const [u, v] = [0, 1, 2].filter((k) => k !== ax) as [number, number];
  const thickness = ext[ax];
  const tol = Math.max(...ext) * 1e-6;
  if (!(thickness > 0) || thickness > 0.5 * Math.min(ext[u], ext[v])) throw new Error("板状の部品 (一定の厚さの押し出し形状) を選んでください");
  // weld vertices (faces are tessellated separately)
  const q = (x: number) => Math.round(x / (tol * 10));
  const ids = new Map<string, number>();
  const vid = new Int32Array(P.length / 3);
  const pt: number[][] = [];
  for (let i = 0; i < vid.length; i++) {
    const k = `${q(P[i * 3])},${q(P[i * 3 + 1])},${q(P[i * 3 + 2])}`;
    let id = ids.get(k);
    if (id === undefined) ids.set(k, (id = pt.length)), pt.push([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
    vid[i] = id;
  }
  const top: number[] = [], walls: number[] = [];
  for (let t = 0; t < nt; t++) {
    const a = pt[vid[I[t * 3]]], b = pt[vid[I[t * 3 + 1]]], c = pt[vid[I[t * 3 + 2]]];
    const e1 = [0, 1, 2].map((k) => b[k] - a[k]), e2 = [0, 1, 2].map((k) => c[k] - a[k]);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const len = Math.hypot(n[0], n[1], n[2]);
    if (!len) continue;
    const na = n[ax] / len;
    if (Math.abs(na) > 0.999) {
      const z = (a[ax] + b[ax] + c[ax]) / 3;
      if (Math.abs(z - hi[ax]) < tol * 100) top.push(t);
      else if (Math.abs(z - lo[ax]) > tol * 100) throw new Error("板の上下面が平らでない部品は適応メッシュ解析できません (段差・ポケットがあります)");
    } else if (Math.abs(na) < 1e-3) walls.push(t);
    else throw new Error("側面が傾いた部品は適応メッシュ解析できません (一定の厚さの板を選んでください)");
  }
  // outline: edges used once by the top face triangles
  const use = new Map<string, [number, number]>();
  for (const t of top)
    for (let k = 0; k < 3; k++) {
      const a = vid[I[t * 3 + k]], b = vid[I[t * 3 + ((k + 1) % 3)]];
      const kk = a < b ? `${a},${b}` : `${b},${a}`;
      if (use.has(kk)) use.delete(kk);
      else use.set(kk, [a, b]);
    }
  const nextOf = new Map<number, number>();
  for (const [a, b] of use.values()) nextOf.set(a, b);
  const loops: P2[][] = [];
  const seen = new Set<number>();
  for (const start of nextOf.keys()) {
    if (seen.has(start)) continue;
    const loop: P2[] = [];
    for (let p = start; p !== undefined && !seen.has(p); p = nextOf.get(p)!) {
      seen.add(p);
      loop.push([pt[p][u], pt[p][v]]);
    }
    // drop collinear points (tessellation of straight edges)
    const clean = loop.filter((p, i) => {
      const a = loop[(i + loop.length - 1) % loop.length], b = loop[(i + 1) % loop.length];
      return Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) > tol * Math.hypot(b[0] - a[0], b[1] - a[1]);
    });
    if (clean.length >= 3) loops.push(clean);
  }
  if (!loops.length) throw new Error("板の輪郭を取り出せませんでした");
  const area = (l: P2[]) => l.reduce((s, p, i) => s + (p[0] * l[(i + 1) % l.length][1] - l[(i + 1) % l.length][0] * p[1]) / 2, 0);
  loops.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));

  // tags: which wall triangle carries each outline segment
  const sets: { tag: string; tris: Set<number> }[] = [];
  bc.fixed.forEach((f, i) => sets.push({ tag: `fix${i}`, tris: new Set(f) }));
  bc.loads.forEach((l, i) => sets.push({ tag: `load${i}`, tris: new Set(l.tris) }));
  thermal?.bc.temperature.forEach((s, i) => sets.push({ tag: `temp${i}`, tris: new Set(s.tris) }));
  thermal?.bc.flux.forEach((s, i) => sets.push({ tag: `flux${i}`, tris: new Set(s.tris) }));
  thermal?.bc.convection.forEach((s, i) => sets.push({ tag: `conv${i}`, tris: new Set(s.tris) }));
  const wall2d = walls.map((t) => {
    const ps = [0, 1, 2].map((k) => pt[vid[I[t * 3 + k]]]);
    return { t, ps: ps.map((p) => [p[u], p[v]] as P2) };
  });
  const onSeg = (m: P2, a: P2, b: P2) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    const s = L2 ? Math.max(0, Math.min(1, ((m[0] - a[0]) * dx + (m[1] - a[1]) * dy) / L2)) : 0;
    return Math.hypot(a[0] + s * dx - m[0], a[1] + s * dy - m[1]);
  };
  const tags = loops.map((l) =>
    l.map((p, i) => {
      const q2 = l[(i + 1) % l.length];
      const m: P2 = [(p[0] + q2[0]) / 2, (p[1] + q2[1]) / 2];
      const segLen = Math.hypot(q2[0] - p[0], q2[1] - p[1]);
      for (const w of wall2d) {
        const [a, b, c] = w.ps;
        // a wall triangle projects to a segment: take its two farthest points
        const d = [[a, b], [b, c], [c, a]].sort((x, y) => Math.hypot(y[1][0] - y[0][0], y[1][1] - y[0][1]) - Math.hypot(x[1][0] - x[0][0], x[1][1] - x[0][1]))[0];
        if (onSeg(m, d[0], d[1]) > segLen * 1e-3 + tol) continue;
        const s = sets.find((x) => x.tris.has(w.t));
        if (s) return s.tag;
      }
      return null;
    }),
  );
  let ignoredForce = 0;
  const b2: Bc2D = {
    supports: bc.fixed.map((_, i) => ({ tag: `fix${i}`, ux: true, uy: true })),
    loads: bc.loads.map((l, i) => {
      if (l.force) ignoredForce += Math.abs(l.force[ax]);
      return l.force ? { tag: `load${i}`, force: [l.force[u], l.force[v]] as P2 } : { tag: `load${i}`, pressure: l.pressure ?? 0 };
    }),
  };
  if (thermal)
    b2.thermal = {
      k: thermal.k, alpha: thermal.alpha, Tref: thermal.Tref,
      temperature: thermal.bc.temperature.map((s, i) => ({ tag: `temp${i}`, T: s.T })),
      flux: thermal.bc.flux.map((s, i) => ({ tag: `flux${i}`, Q: s.Q })),
      convection: thermal.bc.convection.map((s, i) => ({ tag: `conv${i}`, hc: s.hc, Tamb: s.Tamb })),
    };
  if (!tags.flat().some((t) => t?.startsWith("fix"))) throw new Error("固定拘束は板の側面 (厚さ方向の面) に設定してください");
  // orientation of the loops is irrelevant for the mesher, but pressure needs outward normals from CCW triangles (handled there)
  return { dom: { loops, tags }, bc: b2, thickness, axes: [u, v, ax], ignoredForce };
}
