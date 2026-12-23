// Joint reaction forces (機構シミュレーション) from recorded poses, for
// tree-shaped mechanisms: each moving component hangs from the ground via one
// constraint (the first found by breadth-first search). The force a joint
// carries is the sum over the bodies beyond it of m·(a_cg − g) − F_ext.
// Forces only (moments are not reported). SI output (N).

import { worldPointMm, type BodyMass, type ExtLoad, type Frame, type V3 } from "../dynamics";

export interface JointLink {
  id: string;
  a: string;
  b: string;
}

/** Parent joint of every component reachable from a grounded one. */
export function jointTree(comps: { id: string; grounded: boolean }[], joints: JointLink[]): Map<string, { joint: string; parent: string }> {
  const out = new Map<string, { joint: string; parent: string }>();
  const seen = new Set(comps.filter((c) => c.grounded).map((c) => c.id));
  let queue = [...seen];
  while (queue.length) {
    const next: string[] = [];
    for (const p of queue)
      for (const j of joints) {
        const o = j.a === p ? j.b : j.b === p ? j.a : null;
        if (!o || seen.has(o)) continue;
        seen.add(o);
        out.set(o, { joint: j.id, parent: p });
        next.push(o);
      }
    queue = next;
  }
  return out;
}

/** Reaction force magnitude per joint id, one value per frame. */
export function jointReactions(frames: Frame[], bodies: BodyMass[], gravity: V3, loads: ExtLoad[], tree: Map<string, { joint: string; parent: string }>): Map<string, number[]> {
  const n = frames.length;
  const com = (i: number, b: BodyMass): V3 => {
    const m = frames[i].mats.get(b.id);
    return m ? (worldPointMm(m, b.com).map((v) => v / 1000) as V3) : [0, 0, 0];
  };
  const acc = (i: number, b: BodyMass): V3 => {
    if (n < 3) return [0, 0, 0];
    const k = Math.min(n - 2, Math.max(1, i));
    const t0 = frames[k - 1].t, t1 = frames[k].t, t2 = frames[k + 1].t;
    const p0 = com(k - 1, b), p1 = com(k, b), p2 = com(k + 1, b);
    return [0, 1, 2].map((d) => (2 * ((p2[d] - p1[d]) / (t2 - t1 || 1e-12) - (p1[d] - p0[d]) / (t1 - t0 || 1e-12))) / (t2 - t0 || 1e-12)) as V3;
  };
  const out = new Map<string, number[]>();
  for (const { joint } of tree.values()) out.set(joint, new Array<number>(n).fill(0));
  const subtree = (id: string): string[] => [id, ...[...tree].filter(([, v]) => v.parent === id).flatMap(([c]) => subtree(c))];
  for (let i = 0; i < n; i++) {
    const own = new Map<string, V3>();
    for (const b of bodies) {
      const a = acc(i, b);
      const f: V3 = [0, 1, 2].map((d) => b.mass * (a[d] - gravity[d])) as V3;
      for (const L of loads) if (L.kind === "force" && L.comp === b.id) for (let d = 0; d < 3; d++) f[d] -= L.vec[d];
      own.set(b.id, f);
    }
    for (const [c, { joint }] of tree) {
      const s: V3 = [0, 0, 0];
      for (const id of subtree(c)) {
        const f = own.get(id);
        if (f) for (let d = 0; d < 3; d++) s[d] += f[d];
      }
      out.get(joint)![i] = Math.hypot(...s);
    }
  }
  return out;
}
