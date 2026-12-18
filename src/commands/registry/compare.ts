// 段階 3: 3D の比較 (Manifold) と 写真調レンダリング (three-gpu-pathtracer). Both load on demand;
// the modules publish test hooks (window.cadCompare / window.cadPhotoreal) once loaded.
import type { App } from "../../app";
import { comparisonOpen } from "../../compare/state";
import { photorealActive } from "../../photoreal/state";
import { withViewer } from "./types";
import type { CommandDef } from "./types";

type Hooks = { cadCompare?: unknown; cadPhotoreal?: unknown };

const compare = (app: App) =>
  import("../../compare").then((m) => {
    (window as unknown as Hooks).cadCompare = m.compareApi(app);
    return m;
  });

export const photoreal = (app: App) =>
  import("../../photoreal").then((m) => {
    (window as unknown as Hooks).cadPhotoreal = m.photorealApi(app);
    return m;
  });


const cmd = (id: string, label: string, icon: string, tip: string, run: (app: App) => void, x: Partial<CommandDef> = {}): CommandDef => withViewer({ id, label, icon, tip, envs: "all", undo: "view", run, ...x });

export const COMPARE_COMMANDS: CommandDef[] = [
  cmd("compare-open", "比較 (ファイル)", "compare", "現在のモデルとファイル、または 2 つのファイル (2 つ選択) を比較し、追加 (緑)・削除 (赤) された形状を色分けします。", (app) => void compare(app).then((m) => m.compareOpen(app)), { keywords: ["compare", "diff", "差分"] }),
  cmd("compare-revision", "改訂版と比較", "compare", "「改訂履歴」で記録した版と現在のパーツを比較します。", (app) => void compare(app).then((m) => m.compareRevision(app)), { size: "small", keywords: ["revision", "改訂"] }),
  cmd("compare-heatmap", "ずれ量", "curvature", "比較中のモデルのずれ量 (面どうしの距離) をヒートマップで表示します。公差内は灰色、クリックした点の値を表示します。", (app) => void compare(app).then((m) => m.setMode(app, "heatmap")), { size: "small", keywords: ["heatmap", "deviation", "ヒートマップ"] }),
  cmd("compare-structure", "部品構成の差分", "assembly", "2 つの版のアセンブリで、追加・削除・移動・形状変更された部品を一覧にし、クリックで 3D 上に強調表示します。", (app) => void compare(app).then((m) => m.compareStructure(app)), { size: "small", keywords: ["structure", "BOM diff"] }),
  cmd("compare-close", "比較を終了", "close", "比較の表示を閉じ、モデルの表示に戻ります。", (app) => void compare(app).then((m) => m.closeCompare(app)), { size: "small", undo: "none", enabled: () => comparisonOpen() }),
  cmd("photoreal", "写真調レンダリング", "photoreal", "パストレーシングで写真のような画像を描画します。材質・背景/照明のプリセット、ノイズ除去、4K までの画像の書き出し (WebGL2 が必要)。", (app) => void photoreal(app).then((m) => m.openPhotoreal(app)), { active: () => photorealActive(), keywords: ["path tracing", "render", "レンダリング"] }),
];
