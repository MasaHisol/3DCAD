import { validatePart } from "../core/validate";
import { idbGet, idbSet } from "../core/idb";
import type { PartDocument } from "../core/types";
import { hasContent, MAX_SNAPSHOTS, parseSession, parseSnapshots, pushSnapshot, recoveryDecision, type Snapshot } from "../core/recovery";
import { download, h, modal, toast } from "../ui/dom";
import type { AssemblyDocument } from "../assembly/types";
import type { App } from "../app";

// Autosave, crash recovery and the operation log.

export const AUTOSAVE_KEY = "3dcad.autosave.v2";
/** Snapshot history (newest first) for crash recovery, in IndexedDB. */
export const HISTORY_KEY = "3dcad.autosave.history.v1";
/** Session flag: `running` stays true when the app did not exit cleanly. */
export const SESSION_KEY = "3dcad.session.v1";
export function scheduleAutosave(app: App, delay = 800) {
  // the viewer mode does not modify documents: keep the editing session's autosave history
  if (app.viewer.active) return;
  clearTimeout(app.autosaveTimer);
  app.autosaveTimer = window.setTimeout(() => app.writeAutosave(), delay);
}

export function currentSnapshot(app: App): Snapshot {
  app.markup?.syncToDocs();
  const asmActive = app.asmDoc || !!app.asm.editingPart;
  // a part edited in place inside the assembly is copied into its assembly document
  let asm = asmActive ? app.asm.doc : null;
  if (asm && app.asm.editingPart && app.store.dirty) {
    asm = structuredClone(asm);
    const p = asm.parts.find((x) => x.id === app.asm.editingPart);
    if (p) p.doc = structuredClone(app.store.doc);
  }
  return {
    t: Date.now(),
    env: asmActive ? "assembly" : "part",
    part: asmActive ? null : app.store.doc,
    asm,
    dirty: asmActive ? app.asm.store.dirty || app.store.dirty : app.store.dirty,
    fileName: asmActive ? app.asm.store.fileHandleName : app.store.fileHandleName,
    name: asmActive ? app.asm.doc.name : app.store.doc.name,
    session: app.sessionId,
  };
}

export function writeAutosave(app: App) {
  if (!app.historyLoaded) return void app.scheduleAutosave();
  const snap = app.currentSnapshot();
  if (hasContent(snap)) app.snapHistory = pushSnapshot(app.snapHistory, snap);
  const record = JSON.stringify({ snaps: app.snapHistory, postponed: app.postponed, log: app.opLog.entries() });
  // IndexedDB holds large models (STEP imports, big assemblies); localStorage keeps the newest as a fallback
  void idbSet(HISTORY_KEY, record)
    .then(() => (app.autosaveWarned = false))
    .catch(() => {
      if (!app.autosaveWarned) toast("自動保存できませんでした。こまめに保存してください (Ctrl+S)", "warn", 8000);
      app.autosaveWarned = true;
    });
  try {
    const json = JSON.stringify(snap);
    if (json.length < 2_000_000) localStorage.setItem(AUTOSAVE_KEY, json);
    else localStorage.removeItem(AUTOSAVE_KEY);
  } catch {
    /* quota / private mode: IndexedDB keeps the copy */
  }
}

export function setSession(app: App, running: boolean) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ running, t: Date.now() }));
  } catch {
    /* private mode: recovery then relies on the dirty flag of the snapshot */
  }
}

export function installRecoveryHooks(app: App) {
  // a clean exit (window closed / reloaded through the UI) clears the running flag;
  // a crash, kill or power loss leaves it set and the next start offers recovery
  window.addEventListener("pagehide", () => {
    if (app.historyLoaded) {
      clearTimeout(app.autosaveTimer);
      app.writeAutosave();
    }
    app.setSession(false);
  });
  window.addEventListener("error", (e) => app.opLog.add({ kind: "error", id: "window", result: e.message }));
  window.addEventListener("unhandledrejection", (e) => app.opLog.add({ kind: "error", id: "promise", result: String((e.reason as Error)?.message ?? e.reason) }));
}

export async function restoreAutosave(app: App) {
  const prev = parseSession(localStorage.getItem(SESSION_KEY));
  app.setSession(true);
  // the read is asynchronous: if the user (or a file / lesson) already opened something
  // meanwhile, neither restore over it nor cover it with the welcome card
  const untouched = (gen: number) => app.store.generation === gen && !app.asmDoc && app.env === "part";
  const gen0 = app.store.generation;
  let snaps: Snapshot[] = [];
  try {
    const rec = await idbGet<string>(HISTORY_KEY).catch(() => undefined);
    if (rec) {
      const r = JSON.parse(rec) as { snaps?: unknown; postponed?: unknown; log?: unknown };
      snaps = parseSnapshots(r.snaps);
      app.postponed = parseSnapshots(r.postponed);
      app.opLog.load(r.log);
    }
    // legacy single autosave (and the localStorage fallback when IndexedDB failed)
    const legacy = parseSnapshots([await idbGet<string>(AUTOSAVE_KEY).catch(() => undefined), localStorage.getItem(AUTOSAVE_KEY)].filter(Boolean).map((x) => JSON.parse(x as string)));
    if (legacy[0] && (!snaps[0] || legacy[0].t > snaps[0].t)) snaps = pushSnapshot(snaps, legacy[0], MAX_SNAPSHOTS, 0);
  } catch (e) {
    console.warn("autosave history unreadable", e);
  }
  app.snapHistory = snaps;
  app.historyLoaded = true;
  app.opLog.add({ kind: "info", id: "session-start", params: prev?.running ? "previous session ended abnormally" : undefined });
  if (!untouched(gen0)) return;
  // viewer mode: neither the recovery dialog nor the welcome card (the user opens a file to view)
  if (app.viewer.active) return;
  const decision = recoveryDecision(prev, snaps, app.postponed);
  if (decision === "none") return app.showWelcome();
  if (decision === "silent") {
    if (!app.applySnapshot(snaps.find(hasContent)!, false)) app.showWelcome();
    else toast("前回の作業内容を復元しました", "info", 2500);
    return;
  }
  app.recoveryDialog(!!prev?.running);
}

/** Offer the autosaved states (newest first): 復元 / 破棄 / あとで. */
export function recoveryDialog(app: App, crashed = false) {
  const list = [...app.postponed, ...app.snapHistory].filter(hasContent).sort((a, b) => b.t - a.t);
  if (!list.length) return void toast("復元できる自動保存データはありません", "info");
  let pick = 0;
  const fmt = (s: Snapshot) => {
    const d = new Date(s.t);
    const p2 = (n: number) => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}/${d.getDate()} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  };
  const items = list.map((s, i) =>
    h(
      "label",
      { class: "recovery-item" },
      h("input", { type: "radio", name: "recovery-pick", checked: i === 0, onChange: () => (pick = i) }),
      h("span", {}, `${fmt(s)}  ${s.name || "(無題)"}${s.env === "assembly" ? " (アセンブリ)" : ""}${s.dirty ? " — 未保存の変更あり" : ""}${s.fileName ? ` [${s.fileName}]` : ""}`),
    ),
  );
  const msg = crashed
    ? "前回は正常に終了しませんでした。自動保存された作業内容を復元できます。"
    : "保存されていない作業内容が自動保存されています。復元しますか?";
  let choice: "restore" | "discard" | "later" = "later";
  modal({
    title: "作業内容の復元",
    icon: "warning",
    width: 480,
    body: h(
      "div",
      { class: "recovery-dialog" },
      h("p", { class: "confirm-msg" }, msg),
      h("div", { role: "radiogroup", "aria-label": "復元する自動保存" }, ...items),
      h("p", { class: "hint" }, "復元してもファイルは上書きされません。必要なら保存し直してください。"),
    ),
    buttons: [
      { label: "復元", primary: true, onClick: () => void (choice = "restore") },
      { label: "破棄", onClick: () => void (choice = "discard") },
      { label: "あとで" },
    ],
    onClose: () => {
      if (choice === "restore") {
        const s = list[pick];
        app.postponed = [];
        if (app.applySnapshot(s, true)) toast(`${fmt(s)} の作業内容を復元しました`, "ok", 3000);
        else app.showWelcome();
      } else if (choice === "discard") {
        app.postponed = [];
        app.snapHistory = [];
        app.opLog.add({ kind: "info", id: "recovery", result: "discarded" });
        try {
          localStorage.removeItem(AUTOSAVE_KEY);
        } catch {
          /* ignore */
        }
        void idbSet(AUTOSAVE_KEY, "").catch(() => undefined);
        app.writeAutosave();
        app.showWelcome();
      } else {
        // keep them apart from the rolling history; offered again at next start or from the file menu
        app.postponed = list.slice(0, MAX_SNAPSHOTS);
        app.opLog.add({ kind: "info", id: "recovery", result: "postponed" });
        app.writeAutosave();
        app.showWelcome();
      }
    },
  });
}

/** Load an autosaved state into the app. Never writes to the user's file. */
export function applySnapshot(app: App, s: Snapshot, recovered: boolean): boolean {
  try {
    if (s.env === "assembly" && hasContent(s)) {
      app.loadAssembly(s.asm as AssemblyDocument, s.fileName ?? undefined);
      if (recovered || s.dirty) app.asm.store.dirty = true;
    } else if ((s.part as PartDocument | null)?.format === "3dcad-part" && hasContent(s)) {
      const { doc, warnings } = validatePart(s.part as PartDocument);
      app.reportRepairs(warnings);
      app.store.load(doc);
      app.store.fileHandleName = s.fileName;
      if (recovered || s.dirty) app.store.dirty = true;
    } else return false;
    app.opLog.add({ kind: "info", id: "recovery", params: new Date(s.t).toISOString(), result: recovered ? "restored" : "continued" });
    app.refreshUI();
    return true;
  } catch (e) {
    // keep the unreadable state instead of overwriting it with the next edit
    void idbSet(`${AUTOSAVE_KEY}.broken`, JSON.stringify(s)).catch(() => undefined);
    toast(`前回の作業内容を復元できませんでした: ${(e as Error).message}`, "warn", 8000);
    return false;
  }
}

export function exportOpLog(app: App) {
  const text = app.opLog.format({
    app: "3DCAD Studio",
    exported: new Date().toISOString(),
    userAgent: navigator.userAgent,
    env: app.env,
    kernelRestarts: String(app.kernel.restarts),
  });
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
  download(`3dcad-oplog-${stamp}.txt`, text, "text/plain");
}
