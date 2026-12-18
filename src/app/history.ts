import type { App } from "../app";
import type { Entry } from "../core/history";

// Ctrl+Z / Ctrl+Y (段階 2.5 R3). One history per document (core/history.ts): the active
// environment's store holds document edits and the view steps of that document in exact
// order. The drawing shares the history of the part / assembly it documents.
// Viewer mode: only view steps are undone and the file is never marked modified.

function before(app: App, e: Entry | undefined) {
  if (!e || !e.patches.some((p) => p.domain === "doc")) return; // a view step keeps the running command
  if (app.env === "assembly") app.cancelAsmCommand();
  else if (app.env === "part" && app.command) app.finishCommand(app.command, false);
}

function report(app: App, verb: string, e: Entry | null) {
  // document steps reach autosave through the store's "undo" / "redo" event; view steps of an
  // assembly change the saved visibility too (scheduleAutosave is a no-op in the viewer mode)
  if (!e || e.dirty) return;
  app.status(`${verb}: ${e.label}`);
  app.scheduleAutosave();
}

export function undo(app: App) {
  const st = app.activeStore;
  const viewOnly = app.viewer.active;
  if (!st.canUndo(viewOnly)) return;
  before(app, st.history.peekUndo());
  report(app, "元に戻す", st.undo(viewOnly));
}

export function redo(app: App) {
  const st = app.activeStore;
  const viewOnly = app.viewer.active;
  if (!st.canRedo(viewOnly)) return;
  before(app, st.history.peekRedo());
  report(app, "やり直し", st.redo(viewOnly));
}
