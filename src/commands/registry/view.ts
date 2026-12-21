// Commands of every environment: the 表示 tab, the viewer mode's own buttons (vw-*) and the
// file / edit / help operations offered by the command search (Ctrl+K).
import type { App } from "../../app";
import type { VisualStyle } from "../../viewer/viewport";
import { openShortcuts } from "../../ui/dialogs";
import { openLearningCenter } from "../../learn/lazy";
import { openTextbook } from "../../learn/textbookLink";
import { exportPhotoreal } from "../../photoreal/state";
import { withViewer } from "./types";
import type { CommandDef, LayoutTab } from "./types";

const view = (id: string, label: string, icon: string, run: (app: App) => void, x: Partial<CommandDef> = {}): CommandDef => ({ id, label, icon, envs: "all", undo: "view", run, ...x });
const style = (id: string, label: string, icon: string, s: VisualStyle) => view(id, label, icon, (app) => app.setStyle(s), { active: (app) => app.vp.style === s });
const openHelpPage = (app: App, page?: string) => void import("../../help").then((m) => (page ? m.openHelp(app, page) : m.openHelp(app)));

export const VIEW_COMMANDS: CommandDef[] = [
  withViewer(style("st-se", "エッジ付き", "shadedEdges", "shadedEdges")),
  withViewer(style("st-s", "シェーディング", "shaded", "shaded")),
  withViewer(style("st-h", "隠れ線付き", "hiddenEdges", "hiddenEdges")),
  withViewer(style("st-w", "ワイヤフレーム", "wireframe", "wireframe")),
  withViewer(view("section", "断面図", "section", (app) => app.toggleSectionView(), { tip: "X/Y/Z 方向の断面でモデルを切断表示します。", active: (app) => app.sectionActive, keywords: ["section"] })),
  withViewer(view("view-showall", "すべて表示", "eye", (app) => app.viewCtx.showAll(), { shortcut: "Shift+H", tip: "非表示・半透明にしたボディ / コンポーネントをすべて元に戻します (元に戻す で取り消せます)。" })),
  withViewer(view("view-hidden", "非表示の一覧", "eyeOff", (app) => void import("../../ui/hiddenPanel").then((m) => m.openHiddenPanel(app)), { tip: "非表示にしたボディ / コンポーネントの一覧を表示し、個別またはまとめて表示に戻します。" })),
  withViewer(view("view-states", "表示状態", "screenshot", (app) => void import("../../ui/hiddenPanel").then((m) => m.openViewStates(app)), { tip: "カメラ・表示 / 非表示・半透明・色・断面・表示スタイルを名前を付けて保存し、呼び出します。" })),
  withViewer(view("ortho", "平行投影", "ortho", (app) => app.vp.setPerspective(false), { active: (app) => !app.vp.perspective })),
  withViewer(view("persp", "透視投影", "perspective", (app) => app.vp.setPerspective(true), { active: (app) => app.vp.perspective })),
  withViewer(view("realistic", "リアル表示", "render", (app) => app.toggleRealistic(), { tip: "影・映り込み・金属/樹脂の質感でフォトリアルに表示します (KeyShot / Inventor Studio 相当の簡易版)。", active: (app) => app.vp.realistic })),
  withViewer(view("save-image", "高解像度画像", "image", (app) => void (exportPhotoreal() ?? app.saveImage(2)), { undo: "none", tip: "現在のビューを 2 倍解像度の PNG で保存します (レンダリング用)。写真調レンダリング中は、その画像を選んだ解像度 (4K まで) で保存します。" })),
  withViewer(view("home", "ホーム ビュー", "home", (app) => app.homeView(), { shortcut: "F6" })),
  withViewer(view("fit", "全体表示", "zoomFit", (app) => app.vp.fitAll(), { shortcut: "Home" })),
  withViewer(view("look", "注視", "lookAt", (app) => app.lookAtSelection(), { shortcut: "PageUp" })),
  withViewer(view("shot", "画像を保存", "screenshot", (app) => app.screenshot(), { undo: "none" })),
  view("keys", "ショートカット", "keyboard", () => openShortcuts(), { undo: "none" }),

  // viewer mode (shown only in its 閲覧 tab)
  withViewer(view("vw-open", "開く", "open", (app) => void app.viewer.pickAndOpen(), { viewerOnly: true, undo: "none", shortcut: "Ctrl+O", tip: "STEP・IGES・glTF・STL・OBJ・3MF・PLY・E57・IFC・DXF などを開いて表示します。" })),
  withViewer(view("vw-print", "印刷", "screenshot", (app) => app.viewer.print(), { viewerOnly: true, undo: "none", size: "small", shortcut: "Ctrl+P", tip: "現在のビューを印刷します (PDF に保存することもできます)。" })),
  withViewer(view("vw-tree", "モデル構成", "assembly", (app) => app.viewer.toggleTree(), {
    viewerOnly: true,
    size: "small",
    tip: "モデル ブラウザ (部品構成・フィーチャ一覧) の表示を切り替えます。",
    active: () => !document.documentElement.classList.contains("viewer-no-tree"),
  })),
  withViewer(view("vw-help", "ヘルプ", "help", (app) => openHelpPage(app, "help:viewer"), { viewerOnly: true, undo: "none", size: "small", shortcut: "F1", tip: "閲覧モードの使い方を表示します。" })),
  withViewer(view("vw-edit", "編集モードで開く", "edit", (app) => app.viewer.exit(), { viewerOnly: true, undo: "none", tip: "閲覧モードを終了し、スケッチ・フィーチャ・図面などすべての編集機能を使えるようにします。" })),
];

const op = (id: string, where: string, label: string, icon: string, help: string, run: (app: App) => void, x: Partial<CommandDef> = {}): CommandDef => ({ id, label, icon, where, help, envs: "all", ribbon: false, undo: "none", run, ...x });

/** File / edit / help operations of the command search (in its order, after the ribbon commands). */
export const SEARCH_COMMANDS: CommandDef[] = [
  op("file-new", "ファイル", "新規パーツ", "new", "help:new", (app) => app.newDocument(), { shortcut: "Ctrl+N" }),
  op("file-new-asm", "ファイル", "新規アセンブリ", "assembly", "help:new", (app) => app.newAssembly()),
  op("file-open", "ファイル", "開く", "open", "help:open", (app) => app.openFile(), { shortcut: "Ctrl+O" }),
  op("file-save", "ファイル", "保存", "save", "help:save", (app) => app.save(), { shortcut: "Ctrl+S" }),
  op("file-import", "ファイル", "インポート (STEP / STL / OBJ / DXF)", "import", "import", (app) => app.importFile(), { undo: "document" }),
  op("file-export", "ファイル", "エクスポート (STEP / STL / 3MF / OBJ / GLB / DXF)", "export", "export-more", (app) => app.exportMenu(window.innerWidth / 2 - 150, 120)),
  op("help-learn", "ヘルプ", "学習センター (チュートリアル・用語集)", "learn", "help:learn", (app) => openLearningCenter(app)),
  op("help-textbook", "ヘルプ", "座学テキスト (設計の基礎・構造力学・設計ノウハウ・デザイン)", "open", "help:learn", () => openTextbook()),
  op("help-open", "ヘルプ", "使い方ヘルプ", "help", "help:index", (app) => openHelpPage(app), { shortcut: "F1" }),
  op("viewer-toggle", "表示", "閲覧モードに切り替え", "eye", "help:viewer", (app) => app.viewer.toggle(), {
    shortcut: "Ctrl+Shift+V",
    dynamicLabel: (app) => (app.viewer.active ? "編集モードで開く" : "閲覧モードに切り替え"),
  }),
  op("settings", "設定", "オプション (マウス操作)", "settings", "help:settings", (app) => app.openSettings()),
  op("undo", "編集", "元に戻す", "undo", "help:undo", (app) => app.undo(), { shortcut: "Ctrl+Z" }),
  op("redo", "編集", "やり直し", "redo", "help:undo", (app) => app.redo(), { shortcut: "Ctrl+Y" }),
];

export const VIEW_TAB: LayoutTab = {
  id: "view",
  label: "表示",
  panels: [
    { title: "表示スタイル", items: ["st-se", { stack: ["st-s", "st-h", "st-w"] }] },
    { title: "外観", items: ["section", { stack: ["view-showall", "view-hidden", "view-states"] }, { stack: ["ortho", "persp"] }] },
    { title: "レンダリング", items: ["realistic", "photoreal", "save-image"] },
    { title: "比較", items: ["compare-open", { stack: ["compare-revision", "compare-heatmap", "compare-structure"] }, "compare-close"] },
    { title: "2D 図面", items: ["draw2d-open", { stack: ["draw2d-compare", "draw2d-dwg"] }] },
    { title: "ナビゲート", items: ["home", { stack: ["fit", "look", "shot"] }] },
    { title: "ヘルプ", items: ["keys"] },
  ],
};
