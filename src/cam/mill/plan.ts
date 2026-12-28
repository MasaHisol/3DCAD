// 3-axis CAM setup: tool library, stock, operation list and the whole run
// (toolpaths → simulation → verification → cycle time). Runs in a worker.
import { TriIndex, type Cutter } from "./cutter";
import { generateOp, type MillOp, type Move, type StockBox } from "./ops";
import { DEFAULT_POST, opTime, type PostConfig, type PostOp } from "./post";
import { checkGouge, compareStock, heightMesh, makeStock, simulate, type GougeReport } from "./sim";

export interface MillTool {
  id: string;
  /** Tool number (T#, H#). */
  no: number;
  name: string;
  cutter: Cutter;
  rpm: number;
  feed: number;
  plunge: number;
}

export const TOOL_LIBRARY: MillTool[] = [
  { id: "fem10", no: 1, name: "スクエアエンドミル φ10", cutter: { kind: "flat", d: 10 }, rpm: 6000, feed: 1200, plunge: 300 },
  { id: "fem6", no: 2, name: "スクエアエンドミル φ6", cutter: { kind: "flat", d: 6 }, rpm: 8000, feed: 900, plunge: 250 },
  { id: "bnr10", no: 3, name: "ラジアスエンドミル φ10 R1", cutter: { kind: "bull", d: 10, cr: 1 }, rpm: 6000, feed: 1000, plunge: 250 },
  { id: "bem6", no: 4, name: "ボールエンドミル φ6 (R3)", cutter: { kind: "ball", d: 6 }, rpm: 10000, feed: 1500, plunge: 300 },
  { id: "bem3", no: 5, name: "ボールエンドミル φ3 (R1.5)", cutter: { kind: "ball", d: 3 }, rpm: 15000, feed: 1000, plunge: 200 },
];

export const OP_LABEL: Record<MillOp["kind"], string> = { rough: "荒取り", parallel: "走査線仕上げ", waterline: "等高線仕上げ", contour: "外形輪郭" };

export interface MillSetup {
  tools: MillTool[];
  ops: MillOp[];
  /** Stock = model box grown by these margins (mm). */
  margin: { xy: number; top: number };
  /** Clearance above the stock for rapids (mm). */
  clearance: number;
  post?: PostConfig;
  /** Gouge tolerance (mm). */
  tol?: number;
}

export const DEFAULT_OPS: MillOp[] = [
  { kind: "rough", tool: "fem10", stepover: 5, stepdown: 2, allowance: 0.5, enabled: true },
  { kind: "waterline", tool: "bem6", stepover: 0.5, stepdown: 1, allowance: 0, enabled: false },
  { kind: "parallel", tool: "bem6", stepover: 0.6, stepdown: 1, allowance: 0, angle: 0, enabled: true },
  { kind: "contour", tool: "fem6", stepover: 0.5, stepdown: 2, allowance: 0, enabled: false },
];

export interface OpReport {
  label: string;
  tool: MillTool;
  moves: Move[];
  cutLength: number;
  rapidLength: number;
  time: number;
  gouge: GougeReport;
  rapidHits: number;
}

export interface PlanResult {
  stock: StockBox;
  safeZ: number;
  ops: OpReport[];
  totalTime: number;
  gouges: number;
  minClearance: number;
  overcut: number;
  maxOvercut: number;
  maxRemaining: number;
  nearNetFraction: number;
  /** Simulated stock top with colours (display). */
  sim: { positions: Float32Array; indices: Uint32Array; colors: Float32Array };
  warnings: string[];
}

export function stockOf(min: number[], max: number[], margin: MillSetup["margin"]): StockBox {
  return { min: [min[0] - margin.xy, min[1] - margin.xy, min[2]], max: [max[0] + margin.xy, max[1] + margin.xy, max[2] + margin.top] };
}

export function postOps(r: PlanResult): PostOp[] {
  return r.ops.map((o) => ({ label: o.label, toolNo: o.tool.no, toolName: o.tool.name, rpm: o.tool.rpm, feed: o.tool.feed, plunge: o.tool.plunge, moves: o.moves }));
}

export function runPlan(positions: ArrayLike<number>, indices: ArrayLike<number>, setup: MillSetup, progress?: (f: number, text: string) => void): PlanResult {
  const ix = new TriIndex(positions, indices);
  if (!ix.n) throw new Error("加工する形状がありません");
  const stock = stockOf(ix.min, ix.max, setup.margin);
  const safeZ = stock.max[2] + setup.clearance;
  const cfg = setup.post ?? DEFAULT_POST;
  const ops = setup.ops.filter((o) => o.enabled !== false);
  if (!ops.length) throw new Error("有効な加工がありません");
  const hf = makeStock(stock);
  const reports: OpReport[] = [];
  const warnings: string[] = [];
  ops.forEach((op, n) => {
    const tool = setup.tools.find((t) => t.id === op.tool);
    if (!tool) throw new Error(`工具「${op.tool}」がライブラリにありません`);
    const label = OP_LABEL[op.kind];
    const tick = (f: number) => progress?.((n + f * 0.8) / ops.length, `${label} (${tool.name})`);
    const moves = generateOp({ ix, cutter: tool.cutter, stock, safeZ, floorZ: ix.min[2], tick }, op);
    progress?.((n + 0.85) / ops.length, `${label}: シミュレーション`);
    const { rapidHits } = simulate(hf, tool.cutter, moves);
    progress?.((n + 0.9) / ops.length, `${label}: 削り込みチェック`);
    const gouge = checkGouge(ix, tool.cutter, moves, setup.tol ?? 0.01);
    const t = opTime({ feed: tool.feed, plunge: tool.plunge, moves }, cfg);
    if (!moves.length) warnings.push(`${label}: 工具経路ができませんでした`);
    if (rapidHits) warnings.push(`${label}: 早送りが素材に ${rapidHits} 回接触します`);
    if (gouge.gouges) warnings.push(`${label}: 削り込み ${gouge.gouges} 点 (最大 ${(-gouge.minClearance).toFixed(3)} mm)`);
    reports.push({ label, tool, moves, cutLength: t.cut, rapidLength: t.rapid, time: t.time, gouge, rapidHits });
  });
  const nearNet = Math.max(0.05, Math.min(...ops.map((o) => o.allowance)) + 0.05);
  const cmp = compareStock(hf, ix, nearNet + heightScallop(setup, ops), (setup.tol ?? 0.01) * 2);
  let tc = 0, last = -1;
  for (const r of reports) if (r.tool.no !== last) (tc += cfg.toolChange), (last = r.tool.no);
  return {
    stock,
    safeZ,
    ops: reports,
    totalTime: reports.reduce((s, r) => s + r.time, 0) + tc,
    gouges: reports.reduce((s, r) => s + r.gouge.gouges, 0),
    minClearance: Math.min(...reports.map((r) => r.gouge.minClearance)),
    overcut: cmp.overcut,
    maxOvercut: cmp.maxOvercut,
    maxRemaining: cmp.maxRemaining,
    nearNetFraction: cmp.nearNetFraction,
    sim: { ...heightMesh(hf), colors: cmp.colors },
    warnings,
  };
}

/** Theoretical scallop height of the finishing passes (ball: h = R - sqrt(R² - (s/2)²)). */
function heightScallop(setup: MillSetup, ops: MillOp[]): number {
  let h = 0;
  for (const o of ops) {
    if (o.kind === "rough") continue;
    const t = setup.tools.find((x) => x.id === o.tool);
    if (!t) continue;
    const r = t.cutter.kind === "ball" ? t.cutter.d / 2 : (t.cutter.cr ?? 0);
    if (r > o.stepover / 2) h = Math.max(h, r - Math.sqrt(r * r - (o.stepover / 2) ** 2));
  }
  return h;
}
