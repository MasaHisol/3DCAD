// Part environment commands: 3D モデル・サーフェス・板金・検査・管理・MBD tabs.
import type { App } from "../../app";
import { openFamily, openFlatPattern, openLibrary, openRules, openSheetStyle, openToleranceStack } from "../../ui/lazyUi";
import { openIProperties, openParameters } from "../../ui/dialogs";
import { openRevisions } from "../../ui/revisionsUi";
import { exportPmiCsv, openPmiList, togglePmi } from "../../mbd/commands";
import { curvatureActive, toggleCurvature, toggleZebra } from "../surface";
import { withViewer } from "./types";
import { MARKUP_PANEL } from "./markup";
import type { CommandDef, LayoutTab } from "./types";

const PART = ["part"] as const;

/** An interactive command of the command registry (app.commands). */
const feat = (id: string, label: string, icon: string, tip?: string, shortcut?: string, x: Partial<CommandDef> = {}): CommandDef => ({
  id,
  label,
  icon,
  tip,
  shortcut,
  envs: PART,
  editOnly: true,
  undo: "command",
  run: (app) => app.commands.run(id),
  active: (app) => app.command?.id === id,
  ...x,
});
/** A command that only reads the model (measure / analysis): allowed in the viewer mode when listed. */
const look = (id: string, label: string, icon: string, tip: string, x: Partial<CommandDef> = {}) => feat(id, label, icon, tip, undefined, { editOnly: false, undo: "none", ...x });
const act = (id: string, label: string, icon: string, tip: string | undefined, run: (app: App) => void, x: Partial<CommandDef> = {}): CommandDef => ({ id, label, icon, tip, envs: PART, undo: "none", run, ...x });

export const PART_COMMANDS: CommandDef[] = [
  // 3D モデル
  feat("sketch", "2D スケッチ", "sketch", "平面、作業平面、または平らな面を選択してスケッチを開始します。", "S", { keywords: ["sketch"] }),
  feat("extrude", "押し出し", "extrude", "スケッチのプロファイルに深さを付けてソリッドを作成・切り取りします。", "E", { keywords: ["extrude"] }),
  feat("revolve", "回転", "revolve", "プロファイルを軸まわりに回転してソリッドを作成します。", "R", { keywords: ["revolve"] }),
  feat("box", "直方体", "box", "平面上に直方体プリミティブを配置します。"),
  feat("cylinder", "円柱", "cylinder", "平面上に円柱プリミティブを配置します。"),
  feat("sphere", "球", "sphere", "球プリミティブを配置します。"),
  feat("loft", "ロフト", "loft", "複数の断面スケッチの間を滑らかにつないだソリッドを作成します。", undefined, { keywords: ["loft"] }),
  feat("sweep", "スイープ", "sweep", "プロファイルをパスに沿って掃引してソリッドを作成します。", undefined, { keywords: ["sweep"] }),
  feat("coil", "コイル", "coil", "プロファイルを軸の周りにらせん状に掃引します (ばね・ねじ山)。"),
  feat("torus", "トーラス", "torus", "トーラス プリミティブを配置します。"),
  feat("hole", "穴", "hole", "単純穴・座ぐり・皿穴、ボルト用キリ穴 (ISO 273)、ねじ穴 (タップ) を平面上またはスケッチ点に作成します。", "H", { keywords: ["hole"] }),
  feat("thread", "ねじ", "thread", "円筒面にねじ (おねじ / めねじ) を設定します。3D ではねじ山、図面では JIS の略画法で表示されます。", "T"),
  feat("fillet", "フィレット", "fillet", "選択したエッジを丸めます。", "F", { needsSelection: true, keywords: ["fillet"] }),
  feat("chamfer", "面取り", "chamfer", "選択したエッジを面取りします。", "Ctrl+Shift+K", { needsSelection: true, keywords: ["chamfer"] }),
  feat("shell", "シェル", "shell", "選択した面を除去して肉厚一定の中空形状にします。", undefined, { keywords: ["shell"] }),
  feat("pushpull", "プレス/プル", "pushpull", "平面を押し出し / 押し込みしてダイレクトに形状を変更します (Fusion 360 / SketchUp 方式)。", "Q", { keywords: ["press pull", "pushpull"] }),
  feat("move", "ボディを移動", "move", "ソリッド ボディを移動・回転します。"),
  feat("emboss", "文字", "emboss", "スケッチ平面に文字 (日本語可) を刻印 / エンボスします。"),
  feat("rib", "リブ", "rib", "スケッチした線分とボディの間を埋める補強リブを作成します。"),
  feat("frame", "フレーム", "frame", "スケッチの線分に沿って規格鋼材 (角パイプ・H 形鋼・山形鋼 など) を配置し、部材表を作成します。"),
  feat("weld", "溶接", "weld", "選択したエッジに隅肉溶接ビードを作成します。"),
  feat("draft", "勾配", "draft", "成形品の抜き勾配: 固定面を基準に面を傾けます。"),
  feat("directEdit", "ダイレクト編集", "pushpull", "面の削除・オフセット・移動、穴・フィレットの削除を履歴に記録して行います (読み込んだ STEP にも使用可)。", undefined, { keywords: ["direct edit", "defeature", "delete face"] }),
  feat("plastic", "樹脂フィーチャ", "rib", "樹脂部品のボス・スナップフィット・リップ / 溝を代表寸法で作成します。", undefined, { keywords: ["boss", "snap", "lip"] }),
  feat("split", "分割", "split", "平面でボディを分割し、片側または両方を残します。"),
  feat("thicken", "厚み付け", "thicken", "平面に厚みをつけて板を追加 / 切り取りします。"),
  feat("workplane", "平面", "workplane", "既存の平面または面からオフセットした作業平面を作成します。", undefined, { keywords: ["plane"] }),
  feat("workaxis", "軸", "workaxis", "エッジ・円筒面の軸や原点の軸から作業軸を作成します (回転・コイルの軸に使用)。"),
  feat("workpoint", "点", "workpoint", "座標またはモデル上の点から作業点を作成します。"),
  feat("rectPattern", "矩形状", "rectPattern", "フィーチャを 1 方向または 2 方向に並べます。", "Ctrl+Shift+R", { keywords: ["pattern"] }),
  feat("circPattern", "円形状", "circPattern", "フィーチャを軸まわりに円形に並べます。", "Ctrl+Shift+O", { keywords: ["pattern"] }),
  feat("mirror", "ミラー", "mirror", "フィーチャを平面に関して対称コピーします。", "Ctrl+Shift+M", { keywords: ["mirror"] }),
  act("params", "パラメータ", "params", "モデル パラメータとユーザ パラメータを表示・編集します (式・単位付き)。", (app) => openParameters(app), { editOnly: true, undo: "document", keywords: ["parameter"] }),

  // サーフェス
  feat("surfExtrude", "押し出し", "surfExtrude", "スケッチの曲線 (開いた曲線・閉じた輪郭) を押し出してサーフェスを作成します。"),
  feat("surfRevolve", "回転", "surfRevolve", "スケッチの曲線を軸まわりに回転してサーフェスを作成します。"),
  feat("surfLoft", "ロフト", "surfLoft", "2 つ以上の断面スケッチを通るサーフェスを作成します。"),
  feat("surfPatch", "境界パッチ", "surfPatch", "閉じたエッジのループ、またはスケッチの閉じた輪郭を面で埋めます (平らでないループは N 辺フィリング)。"),
  feat("surfTrim", "トリム", "surfTrim", "サーフェスを平面・スケッチの輪郭・別のサーフェスで切り取ります。"),
  feat("surfStitch", "ステッチ", "surfStitch", "サーフェスを縫合 (縫い合わせ) します。すき間なく閉じるとソリッドになります。"),
  feat("surfOffset", "オフセット", "surfOffset", "サーフェスを法線方向に一定距離オフセットした新しいサーフェスを作成します。"),
  feat("surf-thicken", "厚み付け", "thicken", "サーフェスに厚みをつけてソリッドにします (厚み付けコマンドで「対象」にサーフェスを選択)。", undefined, {
    sameAs: "thicken",
    run: (app) => app.commands.run("thicken"),
    active: (app) => app.command?.id === "thicken",
  }),
  act("zebra", "ゼブラ", "zebra", "縞模様の映り込みで面のつながり (G0 / G1 / G2 連続) を確認します。", (app) => toggleZebra(app), { undo: "view", active: (app) => app.vp.zebra }),
  act("curvature", "曲率", "curvature", "表示メッシュから推定した曲率を色分け表示します (青 = 平ら → 赤 = 曲率大)。", (app) => toggleCurvature(app), { undo: "view", active: () => curvatureActive() }),

  // 板金
  act("sm-style", "板金スタイル", "smStyle", "板厚・曲げ半径・K係数を設定します (パーツを板金として扱います)。", (app) => openSheetStyle(app), { editOnly: true, undo: "document" }),
  feat("sheetFace", "面", "smFace", "閉じたスケッチ プロファイルから板厚一定の板金の面を作成します。"),
  feat("flange", "フランジ", "flange", "面の外周エッジに曲げ (内 R = 曲げ半径) 付きのフランジを付けます。複数エッジで箱形状を作れます。"),
  feat("sm-cut", "切り抜き", "extrude", "スケッチを「切り取り」で押し出して穴・切り欠きを作成します (押し出しコマンド)。", undefined, {
    sameAs: "extrude",
    run: (app) => app.commands.run("extrude"),
    active: (app) => app.command?.id === "extrude",
  }),
  act("sm-flat", "展開パターン", "unfold", "K係数から展開形状を計算し、展開寸法・曲げ線を表示します。DXF (レーザー加工・タレパン用) に書き出せます。", (app) => openFlatPattern(app)),

  // 検査
  withViewer(look("measure", "測定", "measure", "距離 (最近点)・角度・半径・長さ・面積・周長・体積を測定します。", { shortcut: "M", keywords: ["measure"] })),
  withViewer(look("measure-hole", "穴", "hole", "穴径・深さ・座ぐり・皿・ねじを認識して測定します。")),
  withViewer(look("measure-pcd", "ピッチ円", "circPattern", "複数の穴からピッチ円直径・中心・角度間隔・ずれを求めます。")),
  withViewer(look("measure-thickness", "肉厚", "shell", "ボディの肉厚分布を色で表示し、薄肉部を警告します。")),
  // (the viewer tab shows the assembly placement of this command, enabled in assemblies only)
  withViewer(look("measure-clearance", "クリアランス", "intersect", "ボディ間 (アセンブリではコンポーネント間) の最小距離がしきい値未満の組を一覧します。", { envs: ["part", "assembly"], viewerEnvs: ["assembly"] })),
  withViewer(look("measure-notes", "測定注記", "iprops", "保存した測定注記の一覧 (表示切替・名前変更・削除・修復・CSV)。")),
  look("stress", "応力解析", "stress", "固定面と荷重を指定して線形静解析を行い、ミーゼス応力・変位・安全率を色分け表示します。"),
  act("tolstack", "公差累積", "measure", "寸法の連鎖からすき間のワーストケース・統計的 (RSS)・モンテカルロのばらつきを計算します。", (app) => openToleranceStack(app.store.doc.name, app.values())),
  look("cam", "CAM", "cam", "スケッチのプロファイルからポケット・輪郭・穴あけの工具経路を作成し、G コードを書き出します (2.5 軸)。"),
  look("cam3d", "3 軸 CAM", "cam", "ボディの 3 軸工具経路 (荒取り・等高線・走査線・外形) を作り、素材の削り取りシミュレーション・削り込みチェック・G コード書き出しを行います。", { keywords: ["cam", "3axis", "toolpath", "gcode", "gouge"] }),
  look("draftcheck", "勾配解析", "draft", "型抜き方向に対する面の勾配角を色分けし、勾配不足・アンダーカットの面を表示します。", { keywords: ["draft analysis", "undercut"] }),
  look("printcheck", "3D プリント", "printcheck", "オーバーハング・薄肉・開いたエッジを色分けし、材料・造形時間の目安を表示します。"),
  withViewer(act("iprops", "iProperties", "iprops", "質量、体積、表面積、重心などの物理プロパティと概要情報。", (app) => openIProperties(app))),

  // 管理
  act("params2", "パラメータ", "params", "パラメータ テーブルを開きます。", (app) => openParameters(app), { sameAs: "params", editOnly: true, undo: "document" }),
  act("revisions", "改訂履歴", "iprops", "版 (A, B, C …) を記録し、変更点の一覧・比較・復元を行います。図面の表題欄と改訂表に反映されます。", (app) => openRevisions(app), { undo: "document" }),
  act("rules", "ルール", "rule", "パラメータに応じて寸法・抑制・iProperty・マテリアルを自動で変えるルールを作成します (iLogic 相当)。", (app) => openRules(app), { editOnly: true, undo: "document" }),
  act("rules-run", "ルールを実行", "play", "有効なルールをすべて実行します。", (app) => void app.runRules((app.store.doc.rules ?? []).filter((r) => r.enabled)), { editOnly: true, undo: "document" }),
  act("family", "ファミリー表", "rectPattern", "サイズ違いの構成をパラメータ表で管理します (iPart / デザイン テーブル)。", (app) => openFamily(app), { editOnly: true, undo: "document" }),
  act("library", "標準部品", "library", "ボルト・ナット・座金・ピン・軸受を規格寸法のパラメトリック パーツとして開きます (コンテンツ センター)。", (app) => openLibrary(app)),
  act("import", "インポート", "import", "STEP / STL を読み込んでベース フィーチャにします (Inventor から STEP で書き出したデータを利用できます)。", (app) => app.importFile(), { editOnly: true, undo: "document", keywords: ["import"] }),
  act("export-step", "STEP 書き出し", "export", "STEP AP214 で書き出します。Inventor で開くことができます。", (app) => app.exportFile("step"), { keywords: ["export"] }),
  act("export-more", "その他の形式", "export", "STL / 3MF / OBJ / GLB / PLY / DXF に書き出します。", (app) => {
    const b = document.querySelector('[data-cmd="export-more"]')!.getBoundingClientRect();
    app.exportMenu(b.left, b.bottom + 2);
  }, { keywords: ["export"] }),
  act("drawing", "図面ビュー", "drawing", "正面・平面・側面・等角ビューの 2D 図面 (隠れ線付き) を作成します。", (app) => app.openDrawingEnv(), { keywords: ["drawing"] }),

  // MBD
  feat("pmi-dim", "寸法", "dimension", "2 つの面・エッジ間の距離を 3D 寸法として記入します (± 公差・はめあい)。モデルの変更に追従します。"),
  feat("pmi-diameter", "直径", "hole", "円筒面・円形エッジの直径 / 半径を記入します (H7 などのはめあい)。"),
  feat("pmi-gdt", "幾何公差", "iprops", "面に幾何公差の枠 (記号・公差値・データム) を付けます。"),
  feat("pmi-datum", "データム", "fix", "面にデータム記号 (A, B, C …) を付けます。"),
  feat("pmi-surface", "表面性状", "pushpull", "面に表面性状 (Ra) を指示します。"),
  feat("pmi-note", "注記", "edit", "面・エッジに引出線付きのテキスト注記を付けます。"),
  withViewer(act("pmi-toggle", "表示切替", "eye", "3D 注記 (PMI) の表示 / 非表示を切り替えます。", (app) => togglePmi(app), { undo: "view", active: (app) => app.pmi.visible })),
  act("pmi-list", "一覧", "iprops", "すべての 3D 注記を一覧表示し、編集・削除・表示切替を行います。", (app) => openPmiList(app)),
  act("rebuild-diagnose", "再構築エラーの診断", "warning", "再構築エラーの原因 (どのフィーチャのどの参照が、なぜ) と修復の候補を表示します。", (app) => void import("../../stability/ui").then((m) => m.openDiagnosis(app)), { undo: "document" }),
  act("pmi-csv", "PMI 一覧 CSV", "export", "3D 注記の一覧を CSV (Excel 対応) で書き出します。", (app) => exportPmiCsv(app)),
];

export const PART_TABS: LayoutTab[] = [
  {
    id: "model",
    label: "3D モデル",
    env: "part",
    panels: [
      { title: "スケッチ", items: ["sketch"] },
      { title: "作成", items: ["extrude", "revolve", { stack: ["box", "cylinder", "sphere"] }, { stack: ["loft", "sweep", "coil", "torus"] }] },
      { title: "修正", items: ["hole", "thread", "fillet", { stack: ["chamfer", "shell", "pushpull", "move"] }] },
      { title: "形状編集", items: ["emboss", "rib", { stack: ["frame", "weld", "plastic"] }, { stack: ["draft", "split", "thicken"] }, "directEdit"] },
      { title: "作業フィーチャ", items: ["workplane", { stack: ["workaxis", "workpoint"] }] },
      { title: "パターン", items: ["rectPattern", "circPattern", "mirror"] },
      { title: "パラメータ", items: ["params", "rebuild-diagnose"] },
    ],
  },
  {
    id: "surface",
    label: "サーフェス",
    env: "part",
    panels: [
      { title: "スケッチ", items: [{ id: "sketch", shortcut: undefined, tip: "サーフェスの輪郭・断面にするスケッチを作成します。" }] },
      { title: "作成", items: ["surfExtrude", "surfRevolve", "surfLoft", "surfPatch"] },
      { title: "編集", items: ["surfTrim", "surfStitch", { stack: ["surfOffset", "surf-thicken"] }] },
      { title: "解析", items: ["zebra", "curvature"] },
    ],
  },
];

/** Tabs after the sketch tab. */
export const PART_TABS_2: LayoutTab[] = [
  {
    id: "sheetmetal",
    label: "板金",
    env: "part",
    panels: [
      { title: "セットアップ", items: ["sm-style"] },
      { title: "作成", items: ["sheetFace", "flange"] },
      { title: "修正", items: ["sm-cut"] },
      { title: "展開", items: ["sm-flat", { stack: ["sm-bendseq", "sm-nest"] }] },
      { title: "検査", items: ["dfm"] },
    ],
  },
  {
    id: "inspect",
    label: "検査",
    env: "part",
    panels: [
      { title: "測定", items: ["measure", "measure-hole", "measure-pcd", { stack: ["measure-thickness", "measure-clearance", "measure-notes"] }] },
      { title: "解析", items: ["stress", "tolstack", { stack: ["cam", "cam3d"] }, { stack: ["printcheck", "draftcheck", "dfm"] }] },
      { title: "プロパティ", items: ["iprops"] },
      MARKUP_PANEL,
    ],
  },
  {
    id: "manage",
    label: "管理",
    env: "part",
    panels: [
      { title: "パラメータ", items: ["params2", "revisions", { stack: ["equations", "configs", "optimize"] }] },
      { title: "iLogic", items: ["rules", { stack: ["rules-run", "family"] }] },
      { title: "コンテンツ", items: ["library", "user-library"] },
      { title: "読み込み/書き出し", items: ["import", "export-step", "export-more", "export-html"] },
      { title: "図面", items: ["drawing"] },
    ],
  },
  {
    id: "mbd",
    label: "MBD",
    env: "part",
    panels: [
      { title: "MBD (3D 注記)", items: ["pmi-dim", "pmi-diameter", { stack: ["pmi-gdt", "pmi-datum", "pmi-surface"] }, "pmi-note"] },
      { title: "管理", items: ["pmi-toggle", { stack: ["pmi-list", "pmi-csv"] }] },
    ],
  },
];
