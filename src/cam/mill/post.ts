// G-code post processor (Fanuc-like, generic) and cycle time estimate.
import type { Move } from "./ops";

export interface PostConfig {
  /** Program number (O····). */
  program: number;
  /** N-numbers every line (0 = none). */
  lineStep: number;
  decimals: number;
  /** Coolant M08 / M09 around each operation. */
  coolant: boolean;
  /** Tool length compensation G43 H# on tool change. */
  lengthComp: boolean;
  /** Machine rapid rate (mm/min) and tool change time (s), for the cycle time. */
  rapidRate: number;
  toolChange: number;
  /** Work offset (G54 … G59). */
  wcs: string;
}

export const DEFAULT_POST: PostConfig = { program: 1, lineStep: 0, decimals: 3, coolant: true, lengthComp: true, rapidRate: 10000, toolChange: 8, wcs: "G54" };

export interface PostOp {
  label: string;
  toolNo: number;
  toolName: string;
  rpm: number;
  feed: number;
  plunge: number;
  moves: Move[];
}

const isPlunge = (a: number[], b: number[]) => b[2] < a[2] - 1e-6 && Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6;

/** Machining time (s) of one operation: feed moves at feed (plunges at the plunge rate), rapids at the rapid rate. */
export function opTime(op: Pick<PostOp, "feed" | "plunge" | "moves">, cfg: Pick<PostConfig, "rapidRate">): { time: number; cut: number; rapid: number } {
  let time = 0, cut = 0, rapid = 0;
  for (let i = 1; i < op.moves.length; i++) {
    const a = op.moves[i - 1].p, b = op.moves[i].p;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (op.moves[i].rapid) (rapid += l), (time += (l / cfg.rapidRate) * 60);
    else (cut += l), (time += (l / (isPlunge(a, b) ? op.plunge : op.feed)) * 60);
  }
  return { time, cut, rapid };
}

export function cycleTime(ops: PostOp[], cfg: PostConfig): number {
  let t = 0, tool = -1;
  for (const o of ops) {
    if (o.toolNo !== tool) (t += cfg.toolChange), (tool = o.toolNo);
    t += opTime(o, cfg).time;
  }
  return t;
}

/**
 * Program in the work offset: X / Y as the model, Z0 = top of the stock (`zZero`).
 */
export function postGcode(name: string, ops: PostOp[], zZero: number, safeZ: number, cfg: PostConfig = DEFAULT_POST): string {
  const fmt = (x: number) => {
    const s = (Math.abs(x) < 0.5 * 10 ** -cfg.decimals ? 0 : x).toFixed(cfg.decimals).replace(/0+$/, "");
    return s.endsWith(".") ? s : s.includes(".") ? s : s + ".";
  };
  const lines: string[] = [];
  let n = 0;
  const emit = (l: string) => lines.push(cfg.lineStep ? `N${(n += cfg.lineStep)} ${l}` : l);
  const clean = (s: string) => s.replace(/[()]/g, "").toUpperCase();
  lines.push("%", `O${String(cfg.program).padStart(4, "0")} (${clean(name)})`);
  emit(`(CYCLE TIME ${Math.round(cycleTime(ops, cfg))} S)`);
  emit("G17 G21 G40 G49 G80 G90");
  const sz = safeZ - zZero;
  let tool = -1;
  for (const o of ops) {
    emit(`(${clean(o.label)} - ${clean(o.toolName)})`);
    if (o.toolNo !== tool) {
      if (tool >= 0) emit("M05"), cfg.coolant && emit("M09"), emit("G91 G28 Z0."), emit("G90");
      emit(`T${o.toolNo} M06`);
      tool = o.toolNo;
    }
    emit(`S${Math.round(o.rpm)} M03`);
    const first = o.moves.find((m) => m.rapid)?.p ?? o.moves[0]?.p;
    if (first) emit(`G00 ${cfg.wcs} X${fmt(first[0])} Y${fmt(first[1])}`);
    emit(cfg.lengthComp ? `G43 H${o.toolNo} Z${fmt(sz)}` : `G00 Z${fmt(sz)}`);
    if (cfg.coolant) emit("M08");
    let last: number[] | null = null, mode = "", feed = -1;
    for (const m of o.moves) {
      const [x, y, zz] = m.p, z = zz - zZero;
      const w: string[] = [];
      const g = m.rapid ? "G00" : "G01";
      if (!last || Math.abs(last[0] - x) > 5e-4) w.push(`X${fmt(x)}`);
      if (!last || Math.abs(last[1] - y) > 5e-4) w.push(`Y${fmt(y)}`);
      if (!last || Math.abs(last[2] - z) > 5e-4) w.push(`Z${fmt(z)}`);
      if (!w.length) continue;
      if (!m.rapid) {
        const f = last && isPlunge([last[0], last[1], last[2]], [x, y, z]) ? o.plunge : o.feed;
        if (f !== feed) w.push(`F${Math.round(f)}`), (feed = f);
      }
      if (g !== mode) w.unshift(g), (mode = g);
      emit(w.join(" "));
      last = [x, y, z];
    }
    emit(`G00 Z${fmt(sz)}`);
  }
  emit("M05");
  if (cfg.coolant) emit("M09");
  emit("G91 G28 Z0.");
  emit("G90");
  emit("M30");
  lines.push("%");
  return lines.join("\n");
}
