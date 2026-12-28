// 寸法の最適化 dialog: design variables (parameters with bounds), objective and constraints.
import type { App } from "../app";
import { formatNumber } from "../core/expr";
import { isCancel } from "../core/jobs";
import { evaluateParams } from "../core/params";
import { h, iconEl, modal, toast } from "../ui/dom";
import type { OptResult } from "./optimize";
import { feaFields } from "./optimizeFeaUi";
import { applyOptResult, OPT_VARIABLES, runOptimization, type OptSpec } from "./service";

let lastSpec: Partial<OptSpec> = {};

export function openOptimizer(app: App) {
  if (app.env !== "part") return void toast("寸法の最適化はパーツ環境で使用します", "info");
  const doc = app.store.doc;
  const values = evaluateParams(structuredClone(doc.params));
  const rows = doc.params.filter((p) => p.unit !== "ul" || p.kind === "user");
  const chosen = new Map<string, { lo: HTMLInputElement; hi: HTMLInputElement; on: HTMLInputElement }>();
  const vt = h("table", { class: "fam-table opt-vars" });
  vt.appendChild(h("tr", {}, h("th", {}, "変数"), h("th", {}, "パラメータ"), h("th", {}, "現在値"), h("th", {}, "下限"), h("th", {}, "上限")));
  for (const p of rows) {
    const v = values.get(p.name) ?? 0;
    const prev = lastSpec.vars?.find((x) => x.name === p.name);
    const on = h("input", { type: "checkbox", checked: !!prev, "data-var": p.name }) as HTMLInputElement;
    const lo = h("input", { class: "field-input", value: String(prev?.lo ?? formatNumber(v * 0.5)), "data-lo": p.name }) as HTMLInputElement;
    const hi = h("input", { class: "field-input", value: String(prev?.hi ?? formatNumber(v * 1.5 || 1)), "data-hi": p.name }) as HTMLInputElement;
    chosen.set(p.name, { lo, hi, on });
    vt.appendChild(h("tr", {}, h("td", {}, on), h("td", {}, p.name), h("td", {}, formatNumber(v)), h("td", {}, lo), h("td", {}, hi)));
  }
  const objSel = h("select", { class: "field-input opt-objsel" }) as HTMLSelectElement;
  for (const [v, l] of [["mass", "質量 (g)"], ["volume", "体積 (mm³)"], ["area", "表面積 (mm²)"], ["bx", "外形 X (mm)"], ["by", "外形 Y (mm)"], ["bz", "外形 Z (mm)"], ["compliance", "コンプライアンス (N·mm, 解析)"], ["stress", "最大ミーゼス応力 (MPa, 解析)"], ["disp", "最大変位 (mm, 解析)"], ["custom", "式を入力"]]) objSel.appendChild(h("option", { value: v }, l));
  const objExpr = h("input", { class: "field-input opt-obj", placeholder: "例: mass + 0.1 * bx" }) as HTMLInputElement;
  const sense = h("select", { class: "field-input opt-sense" }, h("option", { value: "min" }, "最小化"), h("option", { value: "max" }, "最大化")) as HTMLSelectElement;
  const initObj = lastSpec.objective ?? "mass";
  if (OPT_VARIABLES.includes(initObj)) objSel.value = initObj;
  else (objSel.value = "custom"), (objExpr.value = initObj);
  sense.value = lastSpec.maximize ? "max" : "min";
  const cons = h("textarea", { class: "field-input opt-cons", rows: 3, placeholder: "例: mass <= 500\nW * T^3 >= 64000" }) as HTMLTextAreaElement;
  cons.value = (lastSpec.constraints ?? []).join("\n");
  const fea = feaFields(lastSpec.fea);
  const maxEval = h("input", { class: "field-input opt-max", type: "number", value: String(lastSpec.maxEval ?? 300) }) as HTMLInputElement;
  const bar = h("progress", { class: "opt-progress", max: 1, value: 0 }) as HTMLProgressElement;
  const out = h("div", { class: "opt-out muted" }, "");
  let result: OptResult | null = null;
  let ctrl: AbortController | null = null;
  const show = (r: OptResult | null, evals: number, done = false) => {
    if (!r) return;
    out.textContent = `${done ? "結果" : "途中"} (評価 ${evals} 回${r.feasible ? "" : "、制約を満たしていません"}): 目的 = ${formatNumber(r.f, 4)} / ` + Object.entries(r.x).map(([k, v]) => `${k} = ${formatNumber(v, 4)}`).join(", ");
  };
  const spec = (): OptSpec => {
    const vars = [...chosen].filter(([, c]) => c.on.checked).map(([name, c]) => ({ name, lo: Number(c.lo.value), hi: Number(c.hi.value) }));
    if (!vars.length) throw new Error("設計変数を 1 つ以上選んでください");
    return { vars, objective: objSel.value === "custom" ? objExpr.value.trim() || "mass" : objSel.value, maximize: sense.value === "max", constraints: cons.value.split(/\r?\n/).filter((s) => s.trim()), maxEval: Math.max(10, Number(maxEval.value) || 300), fea: fea.spec() };
  };
  const run = async () => {
    let s: OptSpec;
    try {
      s = spec();
    } catch (e) {
      return void toast((e as Error).message, "warn");
    }
    lastSpec = s;
    ctrl?.abort();
    ctrl = new AbortController();
    result = null;
    out.textContent = "計算中…";
    try {
      result = await runOptimization(app, s, (n, best) => ((bar.value = Math.min(1, n / (s.maxEval ?? 300))), show(best, n)), ctrl.signal);
      bar.value = 1;
      show(result, result.evals, true);
      out.dataset.done = "1";
    } catch (e) {
      out.textContent = isCancel(e) ? "取り消しました" : `最適化できませんでした: ${(e as Error).message}`;
    }
  };
  const m = modal({
    title: "寸法の最適化",
    icon: "params",
    width: 720,
    resizable: true,
    body: h(
      "div",
      { class: "opt-dlg" },
      h("p", { class: "muted" }, "パラメータを設計変数にし、目的 (質量・体積・外形寸法・応力解析の結果・任意の式) を最小化 / 最大化します。制約は「式 <= 値」「式 >= 値」で 1 行に 1 つ書きます。計算は Nelder-Mead と拡張ラグランジュ法 (NLopt の MIT ライセンスの手法と同じ方式) で行い、試すたびにモデルを再計算します。"),
      h("div", { class: "fam-wrap" }, vt),
      h("label", { class: "field" }, h("span", { class: "field-label" }, "目的"), h("span", { class: "field-ctl" }, sense, objSel, objExpr)),
      h("label", { class: "field" }, h("span", { class: "field-label" }, "制約"), h("span", { class: "field-ctl" }, cons)),
      fea.el,
      h("label", { class: "field" }, h("span", { class: "field-label" }, "評価回数の上限"), h("span", { class: "field-ctl" }, maxEval)),
      h(
        "div",
        { class: "drive-btns" },
        h("button", { class: "btn primary opt-run", onClick: () => void run() }, iconEl("play"), "実行"),
        h("button", { class: "btn opt-stop", onClick: () => ctrl?.abort() }, iconEl("close"), "停止"),
        h("button", { class: "btn opt-apply", onClick: () => (result ? (applyOptResult(app, result.x), toast("最適化の結果をパラメータに適用しました", "ok")) : toast("先に実行してください", "warn")) }, iconEl("check"), "結果を適用"),
      ),
      bar,
      out,
    ),
    buttons: [{ label: "閉じる" }],
    onClose: () => ctrl?.abort(),
  });
  return m;
}
