// 3D の比較 (#10 形状比較エンジン): entry points of the comparison commands. Loaded on demand.
import * as THREE from "three";
import type { App } from "../app";
import type { AssemblyDocument } from "../assembly/types";
import { contextMenu, toast } from "../ui/dom";
import { compareModels, summary, type CompareResult } from "./compute";
import { comparePanel } from "./panel";
import { assemblyModel, COMPARE_EXTS, currentModel, fileModel, revisionModel, type CompareModel } from "./sources";
import { setComparisonOpen } from "./state";
import { CompareView, type CompareMode } from "./view";

export { booleanDiff, loadManifold, toSolid, toMesh } from "./manifold";

interface Session {
  view: CompareView;
  panel: HTMLElement | null;
  a: CompareModel;
  b: CompareModel;
  bestFit: boolean;
  offProbe: () => void;
}

let session: Session | null = null;
let busy = false;

export const isComparing = () => !!session;

/** Runs a comparison of A (reference) and B and shows it. */
export async function startCompare(app: App, a: CompareModel | Promise<CompareModel>, b: CompareModel | Promise<CompareModel>, opts: { bestFit?: boolean; mode?: CompareMode } = {}): Promise<CompareResult | null> {
  if (busy) return null;
  busy = true;
  app.status("比較しています…");
  app.busyEl.classList.add("show");
  try {
    const [ma, mb] = await Promise.all([a, b]);
    const result = await compareModels(ma, mb, { bestFit: opts.bestFit });
    const mode = opts.mode ?? session?.view.mode ?? "diff";
    closeCompare(app, true);
    const view = new CompareView(app.vp, result);
    view.mode = mode;
    view.apply();
    session = { view, panel: null, a: ma, b: mb, bestFit: !!opts.bestFit, offProbe: installProbe(app) };
    setComparisonOpen(true);
    renderPanel(app);
    app.status(`比較: 追加 ${result.diff.addedVolume.toFixed(1)} mm³ / 削除 ${result.diff.removedVolume.toFixed(1)} mm³ (${Math.round(result.timeMs)} ms)`);
    app.ribbon.refresh();
    return result;
  } catch (e) {
    toast(`比較できませんでした: ${(e as Error).message}`, "error", 8000);
    return null;
  } finally {
    busy = false;
    app.busyEl.classList.remove("show");
  }
}

function renderPanel(app: App) {
  const s = session;
  if (!s) return;
  s.panel?.remove();
  s.panel = comparePanel(app, s.view, {
    setMode: (m) => setMode(app, m),
    setBestFit: (on) => void startCompare(app, s.a, s.b, { bestFit: on }),
    close: () => closeCompare(app, true),
  }).el;
}

/** Clicks on the model show the deviation at the clicked point (heatmap mode). */
function installProbe(app: App): () => void {
  let down: { x: number; y: number } | null = null;
  const el = app.vp.el;
  const pd = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
  const pu = (e: PointerEvent) => {
    const s = session;
    if (!s || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 || s.view.mode !== "heatmap") return;
    const r = app.vp.renderer.domElement.getBoundingClientRect();
    const res = s.view.probe({ x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1 });
    const out = s.panel?.querySelector(".cmp-probe");
    if (out) out.textContent = res ? `プローブ: ${res.value >= 0 ? "+" : ""}${res.value.toFixed(3)} mm (${res.point.toArray().map((v) => v.toFixed(1)).join(", ")})` : "プローブ: モデルの外です";
  };
  el.addEventListener("pointerdown", pd);
  el.addEventListener("pointerup", pu);
  return () => (el.removeEventListener("pointerdown", pd), el.removeEventListener("pointerup", pu));
}

export function setMode(app: App, m: CompareMode) {
  if (!session) return void toast("先に「比較 (ファイル)」か「改訂版と比較」で比較を始めてください", "info");
  session.view.mode = m;
  session.view.apply();
  renderPanel(app);
  app.ribbon.refresh();
}

export function closeCompare(app: App, quiet = false) {
  const s = session;
  if (!s) return void (quiet || toast("比較は開いていません", "info"));
  session = null;
  setComparisonOpen(false);
  s.offProbe();
  s.view.dispose();
  s.panel?.remove();
  app.ribbon.refresh();
}

/** compare-open: current model vs a file, or two files (choose two). */
export function compareOpen(app: App) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = COMPARE_EXTS;
  input.multiple = true;
  input.addEventListener("change", () => {
    const fs = [...(input.files ?? [])];
    if (!fs.length) return;
    if (fs.length >= 2) void startCompare(app, fileModel(app, fs[0]), fileModel(app, fs[1]));
    else void startCompare(app, fileModel(app, fs[0]), currentModel(app));
  });
  input.click();
}

/** compare-revision: a recorded revision (A) vs the current part (B). */
export function compareRevision(app: App, index?: number): Promise<CompareResult | null> | undefined {
  if (app.env !== "part") return void toast("改訂版との比較はパーツで使えます (アセンブリはファイルと比較してください)", "info");
  const revs = app.store.doc.revisions ?? [];
  if (!revs.length) return void toast("記録された改訂版がありません。「管理」タブの「改訂履歴」で版を記録してください", "info");
  if (index !== undefined) return startCompare(app, revisionModel(app, revs[index]), currentModel(app));
  const r = app.vp.el.getBoundingClientRect();
  contextMenu(
    r.left + r.width / 2 - 120,
    r.top + 80,
    revs.map((rev) => ({ label: `版 ${rev.rev} (${rev.date}) ${rev.note}`, icon: "compare", action: () => void startCompare(app, revisionModel(app, rev), currentModel(app)) })).reverse(),
  );
  return undefined;
}

/** compare-structure: shows the structure list (assemblies). */
export function compareStructure(app: App) {
  if (session?.view.result.structure) return renderPanel(app);
  if (app.env !== "assembly") return void toast("部品構成の差分はアセンブリで使えます", "info");
  toast("比較するアセンブリ ファイル (.3dca) を選んでください", "info");
  compareOpen(app);
}

/** Test / automation hooks (e2e). */
export const compareApi = (app: App) => ({
  revision: (i: number) => compareRevision(app, i),
  withAssembly: (doc: AssemblyDocument, bestFit = false) => startCompare(app, assemblyModel(app, doc, "基準"), currentModel(app), { bestFit }),
  summary: () => (session ? summary(session.view.result) : null),
  mode: (m: CompareMode) => setMode(app, m),
  probe: (x: number, y: number) => session?.view.probe({ x, y })?.value ?? null,
  /** Deviation at the screen position of a world point. */
  probeWorld: (x: number, y: number, z: number) => {
    const v = new THREE.Vector3(x, y, z).project(app.vp.camera);
    return session?.view.probe({ x: v.x, y: v.y })?.value ?? null;
  },
  close: () => closeCompare(app, true),
  active: () => !!session,
});
