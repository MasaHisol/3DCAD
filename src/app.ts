import { DocumentStore } from "./core/document";
import { evaluateParams } from "./core/params";
import type { Resolved, SketchState } from "./core/resolve";
import type { BrokenRef } from "./core/naming";
import type { EdgeRef, FaceRef, Feature, PartDocument, PlaneDef } from "./core/types";
import { KernelClient } from "./kernel/client";
import type { BodyMesh } from "./kernel/protocol";
import { OpLog, type Snapshot } from "./core/recovery";
import type { Command } from "./commands/command";
import type { CommandRegistry } from "./commands/features";
import { ModelBrowser } from "./ui/browser";
import { Ribbon } from "./ui/ribbon";
import type { SketchEditor, SketchTool } from "./viewer/sketchEditor";
import { SketchRenderer } from "./viewer/sketchRender";
import { ViewCube } from "./viewer/viewcube";
import { samePick, Viewport, type Pick, type ToolHandler, type VisualStyle } from "./viewer/viewport";
import type { MeshFormat } from "./io/formats";
import { Timeline } from "./ui/timeline";
import { SectionPanel } from "./ui/sectionPanel";
import { MeshRefiner } from "./viewer/render/refine";
import { AssemblyEnv } from "./assembly/env";
import { ViewerMode } from "./ui/viewerMode";
import { ViewController } from "./ui/viewContextMenu";
import type { Rule, RuleResult } from "./rules/engine";
import { DrawingEnv } from "./drawing/env";
import { PmiLayer } from "./mbd/layer";
import { MeasureLayer } from "./viewer/annotations";
import type { MarkupLayer } from "./markup/layer";
import type { AssemblyDocument } from "./assembly/types";
import * as layout from "./app/layout";
import * as rebuild from "./app/rebuild";
import * as selection from "./app/selection";
import * as partEnv from "./app/partEnv";
import * as environments from "./app/environments";
import * as documentIO from "./app/documentIO";
import * as recovery from "./app/recovery";
import * as settings from "./app/settings";
import * as history from "./app/history";
import type { Store } from "./core/store";
import { DocEntries } from "./io/fileV2";
export { loadSketchEditor } from "./app/partEnv";
export { IMPORT_EXTS } from "./app/documentIO";

export interface SketchOverlay {
  sketchId: string;
  selected: Set<number>;
  hover: number | null;
}

export class App {
  readonly store = new DocumentStore();
  readonly kernel = new KernelClient();
  vp!: Viewport;
  cube!: ViewCube;
  ribbon!: Ribbon;
  browser!: ModelBrowser;
  panelHost!: HTMLElement;
  commands!: CommandRegistry;
  /** MBD: 3D annotations (PMI) display. */
  pmi!: PmiLayer;
  /** Measurement overlays and saved measurement annotations. */
  measure!: MeasureLayer;
  markup!: MarkupLayer;
  /** Viewer-only mode (editing UI hidden). */
  readonly viewer = new ViewerMode(this);
  /** Display operations (hide / isolate / transparency / colour) with their undo stack, menus and tree. */
  viewCtx!: ViewController;

  /** Active environment: part modelling or assembly. */
  env: "part" | "assembly" | "drawing" = "part";
  drawing!: DrawingEnv;
  asm!: AssemblyEnv;
  asmBanner!: HTMLElement;
  mode: "model" | "sketch" = "model";
  timeline!: Timeline;
  sketchEditor: SketchEditor | null = null;
  command: Command | null = null;
  lastCommand: string | null = null;

  resolved: Resolved | null = null;
  bodies: BodyMesh[] = [];
  /** Bodies used for picking: the state before the edited feature while a command needs it. */
  pickBodies: BodyMesh[] = [];
  /** The display shows meshes cached in the opened file (format v2) until the first rebuild. */
  cachedPreview = false;
  /** Document generation when the cached preview was shown (edits after it need a rebuild). */
  cachedPreviewGen = -1;
  /** Content hash of the model the shown meshes were built from (v2 mesh cache). */
  meshKey = "";
  /** Named extra entries kept with the document file (markup/…): preserved across open / save. */
  docEntries = new DocEntries();
  /** The last native file opened: format version, time to open, cached meshes, problems found. */
  lastOpen: { version: 1 | 2; ms: number; cachedMeshes: number; problems: string[]; thumbnail?: Uint8Array } | null = null;
  /** Topology references the last rebuild could not resolve (per feature), with candidates. */
  brokenRefs: Record<string, BrokenRef[]> = {};
  shownBroken = new Set<string>();
  /** Surface bodies (open shells) of the last rebuild; displayed after `bodies`. */
  surfaces: BodyMesh[] = [];
  featureErrors: Record<string, string> = {};
  /** Incremental rebuild statistics of the last part rebuild (features reused / evaluated). */
  lastRebuildStats: import("./kernel/protocol").RebuildResult["stats"] | null = null;
  browserSelection = new Set<string>();
  originVis = new Set<string>();
  kernelReady = false;
  /** User operations and errors (exported for bug reports, saved with the autosave). */
  readonly opLog = new OpLog(500);
  /** Last part document that rebuilt without a kernel exception (rollback target). */
  lastGood: string | null = null;
  crashRestarts: number[] = [];
  regenTimer = 0;
  regenSeq = 0;
  sketchRenderers: SketchRenderer[] = [];
  statusEl!: HTMLElement;
  statusSel!: HTMLElement;
  statusCoord!: HTMLElement;
  statusRegen!: HTMLElement;
  statusDof!: HTMLElement;
  titleEl!: HTMLElement;
  busyEl!: HTMLElement;
  sectionPanel: HTMLElement | null = null;
  /** Section view (3 planes, caps, DXF); null when off. */
  sectionView: SectionPanel | null = null;
  /** Progressive (coarse first) and view-dependent display mesh refinement of the part. */
  refiner!: MeshRefiner;
  lastBefore: BodyMesh[] | undefined;
  sliceGraphics = false;
  showPlanePicker = false;

  // ------------------------------------------------------------- startup ---

  mount(root: HTMLElement) { return layout.mount(this, root); }

  /** Fetches the editing modules (sketch editor, CAM / analysis commands, dialogs) in the background. */
  preloadEditing() { return layout.preloadEditing(this); }

  qatBtn(ic: string, title: string, fn: () => void, id?: string) { return layout.qatBtn(this, ic, title, fn, id); }

  materialSelect(): HTMLElement { return layout.materialSelect(this); }
  materialSel!: HTMLSelectElement;

  resizer(): HTMLElement { return layout.resizer(this); }

  buildNavBar(vpEl: HTMLElement) { return layout.buildNavBar(this, vpEl); }
  navSetMode: (m: "pan" | "zoom" | "orbit") => void = () => {};

  // -------------------------------------------------------------- status ---

  status(msg: string) {
    this.statusEl.textContent = msg;
  }

  values(): Map<string, number> {
    return evaluateParams(this.store.doc.params);
  }

  sketchState(id: string): SketchState | undefined {
    return this.resolved?.sketches.get(id);
  }

  hasBodies(): boolean {
    return this.bodies.length > 0;
  }

  describeHover(p: Pick | null) { return selection.describeHover(this, p); }

  selectionText(): string { return selection.selectionText(this); }

  // -------------------------------------------------------------- regen ---

  onDocChanged(reason: string) { return rebuild.onDocChanged(this, reason); }

  scheduleRegen(delay = 20) { return rebuild.scheduleRegen(this, delay); }

  regenNow() { return rebuild.regenNow(this); }
  firstFit = true;

  /** Draw inactive sketches in model mode (optionally with profile-picking overlays). */
  renderSketches(overlay?: SketchOverlay | SketchOverlay[]) { return rebuild.renderSketches(this, overlay); }

  /** Origin planes / axes and work planes shown in the viewport. */
  updateRefs() { return rebuild.updateRefs(this); }

  // --------------------------------------------------------- refs & planes ---

  edgeRef(p: Pick): EdgeRef | null { return selection.edgeRef(this, p); }

  faceRef(p: Pick): FaceRef | null { return selection.faceRef(this, p); }

  /** Plane definition for a picked plane / planar face. */
  planeOf(p: Pick): { plane: PlaneDef; label: string; ref?: string; face?: FaceRef } | null { return selection.planeOf(this, p); }

  modelEdgeInfo(body: number, index: number) { return selection.modelEdgeInfo(this, body, index); }

  // ------------------------------------------------------- model tooling ---

  /** Default selection tool in the 3D model environment. */
  setModelTool() { return partEnv.setModelTool(this); }

  readonly modelTool: ToolHandler = {
    onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
    onPointerDown: (e, vp) => {
      if (e.button !== 0) return;
      // Alt+click: hide the front-most body for the moment and select the one behind
      if (e.altKey && this.viewCtx.altPick(e)) return;
      if (!e.altKey) this.viewCtx.restoreAlt();
      const p = vp.pick(e);
      if (!p) {
        if (!e.shiftKey && !e.ctrlKey) vp.setSelection([]);
        this.viewCtx.beginBox(e);
      } else if (e.shiftKey || e.ctrlKey) {
        const has = vp.selection.some((s) => samePick(s, p));
        vp.setSelection(has ? vp.selection.filter((s) => !samePick(s, p)) : [...vp.selection, p]);
      } else vp.setSelection([p]);
      this.viewCtx.syncFromPicks();
      this.browserSelection.clear();
      this.browser.render();
      this.statusSel.textContent = this.selectionText();
      this.ribbon.refresh();
    },
    onDblClick: (e, vp) => {
      const p = vp.pick(e, new Set(["face"]));
      if (p) {
        const pl = this.planeOf(p);
        if (pl) this.vp.lookAtPlane(pl.plane);
      }
    },
    onContextMenu: (e) => {
      // viewer mode: the view menu replaces the editing marking menu
      if (this.viewer.active) return this.viewCtx.open3D(e), true;
      this.viewCtx.prepare(e);
      this.modelMarkingMenu(e.clientX, e.clientY);
      return true;
    },
  };

  modelMarkingMenu(x: number, y: number) { return partEnv.modelMarkingMenu(this, x, y); }

  lookAtSelection() { return selection.lookAtSelection(this); }

  homeView() { return selection.homeView(this); }

  // ---------------------------------------------------------- commands ---

  /** Repair the broken topology references of a feature by picking among the proposed candidates. */
  repairRefs(id: string) { return partEnv.repairRefs(this, id); }

  startCommand(cmd: Command) { return partEnv.startCommand(this, cmd); }

  finishCommand(cmd: Command, ok: boolean, restart = false) { return partEnv.finishCommand(this, cmd, ok, restart); }

  browserSelect(id: string, additive: boolean) { return partEnv.browserSelect(this, id, additive); }

  editFeature(id: string) { return partEnv.editFeature(this, id); }

  // -------------------------------------------------------------- sketch ---

  createSketch(plane: PlaneDef, label: string, planeRef?: string, faceRef?: FaceRef) { return partEnv.createSketch(this, plane, label, planeRef, faceRef); }

  enterSketch(id: string) { return partEnv.enterSketch(this, id); }

  readonly sketchTool: ToolHandler = {
    cursor: "crosshair",
    onPointerDown: (e, vp) => this.sketchEditor?.onPointerDown(e) ?? void vp,
    onPointerMove: (e) => this.sketchEditor?.onPointerMove(e),
    onPointerUp: (e) => this.sketchEditor?.onPointerUp(e),
    onDblClick: (e) => this.sketchEditor?.onDblClick(e),
    onContextMenu: (e) => {
      this.sketchMarkingMenu(e.clientX, e.clientY);
      return true;
    },
  };

  sketchTool_(t: SketchTool) { return partEnv.sketchTool_(this, t); }

  sketchMarkingMenu(x: number, y: number) { return partEnv.sketchMarkingMenu(this, x, y); }

  toggleConstraintGlyphs() { return partEnv.toggleConstraintGlyphs(this); }

  exitSketch(keep = true) { return partEnv.exitSketch(this, keep); }

  toggleSlice() { return selection.toggleSlice(this); }

  applySlice() { return selection.applySlice(this); }

  // ------------------------------------------------------------ section ---

  toggleSectionView() { return selection.toggleSectionView(this); }

  get sectionActive() {
    return !!this.sectionPanel;
  }

  setStyle(s: VisualStyle) { return selection.setStyle(this, s); }

  // ------------------------------------------------------------- editing ---

  /** Store whose history Ctrl+Z works on (per-document histories, see core/history.ts). */
  get activeStore(): Store<unknown> {
    return (this.env === "drawing" ? this.drawing.store : this.env === "assembly" ? this.asm.store : this.store) as Store<unknown>;
  }

  undo() { return history.undo(this); }

  redo() { return history.redo(this); }

  // ------------------------------------------------------------ assembly ---

  /** True when the open document is an assembly (also while drawing it). */
  get asmDoc(): boolean {
    return this.env === "assembly" || (this.env === "drawing" && this.drawing.source === "assembly");
  }

  // ------------------------------------------------------------- drawing ---

  /** Open the 2D drawing of the current part / assembly. */
  openDrawingEnv() { return environments.openDrawingEnv(this); }

  enterDrawingEnv(dw: DrawingEnv) { return environments.enterDrawingEnv(this, dw); }

  leaveDrawingEnv() { return environments.leaveDrawingEnv(this); }

  /** Rebuild the part in the kernel while the drawing environment is shown. */
  regenModelForDrawing() { return rebuild.regenModelForDrawing(this); }

  cancelAsmCommand() { return environments.cancelAsmCommand(this); }

  /** Switch the UI to the assembly environment. */
  activateAssembly() { return environments.activateAssembly(this); }

  newAssembly() { return environments.newAssembly(this); }

  loadAssembly(raw: AssemblyDocument, name?: string) { return environments.loadAssembly(this, raw, name); }

  loadSampleAssembly() { return environments.loadSampleAssembly(this); }

  /** Open a part of the assembly for editing (Inventor "edit in place"). */
  editAssemblyPart(partId: string) { return environments.editAssemblyPart(this, partId); }

  returnToAssembly() { return environments.returnToAssembly(this); }

  confirmDiscard(): Promise<boolean> { return documentIO.confirmDiscard(this); }

  deleteFeatures(ids: string[]) { return partEnv.deleteFeatures(this, ids); }

  moveEndOfPart(i: number) { return partEnv.moveEndOfPart(this, i); }

  featureContextMenu(id: string, x: number, y: number) { return partEnv.featureContextMenu(this, id, x, y); }

  // ---------------------------------------------------------------- files ---

  fileMenu(anchor: HTMLElement) { return documentIO.fileMenu(this, anchor); }

  // --------------------------------------------------------------- rules ---

  rulesTrusted = false;
  paramsKey = "";
  ruleTimer = 0;

  /** Parameter-change trigger: re-run rules after the user changed parameters. */
  watchRules(reason: string) { return rebuild.watchRules(this, reason); }

  /** Allow rules of an opened file to run (asked once per file). */
  trustRules(): Promise<boolean> { return rebuild.trustRules(this); }

  markRulesTrusted() { return rebuild.markRulesTrusted(this); }

  /**
   * Run rules in the sandbox worker and apply their changes as one undo
   * step. Returns per-rule results (for the rule editor's output).
   */
  runRules(rules: Rule[], explicit = true): Promise<{ name: string; result?: RuleResult; error?: string }[]> { return rebuild.runRules(this, rules, explicit); }

  /** Studio rendering on/off (metal look for metallic materials). */
  toggleRealistic() { return selection.toggleRealistic(this); }

  /** Save the current view as a high-resolution PNG. */
  saveImage(scale = 2) { return documentIO.saveImage(this, scale); }

  /** Open a generated part (standard parts library) as the current document. */
  openPartDocument(doc: PartDocument) { return documentIO.openPartDocument(this, doc); }

  newDocument() { return documentIO.newDocument(this); }

  /** Back to plain part modelling (drops the assembly context). */
  leaveAssembly() { return environments.leaveAssembly(this); }

  resetForLoad() { return documentIO.resetForLoad(this); }

  loadSample() { return documentIO.loadSample(this); }

  /** Notices already shown (an import's repair report is shown once). */
  shownNotices = new Set<string>();

  /**
   * Point clouds (PLY without faces, E57) and IFC buildings: display-only
   * reference data, measurable with the measure command. Heavy readers load on demand.
   */
  openReference(f: File) { return documentIO.openReference(this, f); }

  openFile() { return documentIO.openFile(this); }

  importFile() { return documentIO.importFile(this); }

  /**
   * Viewer mode: shows a file on its own (a STEP / mesh replaces the viewed model instead of
   * being imported into it) and keeps it unmodified (no save prompt).
   */
  openForViewing(f: File, sidecar?: string | null) { return documentIO.openForViewing(this, f, sidecar); }

  openOrImport(f: File) { return documentIO.openOrImport(this, f); }

  save(as = false) { return documentIO.save(this, as); }

  exportFile(format: "step" | "stl" | "brep" | "iges") { return documentIO.exportFile(this, format); }

  /** DXF (AutoCAD etc.) -> new sketch on the XY plane, fully editable. */
  importDxf(name: string, text: string) { return documentIO.importDxf(this, name, text); }

  exportSketchDxf(id: string) { return documentIO.exportSketchDxf(this, id); }

  exportMesh(format: MeshFormat) { return documentIO.exportMesh(this, format); }

  /** Format chooser (used by the ribbon / file menu). */
  exportMenu(x: number, y: number) { return documentIO.exportMenu(this, x, y); }

  /** Sketch to export as DXF: the one being edited or selected in the browser. */
  dxfTarget(): string | null { return documentIO.dxfTarget(this); }

  // ------------------------------------------------------------ settings ---

  loadSettings() { return settings.loadSettings(this); }

  saveSettings() { return settings.saveSettings(this); }

  openSettings() { return settings.openSettings(this); }

  screenshot() { return documentIO.screenshot(this); }

  // ------------------------------------------------- autosave / recovery ---

  autosaveTimer = 0;
  autosaveWarned = false;
  /** Snapshot history (newest first); written only after the start-up check read it. */
  snapHistory: Snapshot[] = [];
  /** Snapshots the user chose to restore "later" (kept apart so new autosaves do not evict them). */
  postponed: Snapshot[] = [];
  historyLoaded = false;
  readonly sessionId = crypto.randomUUID().slice(0, 8);

  scheduleAutosave(delay = 800) { return recovery.scheduleAutosave(this, delay); }

  currentSnapshot(): Snapshot { return recovery.currentSnapshot(this); }

  writeAutosave() { return recovery.writeAutosave(this); }

  setSession(running: boolean) { return recovery.setSession(this, running); }

  installRecoveryHooks() { return recovery.installRecoveryHooks(this); }

  restoreAutosave() { return recovery.restoreAutosave(this); }

  /** Offer the autosaved states (newest first): 復元 / 破棄 / あとで. */
  recoveryDialog(crashed = false) { return recovery.recoveryDialog(this, crashed); }

  /** Load an autosaved state into the app. Never writes to the user's file. */
  applySnapshot(s: Snapshot, recovered: boolean): boolean { return recovery.applySnapshot(this, s, recovered); }

  exportOpLog() { return recovery.exportOpLog(this); }

  // ------------------------------------------------------ kernel errors ---

  /** A rebuild threw (kernel exception, crash or timeout): go back to the last good model. */
  onRebuildFailed(e: Error, seq: number, gen: number, docJson: string) { return rebuild.onRebuildFailed(this, e, seq, gen, docJson); }

  /** The kernel worker was restarted: rebuild whatever is shown from the documents. */
  onKernelRestart(reason: string, cancelled = false) { return rebuild.onKernelRestart(this, reason, cancelled); }

  /** Tell the user what was repaired while opening a file. */
  reportRepairs(warnings: string[]) { return rebuild.reportRepairs(this, warnings); }

  showWelcome() { return layout.showWelcome(this); }

  // ---------------------------------------------------------- keyboard ---

  installKeys() { return settings.installKeys(this); }

  // ------------------------------------------------------------------ UI ---

  refreshUI() { return layout.refreshUI(this); }

  syncMaterial() { return layout.syncMaterial(this); }

  toggleTheme() { return layout.toggleTheme(this); }

  /** Screen position of a point in the active sketch (used by automation / tests). */
  sketchToScreen(u: number, v: number): { x: number; y: number } | null { return selection.sketchToScreen(this, u, v); }

  /** Screen position of a world point. */
  worldToScreen(x: number, y: number, z: number): { x: number; y: number } { return selection.worldToScreen(this, x, y, z); }

  featureLabel(f: Feature): string { return selection.featureLabel(this, f); }
}

