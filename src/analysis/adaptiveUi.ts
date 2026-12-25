// Adaptive mesh analysis of plates (adaptive.ts) from the stress panel:
// settings dialog -> analysis job -> convergence plot + stress map of the final mesh.

import { formatNumber } from "../core/expr";
import { jobs, workerTask } from "../core/jobs";
import { h, toast } from "../ui/dom";
import { dialog, numberField } from "../ui/kit";
import type { AdaptiveResult, AdaptiveStep } from "./adaptive";
import type { FeaRequest } from "./worker";

export type AdaptiveOut = AdaptiveResult & { axes: [number, number, number]; ignoredForce: number };

const AX = "XYZ";

/** Convergence plot: estimated error (%) and max principal stress against the element count (log). */
export function convergenceSvg(steps: AdaptiveStep[]): string {
  const W = 420, H = 200, L = 46, R = 50, T = 18, B = 30;
  const xs = steps.map((s) => Math.log10(s.elements));
  const x0 = Math.min(...xs), x1 = Math.max(...xs, x0 + 0.3);
  const px = (v: number) => L + ((Math.log10(v) - x0) / (x1 - x0)) * (W - L - R);
  const eMax = Math.max(...steps.map((s) => s.errorPct), 1e-9);
  const sv = steps.map((s) => s.maxS1);
  const sLo = Math.min(...sv) * 0.95, sHi = Math.max(...sv) * 1.02 || 1;
  const pe = (v: number) => H - B - (v / eMax) * (H - T - B);
  const ps = (v: number) => H - B - ((v - sLo) / (sHi - sLo || 1)) * (H - T - B);
  const line = (f: (s: AdaptiveStep) => number) => steps.map((s, i) => `${i ? "L" : "M"}${px(s.elements).toFixed(1)},${f(s).toFixed(1)}`).join("");
  const dots = (f: (s: AdaptiveStep) => number, cls: string) => steps.map((s) => `<circle cx="${px(s.elements).toFixed(1)}" cy="${f(s).toFixed(1)}" r="2.5" class="${cls}" fill="${cls === "pe" ? "#e0603a" : "#3a8ee0"}"/>`).join("");
  return `<div class="motion-chart"><svg viewBox="0 0 ${W} ${H}" width="100%" class="adapt-plot" role="img" aria-label="収束グラフ">
<rect x="0" y="0" width="${W}" height="${H}" class="mc-bg"/>
<line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" stroke="currentColor" stroke-opacity=".4"/>
<text x="${L}" y="12" class="mc-t" style="fill:#e0603a">推定誤差 % (最大 ${formatNumber(eMax, 2)})</text>
<text x="${W - R}" y="12" class="mc-t" text-anchor="end" style="fill:#3a8ee0">最大主応力 MPa</text>
<text x="${L - 4}" y="${H - B + 4}" class="mc-t" text-anchor="end">0</text>
<text x="${W - R + 4}" y="${ps(sHi) + 4}" class="mc-t">${formatNumber(sHi, 1)}</text>
<text x="${W - R + 4}" y="${ps(sLo) + 4}" class="mc-t">${formatNumber(sLo, 1)}</text>
<text x="${(L + W - R) / 2}" y="${H - 8}" class="mc-t" text-anchor="middle">要素数 (対数) ${steps[0].elements} → ${steps[steps.length - 1].elements}</text>
<path d="${line((s) => pe(s.errorPct))}" fill="none" stroke="#e0603a" stroke-width="1.5" data-series="error"/>${dots((s) => pe(s.errorPct), "pe")}
<path d="${line((s) => ps(s.maxS1))}" fill="none" stroke="#3a8ee0" stroke-width="1.5" data-series="stress"/>${dots((s) => ps(s.maxS1), "ps")}
</svg></div>`;
}

const ramp = (t: number) => {
  const c = [[48, 64, 200], [40, 180, 220], [60, 200, 80], [240, 220, 40], [230, 50, 40]];
  const x = Math.max(0, Math.min(1, t)) * 4, i = Math.min(3, Math.floor(x)), f = x - i;
  return `rgb(${c[i].map((v, k) => Math.round(v + (c[i + 1][k] - v) * f)).join(",")})`;
};

/** Final mesh coloured by the von Mises stress (triangle mean), with the element edges. */
export function stressMapSvg(r: AdaptiveResult): string {
  const { xy, tris, vm } = r;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < xy.length; i += 2) (x0 = Math.min(x0, xy[i])), (x1 = Math.max(x1, xy[i])), (y0 = Math.min(y0, xy[i + 1])), (y1 = Math.max(y1, xy[i + 1]));
  const W = 420, s = (W - 10) / Math.max(x1 - x0, 1e-9), H = Math.min(320, (y1 - y0) * s + 10);
  const sc = Math.min(s, (H - 10) / Math.max(y1 - y0, 1e-9));
  const X = (x: number) => (5 + (x - x0) * sc).toFixed(1), Y = (y: number) => (H - 5 - (y - y0) * sc).toFixed(1);
  let max = 0;
  for (const v of vm) max = Math.max(max, v);
  const parts: string[] = [];
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
    const v = (vm[a] + vm[b] + vm[c]) / 3;
    parts.push(`<path d="M${X(xy[a * 2])},${Y(xy[a * 2 + 1])}L${X(xy[b * 2])},${Y(xy[b * 2 + 1])}L${X(xy[c * 2])},${Y(xy[c * 2 + 1])}Z" fill="${ramp(v / (max || 1))}"/>`);
  }
  return `<svg viewBox="0 0 ${W} ${H.toFixed(0)}" width="100%" class="adapt-map" role="img" aria-label="ミーゼス応力分布"><g stroke="#0006" stroke-width=".3">${parts.join("")}</g><circle cx="${X(r.peak[0])}" cy="${Y(r.peak[1])}" r="4" fill="none" stroke="#fff" stroke-width="1.5"/></svg>`;
}

/** Settings, then run (req: the panel's static / thermal-stress request). */
export function openAdaptive(makeReq: () => FeaRequest) {
  let target = 1, iters = 10, maxEl = 30000;
  const body = h("div", { class: "adapt-dlg" });
  body.append(
    h("p", { class: "muted" }, "板状の部品 (一定の厚さ) を平面応力の 2 次三角形要素で解析し、誤差の大きい要素を自動で細分化して収束するまで再解析します。固定・荷重は側面に設定してください。熱応力解析では先に定常熱伝導を解きます。"),
    numberField({ label: "目標誤差", unit: "%", value: target, min: 0.01, max: 50, onChange: (v) => (target = v) }).el,
    numberField({ label: "最大反復回数", value: iters, min: 1, max: 30, integer: true, onChange: (v) => (iters = v) }).el,
    numberField({ label: "最大要素数", value: maxEl, min: 100, max: 200000, integer: true, onChange: (v) => (maxEl = v) }).el,
  );
  const out = h("div", { class: "adapt-out", "data-k": "adaptive-out" });
  body.append(out);
  let running = false;
  dialog({
    title: "適応メッシュ解析",
    icon: "stress",
    body,
    width: 470,
    buttons: [
      {
        label: "実行",
        primary: true,
        onClick: async () => {
          if (running) return false;
          let req: FeaRequest;
          try {
            req = makeReq();
          } catch (e) {
            out.textContent = (e as Error).message;
            return false;
          }
          req.kind = "adaptive";
          req.adaptive = { targetError: target, maxIterations: iters, maxElements: maxEl };
          running = true;
          out.textContent = "メッシュ作成・計算中…";
          const steps: AdaptiveStep[] = [];
          try {
            const r = await runAdaptive(req, (s) => {
              steps.push(s);
              out.innerHTML = convergenceSvg(steps);
              out.append(h("div", { class: "muted" }, `反復 ${steps.length}: ${s.elements} 要素、推定誤差 ${formatNumber(s.errorPct, 2)} %`));
            });
            show(out, r);
          } catch (e) {
            out.textContent = `解析できませんでした: ${(e as Error).message}`;
          } finally {
            running = false;
          }
          return false;
        },
      },
      { label: "閉じる" },
    ],
  });
}

function show(out: HTMLElement, r: AdaptiveOut) {
  const last = r.steps[r.steps.length - 1];
  const [u, v] = r.axes;
  out.innerHTML = convergenceSvg(r.steps) + stressMapSvg(r);
  const rows: [string, string][] = [
    ["結果", r.converged ? `収束 (推定誤差 ${formatNumber(last.errorPct, 2)} %)` : `未収束 (推定誤差 ${formatNumber(last.errorPct, 2)} %、上限で終了)`],
    ["反復", `${r.steps.length} 回 (${r.steps[0].elements} → ${last.elements} 要素)`],
    ["最大ミーゼス応力", `${formatNumber(r.maxVm, 2)} MPa`],
    ["最大主応力", `${formatNumber(r.maxS1, 2)} MPa (${AX[u]} ${formatNumber(r.peak[0], 2)}, ${AX[v]} ${formatNumber(r.peak[1], 2)})`],
    ["最大変位", `${formatNumber(last.maxDisp, 4)} mm`],
    ["板厚", `${formatNumber(r.thickness, 2)} mm (平面応力)`],
  ];
  if (r.T) {
    let lo = Infinity, hi = -Infinity;
    for (const t of r.T) (lo = Math.min(lo, t)), (hi = Math.max(hi, t));
    rows.push(["温度", `${formatNumber(lo, 1)} 〜 ${formatNumber(hi, 1)} °C`]);
  }
  const tbl = h("table", { class: "adapt-table", "data-converged": String(r.converged) });
  for (const [k, val] of rows) tbl.append(h("tr", {}, h("th", {}, k), h("td", {}, val)));
  out.append(tbl);
  if (r.ignoredForce > 1e-9) toast(`板の面外方向の荷重 ${formatNumber(r.ignoredForce, 1)} N は平面応力解析では無視しました`, "warn");
}

/** The adaptive analysis as a job of the `analysis` pool (steps reported while it runs). */
export function runAdaptive(req: FeaRequest, onStep: (s: AdaptiveStep) => void): Promise<AdaptiveOut> {
  return jobs.submit<AdaptiveOut>({
    title: "適応メッシュ解析",
    pool: "analysis",
    priority: "background",
    memoryMB: Math.round(40 + ((req.adaptive?.maxElements ?? 30000) * 6) / 1024),
    run: (ctx) =>
      workerTask<AdaptiveOut>(
        ctx,
        () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
        (w) => w.postMessage(req),
        (data) => {
          const d = data as { step?: AdaptiveStep; result?: AdaptiveOut; error?: string };
          if (d.step) {
            onStep(d.step);
            ctx.progress(undefined, `反復 ${d.step.elements} 要素・誤差 ${formatNumber(d.step.errorPct, 2)} %`);
            return undefined;
          }
          return d.result ? { done: d.result } : { error: d.error ?? "解析エラー" };
        },
      ),
  }).promise;
}
