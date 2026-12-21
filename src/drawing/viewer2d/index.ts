// 段階 4 「DWG・PDF 図面の表示」「図面の比較」: entry points (loaded on demand by the commands).
import type { App } from "../../app";
import { decodeDxf } from "../../io/dxf";
import { h, pickFile, toast } from "../../ui/dom";
import { dialog, selectField } from "../../ui/kit";
import { diffAnnotations } from "../compare2d/diff";
import type { DrawingDoc, DrawingVersion } from "../types";
import { dxfDoc, type Doc2D } from "./model";
import { svgDoc } from "./raster";
import { Drawing2DViewer } from "./viewer";

export const DRAWING_2D_EXTS = ".pdf,.dxf,.dwg";

let viewer: Drawing2DViewer | null = null;

function ensureViewer(app: App): Drawing2DViewer {
  if (!viewer) viewer = new Drawing2DViewer(app.vp.el, () => (viewer = null));
  return viewer;
}

// ------------------------------------------------------------------ DWG ---

type DwgResult = { ok: true; data: Uint8Array } | { ok: false; reason: "no-converter" | "failed"; message?: string };
interface DwgBridge {
  convertDwg?: (name: string, data: Uint8Array) => Promise<DwgResult>;
  pickDwgConverter?: () => Promise<string | null>;
  dwgConverter?: () => Promise<string | null>;
}
const bridge = () => (window as unknown as { desktop?: DwgBridge }).desktop;

const DWG_HELP = [
  "DWG は公開仕様のない形式のため、このアプリは DWG を直接読みません (GPL のライブラリも使いません)。次のどちらかで DXF に変換してから開いてください。",
  "・無償の ODA File Converter (Open Design Alliance) をインストールし、デスクトップ版で「DWG 変換ツールの設定」から ODAFileConverter を指定すると、DWG を開くときに自動で DXF に変換します。",
  "・DWG を作成した CAD (AutoCAD・DraftSight・BricsCAD・Jw_cad など) で「DXF 形式で保存」します。",
];

function dwgHelpDialog(canPick: boolean) {
  dialog({
    title: "DWG を開くには",
    icon: "info",
    body: h("div", { class: "v2d-help" }, ...DWG_HELP.map((t) => h("p", {}, t))),
    buttons: canPick ? [{ label: "閉じる" }, { label: "変換ツールを指定…", primary: true, onClick: () => void pickConverter() }] : [{ label: "閉じる", primary: true }],
  });
}

async function pickConverter(): Promise<string | null> {
  const b = bridge();
  if (!b?.pickDwgConverter) return dwgHelpDialog(false), null;
  const p = await b.pickDwgConverter();
  if (p) toast(`DWG 変換ツール: ${p}`, "ok", 6000);
  return p;
}

/** 「DWG 変換ツールの設定」: shows / changes the external DWG → DXF converter (desktop app). */
export async function dwgSettings() {
  const b = bridge();
  if (!b?.dwgConverter) return dwgHelpDialog(false);
  const cur = await b.dwgConverter();
  dialog({
    title: "DWG 変換ツールの設定",
    icon: "settings",
    body: h("div", { class: "v2d-help" }, h("p", {}, cur ? `現在の変換ツール: ${cur}` : "変換ツールは未設定です。"), ...DWG_HELP.slice(1, 2).map((t) => h("p", {}, t))),
    buttons: [{ label: "閉じる" }, { label: "変換ツールを指定…", primary: true, onClick: () => void pickConverter() }],
  });
}

async function dwgToDxf(name: string, bytes: Uint8Array): Promise<string | null> {
  const b = bridge();
  if (!b?.convertDwg) return dwgHelpDialog(false), null;
  const r = await b.convertDwg(name, bytes);
  if (r.ok) return decodeDxf(r.data);
  if (r.reason === "no-converter") return dwgHelpDialog(!!b.pickDwgConverter), null;
  toast(`DWG を変換できませんでした: ${r.message ?? ""}`, "error", 8000);
  return null;
}

// ---------------------------------------------------------------- open ---

/** File → 2D document (PDF through pdf.js, DXF, DWG through the configured converter). */
export async function loadDoc2D(name: string, bytes: Uint8Array): Promise<Doc2D | null> {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return (await import("./pdf")).pdfDoc(name, bytes);
  if (ext === "dxf" || ext === "dwg") {
    const text = ext === "dwg" ? await dwgToDxf(name, bytes) : decodeDxf(bytes);
    if (text === null) return null;
    const d = dxfDoc(name, text);
    const sk = Object.entries(d.skipped).map(([k, v]) => `${k}×${v}`).join(", ");
    if (sk) toast(`表示できない要素があります: ${sk}`, "info", 6000);
    return d;
  }
  toast(`${name} は 2D 図面として開けません (PDF・DXF・DWG)`, "warn");
  return null;
}

/** Opens a PDF / DXF / DWG drawing in the 2D viewer. */
export async function openDrawing2D(app: App, f: File): Promise<boolean> {
  app.busyEl.classList.add("show");
  try {
    const doc = await loadDoc2D(f.name, new Uint8Array(await f.arrayBuffer()));
    if (!doc) return false;
    await ensureViewer(app).open(doc);
    app.status(`${f.name} (${doc.pageCount} ページ)`);
    return true;
  } catch (e) {
    toast(`${f.name} を開けませんでした: ${(e as Error).message}`, "error", 8000);
    return false;
  } finally {
    app.busyEl.classList.remove("show");
  }
}

export async function openDrawing2DPick(app: App) {
  const f = await pickFile(DRAWING_2D_EXTS);
  if (f) await openDrawing2D(app, f);
}

/** 「図面の比較 (ファイル)」: the open drawing (or a first picked file) against another file. */
export async function compareDrawingFiles(app: App) {
  if (!viewer?.document) {
    toast("基準 (A) の図面を選んでください", "info");
    const fa = await pickFile(DRAWING_2D_EXTS);
    if (!fa || !(await openDrawing2D(app, fa))) return;
  }
  toast("比較する図面 (B) を選んでください", "info");
  const fb = await pickFile(DRAWING_2D_EXTS);
  if (!fb) return;
  const b = await loadDoc2D(fb.name, new Uint8Array(await fb.arrayBuffer()));
  if (b) await viewer!.runCompare(b);
}

// ------------------------------------------------ app drawing versions ---

const strip = (d: DrawingDoc): DrawingDoc => {
  const { versions: _v, ...rest } = JSON.parse(JSON.stringify(d)) as DrawingDoc;
  void _v;
  return rest;
};

/** 「図面の版を記録」: stores the rendered sheets and annotations of the open drawing. */
export async function recordDrawingVersion(app: App, name?: string): Promise<DrawingVersion | null> {
  const d = app.drawing;
  if (!d.doc?.sheets.length) return toast("図面がありません", "warn"), null;
  const svgs = await d.sheetSvgs(d.source);
  const n = (d.doc.versions?.length ?? 0) + 1;
  const v: DrawingVersion = {
    id: `dv${Date.now().toString(36)}${n}`,
    name: name ?? `版 ${n}`,
    date: new Date().toISOString().slice(0, 16).replace("T", " "),
    sheets: d.doc.sheets.map((s, i) => ({ id: s.id, name: s.name, svg: svgs[i]?.svg ?? "" })),
    doc: strip(d.doc),
  };
  d.store.mutate(`図面の${v.name}を記録`, (doc) => void (doc.drawing!.versions ??= []).push(v));
  toast(`図面の${v.name}を記録しました (比較の基準にできます)`, "ok");
  return v;
}

/** Compares a recorded version (A) with the current drawing (B): geometry overlay + annotation changes. */
export async function compareWithVersion(app: App, versionId: string) {
  const d = app.drawing;
  const v = d.doc.versions?.find((x) => x.id === versionId);
  if (!v) return null;
  const cur = await d.sheetSvgs(d.source);
  const a = svgDoc(`${v.name} (${v.date})`, v.sheets);
  const b = svgDoc("現在の図面", cur);
  const annos = diffAnnotations(v.doc, strip(d.doc));
  const vw = ensureViewer(app);
  await vw.open(a, Math.min(d.activeSheet, a.pageCount - 1));
  return vw.runCompare(b, annos);
}

/** 「図面の比較」 in the drawing environment: pick a recorded version, or compare with files. */
export function compareDrawingDialog(app: App) {
  const vs = app.drawing.doc?.versions ?? [];
  if (!vs.length) {
    dialog({
      title: "図面の比較",
      icon: "compare",
      body: h("p", {}, "比較の基準になる版がありません。「図面の版を記録」で現在の図面を記録し、変更後にもう一度実行してください。PDF・DXF どうしの比較は「表示」タブの「図面の比較 (ファイル)」を使います。"),
      buttons: [{ label: "閉じる" }, { label: "今の図面を記録", primary: true, onClick: () => void recordDrawingVersion(app) }],
    });
    return;
  }
  let pick = vs[vs.length - 1].id;
  const sel = selectField({ label: "基準 (A) の版", options: vs.map((v) => ({ value: v.id, label: `${v.name} — ${v.date}` })).reverse(), value: pick, onChange: (x) => (pick = x) });
  dialog({
    title: "図面の比較",
    icon: "compare",
    body: h("div", { class: "v2d-form" }, sel.el, h("p", {}, "記録した版 (A) と現在の図面 (B) を重ね、削除された線を赤、追加された線を緑で表示し、寸法値の変更を一覧にします。")),
    buttons: [{ label: "キャンセル" }, { label: "比較", primary: true, onClick: () => void compareWithVersion(app, pick) }],
  });
}

// ------------------------------------------------------------ test hook ---

export function drawing2dApi(app: App) {
  return {
    open: (name: string, bytes: Uint8Array) => openDrawing2D(app, new File([bytes as BlobPart], name)),
    viewer: () => viewer,
    state: () => {
      const v = viewer;
      if (!v) return null;
      const r = v.el.querySelector("canvas")!.getBoundingClientRect();
      return {
        name: v.name,
        kind: v.document?.kind,
        page: v.pageIndex,
        pageCount: v.document?.pageCount ?? 0,
        width: v.page?.width ?? 0,
        height: v.page?.height ?? 0,
        zoom: v.xf.zoom,
        pan: v.xf.pan,
        scale: v.scale,
        rendering: v.rendering,
        measuring: v.measuring,
        measures: v.measures.map((m) => m.mm),
        canvas: { left: r.left, top: r.top, width: r.width, height: r.height },
        compare: v.compare ? { added: v.compare.diff.added, removed: v.compare.diff.removed, regions: v.compare.diff.regions.length, annos: v.compare.annos } : null,
      };
    },
    /** Client coordinates of a page point. */
    client: (x: number, y: number) => {
      const v = viewer!;
      const r = v.el.querySelector("canvas")!.getBoundingClientRect();
      return [r.left + x * v.xf.zoom + v.xf.pan[0], r.top + y * v.xf.zoom + v.xf.pan[1]];
    },
    calibrate: (known: number) => viewer!.startCalibrate(known),
    compareWith: async (name: string, bytes: Uint8Array) => {
      const b = await loadDoc2D(name, bytes);
      return b ? viewer!.runCompare(b).then((d) => d && { added: d.added, removed: d.removed, regions: d.regions.length }) : null;
    },
    recordVersion: (name?: string) => recordDrawingVersion(app, name),
    compareVersion: (id: string) => compareWithVersion(app, id).then((d) => d && { added: d.added, removed: d.removed, regions: d.regions.length }),
    close: () => viewer?.close(),
  };
}
