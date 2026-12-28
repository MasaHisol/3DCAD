// 公式集: 座学テキストの代表的な公式を分野別にまとめ、変数・単位・出典の章と簡単な計算機を付ける
// (DOM なし、テスト可能)。テキスト中のその他の数式は corpus.ts が本文から自動で集める。

export type FormulaField = "材料力学" | "機械要素" | "熱" | "流体" | "振動" | "公差" | "駆動・メカトロ" | "加工";

export const FORMULA_FIELDS: FormulaField[] = ["材料力学", "機械要素", "熱", "流体", "振動", "公差", "駆動・メカトロ", "加工"];

export interface FormulaVar {
  sym: string;
  name: string;
  unit: string;
  /** Example value for the calculator. */
  def: number;
}

export interface Formula {
  id: string;
  field: FormulaField;
  name: string;
  /** TeX (KaTeX). */
  tex: string;
  vars: FormulaVar[];
  result: { sym: string; name: string; unit: string };
  /** Closed form in the units listed (absent: reference only). */
  calc?: (v: Record<string, number>) => number;
  note?: string;
  /** Source chapter of the textbook. */
  chapter: string;
}

const v = (sym: string, name: string, unit: string, def: number): FormulaVar => ({ sym, name, unit, def });
const PI = Math.PI;

export const FORMULAS: Formula[] = [
  // 材料力学
  { id: "axial-stress", field: "材料力学", name: "垂直応力", tex: "\\sigma = \\dfrac{F}{A}", vars: [v("F", "荷重", "N", 10000), v("A", "断面積", "mm²", 100)], result: { sym: "σ", name: "応力", unit: "MPa" }, calc: (x) => x.F / x.A, chapter: "stress" },
  { id: "hooke", field: "材料力学", name: "フックの法則 (伸び)", tex: "\\delta = \\dfrac{F L}{A E}", vars: [v("F", "荷重", "N", 10000), v("L", "長さ", "mm", 500), v("A", "断面積", "mm²", 100), v("E", "ヤング率", "MPa", 206000)], result: { sym: "δ", name: "伸び", unit: "mm" }, calc: (x) => (x.F * x.L) / (x.A * x.E), chapter: "stress" },
  { id: "bending-stress", field: "材料力学", name: "曲げ応力", tex: "\\sigma = \\dfrac{M}{Z}", vars: [v("M", "曲げモーメント", "N·mm", 500000), v("Z", "断面係数", "mm³", 5000)], result: { sym: "σ", name: "曲げ応力", unit: "MPa" }, calc: (x) => x.M / x.Z, chapter: "bending" },
  { id: "rect-z", field: "材料力学", name: "長方形断面の断面係数", tex: "Z = \\dfrac{b h^2}{6}", vars: [v("b", "幅", "mm", 20), v("h", "高さ", "mm", 40)], result: { sym: "Z", name: "断面係数", unit: "mm³" }, calc: (x) => (x.b * x.h ** 2) / 6, chapter: "section" },
  { id: "rect-i", field: "材料力学", name: "長方形断面の断面二次モーメント", tex: "I = \\dfrac{b h^3}{12}", vars: [v("b", "幅", "mm", 20), v("h", "高さ", "mm", 40)], result: { sym: "I", name: "断面二次モーメント", unit: "mm⁴" }, calc: (x) => (x.b * x.h ** 3) / 12, chapter: "section" },
  { id: "round-i", field: "材料力学", name: "丸棒の断面二次モーメント", tex: "I = \\dfrac{\\pi d^4}{64}", vars: [v("d", "直径", "mm", 20)], result: { sym: "I", name: "断面二次モーメント", unit: "mm⁴" }, calc: (x) => (PI * x.d ** 4) / 64, chapter: "section" },
  { id: "cantilever-deflection", field: "材料力学", name: "片持ちはりの先端たわみ (先端集中荷重)", tex: "\\delta = \\dfrac{F L^3}{3 E I}", vars: [v("F", "荷重", "N", 100), v("L", "長さ", "mm", 200), v("E", "ヤング率", "MPa", 206000), v("I", "断面二次モーメント", "mm⁴", 106667)], result: { sym: "δ", name: "たわみ", unit: "mm" }, calc: (x) => (x.F * x.L ** 3) / (3 * x.E * x.I), chapter: "bending" },
  { id: "simple-beam-deflection", field: "材料力学", name: "両端支持はりの中央たわみ (中央集中荷重)", tex: "\\delta = \\dfrac{F L^3}{48 E I}", vars: [v("F", "荷重", "N", 1000), v("L", "スパン", "mm", 1000), v("E", "ヤング率", "MPa", 206000), v("I", "断面二次モーメント", "mm⁴", 106667)], result: { sym: "δ", name: "たわみ", unit: "mm" }, calc: (x) => (x.F * x.L ** 3) / (48 * x.E * x.I), chapter: "bending" },
  { id: "euler-buckling", field: "材料力学", name: "オイラーの座屈荷重", tex: "P_{cr} = \\dfrac{\\pi^2 E I}{(K L)^2}", vars: [v("E", "ヤング率", "MPa", 206000), v("I", "断面二次モーメント", "mm⁴", 7854), v("K", "有効長さ係数 (両端ピン 1、片持ち 2)", "-", 1), v("L", "長さ", "mm", 1000)], result: { sym: "Pcr", name: "座屈荷重", unit: "N" }, calc: (x) => (PI ** 2 * x.E * x.I) / (x.K * x.L) ** 2, chapter: "buckling" },
  { id: "torsion-stress", field: "材料力学", name: "丸軸のねじり応力", tex: "\\tau = \\dfrac{16 T}{\\pi d^3}", vars: [v("T", "トルク", "N·mm", 100000), v("d", "直径", "mm", 20)], result: { sym: "τ", name: "せん断応力", unit: "MPa" }, calc: (x) => (16 * x.T) / (PI * x.d ** 3), chapter: "torsion" },
  { id: "safety-factor", field: "材料力学", name: "安全率", tex: "S = \\dfrac{\\sigma_y}{\\sigma}", vars: [v("sy", "降伏応力", "MPa", 245), v("s", "発生応力", "MPa", 100)], result: { sym: "S", name: "安全率", unit: "-" }, calc: (x) => x.sy / x.s, chapter: "safety" },
  { id: "thermal-stress", field: "材料力学", name: "熱応力 (両端固定)", tex: "\\sigma = E \\alpha \\Delta T", vars: [v("E", "ヤング率", "MPa", 206000), v("a", "線膨張係数", "1/K", 11.7e-6), v("dT", "温度変化", "K", 50)], result: { sym: "σ", name: "熱応力", unit: "MPa" }, calc: (x) => x.E * x.a * x.dT, chapter: "heat" },
  { id: "thin-cylinder", field: "材料力学", name: "薄肉円筒の周方向応力", tex: "\\sigma_\\theta = \\dfrac{p D}{2 t}", vars: [v("p", "内圧", "MPa", 1), v("D", "内径", "mm", 200), v("t", "板厚", "mm", 4)], result: { sym: "σθ", name: "周方向応力", unit: "MPa" }, calc: (x) => (x.p * x.D) / (2 * x.t), chapter: "pressure" },
  // 機械要素
  { id: "bearing-life", field: "機械要素", name: "玉軸受の定格寿命", tex: "L_{10} = \\left(\\dfrac{C}{P}\\right)^3", vars: [v("C", "基本動定格荷重", "N", 13500), v("P", "動等価荷重", "N", 2000)], result: { sym: "L10", name: "定格寿命", unit: "10⁶ 回転" }, calc: (x) => (x.C / x.P) ** 3, note: "ころ軸受は指数 10/3", chapter: "bearings" },
  { id: "bearing-life-h", field: "機械要素", name: "軸受の寿命時間", tex: "L_h = \\dfrac{10^6}{60 n} \\left(\\dfrac{C}{P}\\right)^3", vars: [v("C", "基本動定格荷重", "N", 13500), v("P", "動等価荷重", "N", 2000), v("n", "回転数", "min⁻¹", 1500)], result: { sym: "Lh", name: "寿命時間", unit: "h" }, calc: (x) => (1e6 / (60 * x.n)) * (x.C / x.P) ** 3, chapter: "bearings" },
  { id: "gear-pitch-dia", field: "機械要素", name: "歯車の基準円直径", tex: "d = m z", vars: [v("m", "モジュール", "mm", 2), v("z", "歯数", "-", 30)], result: { sym: "d", name: "基準円直径", unit: "mm" }, calc: (x) => x.m * x.z, chapter: "gears" },
  { id: "gear-center", field: "機械要素", name: "歯車の中心距離", tex: "a = \\dfrac{m (z_1 + z_2)}{2}", vars: [v("m", "モジュール", "mm", 2), v("z1", "小歯車の歯数", "-", 20), v("z2", "大歯車の歯数", "-", 60)], result: { sym: "a", name: "中心距離", unit: "mm" }, calc: (x) => (x.m * (x.z1 + x.z2)) / 2, chapter: "gears" },
  { id: "spring-rate", field: "機械要素", name: "圧縮コイルばねのばね定数", tex: "k = \\dfrac{G d^4}{8 N D^3}", vars: [v("G", "横弾性係数", "MPa", 78500), v("d", "線径", "mm", 2), v("N", "有効巻数", "-", 8), v("D", "コイル平均径", "mm", 16)], result: { sym: "k", name: "ばね定数", unit: "N/mm" }, calc: (x) => (x.G * x.d ** 4) / (8 * x.N * x.D ** 3), chapter: "springs" },
  { id: "bolt-torque", field: "機械要素", name: "ボルトの締付けトルク", tex: "T = K d F", vars: [v("K", "トルク係数", "-", 0.2), v("d", "呼び径", "mm", 10), v("F", "軸力", "N", 15000)], result: { sym: "T", name: "締付けトルク", unit: "N·mm" }, calc: (x) => x.K * x.d * x.F, chapter: "fastening" },
  { id: "shaft-power", field: "機械要素", name: "動力とトルク", tex: "P = \\dfrac{2 \\pi n T}{60}", vars: [v("n", "回転数", "min⁻¹", 1500), v("T", "トルク", "N·m", 10)], result: { sym: "P", name: "動力", unit: "W" }, calc: (x) => (2 * PI * x.n * x.T) / 60, chapter: "torsion" },
  { id: "screw-thrust", field: "機械要素", name: "送りねじの推力", tex: "F = \\dfrac{2 \\pi \\eta T}{l}", vars: [v("T", "トルク", "N·mm", 1000), v("eta", "効率", "-", 0.9), v("l", "リード", "mm", 10)], result: { sym: "F", name: "推力", unit: "N" }, calc: (x) => (2 * PI * x.eta * x.T) / x.l, chapter: "screws-power" },
  // 熱
  { id: "thermal-expansion", field: "熱", name: "線膨張による伸び", tex: "\\Delta L = \\alpha L \\Delta T", vars: [v("a", "線膨張係数", "1/K", 23e-6), v("L", "長さ", "mm", 1000), v("dT", "温度変化", "K", 20)], result: { sym: "ΔL", name: "伸び", unit: "mm" }, calc: (x) => x.a * x.L * x.dT, chapter: "heat" },
  { id: "conduction", field: "熱", name: "平板の熱伝導", tex: "Q = \\dfrac{\\lambda A \\Delta T}{L}", vars: [v("lam", "熱伝導率", "W/(m·K)", 200), v("A", "面積", "m²", 0.01), v("dT", "温度差", "K", 10), v("L", "厚さ", "m", 0.005)], result: { sym: "Q", name: "熱流", unit: "W" }, calc: (x) => (x.lam * x.A * x.dT) / x.L, chapter: "heat" },
  { id: "convection", field: "熱", name: "対流熱伝達", tex: "Q = h A \\Delta T", vars: [v("h", "熱伝達率", "W/(m²·K)", 10), v("A", "面積", "m²", 0.1), v("dT", "温度差", "K", 30)], result: { sym: "Q", name: "放熱量", unit: "W" }, calc: (x) => x.h * x.A * x.dT, chapter: "heat" },
  { id: "heat-capacity", field: "熱", name: "温度上昇に必要な熱量", tex: "Q = m c \\Delta T", vars: [v("m", "質量", "kg", 1), v("c", "比熱", "J/(kg·K)", 460), v("dT", "温度上昇", "K", 50)], result: { sym: "Q", name: "熱量", unit: "J" }, calc: (x) => x.m * x.c * x.dT, chapter: "heat" },
  // 流体
  { id: "cylinder-force", field: "流体", name: "シリンダの推力", tex: "F = p \\dfrac{\\pi D^2}{4}", vars: [v("p", "圧力", "MPa", 0.5), v("D", "内径", "mm", 40)], result: { sym: "F", name: "推力", unit: "N" }, calc: (x) => (x.p * PI * x.D ** 2) / 4, note: "負荷率 (約 0.5〜0.7) を掛けて選定する", chapter: "pneumatics" },
  { id: "flow-rate", field: "流体", name: "流量と流速", tex: "Q = A v", vars: [v("A", "流路断面積", "m²", 0.0005), v("vel", "平均流速", "m/s", 2)], result: { sym: "Q", name: "流量", unit: "m³/s" }, calc: (x) => x.A * x.vel, chapter: "pneumatics" },
  { id: "reynolds", field: "流体", name: "レイノルズ数", tex: "Re = \\dfrac{\\rho v D}{\\mu}", vars: [v("rho", "密度", "kg/m³", 1000), v("vel", "流速", "m/s", 1), v("D", "管内径", "m", 0.02), v("mu", "粘度", "Pa·s", 0.001)], result: { sym: "Re", name: "レイノルズ数", unit: "-" }, calc: (x) => (x.rho * x.vel * x.D) / x.mu, note: "管内で約 2300 以下は層流", chapter: "pneumatics" },
  // 振動
  { id: "natural-frequency", field: "振動", name: "1 自由度系の固有振動数", tex: "f_n = \\dfrac{1}{2\\pi}\\sqrt{\\dfrac{k}{m}}", vars: [v("k", "ばね定数", "N/m", 100000), v("m", "質量", "kg", 10)], result: { sym: "fn", name: "固有振動数", unit: "Hz" }, calc: (x) => Math.sqrt(x.k / x.m) / (2 * PI), chapter: "vibration" },
  { id: "static-deflection-fn", field: "振動", name: "静たわみからの固有振動数", tex: "f_n \\approx \\dfrac{15.8}{\\sqrt{\\delta_{st}}}", vars: [v("d", "静たわみ", "mm", 1)], result: { sym: "fn", name: "固有振動数", unit: "Hz" }, calc: (x) => 15.76 / Math.sqrt(x.d), chapter: "vibration" },
  { id: "transmissibility", field: "振動", name: "振動伝達率 (減衰なし)", tex: "T = \\dfrac{1}{\\left| 1 - (f/f_n)^2 \\right|}", vars: [v("f", "加振振動数", "Hz", 50), v("fn", "固有振動数", "Hz", 15)], result: { sym: "T", name: "伝達率", unit: "-" }, calc: (x) => 1 / Math.abs(1 - (x.f / x.fn) ** 2), chapter: "isolation-damping" },
  // 公差
  { id: "tol-worst", field: "公差", name: "公差の積み上げ (最悪値)", tex: "T = \\sum t_i", vars: [v("t1", "公差 1", "mm", 0.1), v("t2", "公差 2", "mm", 0.05), v("t3", "公差 3", "mm", 0.05)], result: { sym: "T", name: "合計公差", unit: "mm" }, calc: (x) => x.t1 + x.t2 + x.t3, chapter: "tolerance-design" },
  { id: "tol-rss", field: "公差", name: "公差の積み上げ (二乗和平方根)", tex: "T = \\sqrt{\\sum t_i^2}", vars: [v("t1", "公差 1", "mm", 0.1), v("t2", "公差 2", "mm", 0.05), v("t3", "公差 3", "mm", 0.05)], result: { sym: "T", name: "統計的な合計公差", unit: "mm" }, calc: (x) => Math.hypot(x.t1, x.t2, x.t3), chapter: "tolerance-design" },
  { id: "it-unit", field: "公差", name: "公差単位 (IT5〜IT18 の基礎)", tex: "i = 0.45\\sqrt[3]{D} + 0.001 D", vars: [v("D", "寸法区分の幾何平均", "mm", 30)], result: { sym: "i", name: "公差単位", unit: "μm" }, calc: (x) => 0.45 * Math.cbrt(x.D) + 0.001 * x.D, note: "IT7 = 16 i", chapter: "tolerance" },
  // 駆動・メカトロ
  { id: "inertia-disk", field: "駆動・メカトロ", name: "円板の慣性モーメント", tex: "J = \\dfrac{1}{8} m D^2", vars: [v("m", "質量", "kg", 2), v("D", "直径", "m", 0.2)], result: { sym: "J", name: "慣性モーメント", unit: "kg·m²" }, calc: (x) => (x.m * x.D ** 2) / 8, chapter: "servo-sizing" },
  { id: "accel-torque", field: "駆動・メカトロ", name: "加速トルク", tex: "T_a = J \\dfrac{2\\pi n}{60\\, t_a}", vars: [v("J", "慣性モーメント", "kg·m²", 0.001), v("n", "到達回転数", "min⁻¹", 3000), v("ta", "加速時間", "s", 0.1)], result: { sym: "Ta", name: "加速トルク", unit: "N·m" }, calc: (x) => (x.J * 2 * PI * x.n) / (60 * x.ta), chapter: "servo-sizing" },
  // 加工
  { id: "cutting-speed", field: "加工", name: "切削速度", tex: "V = \\dfrac{\\pi D n}{1000}", vars: [v("D", "工具 (工作物) 径", "mm", 10), v("n", "回転数", "min⁻¹", 3000)], result: { sym: "V", name: "切削速度", unit: "m/min" }, calc: (x) => (PI * x.D * x.n) / 1000, chapter: "machining-practice" },
  { id: "feed-rate", field: "加工", name: "送り速度 (フライス)", tex: "F = f_z\\, z\\, n", vars: [v("fz", "1 刃あたりの送り", "mm/刃", 0.05), v("z", "刃数", "-", 4), v("n", "回転数", "min⁻¹", 3000)], result: { sym: "F", name: "送り速度", unit: "mm/min" }, calc: (x) => x.fz * x.z * x.n, chapter: "machining-practice" },
  { id: "bend-allowance", field: "加工", name: "板金の曲げ代 (伸び)", tex: "BA = \\dfrac{\\pi \\theta}{180} (R + K t)", vars: [v("th", "曲げ角度", "°", 90), v("R", "内側曲げ半径", "mm", 1), v("K", "K 係数", "-", 0.4), v("t", "板厚", "mm", 2)], result: { sym: "BA", name: "曲げ部の長さ", unit: "mm" }, calc: (x) => ((PI * x.th) / 180) * (x.R + x.K * x.t), chapter: "dfm-sheet" },
];

/** Evaluate a formula with the given values (missing ones take the example value). */
export function evalFormula(f: Formula, values: Partial<Record<string, number>> = {}): number | null {
  if (!f.calc) return null;
  const x: Record<string, number> = {};
  for (const vr of f.vars) x[vr.sym] = values[vr.sym] ?? vr.def;
  const r = f.calc(x);
  return Number.isFinite(r) ? r : null;
}

/** Number shown with 4 significant digits (exponent for very large / small). */
export function fmtNum(x: number): string {
  if (x === 0) return "0";
  const a = Math.abs(x);
  if (a >= 1e6 || a < 1e-3) return x.toExponential(3);
  return String(Number(x.toPrecision(4)));
}
