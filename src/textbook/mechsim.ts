// 機構シミュレータ (学習): interactive 2D models of a four-bar linkage, a
// slider-crank, a gear train, a cam and a lead screw, opened from the
// textbook chapters (#/sim/<model>). Uses the CAD's mechanism solver
// (src/assembly/mech) for positions, closed forms for checks, and the same
// result graphs (with CSV) as the assembly motion study.
import { camLift, gearRatio, type CamLaw } from "../assembly/mech/couplings";
import { fourBarAngles, sliderCrank, sliderCrankForces, solvePlanar, type PlanarCon } from "../assembly/mech/planar";
import { plotSvg, PLOT_CSS, type Series } from "../assembly/mech/plot";
import { toCsv } from "../assembly/dynamics";
import { grashof } from "./mech";

export const SIM_MODELS: Record<string, { title: string; chapter: string }> = {
  fourbar: { title: "四節リンク", chapter: "mechanisms" },
  slidercrank: { title: "スライダクランク", chapter: "mechanisms" },
  gear: { title: "歯車列", chapter: "gears" },
  cam: { title: "カム・フォロワ", chapter: "mechanisms" },
  screw: { title: "送りねじ", chapter: "screws-power" },
};

interface Param {
  k: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit: string;
}

interface Model {
  params: Param[];
  /** extra select (cam law) */
  law?: boolean;
  /** SVG of the model at crank angle θ (rad) */
  draw: (p: Record<string, number>, th: number, law: CamLaw) => string;
  /** results over one input revolution */
  sweep: (p: Record<string, number>, law: CamLaw) => { x: number[]; xLabel: string; plots: { title: string; unit: string; series: Series[] }[]; summary: string };
}

const N = 180;
const rev = () => Array.from({ length: N + 1 }, (_, i) => (2 * Math.PI * i) / N);
const deg = (r: number) => (r * 180) / Math.PI;
const f = (v: number, d = 2) => (isFinite(v) ? v.toFixed(d) : "-");
/** central difference of y over x (periodic ends one-sided) */
const diff = (x: number[], y: number[]) => y.map((_, i) => {
  const a = Math.max(0, i - 1), b = Math.min(y.length - 1, i + 1);
  return (y[b] - y[a]) / (x[b] - x[a] || 1e-12);
});
const pin = (x: number, y: number, cls = "sim-pin") => `<circle class="${cls}" cx="${f(x, 1)}" cy="${f(y, 1)}" r="4"/>`;
const bar = (x1: number, y1: number, x2: number, y2: number, cls = "sim-link") => `<line class="${cls}" x1="${f(x1, 1)}" y1="${f(y1, 1)}" x2="${f(x2, 1)}" y2="${f(y2, 1)}"/>`;
const ground = (x: number, y: number) => `<path class="sim-ground" d="M${x - 10},${y + 8} L${x + 10},${y + 8} M${x - 8},${y + 8} l-4,6 M${x},${y + 8} l-4,6 M${x + 8},${y + 8} l-4,6"/><path class="sim-ground" d="M${x},${y} l-6,8 h12 z"/>`;

const MODELS: Record<string, Model> = {
  fourbar: {
    params: [
      { k: "a", label: "クランク a", min: 5, max: 80, step: 1, value: 20, unit: "mm" },
      { k: "b", label: "連結棒 b", min: 10, max: 150, step: 1, value: 70, unit: "mm" },
      { k: "c", label: "てこ c", min: 10, max: 150, step: 1, value: 50, unit: "mm" },
      { k: "d", label: "固定リンク d", min: 10, max: 150, step: 1, value: 60, unit: "mm" },
      { k: "rpm", label: "クランク回転数", min: 10, max: 600, step: 10, value: 60, unit: "rpm" },
    ],
    draw(p, th) {
      const s = 200 / Math.max(p.a + p.b, p.d + p.c, 1);
      const ox = 150, oy = 190;
      const A = [p.a * Math.cos(th), p.a * Math.sin(th)];
      const r = fourBarAngles(p.a, p.b, p.c, p.d, th);
      let g = ground(ox, oy) + ground(ox + p.d * s, oy) + bar(ox, oy, ox + A[0] * s, oy - A[1] * s, "sim-link crank");
      if (r) {
        const B = [p.d + p.c * Math.cos(r.psi), p.c * Math.sin(r.psi)];
        g += bar(ox + A[0] * s, oy - A[1] * s, ox + B[0] * s, oy - B[1] * s) + bar(ox + p.d * s, oy, ox + B[0] * s, oy - B[1] * s) + pin(ox + B[0] * s, oy - B[1] * s);
      } else g += `<text class="sim-warn" x="20" y="24">この角度では組み立てられません</text>`;
      return g + pin(ox, oy) + pin(ox + p.d * s, oy) + pin(ox + A[0] * s, oy - A[1] * s);
    },
    sweep(p) {
      const th = rev(), w = (p.rpm * 2 * Math.PI) / 60, t = th.map((x) => x / w);
      // positions with the planar solver (points: 0 crank pivot, 1 crank pin, 2 coupler/rocker pin, 3 rocker pivot)
      const r0 = fourBarAngles(p.a, p.b, p.c, p.d, 0);
      let x = [0, 0, p.a, 0, p.d + p.c * Math.cos(r0?.psi ?? 1.5), p.c * Math.sin(r0?.psi ?? 1.5), p.d, 0];
      const psi = th.map((a) => {
        const cons: PlanarCon[] = [{ kind: "fix", i: 0, x: 0, y: 0 }, { kind: "fix", i: 3, x: p.d, y: 0 }, { kind: "crank", i: 1, cx: 0, cy: 0, r: p.a, theta: a }, { kind: "dist", i: 1, j: 2, len: p.b }, { kind: "dist", i: 2, j: 3, len: p.c }];
        const s = solvePlanar(x, cons);
        if (!s.ok) return NaN;
        x = s.x;
        return deg(Math.atan2(x[5], x[4] - p.d));
      });
      const om = diff(t, psi), al = diff(t, om);
      const g = grashof(p.a, p.b, p.c, p.d);
      const fin = psi.filter(isFinite);
      return {
        x: th.map(deg),
        xLabel: "クランク角 deg",
        plots: [
          { title: "てこの角度 ψ", unit: "deg", series: [{ name: "ψ", data: psi }] },
          { title: "てこの角速度", unit: "deg/s", series: [{ name: "ω", data: om }] },
          { title: "てこの角加速度", unit: "deg/s²", series: [{ name: "α", data: al }] },
        ],
        summary: `${g.kind}。揺動角 ${fin.length ? f(Math.max(...fin) - Math.min(...fin), 1) : "-"}°`,
      };
    },
  },
  slidercrank: {
    params: [
      { k: "r", label: "クランク半径 r", min: 5, max: 80, step: 1, value: 30, unit: "mm" },
      { k: "l", label: "連結棒 l", min: 20, max: 300, step: 1, value: 100, unit: "mm" },
      { k: "rpm", label: "回転数", min: 10, max: 3000, step: 10, value: 600, unit: "rpm" },
      { k: "m", label: "スライダ質量", min: 0, max: 10, step: 0.1, value: 0.5, unit: "kg" },
      { k: "F", label: "抵抗力", min: 0, max: 500, step: 5, value: 50, unit: "N" },
    ],
    draw(p, th) {
      const s = 220 / (p.r + p.l), ox = 70, oy = 130;
      const k = sliderCrank(p.r, p.l, th);
      const A = [p.r * Math.cos(th), p.r * Math.sin(th)];
      return `<rect class="sim-rail" x="${ox + (p.l - p.r) * s - 20}" y="${oy + 12}" width="${2 * p.r * s + 40}" height="4"/>` + ground(ox, oy) + bar(ox, oy, ox + A[0] * s, oy - A[1] * s, "sim-link crank") + bar(ox + A[0] * s, oy - A[1] * s, ox + k.x * s, oy) + `<rect class="sim-block" x="${f(ox + k.x * s - 16, 1)}" y="${oy - 12}" width="32" height="24" rx="3"/>` + pin(ox, oy) + pin(ox + A[0] * s, oy - A[1] * s) + pin(ox + k.x * s, oy);
    },
    sweep(p) {
      const th = rev(), w = (p.rpm * 2 * Math.PI) / 60;
      const r = th.map((a) => sliderCrankForces(p.r, p.l, a, w, 0, p.m, p.F));
      const tq = r.map((x) => x.torque / 1000);
      return {
        x: th.map(deg),
        xLabel: "クランク角 deg",
        plots: [
          { title: "スライダ位置 x", unit: "mm", series: [{ name: "x", data: r.map((x) => x.x) }] },
          { title: "スライダ速度", unit: "mm/s", series: [{ name: "v", data: r.map((x) => x.v) }] },
          { title: "スライダ加速度", unit: "mm/s²", series: [{ name: "a", data: r.map((x) => x.a) }] },
          { title: "クランクトルク", unit: "N·m", series: [{ name: "T", data: tq }] },
          { title: "反力", unit: "N", series: [{ name: "連結棒の力", data: r.map((x) => x.rod) }, { name: "案内面の垂直力", data: r.map((x) => x.normal) }] },
        ],
        summary: `ストローク ${f(2 * p.r, 1)} mm、最大速度 ${f(Math.max(...r.map((x) => Math.abs(x.v))) / 1000, 3)} m/s、最大トルク ${f(Math.max(...tq.map(Math.abs)), 3)} N·m (近似式 v ≈ rω(sinθ + r/(2l)·sin2θ))`,
      };
    },
  },
  gear: {
    params: [
      { k: "z1", label: "歯数 z1 (入力)", min: 8, max: 80, step: 1, value: 20, unit: "" },
      { k: "z2", label: "歯数 z2", min: 8, max: 120, step: 1, value: 40, unit: "" },
      { k: "z3", label: "歯数 z3 (z2 と同軸)", min: 8, max: 80, step: 1, value: 15, unit: "" },
      { k: "z4", label: "歯数 z4 (出力)", min: 8, max: 120, step: 1, value: 45, unit: "" },
      { k: "m", label: "モジュール", min: 0.5, max: 4, step: 0.5, value: 1, unit: "mm" },
      { k: "rpm", label: "入力回転数", min: 10, max: 3000, step: 10, value: 1500, unit: "rpm" },
      { k: "T1", label: "入力トルク", min: 0, max: 50, step: 0.5, value: 2, unit: "N·m" },
    ],
    draw(p, th) {
      const r = (z: number) => (p.m * z) / 2;
      const s = 230 / (r(p.z1) * 2 + r(p.z2) * 2 + r(p.z4) * 2 - 0 || 1) * 1.4;
      const c1 = [40 + r(p.z1) * s, 130], c2 = [c1[0] + (r(p.z1) + r(p.z2)) * s, 130], c4 = [c2[0], 130 - (r(p.z3) + r(p.z4)) * s];
      const th2 = th * gearRatio(p.z1, p.z2), th4 = th2 * gearRatio(p.z3, p.z4);
      const gear = (c: number[], z: number, a: number, cls: string) => {
        let d = "";
        for (let i = 0; i < z; i++) {
          const q = a + (2 * Math.PI * i) / z;
          d += `M${f(c[0] + Math.cos(q) * r(z) * s * 0.9, 1)},${f(c[1] - Math.sin(q) * r(z) * s * 0.9, 1)}L${f(c[0] + Math.cos(q) * r(z) * s * 1.08, 1)},${f(c[1] - Math.sin(q) * r(z) * s * 1.08, 1)}`;
        }
        return `<circle class="${cls}" cx="${f(c[0], 1)}" cy="${f(c[1], 1)}" r="${f(r(z) * s, 1)}"/><path class="sim-teeth" d="${d}"/>${bar(c[0], c[1], c[0] + Math.cos(a) * r(z) * s * 0.8, c[1] - Math.sin(a) * r(z) * s * 0.8, "sim-mark")}`;
      };
      return gear(c1, p.z1, th, "sim-gear in") + gear(c2, p.z2, th2, "sim-gear") + gear(c2, p.z3, th2, "sim-gear inner") + gear(c4, p.z4, th4, "sim-gear out") + pin(c1[0], c1[1]) + pin(c2[0], c2[1]) + pin(c4[0], c4[1]);
    },
    sweep(p) {
      const th = rev();
      const i12 = gearRatio(p.z1, p.z2), i34 = gearRatio(p.z3, p.z4), tot = i12 * i34;
      return {
        x: th.map(deg),
        xLabel: "入力の回転角 deg",
        plots: [{ title: "各軸の回転角", unit: "deg", series: [{ name: "入力", data: th.map(deg) }, { name: "中間軸", data: th.map((a) => deg(a * i12)) }, { name: "出力", data: th.map((a) => deg(a * tot)) }] }],
        summary: `減速比 ${f(1 / Math.abs(tot), 3)} (速度比 ${f(tot, 4)}): 出力 ${f(p.rpm * Math.abs(tot), 1)} rpm、出力トルク ${f(p.T1 / Math.abs(tot), 2)} N·m (損失なし)。中心距離 ${f((p.m * (p.z1 + p.z2)) / 2, 1)} / ${f((p.m * (p.z3 + p.z4)) / 2, 1)} mm`,
      };
    },
  },
  cam: {
    law: true,
    params: [
      { k: "h", label: "揚程 h", min: 1, max: 40, step: 1, value: 15, unit: "mm" },
      { k: "rb", label: "基礎円半径", min: 10, max: 60, step: 1, value: 30, unit: "mm" },
      { k: "rise", label: "上昇角", min: 30, max: 180, step: 5, value: 120, unit: "deg" },
      { k: "dwell", label: "停留角", min: 0, max: 120, step: 5, value: 60, unit: "deg" },
      { k: "ret", label: "下降角", min: 30, max: 180, step: 5, value: 120, unit: "deg" },
      { k: "rpm", label: "回転数", min: 10, max: 1200, step: 10, value: 120, unit: "rpm" },
    ],
    draw(p, th, law) {
      const c = { lift: p.h, rise: p.rise, dwell: p.dwell, ret: p.ret, law };
      const s = 110 / (p.rb + p.h), cx = 170, cy = 150;
      let d = "";
      for (let i = 0; i <= 120; i++) {
        const a = (2 * Math.PI * i) / 120;
        // cam turns by th (ccw); the follower on top sees cam angle (90° − a + th)
        const rr = (p.rb + camLift(c, deg(a))) * s;
        d += `${i ? "L" : "M"}${f(cx + rr * Math.cos(a + th + Math.PI / 2), 1)},${f(cy - rr * Math.sin(a + th + Math.PI / 2), 1)}`;
      }
      const y = (p.rb + camLift(c, deg(-th))) * s;
      return `<path class="sim-cam" d="${d}Z"/>` + pin(cx, cy) + `<rect class="sim-block" x="${cx - 6}" y="${f(cy - y - 70, 1)}" width="12" height="70"/><rect class="sim-rail" x="${cx - 14}" y="20" width="4" height="40"/><rect class="sim-rail" x="${cx + 10}" y="20" width="4" height="40"/>`;
    },
    sweep(p, law) {
      const c = { lift: p.h, rise: p.rise, dwell: p.dwell, ret: p.ret, law };
      const th = rev(), w = (p.rpm * 2 * Math.PI) / 60, t = th.map((a) => a / w);
      const y = th.map((a) => camLift(c, deg(a)));
      const v = diff(t, y), a = diff(t, v);
      return {
        x: th.map(deg),
        xLabel: "カム角 deg",
        plots: [
          { title: "従動節の変位", unit: "mm", series: [{ name: "y", data: y }] },
          { title: "従動節の速度", unit: "mm/s", series: [{ name: "v", data: v }] },
          { title: "従動節の加速度", unit: "mm/s²", series: [{ name: "a", data: a }] },
        ],
        summary: `${law === "cycloid" ? "サイクロイド" : law === "harmonic" ? "単弦" : "3-4-5 多項式"}曲線: 最大速度 ${f(Math.max(...v.map(Math.abs)), 1)} mm/s、最大加速度 ${f(Math.max(...a.map(Math.abs)) / 1000, 2)} m/s²。単弦は区間の端で加速度が跳ぶ (衝撃) ことを比べてみましょう。`,
      };
    },
  },
  screw: {
    params: [
      { k: "lead", label: "リード", min: 0.5, max: 40, step: 0.5, value: 5, unit: "mm" },
      { k: "rpm", label: "回転数", min: 10, max: 3000, step: 10, value: 600, unit: "rpm" },
      { k: "eff", label: "効率", min: 10, max: 95, step: 1, value: 90, unit: "%" },
      { k: "F", label: "軸方向の荷重", min: 0, max: 5000, step: 50, value: 1000, unit: "N" },
    ],
    draw(p, th) {
      const x = (((p.lead * th) / (2 * Math.PI)) % 60) * 3;
      let d = "";
      for (let i = 0; i < 40; i++) {
        const px = 30 + i * 11 - ((((th / (2 * Math.PI)) % 1) + 1) % 1) * 11;
        d += `M${f(px, 1)},110 l8,30`;
      }
      return `<rect class="sim-rail" x="20" y="108" width="460" height="34"/><path class="sim-teeth" d="${d}"/><rect class="sim-block" x="${f(60 + x, 1)}" y="96" width="60" height="58" rx="4"/>` + ground(20, 150);
    },
    sweep(p) {
      const th = rev();
      const T = (p.F * p.lead) / (2 * Math.PI * (p.eff / 100)) / 1000;
      return {
        x: th.map(deg),
        xLabel: "ねじの回転角 deg",
        plots: [{ title: "ナットの移動量", unit: "mm", series: [{ name: "x", data: th.map((a) => (p.lead * a) / (2 * Math.PI)) }] }],
        summary: `送り速度 ${f((p.lead * p.rpm) / 60, 2)} mm/s、必要トルク T = F·L / (2π·η) = ${f(T, 3)} N·m`,
      };
    },
  },
};

const SIM_CSS = `.sim{max-width:980px}.sim-tabs a{margin-right:10px}.sim-grid{display:grid;grid-template-columns:minmax(260px,1fr) minmax(260px,1fr);gap:12px}
.sim-svg{width:100%;background:var(--tb-panel,#fff);border:1px solid var(--tb-line,#d0d7de);border-radius:6px}.sim-link{stroke:#1f6feb;stroke-width:5;stroke-linecap:round}.sim-link.crank{stroke:#d1495b}
.sim-pin{fill:#fff;stroke:#24292f;stroke-width:1.5}.sim-ground{fill:none;stroke:#57606a}.sim-block{fill:#e9a23b;stroke:#24292f}.sim-rail{fill:#d0d7de}.sim-gear{fill:rgba(31,111,235,.12);stroke:#1f6feb}.sim-gear.in{stroke:#d1495b}.sim-gear.out{stroke:#2a9d8f}.sim-gear.inner{fill:rgba(31,111,235,.25)}
.sim-teeth{stroke:#24292f;stroke-width:2}.sim-mark{stroke:#24292f;stroke-width:1.5}.sim-cam{fill:rgba(42,157,143,.2);stroke:#2a9d8f;stroke-width:2}.sim-warn{fill:#d1495b;font-size:12px}
.sim-params label{display:grid;grid-template-columns:9em 1fr 5em;gap:6px;align-items:center;font-size:13px}.sim-sum{font-size:13px;background:var(--tb-panel2,#f6f8fa);padding:6px 8px;border-radius:4px}
@media (max-width:720px){.sim-grid{grid-template-columns:1fr}}` + PLOT_CSS;

/** Render the simulator page for `model` into `main`; returns a disposer. */
export function mountMechSim(main: HTMLElement, model: string): () => void {
  // `model` comes from the URL hash: accept only an own key of the model table
  const key = (Object.keys(MODELS).find((k) => k === model) ?? "fourbar") as keyof typeof MODELS;
  const M = MODELS[key];
  const p: Record<string, number> = Object.fromEntries(M.params.map((x) => [x.k, x.value]));
  let law: CamLaw = "cycloid";
  let th = 0, playing = true, raf = 0, last = performance.now();
  const meta = SIM_MODELS[key];
  main.innerHTML = `<style>${SIM_CSS}</style><article class="sim tb-chapter"><p class="sim-tabs">${Object.entries(SIM_MODELS).map(([k, v]) => (k === key ? `<b>${v.title}</b>` : `<a href="#/sim/${k}">${v.title}</a>`)).join("")}</p>
<h1>機構シミュレータ: ${meta.title}</h1><p class="tb-lead">パラメータを動かすと、動きとグラフがすぐに変わります。CAD の機構シミュレーション (アセンブリの「拘束を駆動」) と同じ計算を使っています。 <a href="#/c/${meta.chapter}">関連する章へ戻る</a></p>
<div class="sim-grid"><div><svg class="sim-svg" viewBox="0 0 500 260" data-k="sim-view"></svg><p><button class="tb-btn" data-k="sim-play">一時停止</button> <input type="range" min="0" max="360" step="1" value="0" data-k="sim-angle" aria-label="入力角"> <span data-k="sim-ang">0°</span></p>
<div class="sim-params"></div><p><button class="tb-btn" data-k="sim-csv">CSV 書き出し</button></p></div><div><div class="sim-sum" data-k="sim-sum"></div><div class="sim-plots"></div></div></div></article>`;
  const $ = <T extends Element>(s: string) => main.querySelector<T>(s)!;
  main.querySelector(".sim")?.setAttribute("data-sim", key);
  const view = $<SVGSVGElement>('[data-k="sim-view"]'), plots = $<HTMLElement>(".sim-plots"), sum = $<HTMLElement>('[data-k="sim-sum"]');
  const ang = $<HTMLInputElement>('[data-k="sim-angle"]'), angT = $<HTMLElement>('[data-k="sim-ang"]');
  let res = M.sweep(p, law);
  const recompute = () => {
    res = M.sweep(p, law);
    sum.textContent = res.summary;
    plots.innerHTML = res.plots.map((g) => plotSvg(g.title, res.x, g.series, { yLabel: g.unit, xLabel: res.xLabel })).join("");
  };
  const draw = () => {
    view.innerHTML = M.draw(p, th, law);
    ang.value = String(Math.round(deg(th) % 360));
    angT.textContent = `${Math.round(deg(th) % 360)}°`;
  };
  const host = $<HTMLElement>(".sim-params");
  for (const x of M.params) {
    const lab = document.createElement("label");
    lab.innerHTML = `<span>${x.label}</span><input type="range" min="${x.min}" max="${x.max}" step="${x.step}" value="${x.value}" data-p="${x.k}"><output>${x.value} ${x.unit}</output>`;
    const inp = lab.querySelector("input")!, out = lab.querySelector("output")!;
    inp.addEventListener("input", () => {
      p[x.k] = Number(inp.value);
      out.textContent = `${inp.value} ${x.unit}`;
      recompute();
      draw();
    });
    host.appendChild(lab);
  }
  if (M.law) {
    const lab = document.createElement("label");
    lab.innerHTML = `<span>運動曲線</span><select data-p="law"><option value="cycloid">サイクロイド</option><option value="harmonic">単弦 (ハーモニック)</option><option value="poly345">3-4-5 多項式</option></select><span></span>`;
    const sel = lab.querySelector("select")!;
    sel.addEventListener("change", () => {
      law = sel.value as CamLaw;
      recompute();
      draw();
    });
    host.appendChild(lab);
  }
  $<HTMLButtonElement>('[data-k="sim-play"]').addEventListener("click", (e) => {
    playing = !playing;
    (e.target as HTMLButtonElement).textContent = playing ? "一時停止" : "再生";
  });
  ang.addEventListener("input", () => {
    playing = false;
    $<HTMLButtonElement>('[data-k="sim-play"]').textContent = "再生";
    th = (Number(ang.value) * Math.PI) / 180;
    draw();
  });
  $<HTMLButtonElement>('[data-k="sim-csv"]').addEventListener("click", () => {
    const cols = [{ name: res.xLabel, data: res.x }, ...res.plots.flatMap((g) => g.series.map((s) => ({ name: `${g.title}${g.series.length > 1 ? `_${s.name}` : ""}_${g.unit}`, data: s.data })))];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + toCsv(cols)], { type: "text/csv" }));
    a.download = `機構シミュレータ_${meta.title}.csv`;
    a.click();
  });
  const loop = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (playing) {
      // animate slowly (one revolution in ~4 s) regardless of the rpm used for the graphs
      th = (th + dt * ((2 * Math.PI) / 4)) % (2 * Math.PI);
      draw();
    }
    raf = requestAnimationFrame(loop);
  };
  recompute();
  draw();
  raf = requestAnimationFrame(loop);
  return () => cancelAnimationFrame(raf);
}

/** Link HTML for chapters. */
export function simLink(model: keyof typeof SIM_MODELS, text?: string): string {
  return `<p class="tb-simlink"><a href="#/sim/${model}" data-sim-link="${model}">▶ 機構シミュレータで「${SIM_MODELS[model].title}」を動かす</a>${text ? ` — ${text}` : ""}</p>`;
}
