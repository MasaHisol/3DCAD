// Sketch blocks (スケッチ ブロック): a named group of sketch entities that is
// moved and inserted as one rigid unit. Points of a block are held by the
// solver (see `blockHold`), so dimensions outside the block cannot deform it;
// `moveBlock` applies a rigid transform, `insertBlock` copies the geometry and
// the internal constraints as a new instance.

import type { SketchBlock, SketchFeature, SkConstraint, SkEntity, SkPoint } from "../core/types";

const newId = (p: string) => `${p}${Math.random().toString(36).slice(2, 9)}`;

/** All point ids used by the given entities (end points, centres, the points themselves). */
export function pointsOf(sk: SketchFeature, ids: Iterable<string>): Set<string> {
  const ents = new Map(sk.entities.map((e) => [e.id, e]));
  const out = new Set<string>();
  for (const id of ids) {
    const e = ents.get(id);
    if (!e) continue;
    if (e.type === "point") out.add(e.id);
    else if (e.type === "line") out.add(e.p1).add(e.p2);
    else if (e.type === "circle") out.add(e.c);
    else out.add(e.c).add(e.p1).add(e.p2);
  }
  return out;
}

/** Points the solver must hold because they belong to a (rigid) block. */
export function blockHold(sk: SketchFeature): Set<string> {
  const out = new Set<string>();
  for (const b of sk.blocks ?? []) for (const p of pointsOf(sk, b.entities)) out.add(p);
  return out;
}

/** Group entities into a new block (entities already in a block are taken out of it). */
export function createBlock(sk: SketchFeature, ids: string[], name?: string): SketchBlock | null {
  const valid = ids.filter((id) => sk.entities.some((e) => e.id === id && !e.ref));
  if (!valid.length) return null;
  // include the points of the curves so the whole shape moves together
  const all = [...new Set([...valid, ...pointsOf(sk, valid)])];
  sk.blocks ??= [];
  for (const b of sk.blocks) b.entities = b.entities.filter((e) => !all.includes(e));
  sk.blocks = sk.blocks.filter((b) => b.entities.length);
  const block: SketchBlock = { id: newId("blk"), name: name || `ブロック${sk.blocks.length + 1}`, entities: all };
  sk.blocks.push(block);
  return block;
}

export function explodeBlock(sk: SketchFeature, id: string): boolean {
  const n = sk.blocks?.length ?? 0;
  sk.blocks = (sk.blocks ?? []).filter((b) => b.id !== id);
  return sk.blocks.length < n;
}

/** Centroid of the block's points. */
export function blockCenter(sk: SketchFeature, b: SketchBlock): [number, number] {
  const pts = [...pointsOf(sk, b.entities)].map((id) => sk.entities.find((e) => e.id === id) as SkPoint);
  const n = pts.length || 1;
  return [pts.reduce((s, p) => s + p.x, 0) / n, pts.reduce((s, p) => s + p.y, 0) / n];
}

/** Rigid move: translate by (dx, dy) and rotate by `deg` around the block centre. */
export function moveBlock(sk: SketchFeature, id: string, dx: number, dy: number, deg = 0): boolean {
  const b = sk.blocks?.find((x) => x.id === id);
  if (!b) return false;
  const [cx, cy] = blockCenter(sk, b);
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  for (const pid of pointsOf(sk, b.entities)) {
    const p = sk.entities.find((e) => e.id === pid) as SkPoint;
    if (p.fixed || p.ref) continue;
    const x = p.x - cx, y = p.y - cy;
    p.x = cx + c * x - s * y + dx;
    p.y = cy + s * x + c * y + dy;
  }
  return true;
}

/** Insert a copy of a block offset by (dx, dy); internal constraints are copied too. */
export function insertBlock(sk: SketchFeature, id: string, dx: number, dy: number): SketchBlock | null {
  const b = sk.blocks?.find((x) => x.id === id);
  if (!b) return null;
  const map = new Map<string, string>();
  for (const eid of b.entities) map.set(eid, newId("e"));
  const ents = new Map(sk.entities.map((e) => [e.id, e]));
  const m = (x: string) => map.get(x) ?? x;
  const copies: SkEntity[] = [];
  for (const eid of b.entities) {
    const e = ents.get(eid);
    if (!e) continue;
    const c = structuredClone(e) as SkEntity;
    c.id = m(e.id);
    if (c.type === "point") (c.x += dx), (c.y += dy), delete c.fixed;
    else if (c.type === "line") (c.p1 = m(c.p1)), (c.p2 = m(c.p2));
    else if (c.type === "circle") c.c = m(c.c);
    else (c.c = m(c.c)), (c.p1 = m(c.p1)), (c.p2 = m(c.p2));
    copies.push(c);
  }
  sk.entities.push(...copies);
  const cons: SkConstraint[] = sk.constraints.filter((c) => c.type !== "fix" && c.refs.every((r) => map.has(r))).map((c) => ({ id: newId("c"), type: c.type, refs: c.refs.map(m) }));
  sk.constraints.push(...cons);
  const inst: SketchBlock = { id: newId("blk"), name: `${b.name} (挿入)`, entities: copies.map((c) => c.id), source: b.source ?? b.id };
  sk.blocks!.push(inst);
  return inst;
}
