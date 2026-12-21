import { confirmMarkup, isSidecarName, loadSidecarFor, openSidecarText } from "../markup/sidecar";
import { assemblyArchive, openNative, partArchive, writeFile } from "./fileArchive";
import * as THREE from "three";
import { ORIGIN_PLANES, newDocument as newPartDocument, uid } from "../core/document";
import type { PartDocument, SketchFeature } from "../core/types";
import { confirmDialog, contextMenu, download, h, pickFile, promptDialog, toast } from "../ui/dom";
import { openIProperties } from "../ui/dialogs";
import { sampleDocument } from "../samples";
import { SURFACE_ONLY_MSG } from "../core/surfaceResolve";
import { decodeDxf, encodeDxf, exportMeshes, objToStl, parseDxf, sketchToDxf, type MeshFormat } from "../io/formats";
import { openLibrary } from "../ui/lazyUi";
import { openHelp } from "../help";
import { read3mf, readPly, trisToStl } from "../io/meshin";
import { readGltf } from "../io/gltf";
import { plyIsPointCloud, readPlyPoints } from "../io/pointcloud";
import { openRefModels } from "../ui/refModels";
import { openNativeInfo } from "../io/nativeDialog";
import { openLearningCenter } from "../learn/lazy";
import { openTextbook } from "../learn/textbookLink";
import type { App } from "../app";
import { HTMLVIEWER_COMMANDS } from "../commands/registry/htmlviewer";

/** 「HTML ビューア」書き出し (loaded on demand). */
const openHtmlExport = (app: App) => HTMLVIEWER_COMMANDS[0].run(app);

// Document I/O: file menu, open / import / save / export and images.

/** Formats that can be imported (file dialogs; the desktop app opens the same list). */
export const IMPORT_EXTS = ".step,.stp,.igs,.iges,.stl,.obj,.3mf,.glb,.gltf,.ply,.e57,.ifc,.dxf,.pdf,.dwg";
export function fileMenu(app: App, anchor: HTMLElement) {
  const r = anchor.getBoundingClientRect();
  contextMenu(r.left, r.bottom + 2, [
    { label: "新規パーツ", icon: "new", shortcut: "Ctrl+N", action: () => app.newDocument() },
    { label: "新規アセンブリ", icon: "assembly", action: () => app.newAssembly() },
    { label: "開く…", icon: "open", shortcut: "Ctrl+O", action: () => app.openFile() },
    { label: "サンプル パーツを開く", icon: "part", action: () => app.loadSample() },
    { label: "サンプル アセンブリを開く", icon: "assembly", action: () => app.loadSampleAssembly() },
    { separator: true, label: "" },
    { label: "保存", icon: "save", shortcut: "Ctrl+S", action: () => app.save() },
    { label: "名前を付けて保存…", icon: "saveAs", shortcut: "Ctrl+Shift+S", action: () => app.save(true) },
    { separator: true, label: "" },
    { label: "インポート (STEP / STL / OBJ / DXF)…", icon: "import", action: () => app.importFile() },
    { label: "エクスポート…", icon: "export", action: () => app.exportMenu(r.left + 240, r.bottom + 2) },
    { label: "HTML ビューアとして書き出す…", icon: "export", action: () => openHtmlExport(app) },
    { label: "オプション…", icon: "settings", action: () => app.openSettings() },
    { label: "自動保存から復元…", icon: "open", action: () => app.recoveryDialog() },
    { label: "操作ログを書き出す (不具合報告用)", icon: "export", action: () => app.exportOpLog() },
    { separator: true, label: "" },
    { label: "図面を作成…", icon: "drawing", action: () => app.openDrawingEnv() },
    { label: "標準部品ライブラリ…", icon: "library", action: () => openLibrary(app) },
    { label: "iProperties…", icon: "iprops", action: () => openIProperties(app) },
    { separator: true, label: "" },
    { label: app.viewer.active ? "編集モードで開く" : "閲覧モードに切り替え", icon: app.viewer.active ? "edit" : "eye", shortcut: "Ctrl+Shift+V", action: () => app.viewer.toggle() },
    { label: "使い方ヘルプ…", icon: "help", shortcut: "F1", action: () => void openHelp(app) },
    { label: "学習センター (3D 設計を学ぶ)…", icon: "learn", action: () => openLearningCenter(app) },
    { label: "座学テキスト (設計の基礎・構造力学・デザイン)", icon: "open", action: () => openTextbook() },
  ]);
}

export async function confirmDiscard(app: App): Promise<boolean> {
  if (!(await confirmMarkup(app))) return false;
  const dirty = app.asmDoc || app.asm.editingPart ? app.asm.store.dirty || app.store.dirty : app.store.dirty && app.store.doc.features.length > 0;
  if (!dirty) return true;
  return confirmDialog("変更の破棄", "保存されていない変更があります。破棄して続行しますか?", "破棄して続行");
}

/** Save the current view as a high-resolution PNG. */
export function saveImage(app: App, scale = 2) {
  const url = app.vp.capture(scale);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${app.env === "assembly" ? app.asm.doc.name : app.store.doc.name}.png`;
  a.click();
  toast("画像を保存しました", "ok");
}

/** Open a generated part (standard parts library) as the current document. */
export async function openPartDocument(app: App, doc: PartDocument) {
  if (!(await app.confirmDiscard())) return;
  app.leaveAssembly();
  app.resetForLoad();
  app.store.load(doc);
  app.store.fileHandleName = null;
  app.firstFit = true;
  app.vp.setStandardView([1, 1, 1], false);
}

export async function newDocument(app: App) {
  if (!(await app.confirmDiscard())) return;
  app.leaveAssembly();
  app.resetForLoad();
  app.store.load(newPartDocument());
  app.firstFit = true;
  app.vp.setStandardView([1, 1, 1], false);
}

export function resetForLoad(app: App) {
  if (app.command) app.finishCommand(app.command, false);
  if (app.sketchEditor) app.exitSketch(false);
  app.browserSelection.clear();
  app.vp.setSelection([]);
}

export function loadSample(app: App) {
  app.leaveAssembly();
  app.resetForLoad();
  app.store.load(sampleDocument());
  app.store.dirty = false;
  app.firstFit = true;
  app.vp.setStandardView([1, 1, 1], false);
  toast("サンプル パーツを開きました。ブラウザのフィーチャをダブルクリックすると編集できます", "ok");
}

/**
 * Point clouds (PLY without faces, E57) and IFC buildings: display-only
 * reference data, measurable with the measure command. Heavy readers load on demand.
 */
export async function openReference(app: App, f: File) {
  const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
  const bytes = new Uint8Array(await f.arrayBuffer());
  app.busyEl.classList.add("show");
  try {
    const id = uid("ref");
    if (ext === "ifc") {
      const { readIfc } = await import("../io/ifc");
      const m = await readIfc(bytes, f.name);
      app.vp.addRefMeshes(id, f.name, m.parts);
      toast(`${f.name} を表示しました (IFC ${m.schema}、要素 ${m.elements} 個、表示専用)`, "ok");
    } else {
      const c = ext === "e57" ? (await import("../io/e57")).readE57(bytes, f.name) : readPlyPoints(bytes, f.name);
      app.vp.addPointCloud(id, f.name, c.positions, c.colors, 2);
      toast(`${f.name} を表示しました (点群 ${(c.positions.length / 3).toLocaleString()} 点、表示専用)`, "ok");
    }
    app.vp.fitAll();
    openRefModels(app);
  } finally {
    app.busyEl.classList.remove("show");
  }
}

export async function openFile(app: App) {
  const f = await pickFile(`.3dcp,.3dca,.json,${IMPORT_EXTS},.ipt,.iam,.idw,.ipn,.sldprt,.sldasm,.slddrw`);
  if (f) app.openOrImport(f);
}

export async function importFile(app: App) {
  const f = await pickFile(IMPORT_EXTS);
  if (f) app.openOrImport(f);
}

/**
 * Viewer mode: shows a file on its own (a STEP / mesh replaces the viewed model instead of
 * being imported into it) and keeps it unmodified (no save prompt).
 */
export async function openForViewing(app: App, f: File, sidecar?: string | null) {
  if (!(await confirmMarkup(app))) return;
  if (isSidecarName(f.name)) return void openSidecarText(app, await f.text());
  const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
  if (!["3dcp", "3dca", "json"].includes(ext)) {
    app.leaveAssembly();
    app.resetForLoad();
    for (const r of [...app.vp.refModels]) app.vp.removeRefModel(r.id);
    app.store.load(newPartDocument());
    app.store.doc.name = f.name.replace(/\.[^.]+$/, "");
  }
  await app.openOrImport(f);
  app.store.dirty = false;
  app.asm.store.dirty = false;
  app.titleEl.textContent = f.name;
  // non-native files keep their markup in a sidecar "<file>.markup.json"
  app.markup.source = ["3dcp", "3dca", "json"].includes(ext) ? null : f.name;
  if (app.markup.source) loadSidecarFor(app, f.name, sidecar);
}

export async function openOrImport(app: App, f: File) {
  document.querySelector(".welcome")?.remove();
  const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
  if (isSidecarName(f.name)) return void openSidecarText(app, await f.text());
  if (["3dcp", "3dca"].includes(ext) && !(await confirmMarkup(app))) return;
  try {
    if (ext === "3dca" || ext === "3dcp" || ext === "json") {
      const r = await openNative(app, f);
      if (r.problems.length) toast(`${f.name} を開きました (一部を読み込めませんでした: ${r.problems.join(" / ")})`, "warn", 10000);
      else toast(`${f.name} を開きました`, "ok");
    } else if (app.env === "assembly" && (ext === "step" || ext === "stp")) {
      await app.asm.importStep(f.name, await f.text());
    } else if (ext === "e57" || ext === "ifc" || (ext === "ply" && plyIsPointCloud(new Uint8Array(await f.arrayBuffer())))) {
      await app.openReference(f);
    } else if (ext === "pdf" || ext === "dwg" || (ext === "dxf" && app.viewer.active)) {
      // 段階 4: 2D drawings open in the 2D viewer (DXF is imported as a sketch when editing)
      const { loadDrawing2d } = await import("../commands/registry/drawing2d");
      await (await loadDrawing2d(app)).openDrawing2D(app, f);
    } else if (ext === "dxf") {
      app.importDxf(f.name, decodeDxf(new Uint8Array(await f.arrayBuffer())));
    } else if (["step", "stp", "igs", "iges", "stl", "obj", "3mf", "glb", "gltf", "ply"].includes(ext)) {
      let data: string;
      const cad = ext === "step" || ext === "stp" || ext === "igs" || ext === "iges";
      const mesh = !cad;
      if (mesh) {
        const raw = new Uint8Array(await f.arrayBuffer());
        const gltfTris = () => {
          const ms = readGltf(raw);
          const P: number[] = [], T: number[] = [];
          for (const m of ms) {
            const base = P.length / 3;
            P.push(...m.positions);
            for (const i of m.indices) T.push(i + base);
          }
          return trisToStl(P, T);
        };
        const bytes = ext === "obj" ? objToStl(new TextDecoder().decode(raw)) : ext === "3mf" ? await read3mf(raw) : ext === "glb" || ext === "gltf" ? gltfTris() : ext === "ply" ? readPly(raw) : raw;
        let bin = "";
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        data = btoa(bin);
      } else data = await f.text();
      app.store.mutate("インポート", (d) =>
        app.store.insertFeature(d, {
          id: uid("im"),
          type: "import",
          name: f.name.replace(/\.[^.]+$/, ""),
          format: mesh ? "stl" : ext === "igs" || ext === "iges" ? "iges" : "step",
          fileName: f.name,
          data,
        }),
      );
      if (!app.store.doc.features.some((x) => x.type !== "import")) app.firstFit = true;
      toast(`${f.name} をインポートしました (ベース フィーチャ)`, "ok");
    } else if (["ipt", "iam", "idw", "ipn", "sldprt", "sldasm", "slddrw"].includes(ext)) {
      openNativeInfo(app, f.name, new Uint8Array(await f.arrayBuffer()));
    } else toast("サポートされていないファイル形式です", "error");
  } catch (e) {
    toast(`ファイルを開けませんでした: ${(e as Error).message}`, "error");
  }
}

export async function save(app: App, as = false) {
  app.markup?.syncToDocs();
  if (app.asmDoc || app.asm.editingPart) {
    if (app.asm.editingPart) {
      const doc = structuredClone(app.store.doc);
      const id = app.asm.editingPart;
      app.asm.store.patch((d) => {
        const p = d.parts.find((x) => x.id === id);
        if (p) p.doc = doc;
      }, "solve");
      app.store.dirty = false;
    }
    let name = app.asm.store.fileHandleName ?? `${app.asm.doc.name}.3dca`;
    if (as) {
      const n = await promptDialog("名前を付けて保存", "ファイル名", name.replace(/\.3dca$/, ""));
      if (!n) return;
      name = n.endsWith(".3dca") ? n : `${n}.3dca`;
      app.asm.store.patch((d) => (d.name = name.replace(/\.3dca$/, "")), "solve");
    }
    if (!(await writeFile(name, await assemblyArchive(app, name), "application/octet-stream"))) return;
    app.asm.store.fileHandleName = name;
    app.asm.store.dirty = false;
    if (app.markup) app.markup.dirty = false;
    app.refreshUI();
    app.opLog.add({ kind: "info", id: "save", params: "assembly" });
    app.scheduleAutosave(0);
    toast(`${name} を保存しました`, "ok", 2000);
    return;
  }
  const pre = (app.store.doc.rules ?? []).filter((r) => r.enabled && r.trigger === "beforeSave");
  if (pre.length) await app.runRules(pre, false);
  let name = app.store.fileHandleName ?? `${app.store.doc.name}.3dcp`;
  if (as) {
    const n = await promptDialog("名前を付けて保存", "ファイル名", name.replace(/\.3dcp$/, ""));
    if (!n) return;
    name = n.endsWith(".3dcp") ? n : `${n}.3dcp`;
    app.store.patch((d) => (d.name = name.replace(/\.3dcp$/, "")), "rename");
  }
  if (!(await writeFile(name, await partArchive(app, name), "application/octet-stream"))) return;
  app.store.fileHandleName = name;
  app.store.dirty = false;
  if (app.markup) app.markup.dirty = false;
  app.refreshUI();
  app.opLog.add({ kind: "info", id: "save", params: "part" });
  app.scheduleAutosave(0);
  toast(`${name} を保存しました`, "ok", 2000);
}

/** Old format (v1, plain JSON) for earlier versions of the app. */
export function exportV1(app: App) {
  const asm = !!app.asmDoc;
  const name = `${asm ? app.asm.doc.name : app.store.doc.name}.v1.${asm ? "3dca" : "3dcp"}`;
  download(name, asm ? JSON.stringify(app.asm.doc) : JSON.stringify(app.store.doc, null, 1), "application/json");
  toast(`${name} を書き出しました (旧形式 v1 / JSON)`, "ok");
}

export async function exportFile(app: App, format: "step" | "stl" | "brep" | "iges") {
  if (app.asmDoc) {
    if (format === "step") return app.asm.exportStep();
    if (format === "brep") return void toast("BREP はパーツから書き出します", "info");
    try {
      await app.asm.ensureBrep();
      const ext = format === "iges" ? "igs" : "stl";
      download(`${app.asm.doc.name}.${ext}`, await app.kernel.exportAssembly(format, app.asm.placements()), format === "iges" ? "model/iges" : "model/stl");
    } catch (e) {
      toast((e as Error).message, "error");
    }
    return;
  }
  if (!app.bodies.length && !((format === "step" || format === "iges") && app.surfaces.length)) {
    toast(app.surfaces.length ? SURFACE_ONLY_MSG : "エクスポートするソリッドがありません", "warn");
    return;
  }
  try {
    let buf: ArrayBuffer | string = await app.kernel.exportFile(format, app.store.doc.name, app.store.doc.material.color);
    let pmiNote = "";
    if (format === "step" && app.store.doc.pmi?.length) {
      // 段階 4: PMI (3D 注記) as AP242 semantic + polyline presentation
      const [{ addPmiToStep }, { pmiGeometry }] = await Promise.all([import("../mbd/stepPmi"), import("../mbd/resolve")]);
      const r = addPmiToStep(new TextDecoder().decode(buf), app.store.doc.pmi.map((anno) => ({ anno, geom: pmiGeometry(anno, app.bodies) })));
      if (r.semantic || r.graphical) ((buf = r.text), (pmiNote = ` (PMI ${Math.max(r.semantic, r.graphical)} 件を AP242 で付加)`));
    }
    const name = `${app.store.doc.name}.${format === "step" ? "stp" : format === "iges" ? "igs" : format}`;
    download(name, buf, format === "step" ? "application/step" : format === "stl" ? "model/stl" : format === "iges" ? "model/iges" : "application/octet-stream");
    toast(`${name} をエクスポートしました${pmiNote}${format === "step" ? " — Inventor で開けます" : ""}`, "ok");
  } catch (e) {
    toast(`エクスポートに失敗しました: ${(e as Error).message}`, "error");
  }
}

/** DXF (AutoCAD etc.) -> new sketch on the XY plane, fully editable. */
export function importDxf(app: App, name: string, text: string) {
  if (app.env === "assembly") {
    toast("DXF はパーツ環境でスケッチとして読み込みます", "info");
    return;
  }
  const { entities, skipped } = parseDxf(text);
  if (!entities.some((e) => e.type !== "point")) {
    toast("DXF に読み込める図形 (線分・円・円弧・ポリライン) がありません", "warn");
    return;
  }
  if (app.sketchEditor) app.exitSketch(true);
  const id = uid("sk");
  app.store.mutate("DXF を読み込み", (d) =>
    app.store.insertFeature(d, {
      id,
      type: "sketch",
      name: name.replace(/\.[^.]+$/, ""),
      plane: ORIGIN_PLANES.XY,
      planeLabel: "XY 平面",
      entities: [{ id: "origin", type: "point", x: 0, y: 0, fixed: true, ref: true }, ...entities],
      constraints: [],
      dimensions: [],
    }),
  );
  const sk = Object.entries(skipped).map(([k, v]) => `${k}×${v}`).join(", ");
  toast(`${name} をスケッチとして読み込みました${sk ? ` (未対応: ${sk})` : ""} — 押し出しで立体化できます`, "ok", 6000);
  app.firstFit = true;
  app.vp.setStandardView([0, 0, 1], true);
}

export function exportSketchDxf(app: App, id: string) {
  const sk = app.store.feature<SketchFeature>(id);
  if (!sk) return;
  download(`${sk.name}.dxf`, encodeDxf(sketchToDxf(sk)) as BlobPart, "application/dxf");
  toast(`${sk.name}.dxf を書き出しました (AutoCAD 等で開けます)`, "ok");
}

export async function exportMesh(app: App, format: MeshFormat) {
  let bodies: Parameters<typeof exportMeshes>[1];
  let name: string;
  if (app.asmDoc) {
    name = app.asm.doc.name;
    bodies = app.asm.bodyMap.map((m, i) => {
      const c = app.asm.doc.components.find((x) => x.id === m.comp)!;
      return { mesh: app.asm.parts.get(c.partId)!.bodies[m.local], matrix: new THREE.Matrix4().fromArray(c.matrix), color: app.asm.partColor(c.partId), name: `${c.name}_${i}` };
    });
  } else {
    name = app.store.doc.name;
    bodies = app.bodies.map((b, i) => ({ mesh: b, color: b.color ?? app.store.doc.material.color, name: b.name && !/^ソリッド\d+$/.test(b.name) ? b.name : `${name}_${i + 1}` }));
  }
  if (!bodies.length) {
    toast("エクスポートするソリッドがありません", "warn");
    return;
  }
  try {
    download(`${name}.${format}`, await exportMeshes(format, bodies));
    toast(`${name}.${format} をエクスポートしました`, "ok");
  } catch (e) {
    toast(`エクスポートに失敗しました: ${(e as Error).message}`, "error");
  }
}

/** Format chooser (used by the ribbon / file menu). */
export function exportMenu(app: App, x: number, y: number) {
  contextMenu(x, y, [
    { label: "STEP (AP214) — Inventor / SOLIDWORKS / Fusion / CATIA / Creo", icon: "export", action: () => app.exportFile("step") },
    { label: "STL — 3D プリンタ", icon: "export", action: () => app.exportFile("stl") },
    { label: "BREP — FreeCAD / OpenCascade (B-rep)", icon: "export", action: () => app.exportFile("brep") },
    { label: "IGES — 旧来の CAD / CAM (トリム サーフェス)", icon: "export", action: () => app.exportFile("iges") },
    { label: "3MF — 3D プリンタ (Bambu / Prusa / Cura)", icon: "export", action: () => app.exportMesh("3mf") },
    { label: "OBJ — Blender / Rhino / 汎用メッシュ", icon: "export", action: () => app.exportMesh("obj") },
    { label: "GLB (glTF バイナリ) — Web / AR / プレゼン", icon: "export", action: () => app.exportMesh("glb") },
    { label: "glTF (テキスト) — Web / Blender", icon: "export", action: () => app.exportMesh("gltf") },
    { label: "PLY — 点群 / メッシュ", icon: "export", action: () => app.exportMesh("ply") },
    { label: "HTML ビューア (1 ファイル) — ブラウザで閲覧・共有", icon: "export", action: () => openHtmlExport(app) },
    { separator: true, label: "" },
    { label: "3DCAD 旧形式 v1 (JSON) — 以前のバージョン用", icon: "export", action: () => exportV1(app) },
    { label: "DXF (スケッチ) — AutoCAD / Jw_cad", icon: "drawing", disabled: !app.dxfTarget(), action: () => app.exportSketchDxf(app.dxfTarget()!) },
    { label: "画像 (PNG)", icon: "screenshot", action: () => app.screenshot() },
  ]);
}

/** Sketch to export as DXF: the one being edited or selected in the browser. */
export function dxfTarget(app: App): string | null {
  if (app.sketchEditor) return app.sketchEditor.sketchId;
  const sel = [...app.browserSelection].find((id) => app.store.feature(id)?.type === "sketch");
  return sel ?? null;
}

export function screenshot(app: App) {
  const url = app.vp.screenshot();
  const a = h("a", { href: url, download: `${app.store.doc.name}.png` });
  a.click();
}
