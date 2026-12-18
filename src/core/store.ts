import { History, type Entry, type Patch } from "./history";

type Listener = (reason: string) => void;

/**
 * JSON document with undo / redo through a History (core/history.ts). Mutations go through
 * `mutate()` so each user action becomes exactly one undo step; the history also carries
 * view-state steps of this document (see the rules in history.ts).
 */
export class Store<T> {
  doc: T;
  readonly history = new History();
  private listeners = new Set<Listener>();
  dirty = false;
  fileHandleName: string | null = null;

  constructor(doc: T) {
    this.doc = doc;
  }

  on(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Counts every change (edits, loads, undo): lets async work notice the document moved on. */
  generation = 0;

  emit(reason: string) {
    this.generation++;
    for (const l of this.listeners) l(reason);
  }

  snapshot(): string {
    return JSON.stringify(this.doc);
  }

  /** Document-domain patch: `before` is the JSON snapshot taken before the change. */
  docPatch(before: string): Patch {
    let after = "";
    return {
      domain: "doc",
      dirty: true,
      bytes: before.length * 2,
      undo: () => {
        after = this.snapshot();
        this.doc = JSON.parse(before);
      },
      redo: () => {
        this.doc = JSON.parse(after);
      },
      merge: (next) => next.domain === "doc", // keep the oldest snapshot; `after` is taken at undo time
    };
  }

  /**
   * Apply a change as a single undoable step. Inside a transaction it joins the transaction;
   * with `coalesce`, repeated calls with the same key in quick succession merge into one step.
   */
  mutate(label: string, fn: (doc: T) => void, silent = false, opts: { coalesce?: string } = {}) {
    const p = this.docPatch(this.snapshot());
    fn(this.doc);
    this.history.add(label, p, opts.coalesce);
    this.dirty = true;
    if (!silent) this.emit(label);
  }

  /** Group several mutations (and view steps of this document) into one undo step. */
  transaction<R>(label: string, fn: () => R): R {
    this.history.begin(label);
    let r: R;
    try {
      r = fn();
    } catch (e) {
      this.abort();
      throw e;
    }
    this.history.commit();
    return r;
  }
  begin(label: string) {
    this.history.begin(label);
  }
  commit() {
    this.history.commit();
  }
  /** Revert the innermost open transaction. */
  abort() {
    this.history.abort();
    this.emit("restore");
  }

  /** Change without creating an undo step (used for live previews and ref tracking). */
  patch(fn: (doc: T) => void, reason = "patch") {
    fn(this.doc);
    this.emit(reason);
  }

  /** Restore a snapshot without touching history (used by cancel). */
  restore(snap: string, reason = "restore") {
    this.doc = JSON.parse(snap);
    this.emit(reason);
  }

  /** Push an explicit history entry captured earlier (used when committing a command). */
  pushHistory(snap: string, label = "command") {
    this.history.add(label, this.docPatch(snap));
    this.dirty = true;
  }

  /** Number of undo steps. */
  get depth() {
    return this.history.size;
  }

  canUndo(viewOnly = false) {
    return this.history.canUndo(viewOnly);
  }
  canRedo(viewOnly = false) {
    return this.history.canRedo(viewOnly);
  }

  private applied(e: Entry | null, reason: string): Entry | null {
    if (!e) return null;
    if (e.dirty) this.dirty = true;
    if (e.patches.some((p) => p.domain === "doc")) this.emit(reason);
    return e;
  }

  /** Undo the newest step (viewOnly: only a step that does not change the file). */
  undo(viewOnly = false): Entry | null {
    return this.applied(this.history.undo(viewOnly), "undo");
  }

  redo(viewOnly = false): Entry | null {
    return this.applied(this.history.redo(viewOnly), "redo");
  }

  /** Replace the document and clear history. */
  reset(doc: T, reason = "load") {
    this.doc = doc;
    this.history.clear();
    this.dirty = false;
    this.emit(reason);
  }
}
