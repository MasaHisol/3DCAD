// Stage 2.5 R3: one transaction model for undo / redo.
//
// Every document store (part, assembly, drawing) owns one History. An entry is one user
// step and carries patches for one or more *domains*:
//   "doc"   the document JSON (features, mates, sheets, measure notes, view states stored in it)
//   "view"  display state that is not part of the file (hide / isolate / transparency / colour)
//   …       any other side state registered by a caller (patches are plain objects)
// Entries are applied in exact order whatever their domain, so mixed document + view
// sequences undo / redo correctly without timestamp heuristics.
//
// Rules (docs/upgrade-plan.md 段階 2.5 R3):
// - Per-document histories. The view domain is recorded into the history of the document
//   that is active when the step is made (part / assembly); the drawing has no view domain.
//   Switching environment (drawing ↔ model, editing a part in place) switches which
//   history Ctrl+Z works on; each keeps its own steps. Loading a document clears its history.
// - An entry is "dirty" when any of its patches changes the file; undo / redo of a dirty
//   entry marks the document modified, a view-only entry never does.
// - Viewer mode: only non-dirty (view) entries are undone / redone; the walk stops at the
//   first document entry, so the order is never broken.
// - Transactions nest: begin / commit / abort; an inner commit merges into the outer one,
//   abort reverts the transaction's patches. Rapid repeated edits with the same coalesce key
//   (slider drags) merge into the top entry. History is bounded by count and approximate bytes.

export interface Patch {
  /** Domain the patch belongs to ("doc", "view", "notes", …). */
  domain: string;
  /** True when the patch changes the saved file. */
  dirty: boolean;
  /** Approximate memory held by the patch (bytes). */
  bytes: number;
  undo(): void;
  redo(): void;
  /** Absorb a later patch of the same step (coalescing / nested merge). Return false to keep both. */
  merge?(next: Patch): boolean;
}

export interface Entry {
  label: string;
  patches: Patch[];
  dirty: boolean;
  bytes: number;
  /** Coalesce key and time of the last change merged into the entry. */
  key?: string;
  t: number;
}

export interface HistoryLimits {
  maxEntries: number;
  maxBytes: number;
  /** Window (ms) in which edits with the same coalesce key merge. */
  coalesceMs: number;
}

interface Tx {
  label: string;
  patches: Patch[];
  key?: string;
}

const domainsOf = (e: Entry) => [...new Set(e.patches.map((p) => p.domain))];

export class History {
  /** Entries committed by every History (lets tests and the dev check count a command's steps). */
  static commits = 0;
  /** Observers of every committed entry (registry `undo` hint check, tests). */
  static watchers = new Set<(e: Entry) => void>();
  private undoS: Entry[] = [];
  private redoS: Entry[] = [];
  private stack: Tx[] = [];
  private bytes = 0;
  limits: HistoryLimits;
  /** Clock (injectable for tests). */
  now: () => number = () => Date.now();

  constructor(limits: Partial<HistoryLimits> = {}) {
    this.limits = { maxEntries: 200, maxBytes: 64 * 1024 * 1024, coalesceMs: 800, ...limits };
  }

  get size() {
    return this.undoS.length;
  }
  get redoSize() {
    return this.redoS.length;
  }
  get totalBytes() {
    return this.bytes;
  }
  get inTransaction() {
    return this.stack.length > 0;
  }
  peekUndo(): Entry | undefined {
    return this.undoS[this.undoS.length - 1];
  }
  peekRedo(): Entry | undefined {
    return this.redoS[this.redoS.length - 1];
  }
  labels(): string[] {
    return this.undoS.map((e) => e.label);
  }
  domains(e: Entry | undefined = this.peekUndo()): string[] {
    return e ? domainsOf(e) : [];
  }

  begin(label: string, key?: string) {
    this.stack.push({ label, patches: [], key });
  }

  /** Close the innermost transaction: merges into the outer one, or records an entry. */
  commit(): Entry | null {
    const tx = this.stack.pop();
    if (!tx) throw new Error("History.commit without begin");
    const outer = this.stack[this.stack.length - 1];
    if (outer) {
      for (const p of tx.patches) addPatch(outer.patches, p);
      return null;
    }
    return this.record(tx.label, tx.patches, tx.key);
  }

  /** Close the innermost transaction and revert its patches. */
  abort() {
    const tx = this.stack.pop();
    if (!tx) throw new Error("History.abort without begin");
    for (let i = tx.patches.length - 1; i >= 0; i--) tx.patches[i].undo();
  }

  /** Run `fn` inside a transaction (aborted when it throws). */
  transact<R>(label: string, fn: () => R, key?: string): R {
    this.begin(label, key);
    try {
      const r = fn();
      this.commit();
      return r;
    } catch (e) {
      this.abort();
      throw e;
    }
  }

  /** Add a patch that has already been applied: to the open transaction, or as a new entry. */
  add(label: string, patch: Patch, key?: string): Entry | null {
    const tx = this.stack[this.stack.length - 1];
    if (tx) {
      addPatch(tx.patches, patch);
      return null;
    }
    return this.record(label, [patch], key);
  }

  private record(label: string, patches: Patch[], key?: string): Entry | null {
    if (!patches.length) return null;
    const t = this.now();
    this.redoS = [];
    History.commits++;
    const top = this.peekUndo();
    if (key && top && top.key === key && t - top.t <= this.limits.coalesceMs) {
      for (const p of patches) addPatch(top.patches, p);
      this.bytes -= top.bytes;
      this.finish(top);
      top.t = t;
      this.bytes += top.bytes;
      this.trim();
      for (const w of History.watchers) w(top);
      return top;
    }
    const e: Entry = { label, patches, dirty: false, bytes: 0, key, t };
    this.finish(e);
    this.undoS.push(e);
    this.bytes += e.bytes;
    this.trim();
    for (const w of History.watchers) w(e);
    return e;
  }

  private finish(e: Entry) {
    e.dirty = e.patches.some((p) => p.dirty);
    e.bytes = e.patches.reduce((s, p) => s + p.bytes, 0) + 64;
  }

  private trim() {
    const L = this.limits;
    while (this.undoS.length > L.maxEntries || (this.bytes > L.maxBytes && this.undoS.length > 1)) this.bytes -= this.undoS.shift()!.bytes;
  }

  canUndo(viewOnly = false) {
    const e = this.peekUndo();
    return !!e && !this.inTransaction && (!viewOnly || !e.dirty);
  }
  canRedo(viewOnly = false) {
    const e = this.peekRedo();
    return !!e && !this.inTransaction && (!viewOnly || !e.dirty);
  }

  /** Undo the newest entry (viewOnly: only when it does not change the file). */
  undo(viewOnly = false): Entry | null {
    if (!this.canUndo(viewOnly)) return null;
    const e = this.undoS.pop()!;
    this.bytes -= e.bytes;
    for (let i = e.patches.length - 1; i >= 0; i--) e.patches[i].undo();
    e.key = undefined; // a later edit never merges into a step that was undone and redone
    this.redoS.push(e);
    return e;
  }

  redo(viewOnly = false): Entry | null {
    if (!this.canRedo(viewOnly)) return null;
    const e = this.redoS.pop()!;
    for (const p of e.patches) p.redo();
    this.undoS.push(e);
    this.bytes += e.bytes;
    return e;
  }

  clear() {
    this.undoS = [];
    this.redoS = [];
    this.stack = [];
    this.bytes = 0;
  }
}

function addPatch(list: Patch[], p: Patch) {
  const last = list[list.length - 1];
  if (last && last.domain === p.domain && last.merge?.(p)) return;
  list.push(p);
}

/** A before / after pair applied through `apply` (view state, side states). */
export function statePatch<T>(domain: string, before: T, after: T, apply: (s: T) => void, opts: { dirty?: boolean; bytes?: number } = {}): Patch {
  const p: Patch & { after: T } = {
    domain,
    dirty: !!opts.dirty,
    bytes: opts.bytes ?? 256,
    after,
    undo: () => apply(before),
    redo: () => apply(p.after),
    merge(next) {
      if (!("after" in next)) return false;
      p.after = (next as typeof p).after;
      return true;
    },
  };
  return p;
}

/** Entries committed while `fn` runs (test helper / dev check of the registry `undo` hints). */
export function countCommits(fn: () => void): number {
  const before = History.commits;
  fn();
  return History.commits - before;
}

/** Entries committed (or coalesced into) while `fn` runs synchronously. */
export function recordEntries(fn: () => void): Entry[] {
  const got: Entry[] = [];
  const w = (e: Entry) => void got.push(e);
  History.watchers.add(w);
  try {
    fn();
  } finally {
    History.watchers.delete(w);
  }
  return got;
}

/**
 * Checks what a command recorded against its registry `undo` hint (commands/registry/types.ts):
 * "none" records nothing, "view" at most one step that does not change the file, "document" and
 * "command" at most one step (an interactive command records it later, on OK). Returns the
 * problem, or null.
 */
export function undoHintViolation(hint: "command" | "document" | "view" | "none", entries: Entry[]): string | null {
  if (hint === "none" && entries.length) return `undo "none" but recorded ${entries.length} step(s)`;
  if (entries.length > 1) return `recorded ${entries.length} steps (expected one)`;
  if (hint === "view" && entries.some((e) => e.dirty)) return `undo "view" but the step changes the document`;
  return null;
}
