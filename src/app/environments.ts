import { validateAssembly } from "../core/validate";
import { toast } from "../ui/dom";
import { sampleAssembly } from "../samples";
import { DrawingEnv } from "../drawing/env";
import { newAssembly as newAssemblyDocument, type AssemblyDocument } from "../assembly/types";
import { shouldOpenLight } from "../assembly/largeAsm";
import type { App } from "../app";

// Switching between the part, assembly and drawing environments.

/** Open the 2D drawing of the current part / assembly. */
export function openDrawingEnv(app: App) {
  if (app.env === "drawing") return;
  void app.drawing.open();
}

export function enterDrawingEnv(app: App, dw: DrawingEnv) {
  if (app.asm.editingPart) app.returnToAssembly();
  app.cancelAsmCommand();
  app.env = "drawing";
  app.vp.renderer.domElement.style.visibility = "hidden";
  app.timeline?.el.classList.add("hidden");
  app.vp.el.classList.add("drawing-mode");
  app.ribbon.setActive("drawing");
  void dw;
  app.refreshUI();
}

export function leaveDrawingEnv(app: App) {
  if (app.env !== "drawing") return;
  app.drawing.hide();
  app.vp.renderer.domElement.style.visibility = "";
  app.timeline?.el.classList.remove("hidden");
  app.vp.el.classList.remove("drawing-mode");
  app.env = app.drawing.source;
  if (app.drawing.source === "assembly") app.activateAssembly();
  else {
    app.setModelTool();
    app.ribbon.setActive("model");
    app.scheduleRegen(0);
    app.refreshUI();
  }
}

export function cancelAsmCommand(app: App) {
  app.asm.command?.cancel();
  app.asm.command = null;
}

/** Switch the UI to the assembly environment. */
export function activateAssembly(app: App) {
  app.leaveDrawingEnv();
  app.env = "assembly";
  if (app.command) app.finishCommand(app.command, false);
  if (app.sketchEditor) app.exitSketch(false);
  app.renderSketches();
  app.vp.setRefs([]);
  app.vp.setThreads([]);
  app.vp.setSelection([]);
  app.vp.pickKinds = new Set(["face", "edge"]);
  app.vp.pickFilter = null;
  app.vp.tool = app.asm.tool;
  app.vp.renderer.domElement.style.cursor = "default";
  app.ribbon.setActive("assemble");
  void app.asm.update().then(() => {
    if (app.firstFit && app.asm.doc.components.length) {
      app.firstFit = false;
      app.vp.fitAll(false);
    }
  });
  app.refreshUI();
}

export async function newAssembly(app: App) {
  if (!(await app.confirmDiscard())) return;
  app.asm.editingPart = null;
  app.asm.store.reset(newAssemblyDocument(), "load");
  app.asm.selected.clear();
  app.firstFit = true;
  app.activateAssembly();
  app.vp.setStandardView([1, 1, 1], false);
  toast("新しいアセンブリ — 「配置」(P) でパーツや STEP を配置します", "info");
}

export function loadAssembly(app: App, raw: AssemblyDocument, name?: string) {
  const { doc, warnings } = validateAssembly(raw);
  app.reportRepairs(warnings);
  app.asm.editingPart = null;
  app.asm.store.reset(doc, "load");
  app.asm.store.fileHandleName = name ?? null;
  app.asm.selected.clear();
  // 軽量表示で開く: large assemblies show cached display meshes and load B-rep on demand
  app.asm.lightOpen = shouldOpenLight(doc.components.length, app.viewer.active ? "on" : "auto");
  if (app.asm.lightOpen) app.status(`軽量表示で開きます (${doc.components.length} コンポーネント): 詳細形状は測定・干渉・書き出し時に読み込みます`);
  app.firstFit = true;
  app.vp.setStandardView([1, 1, 1], false);
  app.activateAssembly();
}

export function loadSampleAssembly(app: App) {
  app.loadAssembly(sampleAssembly());
  toast("サンプル アセンブリを開きました。ピンは「挿入」拘束でボスに組み付けられています", "ok");
}

/** Open a part of the assembly for editing (Inventor "edit in place"). */
export function editAssemblyPart(app: App, partId: string) {
  const part = app.asm.doc.parts.find((p) => p.id === partId);
  if (!part) return;
  if (part.kind === "step" || !part.doc) {
    toast("STEP から配置したパーツは編集できません (読み込み専用のベース ソリッド)", "info");
    return;
  }
  app.cancelAsmCommand();
  app.asm.editingPart = partId;
  app.env = "part";
  app.vp.setBodyHighlight(new Set());
  app.store.load(structuredClone(part.doc));
  app.store.fileHandleName = null;
  app.firstFit = true;
  app.setModelTool();
  app.ribbon.setActive("model");
  app.scheduleRegen(0);
  app.refreshUI();
  toast(`「${part.name}」を編集中 — 完了したら「アセンブリに戻る」をクリック`, "info");
}

export function returnToAssembly(app: App) {
  const id = app.asm.editingPart;
  if (!id) return;
  if (app.command) app.finishCommand(app.command, false);
  if (app.sketchEditor) app.exitSketch(true);
  const doc = structuredClone(app.store.doc);
  app.asm.editingPart = null;
  app.env = "assembly";
  app.asm.store.mutate("パーツを編集", (d) => {
    const p = d.parts.find((x) => x.id === id);
    if (p) {
      p.doc = doc;
      p.name = doc.name;
    }
  });
  app.activateAssembly();
}

/** Back to plain part modelling (drops the assembly context). */
export function leaveAssembly(app: App) {
  app.leaveDrawingEnv();
  if (app.env === "assembly" || app.asm.editingPart) {
    app.cancelAsmCommand();
    app.asm.editingPart = null;
    app.env = "part";
    app.vp.setBodyHighlight(new Set());
    app.setModelTool();
    app.ribbon.setActive("model");
  }
}
