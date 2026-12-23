// Result graphs (機構シミュレーション): an SVG line chart with axes, ticks,
// units and several series, plus CSV of the same data. DOM-free string
// output so it can be used in the app, the textbook and the tests.

export interface Series {
  name: string;
  data: number[];
  color?: string;
}

const PALETTE = ["#1f6feb", "#d1495b", "#2a9d8f", "#e9a23b", "#6f42c1"];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** "Nice" tick step for a span. */
export function niceStep(span: number, n = 4): number {
  const raw = Math.abs(span) / n || 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
}

const fmt = (v: number) => (Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-2 && v !== 0) ? v.toExponential(1) : String(Math.round(v * 1000) / 1000));

export function plotSvg(title: string, x: number[], series: Series[], opts: { xLabel?: string; yLabel?: string; width?: number; height?: number } = {}): string {
  const W = opts.width ?? 300, H = opts.height ?? 150, L = 44, R = 8, T = 18, B = 26;
  const ys = series.flatMap((s) => s.data.filter((v) => isFinite(v)));
  let lo = Math.min(...ys, 0), hi = Math.max(...ys, 0);
  if (!(hi > lo)) hi = lo + 1;
  const x0 = x[0] ?? 0, x1 = x[x.length - 1] ?? 1;
  const px = (v: number) => L + ((v - x0) / (x1 - x0 || 1)) * (W - L - R);
  const py = (v: number) => H - B - ((v - lo) / (hi - lo)) * (H - T - B);
  let g = "";
  const ys0 = niceStep(hi - lo);
  for (let v = Math.ceil(lo / ys0) * ys0; v <= hi + 1e-9; v += ys0)
    g += `<line class="pl-grid" x1="${L}" x2="${W - R}" y1="${py(v).toFixed(1)}" y2="${py(v).toFixed(1)}"/><text class="pl-tick" x="${L - 3}" y="${(py(v) + 3).toFixed(1)}" text-anchor="end">${fmt(v)}</text>`;
  const xs0 = niceStep(x1 - x0);
  for (let v = Math.ceil(x0 / xs0) * xs0; v <= x1 + 1e-9; v += xs0) g += `<text class="pl-tick" x="${px(v).toFixed(1)}" y="${H - B + 11}" text-anchor="middle">${fmt(v)}</text>`;
  const paths = series
    .map((s, k) => {
      const d = s.data.map((v, i) => (isFinite(v) ? `${i && isFinite(s.data[i - 1]) ? "L" : "M"}${px(x[i]).toFixed(1)},${py(v).toFixed(1)}` : "")).join("");
      return `<path class="pl-line" d="${d}" style="stroke:${s.color ?? PALETTE[k % PALETTE.length]}"/>`;
    })
    .join("");
  const legend = series.length > 1 ? series.map((s, k) => `<tspan style="fill:${s.color ?? PALETTE[k % PALETTE.length]}">■ ${esc(s.name)} </tspan>`).join("") : "";
  return (
    `<svg class="mech-plot" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(title)}">` +
    `<rect class="pl-bg" x="0" y="0" width="${W}" height="${H}"/><text class="pl-title" x="4" y="12">${esc(title)}${opts.yLabel ? ` [${esc(opts.yLabel)}]` : ""} ${legend}</text>` +
    g +
    `<line class="pl-axis" x1="${L}" x2="${L}" y1="${T}" y2="${H - B}"/><line class="pl-axis" x1="${L}" x2="${W - R}" y1="${py(0).toFixed(1)}" y2="${py(0).toFixed(1)}"/>` +
    paths +
    (opts.xLabel ? `<text class="pl-tick" x="${W - R}" y="${H - 3}" text-anchor="end">${esc(opts.xLabel)}</text>` : "") +
    `</svg>`
  );
}

export const PLOT_CSS = `.mech-plot{display:block;margin:4px 0}.mech-plot .pl-bg{fill:var(--panel,#fff);stroke:var(--border,#d0d7de)}.mech-plot .pl-grid{stroke:var(--border,#d0d7de);stroke-width:.5;stroke-dasharray:2 2}.mech-plot .pl-axis{stroke:var(--muted,#8b949e);stroke-width:.8}.mech-plot .pl-line{fill:none;stroke-width:1.6}.mech-plot .pl-tick{font-size:8px;fill:var(--muted,#57606a)}.mech-plot .pl-title{font-size:9px;font-weight:600;fill:var(--text,#24292f)}`;
