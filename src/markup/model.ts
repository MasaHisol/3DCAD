// Markup model operations (pure: no DOM, no kernel): creation, status workflow, replies,
// filters, (de)serialization with validation and anchor re-resolution after a rebuild.

import type { Vec3 } from "../core/types";
import type { BodyMesh } from "../kernel/protocol";
import { bodiesBox, resolveRef, vec } from "../mbd/resolve";
import type { MarkupAnchor, MarkupFile, MarkupItem, MarkupKind, MarkupStatus, MarkupView } from "./types";
import { KIND_LABELS, STATUS_LABELS } from "./types";

let seq = 0;
const newId = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export interface NewMarkup {
  kind: MarkupKind;
  anchor: MarkupAnchor;
  view: MarkupView;
  author: string;
  text?: string;
  strokes?: MarkupItem["strokes"];
  dim?: MarkupItem["dim"];
  stamp?: MarkupItem["stamp"];
  priority?: MarkupItem["priority"];
}

export function createMarkup(items: readonly MarkupItem[], m: NewMarkup, now = new Date().toISOString()): MarkupItem {
  const no = items.reduce((a, x) => Math.max(a, x.no), 0) + 1;
  const it: MarkupItem = { id: newId("mk"), no, kind: m.kind, anchor: m.anchor, view: m.view, author: m.author || "匿名", created: now, updated: now, text: m.text ?? "", status: "open", history: [], replies: [], priority: m.priority ?? "normal" };
  if (m.strokes) it.strokes = m.strokes;
  if (m.dim) it.dim = m.dim;
  if (m.stamp) it.stamp = m.stamp;
  return it;
}

/** Allowed status transitions: open → resolved → verified; resolved / verified can be reopened; verified ← resolved only. */
const NEXT: Record<MarkupStatus, MarkupStatus[]> = { open: ["resolved"], resolved: ["verified", "open"], verified: ["open"] };

export function canTransition(from: MarkupStatus, to: MarkupStatus): boolean {
  return NEXT[from].includes(to);
}
export function nextStatuses(s: MarkupStatus): MarkupStatus[] {
  return NEXT[s];
}

/** Change the status (records history). Throws on a transition the workflow does not allow. */
export function setStatus(it: MarkupItem, to: MarkupStatus, by: string, now = new Date().toISOString()): void {
  if (!canTransition(it.status, to)) throw new Error(`状態を ${STATUS_LABELS[it.status]} から ${STATUS_LABELS[to]} に変更できません`);
  it.history.push({ from: it.status, to, by: by || "匿名", at: now });
  it.status = to;
  it.updated = now;
}

export function addReply(it: MarkupItem, author: string, text: string, now = new Date().toISOString()): void {
  it.replies.push({ id: newId("rp"), author: author || "匿名", at: now, text });
  it.updated = now;
}

export interface MarkupFilter {
  status?: MarkupStatus | "";
  author?: string;
  kind?: MarkupKind | "";
}

export function filterMarkup(items: readonly MarkupItem[], f: MarkupFilter): MarkupItem[] {
  return items.filter((x) => (!f.status || x.status === f.status) && (!f.author || x.author === f.author) && (!f.kind || x.kind === f.kind));
}

/** Point the item refers to in model space (null: screen-only sketch). */
export function anchorPoint(it: MarkupItem): Vec3 | null {
  return it.anchor.type === "screen" ? null : it.anchor.point;
}

// ------------------------------------------------------------- persistence ---

export function serializeMarkup(items: readonly MarkupItem[]): MarkupFile {
  return { version: 1, items: structuredClone(items as MarkupItem[]) };
}

const isVec = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x));

function validItem(x: unknown): x is MarkupItem {
  if (!x || typeof x !== "object") return false;
  const it = x as MarkupItem;
  if (typeof it.id !== "string" || !(it.kind in KIND_LABELS) || !(it.status in STATUS_LABELS) || typeof it.no !== "number") return false;
  const a = it.anchor as MarkupAnchor | undefined;
  if (!a || (a.type !== "screen" && !isVec(a.point)) || (a.type === "ref" && (!a.ref || !isVec(a.offset)))) return false;
  const v = it.view as MarkupView | undefined;
  return !!v && isVec(v.target) && Array.isArray(v.quat) && v.quat.length === 4 && typeof v.height === "number";
}

/** Items of a stored `markup` field (malformed entries dropped, missing arrays filled). */
export function loadMarkup(raw: unknown): MarkupItem[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as MarkupFile).items) ? (raw as MarkupFile).items : [];
  return list.filter(validItem).map((it) => ({
    ...structuredClone(it),
    text: typeof it.text === "string" ? it.text : "",
    author: typeof it.author === "string" ? it.author : "匿名",
    history: Array.isArray(it.history) ? structuredClone(it.history) : [],
    replies: Array.isArray(it.replies) ? structuredClone(it.replies) : [],
    priority: it.priority ?? "normal",
  }));
}

// ---------------------------------------------------------------- anchors ---

/**
 * Re-attach face / edge anchors to rebuilt bodies through the topology names (same flow as the
 * measurement notes). Updates the stored reference and point; flags lost anchors `broken`.
 * Returns true when anything changed.
 */
export function resolveAnchors(items: MarkupItem[], bodies: BodyMesh[], memory?: Record<string, string>): boolean {
  if (!bodies.length) return false;
  const box = bodiesBox(bodies);
  const diag = box ? Math.max(1, vec.dist(box[0], box[1])) : 100;
  let changed = false;
  for (const it of items) {
    const a = it.anchor;
    if (a.type !== "ref") continue;
    const before = JSON.stringify([a, it.broken]);
    let r = resolveRef(bodies, a.ref, diag);
    // a face the user re-attached elsewhere (再構築エラーの診断): follow the remembered name
    const alias = a.ref.ref.name ? memory?.[a.ref.ref.name] : undefined;
    if (!r && alias) r = resolveRef(bodies, { ...a.ref, ref: { ...a.ref.ref, name: alias } } as typeof a.ref, diag);
    if (!r) it.broken = true;
    else {
      a.ref = r.updated;
      a.point = vec.add(r.point, a.offset);
      delete it.broken;
    }
    if (before !== JSON.stringify([a, it.broken])) changed = true;
  }
  return changed;
}
