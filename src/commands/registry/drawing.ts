// Drawing environment commands (図面 tab).
import type { App } from "../../app";
import type { DrawingEnv, DrawingTool } from "../../drawing/env";
import { toast } from "../../ui/dom";
import { autoDraw } from "../../drawing/auto/autodraw";
import { openCheckPanel } from "../../drawing/check/panel";
import type { CommandDef, LayoutTab } from "./types";

const DRAWING = ["drawing"] as const;

const dw = (id: string, label: string, icon: string, tip: string | undefined, run: (d: DrawingEnv, app: App) => void, x: Partial<CommandDef> = {}): CommandDef => ({
  id,
  label,
  icon,
  tip,
  envs: DRAWING,
  editOnly: true,
  undo: "document",
  run: (app) => run(app.drawing, app),
  ...x,
});
/** A drawing tool (id `dw-<tool>`). */
const t = (tool: DrawingTool, label: string, icon: string, tip: string, shortcut?: string): CommandDef =>
  dw(`dw-${tool}`, label, icon, tip, (d) => d.setTool(tool), { shortcut, undo: "command", active: (app) => app.drawing.tool === tool });
const none = { undo: "none" } as const;

export const DRAWING_COMMANDS: CommandDef[] = [
  dw("dw-base", "基準", "drawing", "モデルの基準ビュー (正面・平面・右側面・等角 など) を配置します。", (d) => {
    const b = document.querySelector('[data-cmd="dw-base"]')!.getBoundingClientRect();
    d.baseMenu(b.left, b.bottom + 2);
  }, { undo: "command", active: (app) => app.drawing.tool === "base" }),
  t("projected", "投影", "lookAt", "親ビューから投影ビュー (第三角法) / 等角図を作成します。"),
  t("section", "断面", "section", "切断線を引いて断面図 (A-A) を作成します。切断面にはハッチングが入ります。"),
  t("detail", "詳細", "search", "円で囲んだ部分を拡大した詳細図を作成します。"),
  dw("dw-breakout", "部分断面", "section", "ビューの一部を指定の深さまで取り除いて内部を見せます (ブレークアウト)。ビューを選択してから実行します。", (d) => d.breakoutView(), { needsSelection: true }),
  dw("dw-break", "破断", "split", "長い部品の中間を省略した破断図にします (寸法は実寸で表示)。ビューを選択してから実行します。", (d) => void d.breakView(), { needsSelection: true }),
  t("dim", "寸法", "dimension", "長さ・距離・直径・半径・角度を記入します。ダブルクリックで公差・はめあいを設定。", "D"),
  t("hole", "穴注記", "hole", "穴の数と径 (4×φ6.6 など) を記入します。"),
  t("centerline", "中心線", "workaxis", "2 線分の中間 / 2 円の中心を結ぶ中心線を引きます。"),
  t("note", "テキスト", "edit", "テキスト注記を配置します。"),
  t("leader", "引出線注記", "edit", "引出線付きの注記を配置します。"),
  t("surface", "表面性状", "pushpull", "表面性状記号 (Ra) を記入します。"),
  t("gdt", "幾何公差", "iprops", "幾何公差の枠 (平面度・位置度 など) を記入します。"),
  t("datum", "データム", "fix", "データム記号を記入します。"),
  t("balloon", "風船", "circPattern", "部品の品番を示す風船を記入します (アセンブリ)。"),
  t("weld", "溶接記号", "weld", "JIS の溶接記号 (隅肉・開先・スポット、全周・現場溶接) を記入します。"),
  dw("dw-pmi", "PMI 取り込み", "dimension", "パーツの 3D 注記 (MBD / PMI) の寸法・公差・幾何公差・データム・表面性状を、選択したビュー (なければ基準ビュー) に図面注記として取り込みます。表示できないものは PMI 一覧の表にします。", (d) => void d.importPmi()),
  dw("dw-pmi-auto", "PMI 自動取り込み", "check", "基準ビューを作成したときに 3D 注記 (PMI) を自動で取り込みます。", (d) => (d.pmiOnCreate = !d.pmiOnCreate), { ...none, active: (app) => app.drawing.pmiOnCreate }),
  dw("dw-parts", "部品表", "rectPattern", "部品表 (品番・品名・数量・材質) の表示を切り替えます。", (d) => d.togglePartsList()),
  dw("dw-autodim", "自動寸法", "dimension", "外形寸法・穴の位置と径 (同径はまとめて 4×φ6.6 など)・R を自動で記入します。", (d) => {
    const n = d.autoDimension();
    d.render();
    toast(n ? `${n} 個の寸法を追加しました` : "追加する寸法はありません", n ? "ok" : "info");
  }),
  dw("dw-autodraw", "図面の自動作成", "drawing", "現在のパーツから、ビュー (正面・平面・右側面・等角、内部形状があれば断面 A-A) を選んで用紙に合う尺度で配置し、寸法 (全体寸法・穴径・穴位置・R) を重複・重なりなく自動で記入します。", (d) => {
    if (d.source !== "part") return void toast("図面の自動作成はパーツの図面で使えます", "info");
    void autoDraw(d).then((r) => toast(`図面を自動作成しました — ビュー ${r.views}・寸法 ${r.dims}${r.section ? "・断面図あり" : ""}${r.missing ? ` (不足 ${r.missing})` : ""}`, r.missing ? "warn" : "ok"));
  }),
  dw("dw-check", "検図", "check", "JIS・ISO の基本ルールで図面をチェックします (線の種類・重複寸法・寸法の不足・公差の指示漏れ・表題欄の空欄・注記の重なり)。結果をクリックすると図面上の該当箇所を選択します。", (d, app) => void openCheckPanel(app, d), { editOnly: false, ...none }),
  dw("dw-style-base", "並列寸法", "dimension", "自動寸法の穴位置を基準面からの並列寸法で記入します。", (d) => (d.dimStyle = "baseline"), { ...none, active: (app) => app.drawing.dimStyle === "baseline" }),
  dw("dw-style-chain", "直列寸法", "dimension", "自動寸法の穴位置を直列 (前の穴から) で記入します。", (d) => (d.dimStyle = "chain"), { ...none, active: (app) => app.drawing.dimStyle === "chain" }),
  dw("dw-style-ord", "座標寸法", "dimension", "自動寸法の穴位置を原点からの座標寸法 (累進) で記入します。", (d) => (d.dimStyle = "ordinate"), { ...none, active: (app) => app.drawing.dimStyle === "ordinate" }),
  dw("dw-arrange", "寸法を整列", "rectPattern", "重なった寸法を段に並べ替え、引出し寸法の文字を離します。", (d) => (d.arrangeDimensions(), d.render())),
  dw("dw-holetable", "穴テーブル", "hole", "穴に記号 (A1, B1 …) を付け、原点からの座標と径の表を配置します。", (d) => d.addHoleTable()),
  dw("dw-autoballoon", "自動風船", "circPattern", "部品表の品番に合わせて風船を自動配置します (アセンブリ)。", (d) => d.autoBalloon()),
  dw("dw-set", "図面セット", "drawing", "組立図に加えて、部品ごとの部品図 (寸法付き) をシートとして一括作成します。", (d) => void d.drawingSet()),
  dw("dw-show3d", "3D で表示", "part", "選択した寸法・ビューに対応する 3D の面・エッジを、小さな 3D ビューで強調表示します (図面の選択に追従)。", (d) => d.show3d(), { editOnly: false, ...none, keywords: ["連動", "3D", "ハイライト", "対応"] }),
  dw("dw-sheet", "シート設定", "settings", "用紙サイズ・向き・表題欄を設定します。", (d) => d.sheetSettings()),
  dw("dw-addsheet", "シートを追加", "plus", undefined, (d) => void d.addSheet()),
  dw("dw-fit", "全体表示", "zoomFit", undefined, (d) => d.fit(), { editOnly: false, undo: "view" }),
  dw("dw-auto", "自動配置", "rectPattern", "基準・投影ビューを用紙に合わせて再配置します。", (d) => (d.autoLayout(), void d.refresh())),
  dw("dw-pdf", "PDF", "export", "全シートをベクター PDF に出力します。", (d) => void d.exportPdf(), { editOnly: false, ...none }),
  dw("dw-dxf", "DXF", "export", undefined, (d) => d.exportDxf(), { editOnly: false, ...none }),
  dw("dw-svg", "SVG", "export", undefined, (d) => d.exportSvg(), { editOnly: false, ...none }),
  dw("dw-close", "モデルに戻る", "part", "図面を閉じてモデリングに戻ります (図面はモデルと一緒に保存されます)。", (_d, app) => app.leaveDrawingEnv(), { editOnly: false, ...none }),
];

export const DRAWING_TAB: LayoutTab = {
  id: "drawing",
  label: "図面",
  env: "drawing",
  panels: [
    { title: "ビューを作成", items: ["dw-base", "dw-projected", "dw-section", "dw-detail", "dw-breakout", "dw-break"] },
    { title: "寸法", items: ["dw-dim", { stack: ["dw-hole", "dw-centerline"] }] },
    {
      title: "注記",
      items: [{ stack: ["dw-note", "dw-leader", "dw-surface"] }, { stack: ["dw-gdt", "dw-datum", "dw-balloon"] }, "dw-weld", { stack: ["dw-pmi", "dw-pmi-auto"] }, "dw-parts"],
    },
    {
      title: "自動化",
      items: ["dw-autodraw", "dw-autodim", { stack: ["dw-style-base", "dw-style-chain", "dw-style-ord"] }, { stack: ["dw-arrange", "dw-holetable"] }, { stack: ["dw-autoballoon", "dw-set"] }],
    },
    { title: "連動", items: ["dw-show3d"] },
    { title: "検図", items: ["dw-check"] },
    { title: "シート", items: ["dw-sheet", { stack: ["dw-addsheet", "dw-fit", "dw-auto"] }] },
    { title: "比較", items: ["dw-compare", "dw-version"] },
    { title: "書き出し", items: ["dw-pdf", { stack: ["dw-dxf", "dw-svg"] }] },
    { title: "終了", items: ["dw-close"] },
  ],
};
