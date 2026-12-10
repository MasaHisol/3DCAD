import { ORIGIN_PLANES, featureSketchRefs, uid } from "../core/document";
import { worldToPlane } from "../core/resolve";
import { RepairRefCommand } from "../commands/repairRef";
import type { FaceRef, PlaneDef, SketchFeature } from "../core/types";
import type { Command } from "../commands/command";
import { confirmDialog, contextMenu, markingMenu, toast, type MenuItem } from "../ui/dom";
import type { SketchTool } from "../viewer/sketchEditor";
import { openIProperties, openParameters } from "../ui/dialogs";
import type { App } from "../app";

// Part environment: model tool and marking menu, commands, sketch mode and feature operations of the browser.

/** The sketch editor is loaded on demand (not needed to view a model). */
export let SketchEditorCtor: typeof import("../viewer/sketchEditor").SketchEditor | null = null;
export function loadSketchEditor(): Promise<unknown> {
  return import("../viewer/sketchEditor").then((m) => (SketchEditorCtor = m.SketchEditor));
}
/** Default selection tool in the 3D model environment. */
export function setModelTool(app: App) {
  app.vp.pickKinds = new Set(["face", "edge"]);
  app.vp.pickFilter = null;
  app.vp.tool = app.env === "assembly" ? app.asm.tool : app.modelTool;
  app.vp.renderer.domElement.style.cursor = "default";
}

export function modelMarkingMenu(app: App, x: number, y: number) {
  const c = app.commands;
  const last = app.lastCommand ? c.get(app.lastCommand) : null;
  markingMenu(
    x,
    y,
    [
      { label: "2D スケッチ", icon: "sketch", action: () => c.run("sketch") },
      { label: "押し出し", icon: "extrude", action: () => c.run("extrude") },
      { label: "穴", icon: "hole", action: () => c.run("hole") },
      { label: "フィレット", icon: "fillet", action: () => c.run("fillet") },
      last ? { label: `繰り返し: ${last.label}`, icon: last.icon, action: () => c.run(last.id) } : { label: "測定", icon: "measure", action: () => c.run("measure") },
      { label: "面取り", icon: "chamfer", action: () => c.run("chamfer") },
      { label: "回転", icon: "revolve", action: () => c.run("revolve") },
      { label: "ホーム ビュー", icon: "home", action: () => app.homeView() },
    ],
    [
      { label: "全体表示", icon: "zoomFit", shortcut: "Home", action: () => app.vp.fitAll() },
      { label: "注視", icon: "lookAt", shortcut: "PageUp", disabled: !app.vp.selection.length, action: () => app.lookAtSelection() },
      { separator: true, label: "" },
      { label: "シェル", icon: "shell", action: () => c.run("shell") },
      { label: "作業平面", icon: "workplane", action: () => c.run("workplane") },
      { label: "測定", icon: "measure", shortcut: "M", action: () => c.run("measure") },
      { label: "iProperties", icon: "iprops", action: () => openIProperties(app) },
      { label: "パラメータ", icon: "params", action: () => openParameters(app) },
      { separator: true, label: "" },
      ...app.viewCtx.withView([]),
    ],
  );
}

/** Repair the broken topology references of a feature by picking among the proposed candidates. */
export function repairRefs(app: App, id: string) {
  const cmd = new RepairRefCommand(app, id);
  app.startCommand(cmd);
  void app.regenNow().then(() => cmd.show());
}

export function startCommand(app: App, cmd: Command) {
  if (app.command) app.finishCommand(app.command, false);
  app.command = cmd;
  if (cmd.handler) app.vp.tool = cmd.handler;
  app.refreshUI();
}

export function finishCommand(app: App, cmd: Command, ok: boolean, restart = false) {
  if (app.command !== cmd) return;
  try {
    if (ok) cmd.ok();
    else cmd.cancel();
  } catch (e) {
    toast((e as Error).message, "error");
    return;
  }
  app.command = null;
  app.vp.setSelection([]);
  app.vp.setHover(null);
  app.showPlanePicker = false;
  app.updateRefs();
  if (app.mode === "model") app.setModelTool();
  app.renderSketches();
  app.status("準備完了");
  app.refreshUI();
  if (restart) app.commands.run(cmd.id);
}

export function browserSelect(app: App, id: string, additive: boolean) {
  if (app.command?.onBrowserSelect?.(id)) return;
  if (additive) {
    if (app.browserSelection.has(id)) app.browserSelection.delete(id);
    else app.browserSelection.add(id);
  } else app.browserSelection = new Set([id]);
  app.browser.render();
  app.ribbon.refresh();
}

export function editFeature(app: App, id: string) {
  if (app.viewer.active) return;
  const f = app.store.feature(id);
  if (!f) return;
  if (f.type === "sketch") app.enterSketch(id);
  else app.commands.edit(f);
}

export function createSketch(app: App, plane: PlaneDef, label: string, planeRef?: string, faceRef?: FaceRef) {
  const id = uid("sk");
  const origin = worldToPlane(plane, [0, 0, 0]);
  const sk: SketchFeature = {
    id,
    type: "sketch",
    name: app.store.nextFeatureName("sketch"),
    plane,
    planeLabel: label,
    planeRef,
    ...(faceRef && !planeRef ? { faceRef } : {}),
    entities: [{ id: "origin", type: "point", x: origin[0], y: origin[1], fixed: true, ref: true }],
    constraints: [],
    dimensions: [],
  };
  app.store.mutate("2D スケッチを作成", (d) => app.store.insertFeature(d, sk));
  app.enterSketch(id);
}

export function enterSketch(app: App, id: string) {
  if (!SketchEditorCtor) return void loadSketchEditor().then(() => app.enterSketch(id));
  if (app.command) app.finishCommand(app.command, false);
  if (app.sketchEditor) app.exitSketch(true);
  const sk = app.store.feature<SketchFeature>(id);
  if (!sk) return;
  app.mode = "sketch";
  app.vp.setSelection([]);
  app.vp.setHover(null);
  app.sketchEditor = new SketchEditorCtor(app.store, id, app.vp, {
    status: (m) => app.status(m),
    toast: (m, k) => toast(m, k),
    dofChanged: (dof, ok) => {
      app.statusDof.textContent = !ok ? "⚠ 拘束を解けません" : dof === 0 ? "✓ 完全拘束" : `${dof} 個の寸法/拘束が必要`;
      app.statusDof.className = "st-dof " + (!ok ? "bad" : dof === 0 ? "ok" : "");
    },
    toolChanged: () => app.ribbon.refresh(),
    selectionChanged: () => app.ribbon.refresh(),
    modelEdge: (p) => app.modelEdgeInfo(p.body, p.index),
  });
  app.vp.tool = app.sketchTool;
  app.sketchEditor.setTool("select");
  app.sketchEditor.refresh();
  app.renderSketches();
  app.applySlice();
  app.vp.lookAtPlane(sk.plane);
  app.ribbon.setActive("sketch");
  app.refreshUI();
}

export function sketchTool_(app: App, t: SketchTool) {
  app.sketchEditor?.setTool(t);
  app.ribbon.refresh();
}

export function sketchMarkingMenu(app: App, x: number, y: number) {
  const t = (tool: SketchTool) => () => app.sketchTool_(tool);
  markingMenu(
    x,
    y,
    [
      { label: "線分", icon: "line", action: t("line") },
      { label: "円", icon: "circle", action: t("circle") },
      { label: "長方形", icon: "rect", action: t("rect") },
      { label: "寸法", icon: "dimension", action: t("dimension") },
      { label: "スケッチを終了", icon: "finish", action: () => app.exitSketch(true) },
      { label: "トリム", icon: "trim", action: t("trim") },
      { label: "円弧", icon: "arc", action: t("arc") },
      { label: "一致拘束", icon: "coincident", action: t("coincident") },
    ],
    [
      { label: "注視", icon: "lookAt", shortcut: "PageUp", action: () => app.lookAtSelection() },
      { label: "スライス表示", icon: "section", shortcut: "F7", checked: app.sliceGraphics, action: () => app.toggleSlice() },
      { separator: true, label: "" },
      { label: "コンストラクション", icon: "construction", action: () => app.sketchEditor?.toggleConstruction() },
      { label: "削除", icon: "delete", shortcut: "Delete", disabled: !app.sketchEditor?.selected.size, action: () => app.sketchEditor?.deleteSelection() },
      { label: "拘束を表示/非表示", icon: "eye", shortcut: "F8", action: () => app.toggleConstraintGlyphs() },
    ],
  );
}

export function toggleConstraintGlyphs(app: App) {
  if (!app.sketchEditor) return;
  app.sketchEditor.showConstraints = !app.sketchEditor.showConstraints;
  app.sketchEditor.redraw();
}

export function exitSketch(app: App, keep = true) {
  const ed = app.sketchEditor;
  if (!ed) return;
  ed.dispose();
  app.sketchEditor = null;
  app.mode = "model";
  app.statusDof.textContent = "";
  app.applySlice();
  app.setModelTool();
  app.ribbon.setActive("model");
  app.status("準備完了");
  void keep;
  app.scheduleRegen(0);
  app.refreshUI();
}

export async function deleteFeatures(app: App, ids: string[]) {
  ids = ids.filter((id) => app.store.feature(id));
  if (!ids.length) return;
  // include dependents (Inventor asks; we confirm once)
  const all = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of app.store.doc.features)
      if (!all.has(f.id) && [...all].some((x) => app.store.dependents(x).some((d) => d.id === f.id))) {
        all.add(f.id);
        grew = true;
      }
  }
  // consumed sketches of deleted features
  for (const id of [...all]) {
    for (const s of featureSketchRefs(app.store.feature(id)!))
      if (!app.store.doc.features.some((f) => !all.has(f.id) && featureSketchRefs(f).includes(s))) all.add(s);
  }
  const names = [...all].map((id) => app.store.feature(id)!.name);
  if (all.size > ids.length) {
    const ok = await confirmDialog("フィーチャの削除", `次のフィーチャを削除します (依存フィーチャを含む):\n${names.join("、")}`, "削除");
    if (!ok) return;
  }
  app.store.mutate("削除", (d) => app.store.removeFeatures(d, [...all]));
  app.browserSelection.clear();
  toast(`${names.length} 個のフィーチャを削除しました`, "ok", 2000);
}

export function moveEndOfPart(app: App, i: number) {
  app.store.mutate("パーツの終わりを移動", (d) => (d.endOfPart = Math.max(0, Math.min(d.features.length, i))));
}

export function featureContextMenu(app: App, id: string, x: number, y: number) {
  if (app.viewer.active) return;
  if (id === "__eop") {
    contextMenu(x, y, [{ label: "パーツの終わりを最後に移動", icon: "endOfPart", action: () => app.moveEndOfPart(app.store.doc.features.length) }]);
    return;
  }
  if (id.startsWith("__o_")) {
    const k = id.slice(4);
    contextMenu(x, y, [
      { label: "表示", checked: app.originVis.has(k), action: () => (app.originVis.has(k) ? app.originVis.delete(k) : app.originVis.add(k), app.updateRefs(), app.browser.render()) },
      ...(k.length === 2 ? [{ label: "新しいスケッチ", icon: "sketch", action: () => app.createSketch(ORIGIN_PLANES[k as "XY"], `${k} 平面`) } as MenuItem] : []),
    ]);
    return;
  }
  const f = app.store.feature(id);
  if (!f) return;
  if (!app.browserSelection.has(id)) {
    app.browserSelection = new Set([id]);
    app.browser.render();
  }
  const idx = app.store.doc.features.indexOf(f);
  const items: MenuItem[] = [];
  if (f.type === "sketch") items.push({ label: "スケッチを編集", icon: "edit", action: () => app.enterSketch(id) });
  else items.push({ label: "フィーチャを編集", icon: "edit", action: () => app.editFeature(id) });
  if (app.brokenRefs[id]?.length) items.push({ label: "参照を修復", icon: "edit", action: () => app.repairRefs(id) });
  for (const sk of featureSketchRefs(f)) {
    const name = app.store.feature(sk)?.name ?? "";
    items.push({ label: `スケッチを編集 (${name})`, icon: "sketch", action: () => app.enterSketch(sk) });
  }
  if (f.type === "sketch" || f.type === "workplane")
    items.push({
      label: f.visible === false ? "表示" : "非表示",
      icon: f.visible === false ? "eye" : "eyeOff",
      action: () => app.store.mutate("表示切替", (d) => ((d.features.find((x) => x.id === id) as SketchFeature).visible = f.visible === false)),
    });
  if (f.type === "sketch") items.push({ label: "DXF に書き出し", icon: "export", action: () => app.exportSketchDxf(id) });
  if (f.type === "sketch" && (f as SketchFeature).plane)
    items.push({ label: "スケッチ平面を注視", icon: "lookAt", action: () => app.vp.lookAtPlane((f as SketchFeature).plane) });
  items.push(
    { separator: true, label: "" },
    { label: "名前を変更", icon: "edit", shortcut: "F2", action: () => app.browser.startRename(id) },
    {
      label: f.suppressed ? "フィーチャの抑制を解除" : "フィーチャを抑制",
      action: () => app.store.mutate("抑制", (d) => (d.features.find((x) => x.id === id)!.suppressed = !f.suppressed)),
    },
    { label: "パーツの終わりをここに移動", icon: "endOfPart", action: () => app.moveEndOfPart(idx + 1) },
    { separator: true, label: "" },
    { label: "削除", icon: "trash", shortcut: "Delete", danger: true, action: () => app.deleteFeatures([...app.browserSelection]) },
  );
  contextMenu(x, y, items);
}
