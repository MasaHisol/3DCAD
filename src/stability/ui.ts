// 「再構築エラーの診断」 panel: cause of every rebuild error (feature, reference,
// why) with repair buttons, and the automatic re-attachment of references the
// user already repaired once (doc.refMemory).

import type { App } from "../app";
import { applyRepair } from "../commands/repairRef";
import type { BrokenRef } from "../core/naming";
import type { EdgeRef, FaceRef } from "../core/types";
import { h, toast } from "../ui/dom";
import { panel, type PanelHandle } from "../ui/kit";
import type { Pick } from "../viewer/viewport";
import { diagnose, rememberChoice, rememberedCandidate, type Diagnosis, type RepairOption } from "./diagnose";

let handle: PanelHandle | null = null;
/** Automatic re-attachments already tried (feature + broken name -> remembered name), to never loop. */
const tried = new Set<string>();

function candidateRef(app: App, br: BrokenRef, ci: number): EdgeRef | FaceRef | null {
  const c = br.candidates[ci];
  if (!c) return null;
  const b = app.pickBodies[c.body];
  const point = (br.kind === "face" ? b?.faces[c.index]?.center : b?.edges[c.index]?.mid) ?? [0, 0, 0];
  const p: Pick = { kind: br.kind, body: c.body, index: c.index, point };
  return br.kind === "face" ? app.faceRef(p) : app.edgeRef(p);
}

/** Replace a broken reference by one of its candidates and remember the choice. */
export function applyCandidate(app: App, featureId: string, refIndex: number, ci: number): boolean {
  const br = app.brokenRefs[featureId]?.[refIndex];
  if (!br) return false;
  const ref = candidateRef(app, br, ci);
  if (!ref) return false;
  let ok = false;
  app.store.mutate("参照の修復", (d) => {
    ok = applyRepair(d, featureId, br, ref);
    if (ok) rememberChoice(d, br.name, br.candidates[ci].name);
  });
  return ok;
}

export function runOption(app: App, d: Diagnosis, o: RepairOption) {
  switch (o.kind) {
    case "candidate":
      if (applyCandidate(app, d.featureId, o.ref ?? 0, o.candidate ?? 0)) toast(`${d.featureName} の参照を修復しました (この選択は記憶され、次回から自動で使われます)`, "ok");
      else toast("このフィーチャの参照は置き換えられません", "warn");
      break;
    case "reselect":
      app.repairRefs(d.featureId);
      break;
    case "editSketch":
      if (o.target) app.enterSketch(o.target);
      break;
    case "editFeature":
      if (o.target) app.editFeature(o.target);
      break;
    case "suppress":
      app.store.mutate("フィーチャを抑制", (doc) => {
        const f = doc.features.find((x) => x.id === d.featureId);
        if (f) f.suppressed = true;
      });
      break;
  }
}

function render(app: App) {
  if (!handle) return;
  const list = diagnose(app.store.doc, app.featureErrors, app.brokenRefs);
  const body = handle.el.querySelector(".rb-diag-body") as HTMLElement;
  body.replaceChildren(
    list.length
      ? h(
          "div",
          { class: "rb-diag-list" },
          ...list.map((d) =>
            h(
              "div",
              { class: "rb-diag", "data-feature": d.featureId },
              h("div", { class: "rb-diag-title" }, `「${d.featureName}」${d.reference ? ` — ${d.reference}` : ""}`),
              h("div", { class: "rb-diag-cause" }, d.cause),
              h("div", { class: "rb-diag-fix" }, ...d.options.map((o) => h("button", { class: "btn small", "data-repair": o.kind, onClick: () => runOption(app, d, o) }, o.label))),
            ),
          ),
        )
      : h("div", { class: "muted rb-diag-ok" }, "再構築エラーはありません"),
  );
}

export function openDiagnosis(app: App) {
  handle = panel({ id: "rb-diag-panel", title: "再構築エラーの診断", icon: "warning", body: h("div", { class: "rb-diag-body" }), host: app.vp.el, width: 420, onClose: () => (handle = null) });
  render(app);
}

/**
 * After every rebuild: re-attach broken references the user already repaired once
 * (same broken name, the remembered replacement is among the candidates), then refresh the panel.
 * Returns true when a repair was applied (a new rebuild follows).
 */
export function afterRebuild(app: App): boolean {
  const doc = app.store.doc;
  let applied = false;
  if (doc.refMemory)
    for (const [fid, list] of Object.entries(app.brokenRefs))
      list.forEach((br, k) => {
        const ci = rememberedCandidate(doc, br);
        const key = `${fid}|${br.name}|${ci >= 0 ? br.candidates[ci].name : ""}`;
        if (ci < 0 || tried.has(key)) return;
        tried.add(key);
        if (applyCandidate(app, fid, k, ci)) {
          applied = true;
          toast(`${app.store.feature(fid)?.name ?? fid}: 記憶した参照 "${br.candidates[ci].name}" に自動で付け直しました`, "info", 6000);
        }
      });
  render(app);
  return applied;
}
