// Markup (review) commands: pins, sketches, dimension remarks, stamps, the list panel and
// the report. Usable in the part and assembly environments and in the viewer mode; they
// never change the model (markup is a separate, non-dirty history domain).
import type { CommandDef, LayoutPanel } from "./types";

const ENVS = ["part", "assembly"] as const;
const tool = (id: string, label: string, icon: string, tip: string): CommandDef => ({
  id,
  label,
  icon,
  tip,
  envs: ENVS,
  viewer: true,
  undo: "none",
  keywords: ["markup", "review", "マークアップ", "指摘"],
  run: (app) => app.commands.run(id),
  active: (app) => app.command?.id === id,
});

export const MARKUP_COMMANDS: CommandDef[] = [
  tool("markup-pin", "ピン", "info", "面・エッジにコメントのピンを付けます (形状の変更に追従)。"),
  tool("markup-freehand", "手書き", "edit", "ビュー上に手書きで指摘を描きます (保存したビューで表示)。"),
  tool("markup-arrow", "矢印", "line", "ビュー上に矢印を描いて指摘します。"),
  tool("markup-cloud", "雲マーク", "polygon", "指摘範囲を雲マークで囲みます。"),
  tool("markup-dim", "寸法の指摘", "dimension", "2 点間の距離を測り、寸法についての指摘を付けます。"),
  tool("markup-stamp", "スタンプ", "check", "承認・差戻しのスタンプを押します。"),
  tool("markup-list", "指摘一覧", "menu", "指摘の一覧 (絞り込み・状態変更・返信・該当箇所へ移動・CSV / PDF)。"),
  { ...tool("markup-report", "指摘レポート", "export", "指摘ごとのスクリーンショット付きレポートを PDF で出力します。"), run: (app) => void import("../../markup/exporting").then((m) => m.exportMarkupPdf(app)), active: undefined },
  {
    ...tool("markup-save", "マークアップを保存", "save", "マークアップを保存します (自社形式はファイルと一緒に、STEP などは「<ファイル名>.markup.json」として別ファイルに保存)。"),
    dynamicLabel: (app) => (app.markup?.source ? "マークアップを別ファイルに保存" : "マークアップを保存"),
    run: (app) => void import("../../markup/sidecar").then((m) => m.saveMarkup(app)),
    active: undefined,
  },
];

/** Ribbon panel (inspect tab, assembly tab). */
export const MARKUP_PANEL: LayoutPanel = { title: "マークアップ", items: ["markup-pin", { stack: ["markup-freehand", "markup-arrow", "markup-cloud"] }, { stack: ["markup-dim", "markup-stamp"] }, { stack: ["markup-list", "markup-report", "markup-save"] }] };
