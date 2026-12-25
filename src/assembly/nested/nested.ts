// Nested assemblies (U1, stage 5): sub-assemblies inside an assembly.
//
// The hierarchy is the component `path` (sub-assembly names, top first) that the
// browser tree and STEP import already use; `doc.subassemblies` adds a record per
// level (placement of its origin in the assembly, source file, rigid / flexible).
// Component matrices stay absolute (part -> top assembly), so the solver works
// on one flat list and mates may join components of any level. A rigid
// sub-assembly moves as one body: solve() adds hidden rigid joints for it.
import * as THREE from "three";
import { uid } from "../../core/document";
import type { SolverConstraint } from "../solver";
import { IDENTITY, type AsmComponent, type AsmConstraint, type AssemblyDocument } from "../types";

export interface AsmSub {
  /** Sub-assembly names from the top level down (this sub-assembly last). */
  path: string[];
  /** Placement of the sub-assembly origin in the top assembly (column-major). */
  matrix: number[];
  /** .3dca file it was placed from. */
  source?: string;
  /** Flexible: its components keep their own degrees of freedom in the parent. */
  flexible?: boolean;
}

export const pathKey = (p: readonly string[]) => p.join("\u0001");
const m4 = (a: number[]) => new THREE.Matrix4().fromArray(a);
const startsWith = (p: readonly string[] | undefined, pre: readonly string[]) => !!p && p.length >= pre.length && pre.every((n, i) => p[i] === n);

/** Every sub-assembly level present in the document (records + paths of components), top first. */
export function listSubs(doc: AssemblyDocument): AsmSub[] {
  const out = new Map<string, AsmSub>();
  for (const s of doc.subassemblies ?? []) out.set(pathKey(s.path), s);
  for (const c of doc.components)
    for (let d = 1; d <= (c.path?.length ?? 0); d++) {
      const p = c.path!.slice(0, d);
      if (!out.has(pathKey(p))) out.set(pathKey(p), { path: p, matrix: IDENTITY.slice() });
    }
  return [...out.values()].sort((a, b) => a.path.length - b.path.length);
}

export function subOf(doc: AssemblyDocument, path: readonly string[]): AsmSub | undefined {
  return listSubs(doc).find((s) => pathKey(s.path) === pathKey(path));
}

/** Components inside a sub-assembly (all levels below). */
export function compsIn(doc: AssemblyDocument, path: readonly string[]): AsmComponent[] {
  return doc.components.filter((c) => startsWith(c.path, path));
}

/** Depth of the hierarchy (0 = flat; a part directly in a sub-assembly of the top = 2 levels). */
export function hierarchyDepth(doc: AssemblyDocument): number {
  return 1 + Math.max(0, ...doc.components.map((c) => c.path?.length ?? 0));
}

const uniqueName = (doc: AssemblyDocument, parent: string[], base: string) => {
  const used = new Set(listSubs(doc).filter((s) => s.path.length === parent.length + 1 && startsWith(s.path, parent)).map((s) => s.path[parent.length]));
  if (!used.has(base)) return base;
  // 「名前:1」 counts up (名前:2 …), other names get a suffix
  const m = /^(.*):(\d+)$/.exec(base);
  const stem = m ? m[1] : base;
  for (let i = m ? Number(m[2]) + 1 : 2; ; i++) if (!used.has(`${stem}:${i}`)) return `${stem}:${i}`;
};

/** Longest common path of the components (the level a new sub-assembly goes in). */
export function commonPath(comps: AsmComponent[]): string[] {
  if (!comps.length) return [];
  const first = comps[0].path ?? [];
  let n = first.length;
  for (const c of comps) {
    const p = c.path ?? [];
    let i = 0;
    while (i < n && i < p.length && p[i] === first[i]) i++;
    n = i;
  }
  return first.slice(0, n);
}

/**
 * Groups components into a new sub-assembly (in their common level); the
 * origin is placed at the first component's. Mutates `doc`, returns the path.
 */
export function createSubassembly(doc: AssemblyDocument, compIds: string[], name = "サブアセンブリ"): string[] {
  const set = new Set(compIds);
  const comps = doc.components.filter((c) => set.has(c.id));
  if (!comps.length) throw new Error("コンポーネントを選択してください");
  const parent = commonPath(comps);
  const path = [...parent, uniqueName(doc, parent, name)];
  doc.subassemblies = [...(doc.subassemblies ?? []), { path, matrix: comps[0].matrix.slice() }];
  // subs of the moved components' own level move along (their path is rewritten)
  const rewrite = (p: string[] | undefined) => [...path, ...(p ?? []).slice(parent.length)];
  const movedSubs = new Set<string>();
  for (const c of comps) for (let d = parent.length + 1; d <= (c.path?.length ?? 0); d++) movedSubs.add(pathKey(c.path!.slice(0, d)));
  for (const s of doc.subassemblies) if (movedSubs.has(pathKey(s.path))) s.path = rewrite(s.path);
  for (const c of comps) c.path = rewrite(c.path);
  return path;
}

/** Dissolves a sub-assembly: its contents move one level up. */
export function dissolveSubassembly(doc: AssemblyDocument, path: string[]) {
  const n = path.length;
  const up = (p: string[]) => [...p.slice(0, n - 1), ...p.slice(n)];
  for (const c of compsIn(doc, path)) {
    const p = up(c.path!);
    if (p.length) c.path = p;
    else delete c.path;
  }
  doc.subassemblies = (doc.subassemblies ?? []).filter((s) => pathKey(s.path) !== pathKey(path)).map((s) => (startsWith(s.path, path) ? { ...s, path: up(s.path) } : s));
}

/** Renames a sub-assembly level (paths of its contents follow). */
export function renameSubassembly(doc: AssemblyDocument, path: string[], name: string) {
  const parent = path.slice(0, -1);
  const to = [...parent, uniqueName(doc, parent, name)];
  const re = (p: string[]) => [...to, ...p.slice(path.length)];
  for (const c of compsIn(doc, path)) c.path = re(c.path!);
  doc.subassemblies = listSubs(doc).map((s) => (startsWith(s.path, path) ? { ...s, path: re(s.path) } : s));
  return to;
}

/** Moves a sub-assembly (and everything in it) by a world transform `delta` (applied on the left). */
export function transformSubassembly(doc: AssemblyDocument, path: string[], delta: number[]) {
  const d = m4(delta);
  for (const c of compsIn(doc, path)) c.matrix = d.clone().multiply(m4(c.matrix)).toArray();
  doc.subassemblies = listSubs(doc).map((s) => (startsWith(s.path, path) ? { ...s, matrix: d.clone().multiply(m4(s.matrix)).toArray() } : s));
}

/**
 * Places another assembly as a sub-assembly: its parts, components (under
 * [...parent, name]), mates, patterns' instances and its own sub-assemblies are
 * merged with fresh ids, transformed by `matrix`. Returns the new level's path.
 */
export function insertAssembly(doc: AssemblyDocument, child: AssemblyDocument, opts: { name?: string; matrix?: number[]; parent?: string[]; source?: string } = {}): string[] {
  const parent = opts.parent ?? [];
  const path = [...parent, uniqueName(doc, parent, opts.name ?? child.name)];
  const M = m4(opts.matrix ?? IDENTITY);
  const partIds = new Map<string, string>();
  for (const p of child.parts) {
    // the same part already in the assembly (same content): shared
    const same = doc.parts.find((q) => q.kind === p.kind && q.name === p.name && JSON.stringify(q.doc?.features ?? q.step) === JSON.stringify(p.doc?.features ?? p.step) && JSON.stringify(q.doc?.params.map((x) => x.expr)) === JSON.stringify(p.doc?.params.map((x) => x.expr)));
    if (same) partIds.set(p.id, same.id);
    else {
      const id = uid("pt");
      partIds.set(p.id, id);
      doc.parts.push({ ...structuredClone(p), id });
    }
  }
  const compIds = new Map<string, string>();
  for (const c of child.components) {
    const id = uid("cm");
    compIds.set(c.id, id);
    const { patternOf: _p, ...rest } = structuredClone(c);
    void _p;
    doc.components.push({ ...rest, id, partId: partIds.get(c.partId)!, matrix: M.clone().multiply(m4(c.matrix)).toArray(), grounded: false, path: [...path, ...(c.path ?? [])] });
  }
  const cid = (id: string) => compIds.get(id) ?? id;
  for (const k of child.constraints) {
    const n: AsmConstraint = structuredClone(k);
    n.id = uid("ac");
    n.a.comp = cid(k.a.comp);
    n.b.comp = cid(k.b.comp);
    doc.constraints.push(n);
  }
  // parameters used by the child's mate offsets (names not taken yet)
  const have = new Set(doc.params.map((p) => p.name));
  for (const p of child.params) if (!have.has(p.name)) doc.params.push(structuredClone(p));
  const subs = [{ path, matrix: M.toArray(), ...(opts.source ? { source: opts.source } : {}) }];
  for (const s of listSubs(child)) subs.push({ ...s, path: [...path, ...s.path], matrix: M.clone().multiply(m4(s.matrix)).toArray() });
  doc.subassemblies = [...(doc.subassemblies ?? []), ...subs];
  return path;
}

/** A sub-assembly as a standalone assembly document (its own file; components relative to its origin). */
export function extractSubassembly(doc: AssemblyDocument, path: string[]): AssemblyDocument {
  const sub = subOf(doc, path);
  const inv = m4(sub?.matrix ?? IDENTITY).invert();
  const comps = compsIn(doc, path);
  const ids = new Set(comps.map((c) => c.id));
  const partIds = new Set(comps.map((c) => c.partId));
  const rel = (p: string[]) => p.slice(path.length);
  const out: AssemblyDocument = {
    format: "3dcad-assembly",
    version: 1,
    name: path[path.length - 1],
    parts: structuredClone(doc.parts.filter((p) => partIds.has(p.id))),
    components: comps.map((c, i) => {
      const { path: p, ...rest } = structuredClone(c);
      const r = rel(p!);
      return { ...rest, matrix: inv.clone().multiply(m4(c.matrix)).toArray(), grounded: i === 0, ...(r.length ? { path: r } : {}) };
    }),
    constraints: structuredClone(doc.constraints.filter((k) => ids.has(k.a.comp) && ids.has(k.b.comp))),
    params: structuredClone(doc.params),
    iprops: { パーツ番号: path[path.length - 1], 説明: "", 設計者: "", 作成日: new Date().toISOString().slice(0, 10) },
  };
  const subs = listSubs(doc).filter((s) => s.path.length > path.length && startsWith(s.path, path));
  if (subs.length) out.subassemblies = subs.map((s) => ({ ...s, path: rel(s.path), matrix: inv.clone().multiply(m4(s.matrix)).toArray() }));
  return out;
}

/**
 * Hidden rigid joints that keep each rigid sub-assembly one body in the
 * solver (the first component of the level is the anchor; nested rigid
 * levels are covered by their own anchors).
 */
export function rigidSubJoints(doc: AssemblyDocument, editing: string[] | null = null): SolverConstraint[] {
  const out: SolverConstraint[] = [];
  // the level being edited in place (and the levels above it) are flexible while editing
  const flexible = new Set(listSubs(doc).filter((s) => s.flexible || (editing && startsWith(editing, s.path))).map((s) => pathKey(s.path)));
  // a component belongs to the outermost rigid level whose chain above it is rigid
  const groups = new Map<string, AsmComponent[]>();
  for (const c of doc.components) {
    const p = c.path ?? [];
    for (let d = 1; d <= p.length; d++) {
      const k = pathKey(p.slice(0, d));
      if (flexible.has(k)) continue;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(c);
      break;
    }
  }
  const g = { geom: "plane" as const, point: [0, 0, 0] as [number, number, number], dir: [0, 0, 1] as [number, number, number] };
  for (const comps of groups.values()) {
    if (comps.length < 2) continue;
    const a = comps[0];
    const ia = m4(a.matrix).invert();
    for (const b of comps.slice(1)) out.push({ type: "rigid", a: { ...g, comp: a.id }, b: { ...g, comp: b.id }, value: 0, rel: ia.clone().multiply(m4(b.matrix)).toArray() });
  }
  return out;
}

/** Keeps sub-assembly origins attached to their anchor component after a solve (rigid levels). */
export function followSubs(doc: AssemblyDocument, before: Map<string, number[]>): AsmSub[] | null {
  const subs = doc.subassemblies;
  if (!subs?.length) return null;
  let changed = false;
  const next = subs.map((s) => {
    const anchor = compsIn(doc, s.path)[0];
    const old = anchor && before.get(anchor.id);
    if (!anchor || !old) return s;
    const delta = m4(anchor.matrix).multiply(m4(old).invert());
    const m = delta.multiply(m4(s.matrix)).toArray();
    if (m.every((v, i) => Math.abs(v - s.matrix[i]) < 1e-9)) return s;
    changed = true;
    return { ...s, matrix: m };
  });
  return changed ? next : null;
}

// ------------------------------------------------------------ STEP tree ---

/** Assembly tree for the STEP writer: sub-assemblies placed in their parent, leaves = component index. */
export interface ExportNode {
  name: string;
  product: string;
  /** Placement relative to the parent node (column-major). */
  matrix: number[];
  /** Index into the exported component list (leaf). */
  comp?: number;
  children: ExportNode[];
}

export function exportTree(doc: AssemblyDocument, comps: AsmComponent[] = doc.components): ExportNode[] {
  const subs = new Map(listSubs(doc).map((s) => [pathKey(s.path), s]));
  const world = (p: string[]) => m4(subs.get(pathKey(p))?.matrix ?? IDENTITY);
  const roots: ExportNode[] = [];
  const nodes = new Map<string, ExportNode>();
  const level = (p: string[]): ExportNode[] => {
    if (!p.length) return roots;
    const k = pathKey(p);
    let n = nodes.get(k);
    if (!n) {
      const parentM = world(p.slice(0, -1));
      const name = p[p.length - 1];
      // product named without the instance suffix (ホイール組:1 -> ホイール組)
      const base = name.replace(/:\d+$/, "");
      n = { name, product: base, matrix: (p.length > 1 ? parentM.invert() : new THREE.Matrix4()).multiply(world(p)).toArray(), children: [] };
      nodes.set(k, n);
      level(p.slice(0, -1)).push(n);
    }
    return n.children;
  };
  comps.forEach((c, i) => {
    const p = c.path ?? [];
    const inv = p.length ? world(p).invert() : new THREE.Matrix4();
    level(p).push({ name: c.name, product: c.name, matrix: inv.multiply(m4(c.matrix)).toArray(), comp: i, children: [] });
  });
  return roots;
}

/** Sub-assembly records (world placements) from an imported STEP tree, for the given path prefix drop. */
export function subsFromStepTree(tree: { name: string; matrix: number[]; part?: number; children: unknown[] }[], drop = 1): AsmSub[] {
  type N = { name: string; matrix: number[]; part?: number; children: N[] };
  const out: AsmSub[] = [];
  const walk = (n: N, path: string[], m: THREE.Matrix4) => {
    const w = m.clone().multiply(m4(n.matrix));
    const p = [...path, n.name];
    if (n.part === undefined && n.children.length) {
      if (p.length > drop) out.push({ path: p.slice(drop), matrix: w.toArray() });
      for (const c of n.children) walk(c, p, w);
    }
  };
  for (const r of tree as N[]) walk(r, [], new THREE.Matrix4());
  return out;
}

export const _test = { startsWith };
