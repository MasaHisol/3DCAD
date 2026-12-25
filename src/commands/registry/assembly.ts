// Assembly environment commands (組立 tab).
import type { App } from "../../app";
import type { AssemblyEnv } from "../../assembly/env";
import { openLibrary } from "../../ui/lazyUi";
import { toast } from "../../ui/dom";
import { lazyCommand, loadLazyCommand } from "../features/shared";
import { startDrive, startExplode } from "../../assembly/motionUi";
import { stepsController } from "../../assembly/steps/ui";
import { colorMenu, openViewsPanel, visibilityMenu } from "../../ui/asmViewUi";
import { withViewer } from "./types";
import { MARKUP_PANEL } from "./markup";
import type { CommandDef, LayoutTab } from "./types";
import { NESTED_ASM_COMMANDS } from "./nestedAsm";

const ASM = ["assembly"] as const;

const asm = (id: string, label: string, icon: string, tip: string | undefined, run: (a: AssemblyEnv, app: App) => void, x: Partial<CommandDef> = {}): CommandDef => ({
  id,
  label,
  icon,
  tip,
  envs: ASM,
  undo: "none",
  run: (app) => run(app.asm, app),
  ...x,
});
const edit = { editOnly: true, undo: "document" } as const;
const view = { undo: "view" } as const;
/** Opens a menu under the command's ribbon button. */
const under = (id: string) => document.querySelector(`[data-cmd="${id}"]`)?.getBoundingClientRect();

export const ASSEMBLY_COMMANDS: CommandDef[] = [
  asm("asm-place", "配置", "import", "パーツ (.3dcp) や STEP ファイルをアセンブリに配置します。", (a) => {
    const b = under("asm-place")!;
    a.placeMenu(b.left, b.bottom + 2);
  }, {
    ...edit,
    shortcut: "P",
    runKey: (app) => {
      const r = app.vp.el.getBoundingClientRect();
      app.asm.placeMenu(r.left + r.width / 2 - 100, r.top + r.height / 2 - 60);
    },
  }),
  asm("asm-create", "作成", "new", "新しいパーツを作成し、アセンブリ内で編集します。", (a) => a.createPart(), edit),
  asm("asm-pattern", "パターン", "rectPattern", "選択したコンポーネントを矩形状 / 円形状に並べます (元に追従)。", (a) => a.patternDialog(), { ...edit, needsSelection: true }),
  asm("asm-library", "標準部品", "library", "ボルト・ナット・座金・ピン・軸受を規格寸法で配置します (コンテンツ センター)。", (_a, app) => openLibrary(app), edit),
  asm("asm-fasteners", "締結具", "thread", "穴を認識して、ボルト・座金・ナットを長さを自動選定して一括挿入します。", (a) => void import("../../assembly/fasteners/ui").then((m) => m.openFastenerDialog(a)), { ...edit, keywords: ["bolt", "fastener", "ボルト", "ナット", "締結"] }),
  asm("asm-move", "自由移動", "pan", undefined, (a) => a.setDragMode("move"), { ...edit, shortcut: "V", active: (app) => app.asm.dragMode === "move" }),
  asm("asm-rotate", "自由回転", "orbit", undefined, (a) => a.setDragMode("rotate"), { ...edit, shortcut: "G", active: (app) => app.asm.dragMode === "rotate" }),
  asm("asm-constrain", "拘束", "mate", "メイト・フラッシュ・挿入・軸・角度でコンポーネントの位置を決めます。", (a) => a.startConstraint(), {
    editOnly: true,
    undo: "command",
    shortcut: "C",
    active: (app) => app.asm.command?.id === "constraint",
  }),
  asm("asm-mate", "メイト", "c-mate", undefined, (a) => a.startConstraint(undefined, "mate"), { editOnly: true, undo: "command" }),
  asm("asm-insert", "挿入", "c-insert", undefined, (a) => a.startConstraint(undefined, "insert"), { editOnly: true, undo: "command" }),
  asm("asm-axis", "軸合わせ", "c-axis", undefined, (a) => a.startConstraint(undefined, "axis"), { editOnly: true, undo: "command" }),
  asm("asm-drive", "拘束を駆動", "play", "角度 / オフセット拘束の値を連続的に変化させて機構の動きを確認します (干渉で停止できます)。", (a) => startDrive(a, [...a.selected].find((id) => a.doc.constraints.some((c) => c.id === id))), {
    active: (app) => app.asm.command?.id === "drive",
  }),
  asm("asm-analysis", "構造解析", "stress", "アセンブリを部品同士接着として応力・固有値・座屈解析します (部品ごとの材料を反映)。", (a, app) => {
    app.cancelAsmCommand();
    if (a.explode) (a.explode = 0), a.render();
    const ready = lazyCommand("stress", app);
    if (ready) app.startCommand(ready);
    else void loadLazyCommand("stress").then(() => app.startCommand(lazyCommand("stress", app)!));
  }),
  withViewer(asm("asm-explode", "分解", "explode", "コンポーネントを拘束の軸方向に分解して表示します (プレゼンテーション)。", (a) => startExplode(a), {
    ...view,
    active: (app) => app.asm.command?.id === "explode" || app.asm.explode > 0,
  })),
  asm("asm-steps", "組立手順", "explode", "部品が順に入ってくる組立手順のアニメーションを作り、作業手順書 (HTML / PDF) と動画 (GIF / MP4 / WebM) を書き出します。", (_a, app) => stepsController(app).open(), { ...view, keywords: ["assembly steps", "animation", "video", "gif", "mp4", "work instruction"] }),
  withViewer(asm("asm-light", "軽量表示", "box", "選択していない (編集中でない) コンポーネントを境界ボックスで表示し、縮小時は小さい部品のエッジを省略します (大規模アセンブリ)。", (a) => a.setLight(!a.light), { ...view, active: (app) => app.asm.light })),
  asm("asm-simplify", "パターンの簡略表示", "rectPattern", "パターン インスタンス (サブアセンブリ相当) を境界ボックスで表示します。", (a) => a.setSimplifyPatterns(!a.simplifyPatterns), {
    ...view,
    active: (app) => app.asm.simplifyPatterns,
  }),
  withViewer(asm("asm-isolate", "分離", "eye", "選択したコンポーネント以外を非表示にします (選択のみ表示)。", (a) => a.isolateSelection(), { ...view, needsSelection: true })),
  withViewer(asm("asm-showall", "すべて表示", "eyeOff", "非表示・透明のコンポーネントをすべて元に戻します。", (a) => a.showAll(), view)),
  withViewer(asm("asm-visibility", "表示/非表示", "eyeOff", "選択の非表示・他を透明に・締結部品や同じ部品をまとめて非表示などの表示切り替えです。", (_a, app) => {
    const b = under("asm-visibility");
    visibilityMenu(app, b?.left ?? 200, (b?.bottom ?? 120) + 2);
  }, view)),
  withViewer(asm("asm-transparent", "他を透明に", "shaded", "選択したコンポーネント以外を半透明で表示します。", (a) => (a.selected.size ? a.viewing.transparentOthers([...a.selected]) : toast("コンポーネントを選択してください", "warn")), {
    ...view,
    needsSelection: true,
  })),
  withViewer(asm("asm-colorby", "色分け", "material", "コンポーネント・部品・材質・ランダム・階層ごとに色分けし、凡例を表示します。", (_a, app) => {
    const b = under("asm-colorby");
    colorMenu(app, b?.left ?? 200, (b?.bottom ?? 120) + 2);
  }, { ...view, active: (app) => app.asm.viewing.colorMode !== "default" })),
  withViewer(asm("asm-views", "表示状態", "screenshot", "カメラ・表示/非表示・透明・分解・断面・表示スタイル・色分けを名前付きビューとして保存し、呼び出します。", (_a, app) => openViewsPanel(app), view)),
  withViewer(asm("asm-interference", "干渉解析", "intersect", "すべて (または選択) の組み合わせの干渉体積と接触を計算し、重なりを 3D で表示します (除外リスト・締結部品の扱い・大規模時は並列計算)。", (a) => a.checkInterference())),
  asm("asm-route", "配線・配管", "sweep", "電線・ケーブル / ホース / パイプの経路を部品の面・円の中心・コネクタ点で定義し、曲げ R 付きのチューブを作成します (長さ・曲げ・干渉チェック、切断リスト)。", (a) => a.routes.open(), {
    editOnly: true,
    undo: "command",
    active: (app) => app.asm.command?.id === "routes" || app.asm.command?.id === "route",
  }),
  withViewer(asm("asm-bom", "部品表", "iprops", "部品表 (BOM) を構成 / 数量で表示します。行を選ぶと 3D と連動して選択されます (検索・CSV 書き出し)。", (a) => a.openBom(), { keywords: ["bom"] })),
  asm("asm-step", "STEP 書き出し", "export", "アセンブリを STEP で書き出します (Inventor で開けます)。", (a) => void a.exportStep(), { keywords: ["export"] }),
  asm("asm-drawing", "図面ビュー", "drawing", "アセンブリの 2D 図面ビューを作成します。", (_a, app) => app.openDrawingEnv()),
  ...NESTED_ASM_COMMANDS,
];

export const ASSEMBLY_TAB: LayoutTab = {
  id: "assemble",
  label: "組立",
  env: "assembly",
  panels: [
    { title: "コンポーネント", items: ["asm-place", "asm-create", "asm-pattern", "asm-library", "asm-user-library", "asm-fasteners"] },
    { title: "サブアセンブリ", items: ["asm-sub-create", "asm-sub-place", "asm-sub-edit", { stack: ["asm-sub-dissolve", "asm-sub-flex", "asm-incontext"] }, { stack: ["asm-sub-open", "asm-sub-save"] }] },
    { title: "位置", items: [{ stack: ["asm-move", "asm-rotate"] }] },
    { title: "関係", items: ["asm-constrain", { stack: ["asm-mate", "asm-insert", "asm-axis"] }] },
    { title: "モーション", items: ["asm-drive", "asm-analysis", "asm-explode", "asm-steps"] },
    {
      title: "表示",
      items: ["asm-light", { stack: ["asm-simplify", "asm-isolate", "asm-showall"] }, { stack: ["asm-visibility", "asm-transparent", "asm-colorby"] }, "asm-views"],
    },
    {
      title: "検査",
      items: [
        "asm-interference",
        { id: "measure-clearance", icon: "measure", tip: "コンポーネント間の最小距離がしきい値未満の組を一覧します (最近点を表示、測定注記として保存)。", active: null },
        "asm-route",
        "asm-bom",
      ],
    },
    MARKUP_PANEL,
    { title: "書き出し", items: ["asm-step", "asm-drawing", "export-html"] },
  ],
};
