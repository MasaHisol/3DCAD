// 段階 3 閲覧 UX: viewer-only commands (vw-*) for smooth, full-featured viewing. The tools
// live in src/ui/viewerUx (loaded with the viewer mode).
import type { App } from "../../app";
import { withViewer } from "./types";
import type { CommandDef } from "./types";

type Ux = typeof import("../../ui/viewerUx");
/** The tools module once loaded (read synchronously by `active`). */
let mod: Ux | null = null;
/** Loads the viewer tools (the viewer mode calls this when it starts). */
export const loadViewerUx = (): Promise<Ux> => import("../../ui/viewerUx").then((m) => (mod = m));
const ux = (f: (m: Ux, app: App) => unknown) => (app: App) => void loadViewerUx().then((m) => f(m, app));

const vw = (id: string, label: string, icon: string, tip: string, run: (app: App) => void, x: Partial<CommandDef> = {}): CommandDef =>
  withViewer({ id, label, icon, tip, envs: "all", viewerOnly: true, undo: "none", size: "small", run, ...x });

export const VIEWER_UX_COMMANDS: CommandDef[] = [
  vw("vw-fit-sel", "選択部分にズーム", "zoomFit", "選択した部品 / コンポーネントが画面いっぱいになるようにズームします。", ux((m, a) => m.fitSelection(a)), { shortcut: "F", undo: "view", keywords: ["zoom to selection", "fit selection"] }),
  vw("vw-views", "ビュー バー", "home", "前・上・右・等角などの標準ビュー、選択部分にズーム、断面、保存したビューをビューの上部にまとめて表示します (数字キー 1–7 でも切り替え)。", ux((m, a) => m.toggleViewBar(a)), { active: () => !!mod?.viewBarShown(), keywords: ["standard views", "saved views"] }),
  vw("vw-walk", "ウォークスルー", "perspective", "大型設備の中を歩くように見て回ります (W A S D で移動、ドラッグで見回す、Esc で終了)。", ux((m, a) => m.toggleWalk(a)), { shortcut: "G", active: () => !!mod?.walking(), keywords: ["walk", "fly", "walkthrough"] }),
  vw("vw-measure-pt", "点間の距離", "measure", "頂点・エッジの中点・円の中心・面の中心にスナップして 2 点間の距離と ΔX / ΔY / ΔZ を測ります。", ux((m, a) => m.togglePointMeasure(a)), { shortcut: "D", active: () => !!mod?.pointMeasureActive(), keywords: ["snap", "point distance"] }),
  vw("vw-snap", "測定スナップ", "measure", "測定中にカーソル近くの頂点・中点・円の中心・面の中心をマーカーで示します (オン / オフ)。", ux((m) => m.toggleOption("snap")), { active: () => !!mod?.uxOptions.snap }),
  vw("vw-search", "部品を検索", "search", "名前・パーツ番号・説明・材質でモデル ツリーを絞り込み、一致した部品を 3D 上で選択します。", ux((m, a) => m.focusSearch(a, () => a.viewer.active)), { shortcut: "Ctrl+F", keywords: ["search", "find", "filter"] }),
  vw("vw-hoverinfo", "プロパティ ツールチップ", "info", "部品にカーソルを止めると、名前・パーツ番号・材質・質量 (概算) を表示します (オン / オフ)。", ux((m) => m.toggleOption("hoverCard")), { active: () => !!mod?.uxOptions.hoverCard, keywords: ["tooltip", "properties"] }),
  vw("vw-copy", "画像をコピー", "image", "現在のビューを画像としてクリップボードにコピーします (メールや文書に貼り付け)。", ux((m, a) => m.copyImage(a)), { shortcut: "Ctrl+Shift+C", keywords: ["clipboard", "copy image"] }),
  vw("vw-present", "プレゼンテーション", "screenshot", "リボン・ツリー・ステータス バーを隠し、全画面でモデルだけを表示します (Esc で終了)。", ux((m, a) => m.togglePresentation(a)), { shortcut: "F5", active: () => !!mod?.presenting(), keywords: ["full screen", "presentation"] }),
  vw("vw-keys", "ショートカット一覧", "keyboard", "閲覧モードで使えるマウス操作とキーボード ショートカットの一覧を表示します。", ux((m, a) => m.openCheatSheet(a)), { shortcut: "K", keywords: ["shortcuts", "cheat sheet"] }),
  vw("vw-recent", "最近使ったファイル", "open", "最近開いたファイルをサムネイル付きで一覧し、クリックで開き直します。", ux((m, a) => m.showStart(a)), { keywords: ["recent", "history"] }),
];
