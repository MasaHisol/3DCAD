// Sketch environment commands (the contextual スケッチ tab).
import type { SketchTool } from "../../viewer/sketchEditor";
import type { CommandDef, LayoutTab } from "./types";

const SKETCH = ["sketch"] as const;

/** A sketch tool (id `sk-<tool>`). */
const sk = (tool: SketchTool, label: string, icon: string, shortcut?: string, tip?: string): CommandDef => ({
  id: `sk-${tool}`,
  label,
  icon,
  shortcut,
  tip,
  envs: SKETCH,
  editOnly: true,
  undo: "document",
  run: (app) => app.sketchTool_(tool),
  active: (app) => app.sketchEditor?.tool === tool,
  enabled: (app) => !!app.sketchEditor,
});

/** Sketch solver #7 / blocks / underlay commands (src/sketch/ui.ts, loaded on demand). */
const skUi = (id: string, label: string, icon: string, tip: string, run: (m: typeof import("../../sketch/ui"), app: Parameters<CommandDef["run"]>[0]) => unknown, needsSelection = false): CommandDef => ({
  id,
  label,
  icon,
  tip,
  envs: SKETCH,
  editOnly: true,
  needsSelection,
  undo: "document",
  run: (app) => void import("../../sketch/ui").then((m) => run(m, app)),
  enabled: (app) => !!app.sketchEditor && (!needsSelection || !!app.sketchEditor.selected.size),
});

export const SKETCH_COMMANDS: CommandDef[] = [
  skUi("sk-status", "拘束の状態", "info", "自由度・要素ごとの拘束状態 (完全・不足・過拘束) と、冗長・矛盾する拘束と削除の候補を表示します。", (m, app) => m.openSketchStatus(app)),
  skUi("sk-block-create", "ブロック作成", "folder", "選択したジオメトリをブロックにまとめます (一体で移動・挿入)。", (m, app) => m.blockCreate(app), true),
  skUi("sk-block-insert", "ブロック挿入", "plus", "選択したブロックの複製を挿入します。", (m, app) => m.blockInsert(app), true),
  skUi("sk-block-explode", "ブロック分解", "explode", "選択したブロックを解除して通常のジオメトリに戻します。", (m, app) => m.blockExplode(app), true),
  skUi("sk-underlay", "DXF 下絵", "import", "DXF を下絵 (なぞるための参照線) として読み込みます。", (m, app) => m.underlayImport(app)),
  skUi("sk-underlay-toggle", "下絵の表示", "eye", "DXF 下絵の表示 / 非表示を切り替えます。", (m, app) => m.underlayToggle(app)),
  sk("line", "線分", "line", "L", "連続した線分を作成します。数値を入力すると長さを指定できます。"),
  sk("circle", "円", "circle", "C", "中心と半径で円を作成します。"),
  sk("arc", "円弧", "arc", "A", "3 点 (始点・終点・通過点) で円弧を作成します。"),
  sk("rect", "長方形", "rect", "R", "2 点で長方形を作成します (水平・垂直拘束付き)。数値入力: 幅, 高さ"),
  sk("polygon", "ポリゴン", "polygon", "G", "正多角形を作成します。"),
  sk("slot", "長円", "slot", undefined, "中心間距離と幅で長円 (スロット) を作成します。"),
  sk("point", "点", "point", "P", "穴の中心などに使う点を作成します。"),
  sk("spline", "スプライン", "sweep", undefined, "クリックした点を通る滑らかな曲線を作成します (Enter / ダブルクリックで確定)。"),
  skUi("sk-comb", "曲率コーム", "curvature", "スプラインの曲率コームを表示し、倍率と最大曲率 (最小半径) を確認します。", (m, app) => m.openCombPanel(app)),
  sk("project", "ジオメトリを投影", "project", undefined, "モデルのエッジをスケッチに投影して参照ジオメトリにします。"),
  sk("trim", "トリム", "trim", "X", "交点で区切られた曲線の一部を削除します。"),
  {
    id: "sk-construction",
    label: "コンストラクション",
    icon: "construction",
    tip: "選択したジオメトリをコンストラクション (補助線) に切り替えます。",
    envs: SKETCH,
    editOnly: true,
    needsSelection: true,
    undo: "document",
    run: (app) => app.sketchEditor?.toggleConstruction(),
    enabled: (app) => !!app.sketchEditor?.selected.size,
  },
  {
    id: "sk-delete",
    label: "削除",
    icon: "delete",
    shortcut: "Delete",
    envs: SKETCH,
    editOnly: true,
    needsSelection: true,
    undo: "document",
    run: (app) => app.sketchEditor?.deleteSelection(),
    enabled: (app) => !!app.sketchEditor?.selected.size,
  },
  sk("dimension", "寸法", "dimension", "D", "寸法を記入します。値には式やパラメータ名を使用できます。"),
  sk("coincident", "一致", "coincident"),
  sk("horizontal", "水平", "horizontal"),
  sk("vertical", "垂直", "vertical"),
  sk("parallel", "平行", "parallel"),
  sk("perpendicular", "直交", "perpendicular"),
  sk("tangent", "正接", "tangent"),
  sk("equal", "等値", "equal"),
  sk("concentric", "同心", "concentric"),
  sk("collinear", "同一直線上", "collinear"),
  sk("midpoint", "中点", "midpoint"),
  sk("symmetric", "対称", "symmetric"),
  sk("fix", "固定", "fix"),
  { id: "sk-glyphs", label: "拘束を表示", icon: "eye", shortcut: "F8", envs: SKETCH, undo: "view", run: (app) => app.toggleConstraintGlyphs(), active: (app) => !!app.sketchEditor?.showConstraints },
  { id: "sk-slice", label: "スライス表示", icon: "section", shortcut: "F7", tip: "スケッチ平面より手前のモデルを切り取って表示します。", envs: SKETCH, undo: "view", run: (app) => app.toggleSlice(), active: (app) => app.sliceGraphics },
  { id: "sk-look", label: "注視", icon: "lookAt", shortcut: "PageUp", envs: SKETCH, sameAs: "look", undo: "view", run: (app) => app.lookAtSelection() },
  { id: "sk-finish", label: "スケッチを終了", icon: "finish", shortcut: "Ctrl+Enter", tip: "スケッチ環境を終了して 3D モデルに戻ります。", envs: SKETCH, undo: "none", run: (app) => app.exitSketch(true) },
];

export const SKETCH_TAB: LayoutTab = {
  id: "sketch",
  label: "スケッチ",
  contextual: true,
  env: "sketch",
  panels: [
    { title: "作成", items: ["sk-line", "sk-circle", "sk-arc", "sk-rect", { stack: ["sk-polygon", "sk-slot", "sk-point"] }, { stack: ["sk-spline"] }, { stack: ["sk-project"] }] },
    { title: "修正", items: ["sk-trim", { stack: ["sk-construction", "sk-delete"] }] },
    {
      title: "拘束",
      items: [
        "sk-dimension",
        { stack: ["sk-coincident", "sk-horizontal", "sk-vertical"] },
        { stack: ["sk-parallel", "sk-perpendicular", "sk-tangent"] },
        { stack: ["sk-equal", "sk-concentric", "sk-collinear"] },
        { stack: ["sk-midpoint", "sk-symmetric", "sk-fix"] },
        { stack: ["sk-glyphs"] },
      ],
    },
    { title: "状態・ブロック", items: ["sk-status", { stack: ["sk-block-create", "sk-block-insert", "sk-block-explode"] }, { stack: ["sk-underlay", "sk-underlay-toggle", "sk-comb"] }] },
    { title: "表示", items: ["sk-slice", "sk-look"] },
    { title: "終了", items: ["sk-finish"] },
  ],
};
