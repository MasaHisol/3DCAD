// 段階 4: 2D 図面 (PDF / DXF / DWG の表示・測定) と 図面の比較. Loaded on demand; the module
// publishes a test hook (window.cadDrawing2d) once loaded.
import type { App } from "../../app";
import type { CommandDef } from "./types";
import { withViewer } from "./types";

const d2 = (app: App) =>
  import("../../drawing/viewer2d").then((m) => {
    (window as unknown as { cadDrawing2d?: unknown }).cadDrawing2d = m.drawing2dApi(app);
    return m;
  });
export const loadDrawing2d = d2;

const cmd = (id: string, label: string, icon: string, tip: string, run: (app: App) => void, x: Partial<CommandDef> = {}): CommandDef => withViewer({ id, label, icon, tip, envs: "all", undo: "none", run, ...x });

export const DRAWING2D_COMMANDS: CommandDef[] = [
  cmd("draw2d-open", "2D 図面を開く", "drawing", "PDF・DXF・DWG の図面を 2D ビューアで開きます。ページ送り・拡大縮小・全体表示と、尺度や既知の寸法で校正した距離の測定ができます。", (app) => void d2(app).then((m) => m.openDrawing2DPick(app)), { keywords: ["pdf", "dxf", "dwg", "2d", "図面"] }),
  cmd("draw2d-compare", "図面の比較 (ファイル)", "compare", "2 つの図面 (PDF・DXF) を重ね、削除された線を赤、追加された線を緑で表示し、変更箇所を一覧にします。", (app) => void d2(app).then((m) => m.compareDrawingFiles(app)), { size: "small", keywords: ["drawing compare", "diff", "差分"] }),
  cmd("draw2d-dwg", "DWG 変換ツールの設定", "settings", "DWG を開くときに使う DXF 変換ツール (ODA File Converter など) を指定します (デスクトップ版)。", () => void import("../../drawing/viewer2d").then((m) => m.dwgSettings()), { size: "small", keywords: ["dwg", "oda", "converter"] }),
  {
    id: "dw-version",
    label: "図面の版を記録",
    icon: "save",
    tip: "現在の図面 (線と注記) を版として記録します。「図面の比較」の基準になります。",
    envs: ["drawing"],
    editOnly: true,
    undo: "document",
    run: (app) => void d2(app).then((m) => m.recordDrawingVersion(app)),
  },
  {
    id: "dw-compare",
    label: "図面の比較",
    icon: "compare",
    tip: "記録した版と現在の図面を重ね、追加 (緑)・削除 (赤) された形状と、寸法値の変更を一覧にします。",
    envs: ["drawing"],
    undo: "none",
    run: (app) => void d2(app).then((m) => m.compareDrawingDialog(app)),
  },
];
