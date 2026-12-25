// U2 design reuse library (設計の再利用ライブラリ, stage 6): data model.
// An item is a company standard part, a design template (a starting part) or a
// mechanism block (ユニット = a small assembly), stored with the parameters it
// exposes. Placing an item copies its document and overrides those parameters
// (in a block: the assembly parameters and every part parameter of that name).
import type { AssemblyDocument } from "../../assembly/types";
import type { PartDocument } from "../../core/types";

export type LibKind = "part" | "template" | "block";

export const KIND_LABEL: Record<LibKind, string> = { part: "標準部品", template: "設計テンプレート", block: "機構ブロック" };

export interface ExposedParam {
  name: string;
  /** Default expression (from the registered document). */
  expr: string;
  comment?: string;
}

export interface LibItem {
  id: string;
  name: string;
  kind: LibKind;
  category: string;
  tags: string[];
  description?: string;
  exposed: ExposedParam[];
  doc: PartDocument | AssemblyDocument;
  /** PNG data URL. */
  thumbnail?: string;
  created: number;
}

export type Placed = { kind: "part"; doc: PartDocument } | { kind: "assembly"; doc: AssemblyDocument };

const isAsm = (d: PartDocument | AssemblyDocument): d is AssemblyDocument => d.format === "3dcad-assembly";

/** User parameters a document can expose (assembly: its own and those of its parts, unique by name). */
export function exposableParams(doc: PartDocument | AssemblyDocument): ExposedParam[] {
  const all = isAsm(doc) ? [...doc.params, ...doc.parts.flatMap((p) => p.doc?.params ?? [])] : doc.params;
  const out = new Map<string, ExposedParam>();
  for (const p of all) if (p.kind === "user" && !out.has(p.name)) out.set(p.name, { name: p.name, expr: p.expr, ...(p.comment ? { comment: p.comment } : {}) });
  return [...out.values()];
}

/** A copy of the item's document with the exposed parameters overridden (unknown names are ignored). */
export function applyOverrides(item: LibItem, overrides: Record<string, string>): Placed {
  const doc = structuredClone(item.doc);
  const allowed = new Set(item.exposed.map((e) => e.name));
  const set = (params: { name: string; expr: string }[]) => {
    for (const p of params) {
      const v = overrides[p.name]?.trim();
      if (v && allowed.has(p.name)) p.expr = v;
    }
  };
  if (isAsm(doc)) {
    set(doc.params);
    for (const p of doc.parts) if (p.doc) set(p.doc.params);
    return { kind: "assembly", doc };
  }
  set(doc.params);
  return { kind: "part", doc };
}

export function matches(item: LibItem, query: string, kind?: LibKind | ""): boolean {
  if (kind && item.kind !== kind) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [item.name, item.category, item.description ?? "", ...item.tags, ...item.exposed.map((e) => e.name)].some((s) => s.toLowerCase().includes(q));
}

// ---------------------------------------------------------------- packs ---
export const PACK_FORMAT = "3dcad-library-pack";

export function packLibrary(items: LibItem[]): string {
  return JSON.stringify({ format: PACK_FORMAT, version: 1, items });
}

export function readPack(text: string): LibItem[] {
  const j = JSON.parse(text) as { format?: string; items?: LibItem[] };
  if (j.format !== PACK_FORMAT || !Array.isArray(j.items)) throw new Error("ライブラリ パック (.3dclib) ではありません");
  for (const it of j.items) if (!it.id || !it.name || !it.doc || !["part", "template", "block"].includes(it.kind)) throw new Error("ライブラリ パックの項目が不正です");
  return j.items.map((it) => ({ ...it, tags: it.tags ?? [], exposed: it.exposed ?? [] }));
}
