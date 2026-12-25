// Stage 6 parametric commands (方程式・構成・寸法の最適化) and the U2 design library. Dialogs load on first use.
import type { App } from "../../app";
import type { CommandDef } from "./types";

const PART = ["part"] as const;
const ASM = ["assembly"] as const;
const doc = { editOnly: true, undo: "document" } as const;
const param = (fn: (m: typeof import("../../param/api"), app: App) => unknown) => (app: App) => void import("../../param/api").then((m) => fn(m, app));

export const PARAMETRIC_COMMANDS: CommandDef[] = [
  { id: "equations", label: "方程式", icon: "params", tip: "パラメータを「名前 = 式」で一覧編集します。関数・条件式 if・単位が使え、依存関係と循環参照を表示します。", envs: PART, ...doc, keywords: ["equation", "式", "関係式"], run: param((m, app) => m.openEquations(app)) },
  { id: "configs", label: "構成", icon: "rectPattern", tip: "1 つのファイルに複数の型番 (構成) を持たせます。パラメータ値・フィーチャの抑制・パーツ番号を構成ごとに切り替え、構成ごとに書き出せます。", envs: PART, ...doc, keywords: ["configuration", "型番", "デザイン テーブル", "design table"], run: param((m, app) => m.openConfigurations(app)) },
  { id: "optimize", label: "寸法の最適化", icon: "params", tip: "パラメータを設計変数にして、質量・体積・外形寸法・式を最小化 / 最大化します (制約付き)。", envs: PART, ...doc, keywords: ["optimize", "最適化", "NLopt"], run: param((m, app) => m.openOptimizer(app)) },
  { id: "user-library", label: "設計ライブラリ", icon: "library", tip: "社内標準部品・設計テンプレート・機構ブロックを検索し、パラメータを変えて配置します。", envs: PART, undo: "document", keywords: ["library", "再利用", "テンプレート", "ブロック"], run: param((m, app) => m.openUserLibrary(app)) },
  { id: "asm-user-library", label: "設計ライブラリ", icon: "library", tip: "機構ブロック (ユニット) や社内標準部品を、パラメータを変えてコンポーネント / サブアセンブリとして配置します。", envs: ASM, sameAs: "user-library", undo: "document", keywords: ["library", "ユニット", "ブロック"], run: param((m, app) => m.openUserLibrary(app)) },
];
