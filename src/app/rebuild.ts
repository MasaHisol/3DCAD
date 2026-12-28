import { isCancel, jobs, workerTask } from "../core/jobs";
import * as THREE from "three";
import { refreshCurvature } from "../commands/surface";
import { MATERIALS, ORIGIN_PLANES, featureSketchRefs } from "../core/document";
import { formatNumber } from "../core/expr";
import { evaluateParams } from "../core/params";
import { prepareDocument, resolveDocument } from "../core/resolve";
import type { EdgeRef, FaceRef, Feature, Vec3 } from "../core/types";
import type { RebuildResult } from "../kernel/protocol";
import { KernelCrashError } from "../kernel/client";
import { confirmDialog, toast } from "../ui/dom";
import { SketchRenderer } from "../viewer/sketchRender";
import { Viewport } from "../viewer/viewport";
import type { Rule, RuleContext, RuleResult } from "../rules/engine";
import type { App, SketchOverlay } from "../app";
import { partMeshKey } from "./fileArchive";

// Kernel / rebuild orchestration: document change handling, regeneration, sketch overlays, crash handling and rules.
export function onDocChanged(app: App, reason: string) {
  if (reason === "refs") return;
  app.opLog.add({ kind: "edit", id: reason });
  app.watchRules(reason);
  app.scheduleAutosave();
  if (reason.startsWith("PMI") || reason.startsWith("測定注記")) return void app.refreshUI(); // annotations only: no rebuild
  if (app.mode === "sketch" && app.sketchEditor) {
    if (!app.store.feature(app.sketchEditor.sketchId)) {
      // sketch removed by undo
      app.exitSketch(false);
    } else {
      app.sketchEditor.refresh();
      app.refreshUI();
      return;
    }
  }
  if (reason === "load" || reason === "undo" || reason === "redo" || reason === "rollback") app.syncMaterial();
  app.scheduleRegen();
  app.refreshUI();
}

export function scheduleRegen(app: App, delay = 20) {
  clearTimeout(app.regenTimer);
  app.regenTimer = window.setTimeout(() => app.regenNow(), delay);
}

/** Builds the part's B-rep on the first kernel request (viewer, cached open). */
function deferBrep(app: App) {
  let pending: Promise<void> | null = null;
  app.kernel.beforeModelCall = () =>
    (pending ??= (async () => {
      app.kernel.beforeModelCall = null;
      app.cachedPreview = false;
      app.status("詳細形状を読み込み中…");
      await regenNow(app);
      app.status("準備完了");
    })());
}

export async function regenNow(app: App) {
  if (app.env !== "part") return;
  const doc = app.store.doc;
  const values = evaluateParams(doc.params);
  // work planes resolve on the UI side; sketches on them follow
  prepareDocument(doc, values);
  const resolved = resolveDocument(doc, values);
  app.resolved = resolved;
  if (!app.kernelReady) {
    app.renderSketches();
    return;
  }
  // viewer: a part opened from its cached display meshes stays as it is; the B-rep is
  // built only when an operation first asks the kernel (measure, section, export…)
  if (app.viewer.active && app.cachedPreview && app.store.generation === app.cachedPreviewGen) {
    deferBrep(app);
    return;
  }
  app.kernel.beforeModelCall = null;
  const seq = ++app.regenSeq;
  const gen = app.store.generation;
  const docJson = app.store.snapshot();
  const busyTimer = setTimeout(() => app.busyEl.classList.add("show"), 250);
  let res: RebuildResult;
  try {
    res = await app.kernel.rebuild(resolved.features, app.command?.captureBefore?.());
  } catch (e) {
    clearTimeout(busyTimer);
    app.busyEl.classList.remove("show");
    app.onRebuildFailed(e as Error, seq, gen, docJson);
    return;
  }
  if (app.store.generation === gen) app.lastGood = docJson;
  clearTimeout(busyTimer);
  app.busyEl.classList.remove("show");
  if (seq !== app.regenSeq) return; // a newer regen superseded this one
  app.featureErrors = { ...resolved.errors, ...res.errors };
  app.bodies = res.bodies;
  // surface bodies are shown (and picked) after the solids
  app.surfaces = res.surfaces ?? [];
  const shown = app.surfaces.length ? [...res.bodies, ...app.surfaces] : res.bodies;
  app.pickBodies = res.before ?? shown;
  app.vp.setBodies(shown, res.before, shown.some((b) => b.color) ? shown.map((b) => b.color) : undefined);
  app.cachedPreview = false;
  app.viewCtx.afterPartBodies();
  app.lastBefore = res.before;
  app.refiner.afterRebuild(!!res.refine, shown);
  for (const [id, msg] of Object.entries(res.notices ?? {}))
    if (!app.shownNotices.has(id + msg)) {
      app.shownNotices.add(id + msg);
      toast(msg, "info", 8000);
    }
  refreshCurvature(app);
  app.vp.setThreads(res.threads ?? []);
  app.vp.setMaterialColor(doc.material.color);
  app.statusRegen.textContent = `${Math.round(res.timeMs)} ms` + (res.stats ? ` (${res.stats.recomputed}/${res.stats.features})` : "");
  app.lastRebuildStats = res.stats ?? null;
  // broken topology references: tell the user once, repair from the feature's menu
  app.brokenRefs = res.brokenRefs ?? {};
  if (Object.keys(app.brokenRefs).length || Object.keys(app.featureErrors).length || app.store.doc.refMemory || document.getElementById("rb-diag-panel"))
    void import("../stability/ui").then((m) => m.afterRebuild(app));
  for (const [id, list] of Object.entries(app.brokenRefs)) {
    const key = id + list.map((b) => b.name ?? b.message).join();
    if (app.shownBroken.has(key) || app.command?.id === "repairRef") continue;
    app.shownBroken.add(key);
    const f = app.store.feature(id);
    toast(`${f?.name ?? id}: ${list[0].message} (右クリック →「参照を修復」、または「再構築エラーの診断」)`, "warn", 10000);
  }
  // keep topology references tracking the edited geometry
  const upd = res.updatedRefs;
  if (Object.keys(upd).length) {
    let changed = false;
    for (const [id, r] of Object.entries(upd)) {
      const f = app.store.feature(id) as (Feature & { edges?: EdgeRef[]; faces?: FaceRef[] }) | undefined;
      if (!f) continue;
      if (r.edges && JSON.stringify(f.edges) !== JSON.stringify(r.edges)) (f.edges = r.edges), (changed = true);
      if (f.type === "sketch") {
        // sketch on a model face: the plane follows the face
        if (r.plane && JSON.stringify(f.plane) !== JSON.stringify(r.plane)) (f.plane = r.plane), (changed = true);
        if (r.faces?.[0] && JSON.stringify(f.faceRef) !== JSON.stringify(r.faces[0])) (f.faceRef = r.faces[0]), (changed = true);
        continue;
      }
      const single = f as Feature & { face?: FaceRef | null };
      if (r.faces?.length === 1 && "face" in single && !Array.isArray(f.faces)) {
        if (JSON.stringify(single.face) !== JSON.stringify(r.faces[0])) (single.face = r.faces[0]), (changed = true);
        continue;
      }
      if (r.faces && JSON.stringify(f.faces) !== JSON.stringify(r.faces)) (f.faces = r.faces), (changed = true);
    }
    if (changed) app.store.emit("refs");
  }
  // what the shown meshes were built from (after the reference update above), for the v2 mesh cache
  app.meshKey = partMeshKey(app.store.doc);
  const pb = app.pickBodies;
  app.vp.setSelection(app.vp.selection.filter((p) => p.body < 0 || (pb[p.body] && (p.kind === "face" ? p.index < pb[p.body].faces.length : p.index < pb[p.body].edges.length))));
  app.renderSketches();
  app.updateRefs();
  app.command?.onRegen?.();
  app.refreshUI();
  if (app.firstFit && res.bodies.length) {
    app.firstFit = false;
    app.vp.fitAll(false);
  }
}

/** Draw inactive sketches in model mode (optionally with profile-picking overlays). */
export function renderSketches(app: App, overlay?: SketchOverlay | SketchOverlay[]) {
  for (const r of app.sketchRenderers) {
    r.clear();
    app.vp.sketchLayer.remove(r.group);
  }
  app.sketchRenderers = [];
  if (app.env !== "part") {
    app.vp.invalidate();
    return;
  }
  const overlays = overlay ? (Array.isArray(overlay) ? overlay : [overlay]) : [];
  const doc = app.store.doc;
  const consumed = new Set(doc.features.flatMap(featureSketchRefs));
  doc.features.forEach((f, i) => {
    if (f.type !== "sketch") return;
    if (app.sketchEditor?.sketchId === f.id) return;
    const ov = overlays.find((o) => o.sketchId === f.id);
    const visible = !!ov || (i < doc.endOfPart && (consumed.has(f.id) ? f.visible === true : f.visible !== false));
    if (!visible) return;
    const r = new SketchRenderer(app.vp.sketchLayer);
    const st = app.sketchState(f.id);
    r.render(
      f,
      {
        active: false,
        fullyConstrained: false,
        selected: new Set(),
        hover: null,
        showConstraints: false,
        pixel: app.vp.pixelSize,
        dimText: () => "",
      },
      ov && st ? { list: st.regions, selected: ov.selected, hover: ov.hover } : undefined,
    );
    app.sketchRenderers.push(r);
  });
  app.vp.invalidate();
}

/** Origin planes / axes and work planes shown in the viewport. */
export function updateRefs(app: App) {
  if (app.env !== "part") {
    app.vp.setRefs([]);
    return;
  }
  const box = app.vp.modelBounds();
  const size = box.isEmpty() ? 60 : Math.max(40, box.getSize(new THREE.Vector3()).length() * 0.6);
  const list: Parameters<Viewport["setRefs"]>[0] = [];
  const show = (k: string) => app.originVis.has(k) || app.showPlanePicker;
  const planeLabels: Record<string, string> = { YZ: "YZ 平面", XZ: "XZ 平面", XY: "XY 平面" };
  for (const k of ["YZ", "XZ", "XY"] as const)
    if (show(k)) list.push({ key: k, kind: "plane", plane: ORIGIN_PLANES[k], label: planeLabels[k], size });
  const axes: Record<string, Vec3> = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
  for (const k of ["X", "Y", "Z"]) if (app.originVis.has(k)) list.push({ key: k, kind: "axis", dir: axes[k], label: `${k} 軸`, size });
  if (app.originVis.has("O")) list.push({ key: "O", kind: "point", label: "中心点", size });
  app.store.doc.features.forEach((f, i) => {
    if (f.type === "workplane" && f.plane && i < app.store.doc.endOfPart && (f.visible !== false || app.showPlanePicker))
      list.push({ key: f.id, kind: "plane", plane: f.plane, label: f.name, size: size * 0.8 });
    if (f.type === "workaxis" && i < app.store.doc.endOfPart && f.visible !== false) list.push({ key: f.id, kind: "axis", dir: f.dir, origin: f.origin, label: f.name, size });
    if (f.type === "workpoint" && f.pos && i < app.store.doc.endOfPart && f.visible !== false) list.push({ key: f.id, kind: "point", origin: f.pos, label: f.name, size });
  });
  if (list.length) list[0].size = size;
  app.vp.setRefs(list);
}

/** A rebuild threw (kernel exception, crash or timeout): go back to the last good model. */
export function onRebuildFailed(app: App, e: Error, seq: number, gen: number, docJson: string) {
  const crashed = e instanceof KernelCrashError;
  const cancelled = isCancel(e);
  app.opLog.add({ kind: "error", id: "rebuild", result: e.message });
  if (seq !== app.regenSeq) return; // superseded by a newer rebuild
  if (app.lastGood && app.lastGood !== docJson && app.store.generation === gen) {
    // the command preview (if any) belongs to the failed state
    if (app.command) app.command.cancel();
    app.store.restore(app.lastGood, "rollback");
    app.store.dirty = true;
    toast(cancelled ? "再構築を取り消しました。直前の正常な状態に戻しました" : `${crashed ? "ジオメトリ カーネルが停止しました" : "再計算でエラーが発生しました"}。直前の正常な状態に戻しました: ${e.message}`, cancelled ? "info" : "error", 9000);
    return;
  }
  toast(`再計算エラー: ${e.message}`, "error");
}

/** The kernel worker was restarted: rebuild whatever is shown from the documents. */
export function onKernelRestart(app: App, reason: string, cancelled = false) {
  const now = Date.now();
  if (cancelled) {
    // a job was cancelled (worker terminated on purpose): restore what is shown, no crash count
    app.opLog.add({ kind: "info", id: "kernel-cancel", result: reason });
    if (app.env === "assembly" || app.asmDoc) {
      app.asm.parts.clear();
      void app.asm.update();
    }
    if (app.env === "part") app.scheduleRegen();
    if (app.env === "drawing") void app.drawing.refresh();
    return;
  }
  app.crashRestarts = [...app.crashRestarts.filter((t) => now - t < 60_000), now];
  app.opLog.add({ kind: "error", id: "kernel-restart", result: reason });
  if (app.crashRestarts.length > 3) {
    toast("ジオメトリ カーネルが繰り返し停止しています。直前の操作を元に戻すか、ファイルを保存して再起動してください", "error", 12000);
    return;
  }
  toast("ジオメトリ カーネルを再起動しました", "warn", 4000);
  if (app.env === "assembly" || app.asmDoc) {
    app.asm.parts.clear();
    void app.asm.update();
  }
  if (app.env === "part") app.scheduleRegen();
  if (app.env === "drawing") void app.drawing.refresh();
}

/** Tell the user what was repaired while opening a file. */
export function reportRepairs(app: App, warnings: string[]) {
  if (!warnings.length) return;
  console.warn("file repairs:", warnings);
  toast(`ファイルを修復して開きました: ${warnings.slice(0, 3).join(" / ")}${warnings.length > 3 ? ` 他 ${warnings.length - 3} 件` : ""}`, "warn", 8000);
}

/** Rebuild the part in the kernel while the drawing environment is shown. */
export async function regenModelForDrawing(app: App) {
  const prev = app.env;
  app.env = "part";
  try {
    await app.regenNow();
  } finally {
    app.env = prev;
  }
}

/** Parameter-change trigger: re-run rules after the user changed parameters. */
export function watchRules(app: App, reason: string) {
  const doc = app.store.doc;
  const key = JSON.stringify(doc.params.map((p) => [p.name, p.expr]));
  if (reason === "load") {
    app.rulesTrusted = !doc.rules?.length;
    app.paramsKey = key;
    return;
  }
  if (reason === "preview" || reason.startsWith("ルール") || key === app.paramsKey) return;
  app.paramsKey = key;
  const rules = (doc.rules ?? []).filter((r) => r.enabled && r.trigger === "paramChange");
  if (!rules.length || app.env !== "part") return;
  clearTimeout(app.ruleTimer);
  app.ruleTimer = window.setTimeout(() => void app.runRules(rules, false), 120);
}

/** Allow rules of an opened file to run (asked once per file). */
export async function trustRules(app: App): Promise<boolean> {
  if (app.rulesTrusted) return true;
  const n = app.store.doc.rules?.length ?? 0;
  app.rulesTrusted = await confirmDialog("ルールの実行", `このファイルには ${n} 件のルール (iLogic) が含まれています。作成者を信頼できる場合のみ実行を許可してください。`, "実行を許可");
  return app.rulesTrusted;
}

export function markRulesTrusted(app: App) {
  app.rulesTrusted = true;
}

/**
 * Run rules in the sandbox worker and apply their changes as one undo
 * step. Returns per-rule results (for the rule editor's output).
 */
export async function runRules(app: App, rules: Rule[], explicit = true): Promise<{ name: string; result?: RuleResult; error?: string }[]> {
  if (!rules.length) return [];
  if (!(await app.trustRules())) return [];
  const doc = app.store.doc;
  const values = app.values();
  const params: Record<string, number> = {};
  for (const p of doc.params) {
    const v = values.get(p.name);
    if (v !== undefined && Number.isFinite(v)) params[p.name] = v;
  }
  let mass: number | undefined, volume: number | undefined;
  if (app.bodies.length && rules.some((r) => /mass\(|volume\(/.test(r.code))) {
    try {
      const mp = await app.kernel.massProps();
      volume = mp.volume;
      mass = (mp.volume / 1000) * doc.material.density;
    } catch {
      /* no solid */
    }
  }
  const ctx: RuleContext = {
    params,
    features: Object.fromEntries(doc.features.map((f) => [f.name, !!f.suppressed])),
    iprops: { ...doc.iprops },
    material: doc.material.name,
    materials: MATERIALS.map((m) => m.name),
    mass,
    volume,
  };
  let results: { name: string; result?: RuleResult; error?: string }[];
  try {
    results = await jobs.run({
      title: "ルールの実行",
      pool: "compute",
      priority: "interactive",
      run: (jc) => {
        const ac = new AbortController();
        const t = setTimeout(() => ac.abort(), 3000);
        jc.signal.addEventListener("abort", () => ac.abort(), { once: true });
        const task = workerTask<{ name: string; result?: RuleResult; error?: string }[]>(
          { ...jc, signal: ac.signal },
          () => new Worker(new URL("../rules/worker.ts", import.meta.url), { type: "module" }),
          (w) => w.postMessage({ rules: rules.map((r) => ({ name: r.name, code: r.code })), ctx }),
          (data) => ({ done: data as { name: string; result?: RuleResult; error?: string }[] }),
        );
        return task.catch((e) => Promise.reject(ac.signal.aborted && !jc.signal.aborted ? new Error("ルールが 3 秒以内に終了しませんでした (無限ループ?)") : e)).finally(() => clearTimeout(t));
      },
    });
  } catch (e) {
    toast((e as Error).message, "error");
    return [{ name: rules.map((r) => r.name).join(", "), error: (e as Error).message }];
  }
  const changes = results.filter((r) => r.result).map((r) => r.result!);
  const any = changes.some((c) => Object.keys(c.params).length || Object.keys(c.suppress).length || Object.keys(c.iprops).length || c.material);
  if (any)
    app.store.mutate(`ルール: ${rules.map((r) => r.name).join(", ")}`, (d) => {
      for (const c of changes) {
        for (const [k, v] of Object.entries(c.params)) {
          const p = d.params.find((x) => x.name === k);
          if (p) p.expr = formatNumber(v, 6);
        }
        for (const [k, v] of Object.entries(c.suppress)) {
          const f = d.features.find((x) => x.name === k);
          if (f) f.suppressed = v;
        }
        Object.assign(d.iprops, c.iprops);
        if (c.material) d.material = { ...MATERIALS.find((m) => m.name === c.material)! };
      }
    });
  app.paramsKey = JSON.stringify(app.store.doc.params.map((p) => [p.name, p.expr]));
  if (any) app.syncMaterial();
  for (const r of results) {
    if (r.error) toast(`ルール「${r.name}」: ${r.error}`, "error");
    for (const m of r.result?.messages ?? []) toast(`${r.name}: ${m}`, "info", 5000);
  }
  if (explicit && !any && !results.some((r) => r.error || r.result?.messages.length)) toast("ルールを実行しました (変更なし)", "info", 2000);
  return results;
}
