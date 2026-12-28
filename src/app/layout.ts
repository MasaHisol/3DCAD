import { jobIndicator } from "../ui/jobsIndicator";
import { refreshCurvature } from "../commands/surface";
import { MATERIALS } from "../core/document";
import { formatNumber } from "../core/expr";
import type { SketchFeature } from "../core/types";
import { buildCommands, preloadLazyCommands } from "../commands/features";
import { ModelBrowser } from "../ui/browser";
import { h, iconEl, toast } from "../ui/dom";
import { icon } from "../ui/icons";
import { Ribbon } from "../ui/ribbon";
import { buildRibbonTabs } from "../commands/registry";
import { installUsability } from "../usability";
import { ViewCube } from "../viewer/viewcube";
import { Viewport } from "../viewer/viewport";
import { openShortcuts } from "../ui/dialogs";
import { Timeline } from "../ui/timeline";
import { MeshRefiner } from "../viewer/render/refine";
import { openCommandSearch } from "../ui/commandSearch";
import { AssemblyEnv } from "../assembly/env";
import { preloadEditingUi } from "../ui/lazyUi";
import { ViewController } from "../ui/viewContextMenu";
import { openHelp, trackHoveredCommand } from "../help";
import { DrawingEnv } from "../drawing/env";
import { PmiLayer } from "../mbd/layer";
import { MeasureLayer } from "../viewer/annotations";
import { MarkupLayer } from "../markup/layer";
import { editPmi } from "../mbd/commands";
import { openLearningCenter, startLessonById } from "../learn/lazy";
import { listenForLessons } from "../learn/textbookLink";
import { loadSketchEditor } from "./partEnv";
import type { App } from "../app";

// Application window layout: ribbon, quick access toolbar, panels, status bar, navigation bar and welcome screen.

export function mount(app: App, root: HTMLElement) {
  root.innerHTML = "";
  const qat = h(
    "div",
    { class: "qat" },
    h("span", { class: "app-logo", html: icon("part") }),
    app.qatBtn("new", "新規 (Ctrl+N)", () => app.newDocument()),
    app.qatBtn("open", "開く (Ctrl+O)", () => app.openFile()),
    app.qatBtn("save", "保存 (Ctrl+S)", () => app.save()),
    h("span", { class: "qat-sep" }),
    app.qatBtn("undo", "元に戻す (Ctrl+Z)", () => app.undo(), "qat-undo"),
    app.qatBtn("redo", "やり直し (Ctrl+Y)", () => app.redo(), "qat-redo"),
    h("span", { class: "qat-sep" }),
    app.materialSelect(),
  );
  app.titleEl = h("div", { class: "doc-title" });
  const titlebar = h(
    "header",
    { class: "titlebar" },
    qat,
    app.titleEl,
    h(
      "div",
      { class: "tb-right" },
      h("button", { class: "tb-learn", title: "学習センター — 3D 設計を基礎から学ぶ", onClick: () => openLearningCenter(app) }, iconEl("learn"), h("span", {}, "学習")),
      h("button", { class: "tb-search", title: "コマンドを検索 (Ctrl+K)", onClick: () => openCommandSearch(app) }, iconEl("search"), h("span", {}, "コマンドを検索"), h("kbd", {}, "Ctrl+K")),
      h("button", { class: "icon-btn", title: "オプション (マウス操作・表示)", onClick: () => app.openSettings() }, iconEl("settings")),
      h("button", { class: "icon-btn", title: "キーボード ショートカット", onClick: () => openShortcuts() }, iconEl("keyboard")),
      h("button", { class: "icon-btn", title: "テーマ切り替え", onClick: () => app.toggleTheme() }, iconEl("theme")),
      h("button", { class: "icon-btn tb-help", title: "使い方ヘルプ (F1)", onClick: () => void openHelp(app, app.command?.id) }, iconEl("help")),
    ),
  );
  const ribbonHost = h("div", { class: "ribbon-host" });
  const main = h("main", { class: "main" });
  const vpEl = h("section", { class: "viewport", "aria-label": "3D ビュー" });
  app.panelHost = h("div", { class: "panel-host" });
  app.busyEl = h("div", { class: "busy" }, h("span", { class: "spinner" }), "再計算中…");
  app.asmBanner = h("div", { class: "asm-banner" });
  vpEl.append(app.panelHost, app.busyEl, app.asmBanner);
  app.statusEl = h("span", { class: "st-prompt" }, "準備完了");
  app.statusSel = h("span", { class: "st-sel" });
  app.statusDof = h("span", { class: "st-dof" });
  app.statusCoord = h("span", { class: "st-coord" });
  app.statusRegen = h("span", { class: "st-regen" });
  const status = h("footer", { class: "statusbar" }, app.statusEl, h("span", { class: "spacer" }), app.statusDof, app.statusSel, app.statusCoord, h("span", { class: "st-unit" }, "mm"), app.statusRegen, jobIndicator(document.body));
  root.append(titlebar, ribbonHost, main, status);

  app.asm = new AssemblyEnv(app);
  app.viewCtx = new ViewController(app);
  app.drawing = new DrawingEnv(app);
  let browserTimer: ReturnType<typeof setTimeout> | 0 = 0;
  app.browser = new ModelBrowser(main, {
    customRender: (list) => {
      if (app.env === "drawing") {
        app.drawing.renderBrowser(list);
        return true;
      }
      if (app.env !== "assembly") return false;
      // while a large assembly streams in, rebuild the tree at most every 300 ms (no layout thrash per body)
      if (app.asm.loading && app.asm.doc.components.length > 200) {
        if (!browserTimer) browserTimer = setTimeout(() => ((browserTimer = 0), app.browser.render()), 300);
        return true;
      }
      app.asm.renderBrowser(list);
      return true;
    },
    doc: () => app.store.doc,
    errors: () => app.featureErrors,
    bodyCount: () => app.bodies.length,
    bodyTree: (list, filter) => (app.viewCtx.renderPartBodies(list, filter), true),
    surfaceCount: () => app.surfaces.length,
    activeSketch: () => app.sketchEditor?.sketchId ?? null,
    selected: () => app.browserSelection,
    originVisible: (k) => app.originVis.has(k),
    select: (id, add) => app.browserSelect(id, add),
    edit: (id) => app.editFeature(id),
    contextMenu: (id, x, y) => app.featureContextMenu(id, x, y),
    rename: (id, name) => app.store.mutate("名前変更", (d) => (d.features.find((f) => f.id === id)!.name = name)),
    moveEndOfPart: (i) => app.moveEndOfPart(i),
    toggleOrigin: (k) => {
      if (app.originVis.has(k)) app.originVis.delete(k);
      else app.originVis.add(k);
      app.updateRefs();
      app.browser.render();
    },
    toggleSketchVisible: (id) =>
      app.store.mutate("表示切替", (d) => {
        const s = d.features.find((f) => f.id === id) as SketchFeature;
        s.visible = s.visible === false;
      }),
    hover: () => {},
  });
  app.browser.el.appendChild(app.resizer());
  main.appendChild(vpEl);

  app.vp = new Viewport(vpEl);
  // render backend: WebGPU when available, WebGL otherwise (automatic fallback)
  void app.vp.initBackend().catch(() => undefined);
  app.refiner = new MeshRefiner({
    remesh: (q) => app.kernel.remesh(q),
    pixelSize: () => app.vp.pixelSize,
    token: () => app.regenSeq,
    apply: (r, _q, token) => {
      if (app.env !== "part" || token !== app.regenSeq) return false;
      app.bodies = r.bodies;
      app.surfaces = r.surfaces;
      const shown = r.surfaces.length ? [...r.bodies, ...r.surfaces] : r.bodies;
      if (!app.lastBefore) app.pickBodies = shown;
      app.vp.setBodies(shown, app.lastBefore, shown.some((b) => b.color) ? shown.map((b) => b.color) : undefined);
      app.viewCtx.afterPartBodies();
      refreshCurvature(app);
      return true;
    },
  });
  app.vp.viewListeners.add(() => {
    if (app.env === "part") app.refiner.onView();
  });
  app.pmi = new PmiLayer(app);
  app.measure = new MeasureLayer(app);
  app.markup = new MarkupLayer(app);
  app.pmi.onLabelDblClick = (id) => editPmi(app, id);
  app.loadSettings();
  app.timeline = new Timeline(vpEl, app);
  app.cube = new ViewCube(app.vp, vpEl, () => app.homeView());
  app.vp.onViewChange = () => {
    app.cube.render();
    if (app.sketchEditor) app.sketchEditor.redraw();
  };
  app.vp.onCursorWorld = (p) => (app.statusCoord.textContent = p ? `X ${formatNumber(p[0], 2)}  Y ${formatNumber(p[1], 2)}  Z ${formatNumber(p[2], 2)}` : "");
  app.vp.onHoverChange = (p) => app.describeHover(p);
  app.buildNavBar(vpEl);

  app.commands = buildCommands(app);
  const run = app.commands.run.bind(app.commands);
  app.commands.run = (id: string) => {
    app.opLog.add({ kind: "command", id, params: app.env });
    try {
      run(id);
    } catch (e) {
      app.opLog.add({ kind: "error", id, result: (e as Error).message });
      throw e;
    }
  };
  app.ribbon = new Ribbon(ribbonHost, buildRibbonTabs(app), (a) => app.fileMenu(a));
  app.ribbon.onHelp = (id) => void openHelp(app, id);
  trackHoveredCommand();

  app.store.on((reason) => app.onDocChanged(reason));
  const dwChange = (r: string) => {
    if (app.env !== "drawing" || r === "drawing-silent" || r === "refs") return;
    // undoing past the drawing's creation closes it
    if (!app.drawing.store.doc.drawing) return void app.leaveDrawingEnv();
    void app.drawing.refresh();
  };
  app.store.on(dwChange);
  app.asm.store.on(dwChange);
  app.setModelTool();
  app.installKeys();
  installUsability(app);
  window.addEventListener("beforeunload", (e) => {
    if (app.store.dirty || app.markup?.dirty) e.preventDefault();
  });
  app.asm.store.on((r) => {
    if (r === "refs") return;
    app.opLog.add({ kind: "edit", id: `asm:${r}` });
    app.scheduleAutosave();
  });
  app.installRecoveryHooks();
  vpEl.addEventListener("dragover", (e) => e.preventDefault());
  vpEl.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) app.openOrImport(f);
  });

  void app.restoreAutosave();
  app.refreshUI();
  listenForLessons((id) => startLessonById(app, id));
  app.kernel
    .init()
    .then(() => {
      app.kernelReady = true;
      app.status("準備完了 — 「2D スケッチを作成」(S) から始めましょう");
      app.regenNow();
      // fetch the code-split analysis / CAM modules while the user starts modelling
      // (not in the viewer mode: they are fetched when switching to the editing mode)
      if (!app.viewer.active) setTimeout(() => app.preloadEditing(), 1500);
      // viewer: STEP / IGES read through the extended kernel; load it while the user picks a file
      else setTimeout(() => void app.kernel.extKernel(true).catch(() => {}), 800);
    })
    .catch((e) => toast(`ジオメトリ カーネルの初期化に失敗しました: ${e.message}`, "error", 10000));
  app.kernel.onRestart = (reason, cancelled) => app.onKernelRestart(reason, cancelled);
}

/** Fetches the editing modules (sketch editor, CAM / analysis commands, dialogs) in the background. */
export function preloadEditing(app: App) {
  void loadSketchEditor().catch(() => undefined);
  preloadLazyCommands();
  preloadEditingUi();
}

export function qatBtn(app: App, ic: string, title: string, fn: () => void, id?: string) {
  return h("button", { class: "icon-btn qat-btn", title, onClick: fn, id }, iconEl(ic));
}

export function materialSelect(app: App): HTMLElement {
  const sel = h("select", { class: "qat-select", title: "マテリアル", "aria-label": "マテリアル" });
  for (const m of MATERIALS) sel.appendChild(h("option", { value: m.name }, m.name));
  sel.addEventListener("change", () => {
    const m = MATERIALS.find((x) => x.name === sel.value)!;
    app.store.mutate("マテリアル", (d) => (d.material = { ...m }));
  });
  app.materialSel = sel;
  return h("label", { class: "qat-field" }, iconEl("material"), sel);
}

export function resizer(app: App): HTMLElement {
  const r = h("div", { class: "br-resizer", title: "ドラッグで幅を変更" });
  r.addEventListener("pointerdown", (e) => {
    r.setPointerCapture(e.pointerId);
    const start = e.clientX, w0 = app.browser.el.offsetWidth;
    const mv = (ev: PointerEvent) => (app.browser.el.style.width = `${Math.max(180, Math.min(520, w0 + ev.clientX - start))}px`);
    const up = () => {
      r.removeEventListener("pointermove", mv);
      r.removeEventListener("pointerup", up);
    };
    r.addEventListener("pointermove", mv);
    r.addEventListener("pointerup", up);
  });
  return r;
}

export function buildNavBar(app: App, vpEl: HTMLElement) {
  const nb = h("div", { class: "navbar", role: "toolbar", "aria-label": "ナビゲーション" });
  const btn = (ic: string, title: string, fn: () => void, mode?: "pan" | "zoom" | "orbit") => {
    const b = h("button", { class: "icon-btn nav-btn", title, onClick: fn }, iconEl(ic));
    if (mode) b.dataset.mode = mode;
    nb.appendChild(b);
    return b;
  };
  const setMode = (m: "pan" | "zoom" | "orbit") => {
    app.vp.navMode = app.vp.navMode === m ? "none" : m;
    nb.querySelectorAll<HTMLElement>("[data-mode]").forEach((b) => b.classList.toggle("on", b.dataset.mode === app.vp.navMode));
    app.status(app.vp.navMode === "none" ? "" : "ドラッグで操作 — Esc で終了");
  };
  app.navSetMode = setMode;
  btn("pan", "画面移動 (F2 / 中ボタン ドラッグ)", () => setMode("pan"), "pan");
  btn("zoom", "ズーム (F3 / ホイール)", () => setMode("zoom"), "zoom");
  btn("orbit", "オービット (F4 / Shift+中ボタン / Alt+ドラッグ)", () => setMode("orbit"), "orbit");
  btn("zoomFit", "全体表示 (Home)", () => app.vp.fitAll());
  btn("lookAt", "注視 (PageUp)", () => app.lookAtSelection());
  vpEl.appendChild(nb);
}

export function showWelcome(app: App) {
  // any document change (a file opened from the menu, a lesson, the OS) also dismisses it
  const off = app.store.on(() => close());
  const close = () => (w.remove(), off());
  const card = (ic: string, title: string, desc: string, fn: () => void) =>
    h("button", { class: "wc-card", onClick: () => (close(), fn()) }, iconEl(ic), h("strong", {}, title), h("span", {}, desc));
  const w = h(
    "div",
    { class: "welcome" },
    h(
      "div",
      { class: "wc-inner" },
      h("div", { class: "wc-logo", html: icon("part") }),
      h("h1", {}, "3DCAD Studio"),
      h("p", { class: "wc-sub" }, "パラメトリック 3D CAD — スケッチ、フィーチャ、パラメータで設計。STEP で Inventor とデータ交換できます。"),
      h(
        "div",
        { class: "wc-cards" },
        card("learn", "3D 設計を学ぶ", "手を動かして基礎から学習", () => openLearningCenter(app)),
        card("new", "新規パーツ", "空のパーツから開始", () => app.commands.run("sketch")),
        card("assembly", "新規アセンブリ", "部品を配置して拘束", () => app.newAssembly()),
        card("part", "サンプル パーツ", "フィーチャ ツリー付きの部品", () => app.loadSample()),
        card("assembly", "サンプル アセンブリ", "ブラケット + ピン", () => app.loadSampleAssembly()),
        card("open", "開く / インポート", ".3dcp, STEP, STL", () => app.openFile()),
      ),
      h("p", { class: "wc-hint" }, "ヒント: 右クリックでマーキング メニュー、中ボタン ドラッグで画面移動、Shift+中ボタンでオービット"),
    ),
  );
  w.addEventListener("pointerdown", (e) => {
    if (e.target === w) close();
  });
  document.body.appendChild(w);
}

export function refreshUI(app: App) {
  const d = app.store.doc;
  const asm = app.asm.doc;
  if (app.env === "drawing") {
    const n = app.drawing.source === "assembly" ? asm.name : d.name;
    app.titleEl.textContent = `${n}${app.drawing.store.dirty ? " *" : ""} (図面)`;
    document.title = `${n} 図面 — 3DCAD Studio`;
  } else if (app.env === "assembly") {
    app.titleEl.textContent = `${asm.name}${app.asm.store.dirty ? " *" : ""} (アセンブリ)`;
    document.title = `${asm.name} — 3DCAD Studio`;
  } else {
    app.titleEl.textContent = `${d.name}${app.store.dirty ? " *" : ""}${app.asm.editingPart ? ` — ${asm.name} 内で編集中` : ""}${app.mode === "sketch" && app.sketchEditor ? ` — ${app.sketchEditor.sk?.name ?? ""} を編集中` : ""}`;
    document.title = `${d.name} — 3DCAD Studio`;
  }
  app.materialSel.closest(".qat-field")!.classList.toggle("hidden", app.env !== "part");
  app.asmBanner.innerHTML = "";
  app.asmBanner.classList.toggle("show", !!app.asm.editingPart && app.env === "part");
  if (app.asm.editingPart && app.env === "part")
    app.asmBanner.append(
      iconEl("assembly"),
      h("span", {}, `アセンブリ「${asm.name}」内でパーツ「${d.name}」を編集中`),
      h("button", { class: "btn primary", onClick: () => app.returnToAssembly() }, iconEl("check"), "アセンブリに戻る"),
    );
  if (app.env === "assembly") {
    const t = app.asm.dofText();
    app.statusDof.textContent = t.text;
    app.statusDof.className = "st-dof " + t.cls;
  } else if (app.mode !== "sketch") app.statusDof.textContent = "";
  const st = app.activeStore;
  const vo = app.viewer.active;
  (document.getElementById("qat-undo") as HTMLButtonElement | null)?.toggleAttribute("disabled", !st.canUndo(vo));
  (document.getElementById("qat-redo") as HTMLButtonElement | null)?.toggleAttribute("disabled", !st.canRedo(vo));
  app.browser.render();
  app.ribbon.refresh();
  app.timeline?.render();
  app.pmi?.refresh();
  app.measure?.refresh();
  app.markup?.refresh();
}

export function syncMaterial(app: App) {
  if (app.materialSel) app.materialSel.value = app.store.doc.material.name;
}

export function toggleTheme(app: App) {
  const root = document.documentElement;
  const dark = root.dataset.theme !== "dark";
  root.dataset.theme = dark ? "dark" : "light";
  try {
    localStorage.setItem("3dcad.theme", root.dataset.theme);
  } catch {
    /* ignore */
  }
}
