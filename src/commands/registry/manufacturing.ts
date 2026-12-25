// 段階 7 板金の自動処理 (曲げ順の検証・板取り) and DFM (加工しやすさ判定). Dialogs load on first use.
import type { App } from "../../app";
import type { CommandDef } from "./types";

const PART = ["part"] as const;
const sheet = (fn: (m: typeof import("../../sheetmetal/autoUi"), app: App) => unknown) => (app: App) => void import("../../sheetmetal/autoUi").then((m) => fn(m, app));

export const MANUFACTURING_COMMANDS: CommandDef[] = [
  { id: "sm-bendseq", label: "曲げ順の検証", icon: "unfold", tip: "プレスブレーキでの曲げ順を断面で再現し、曲げ済みフランジとパンチ・ダイの干渉、ダイの肩に掛からない短いフランジを調べます。実行できる順序を提案します。", envs: PART, undo: "none", keywords: ["bend sequence", "press brake", "曲げ順", "干渉"], run: sheet((m, app) => m.openBendSequence(app)) },
  { id: "sm-nest", label: "板取り", icon: "rectPattern", tip: "展開パターンを定尺板に自動で並べ (回転・部品間隔・余白)、歩留まりを表示します。板取りした DXF を書き出せます。", envs: PART, undo: "none", keywords: ["nesting", "板取り", "ネスティング", "歩留まり"], run: sheet((m, app) => m.openNesting(app)) },
  { id: "dfm", label: "加工しやすさ判定", icon: "printcheck", tip: "切削・板金・樹脂成形の加工しやすさをルールで判定します (深いポケット・内角・薄肉・深穴、フランジ長さ・穴と曲げの距離、肉厚・勾配・リブ・ボス)。該当面を強調し、レポートを書き出せます。", envs: PART, editOnly: false, undo: "none", keywords: ["DFM", "design for manufacturing", "加工性", "製造性"], run: (app) => app.commands.run("dfm"), active: (app) => app.command?.id === "dfm" },
];
