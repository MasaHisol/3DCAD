// The comparison panel: versions, volumes, display switches, deviation legend / tolerance /
// probe, and the structure difference list (click: highlight and frame the component).
import type { App } from "../app";
import { floatPanel } from "../ui/bomPanel";
import { h } from "../ui/dom";
import type { CompareResult } from "./compute";
import { heatColor } from "./deviation";
import type { StructDiffRow, StructStatus } from "./structure";
import type { CompareView } from "./view";

const fmt = (v: number, d = 3) => (Math.abs(v) < 5e-13 ? "0" : v.toFixed(d));
const STATUS: Record<StructStatus, [string, string]> = {
  added: ["追加", "#2fbf4a"],
  removed: ["削除", "#e0362c"],
  moved: ["移動", "#3b82f6"],
  changed: ["形状変更", "#f59e0b"],
  "moved+changed": ["移動・形状変更", "#a855f7"],
  same: ["変更なし", "#9aa3ad"],
};

export interface PanelHooks {
  setMode(m: "diff" | "heatmap"): void;
  setBestFit(on: boolean): void;
  close(): void;
}

export function comparePanel(app: App, view: CompareView, hooks: PanelHooks) {
  const r: CompareResult = view.result;
  const body = h("div", { class: "cmp-body", style: "padding:8px 10px;overflow:auto;font-size:12px;display:flex;flex-direction:column;gap:8px" });
  const swatch = (c: string) => h("span", { style: `display:inline-block;width:10px;height:10px;border-radius:2px;background:${c};margin-right:4px` });
  const row = (...c: (Node | string)[]) => h("div", { style: "display:flex;align-items:center;gap:6px;flex-wrap:wrap" }, ...c);
  const check = (label: string, on: boolean, f: (v: boolean) => void) => {
    const i = h("input", { type: "checkbox" });
    i.checked = on;
    i.addEventListener("change", () => f(i.checked));
    return h("label", { style: "display:flex;gap:3px;align-items:center" }, i, label);
  };
  const modeBtn = (m: "diff" | "heatmap", label: string) => {
    const b = h("button", { class: `btn${view.mode === m ? " primary" : ""}`, "data-cmp-mode": m }, label);
    b.addEventListener("click", () => hooks.setMode(m));
    return b;
  };
  body.append(
    h("div", {}, h("b", {}, "A (基準): "), r.a.label, h("br"), h("b", {}, "B (比較): "), r.b.label),
    row(modeBtn("diff", "形状差"), modeBtn("heatmap", "ずれ量 (ヒートマップ)")),
    row(check("A を半透明で重ねる", view.showGhost, (v) => ((view.showGhost = v), view.apply())), check("変更なしの部分", view.showUnchanged, (v) => ((view.showUnchanged = v), view.apply())), check("ベストフィット位置合わせ", !!r.align, (v) => hooks.setBestFit(v))),
  );
  if (r.align) body.append(h("div", { class: "muted" }, `位置合わせ後の平均ずれ (RMS): ${fmt(r.align.rms)} mm`));
  if (view.mode === "diff") {
    body.append(
      h(
        "table",
        { class: "cmp-vol" },
        h("tr", {}, h("td", {}, swatch("#2fbf4a"), "追加 (B − A)"), h("td", { "data-v": "added" }, `${fmt(r.diff.addedVolume, 2)} mm³`)),
        h("tr", {}, h("td", {}, swatch("#e0362c"), "削除 (A − B)"), h("td", { "data-v": "removed" }, `${fmt(r.diff.removedVolume, 2)} mm³`)),
        h("tr", {}, h("td", {}, swatch("#b8bec6"), "体積 A → B"), h("td", {}, `${fmt(r.diff.volumeA, 1)} → ${fmt(r.diff.volumeB, 1)} mm³`)),
      ),
    );
    if (r.diff.skipped.length) body.append(h("div", { class: "muted" }, `閉じていないボディ ${r.diff.skipped.length} 個は体積の差から除外しました。`));
  } else {
    const range = view.range;
    const stops = [-1, -0.5, 0, 0.5, 1].map((t) => {
      const c = heatColor(t * range, range, -1);
      return `rgb(${c.map((x) => Math.round(x * 255)).join(",")})`;
    });
    const num = (v: number, f: (x: number) => void) => {
      const i = h("input", { type: "number", step: "0.01", min: "0", value: String(v), style: "width:70px" });
      i.addEventListener("change", () => f(Math.max(0, Number(i.value) || 0)));
      return i;
    };
    body.append(
      h("div", { class: "cmp-legend", style: `height:12px;border-radius:3px;background:linear-gradient(90deg,${stops.join(",")})` }),
      row(h("span", {}, `−${fmt(range)}`), h("span", { style: "flex:1;text-align:center" }, "0 (± 公差は灰色)"), h("span", {}, `+${fmt(range)} mm`)),
      row("範囲 ± ", num(view.heat.range, (v) => ((view.heat.range = v), hooks.setMode("heatmap"))), "mm (0 = 自動)  公差 ± ", num(view.heat.tol, (v) => ((view.heat.tol = v), hooks.setMode("heatmap"))), "mm"),
      h("div", { "data-v": "dev" }, `最大 +${fmt(r.dev.max)} / 最小 ${fmt(r.dev.min)} mm (RMS ${fmt(r.dev.rms)} mm)`),
      h("div", { class: "cmp-probe muted" }, "モデルをクリックすると、その点のずれ量を表示します (+: 肉が増えた / −: 減った)。"),
    );
  }
  if (r.structure) body.append(structureList(app, view, r.structure));
  const panel = floatPanel(app, "compare-panel", "3D の比較", "compare", body, { width: 360, onClose: () => hooks.close() });
  return panel;
}

function structureList(app: App, view: CompareView, rows: StructDiffRow[]): HTMLElement {
  const changed = rows.filter((x) => x.status !== "same");
  const list = h("div", { class: "cmp-structure" }, h("b", {}, `部品構成の差分 (${changed.length} 件 / ${rows.length} 部品)`));
  const r = view.result;
  for (const x of rows) {
    const [label, color] = STATUS[x.status];
    const it = x.b ?? x.a!;
    const detail = x.move ? ` ${fmt(x.move.distance, 2)} mm / ${fmt(x.move.angle, 1)}°` : "";
    const el = h("div", { class: "cmp-row", "data-status": x.status, style: "display:flex;gap:6px;padding:2px 4px;cursor:pointer;border-radius:3px" }, h("span", { style: `color:${color};min-width:84px` }, label), h("span", {}, it.name), h("span", { class: "muted" }, detail));
    el.addEventListener("click", () => {
      list.querySelectorAll(".cmp-row").forEach((e) => ((e as HTMLElement).style.background = ""));
      el.style.background = "var(--hover, rgba(127,127,127,.15))";
      const side = x.b ? "B" : "A";
      const index = side === "B" ? r.b.items.findIndex((c) => c.id === x.b!.id) : r.a.items.findIndex((c) => c.id === x.a!.id);
      view.highlight(side, index);
      const box = view.itemBox(side, index);
      if (box && !box.isEmpty()) app.vp.animateTo({ target: box.getCenter(box.min.clone()), quat: app.vp.view.quat.clone(), height: Math.max(20, box.getSize(box.min.clone()).length() * 1.4) });
    });
    list.append(el);
  }
  return list;
}
