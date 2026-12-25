// 段階 7 板金の自動処理 dialogs: 曲げ順の検証 (press brake simulation per step, suggested
// order) and 板取り (nesting of flat patterns on sheet stock, nested DXF).

import type { App } from "../app";
import { jobs } from "../core/jobs";
import { formatNumber } from "../core/expr";
import { download, h, modal, toast } from "../ui/dom";
import { defaultTooling, stepSvg, suggestOrder, verifyOrder, allBends, type Tooling } from "./bendSeq";
import { standardV } from "./bendTables";
import { sheetFlat } from "./flat";
import { flatContour, polyArea, type ContourOptions } from "./flatDxf";
import { nest, type NestResult } from "./nest";
import { nestDxf, seqPartFromFlat } from "./seqPart";
import { sheetStyle, type FlatPattern, type SheetStyle } from "./sheet";

function current(app: App): { fp: FlatPattern; s: SheetStyle } | null {
  const doc = app.store.doc, res = app.resolved;
  try {
    const fp = res ? sheetFlat(doc, res) : null;
    if (!fp || !res) {
      toast("板金の面がありません — 「板金」タブの「面」で作成してください", "warn");
      return null;
    }
    return { fp, s: sheetStyle(doc, res.values) };
  } catch (e) {
    toast(`展開できません: ${(e as Error).message}`, "error");
    return null;
  }
}

const num = (el: HTMLInputElement) => Number(el.value);
const field = (label: string, input: HTMLElement, unit = "") => h("label", { class: "field" }, h("span", { class: "field-label" }, label), h("span", { class: "field-ctl" }, input, unit ? h("span", { class: "muted" }, ` ${unit}`) : null));
const input = (k: string, value: string | number, w = 80) => h("input", { class: "field-input", "data-k": k, value: String(value), style: `width:${w}px` }) as HTMLInputElement;

/** 曲げ順の検証. */
export function openBendSequence(app: App) {
  const cur = current(app);
  if (!cur) return;
  const { fp, s } = cur;
  const part = seqPartFromFlat(fp, s);
  const bends = allBends(part);
  if (!bends.length) return toast("曲げがありません — フランジを追加してください", "warn");
  const t0 = defaultTooling(s.thickness, standardV(s.thickness));
  const iV = input("bs-v", t0.v), iH = input("bs-ph", t0.punchHeight), iW = input("bs-pw", t0.punchWidth);
  const iOrder = input("bs-order", bends.map((b) => b.id).join(", "), 260);
  const out = h("div", { "data-k": "bs-result" });
  const tooling = (): Tooling => ({ ...t0, v: num(iV), dieWidth: Math.max(30, num(iV) * 2.5), punchHeight: num(iH), punchWidth: num(iW) });
  const verify = () => {
    const tool = tooling();
    if (![tool.v, tool.punchHeight, tool.punchWidth].every((x) => x > 0)) return toast("金型の寸法は正の値にしてください", "warn");
    const order = iOrder.value.split(/[\s,、]+/).filter(Boolean);
    const known = new Set(bends.map((b) => b.id));
    if (order.length !== bends.length || new Set(order).size !== order.length || order.some((o) => !known.has(o))) return toast(`曲げ順は ${bends.map((b) => b.id).join(", ")} をすべて 1 回ずつ並べてください`, "warn");
    const r = verifyOrder(part, order, tool);
    out.innerHTML = "";
    out.dataset.ok = String(r.ok);
    out.appendChild(h("p", { "data-k": "bs-verdict", style: `font-weight:600;color:${r.ok ? "#2e7d32" : "#c62828"}` }, r.ok ? "✓ この順序で曲げられます" : "✗ この順序では曲げられません"));
    const done = new Set<string>();
    const row = h("div", { style: "display:flex;gap:8px;overflow-x:auto" });
    r.steps.forEach((st, k) => {
      row.appendChild(h("div", { class: "bs-step", "data-ok": String(st.ok), style: "flex:none;width:230px" }, h("div", { html: stepSvg(part, st.bend, done, tool) }), h("div", { style: "font-size:12px" }, `${k + 1}. ${st.message}`)));
      done.add(st.bend);
    });
    out.appendChild(row);
  };
  const suggest = () => {
    const o = suggestOrder(part, tooling());
    if (!o) {
      out.innerHTML = "";
      out.dataset.ok = "false";
      out.appendChild(h("p", { "data-k": "bs-verdict", style: "color:#c62828;font-weight:600" }, "✗ 実行できる曲げ順が見つかりません — グースネック (逃げ付き) パンチ、細いパンチ、V 幅の変更、または形状の変更を検討してください。"));
      return;
    }
    iOrder.value = o.join(", ");
    verify();
  };
  const legend = h("p", { class: "muted" }, `曲げ: ${bends.map((b) => `${b.id} = ${b.label}`).join("、")}。断面ごとに、曲げ済みのフランジがパンチ・ラム・ダイに当たらないか、フランジがダイの肩 (0.7 × V) に掛かるかを調べます。下向きの曲げは裏返して曲げます。`);
  modal({
    title: "曲げ順の検証",
    icon: "unfold",
    width: 760,
    body: h(
      "div",
      { class: "settings" },
      h("div", { style: "display:flex;gap:12px;flex-wrap:wrap" }, field("ダイ V 幅", iV, "mm"), field("パンチ高さ", iH, "mm"), field("パンチ幅", iW, "mm")),
      field("曲げ順", iOrder),
      legend,
      h("div", { style: "display:flex;gap:6px;margin:6px 0" }, h("button", { class: "btn", "data-k": "bs-verify", onClick: verify }, "検証"), h("button", { class: "btn", "data-k": "bs-suggest", onClick: suggest }, "順序を提案")),
      out,
    ),
    buttons: [{ label: "閉じる" }],
  });
  verify();
}

// ------------------------------------------------------------- nesting ---

interface NestEntry {
  id: string;
  name: string;
  fp: FlatPattern;
  s: SheetStyle;
  qty: number;
}

/** Parts added during this session (a part's flat pattern is a snapshot). */
const entries: NestEntry[] = [];

export function openNesting(app: App) {
  const cur = current(app);
  if (!cur) return;
  const name = app.store.doc.name || "パーツ";
  const id = `${name}#${entries.length}`;
  if (!entries.some((e) => e.name === name)) entries.push({ id, name, fp: cur.fp, s: cur.s, qty: 10 });
  else Object.assign(entries.find((e) => e.name === name)!, { fp: cur.fp, s: cur.s });
  const iW = input("nest-w", 1219), iH = input("nest-h", 2438), iGap = input("nest-gap", 5, 60), iM = input("nest-margin", 10, 60);
  const rot = h("select", { class: "field-input", "data-k": "nest-rot" }, h("option", { value: "0,90,180,270" }, "0 / 90 / 180 / 270°"), h("option", { value: "0,180" }, "0 / 180°"), h("option", { value: "0" }, "回転なし")) as HTMLSelectElement;
  const corner = h("select", { class: "field-input", "data-k": "nest-corner" }, h("option", { value: "open" }, "そのまま"), h("option", { value: "round" }, "丸穴"), h("option", { value: "square" }, "角穴")) as HTMLSelectElement;
  const list = h("table", { class: "lib-spec", "data-k": "nest-parts" });
  const renderList = () => {
    list.innerHTML = "";
    list.appendChild(h("tr", {}, h("th", {}, "パーツ"), h("th", {}, "展開寸法"), h("th", {}, "数量"), h("th", {})));
    entries.forEach((e, k) => {
      const q = input(`nest-qty-${k}`, e.qty, 60);
      q.oninput = () => (e.qty = Math.max(0, Math.round(num(q)) || 0));
      const [x0, y0, x1, y1] = e.fp.bounds;
      list.appendChild(h("tr", {}, h("td", {}, e.name), h("td", {}, `${formatNumber(x1 - x0, 1)} × ${formatNumber(y1 - y0, 1)} mm`), h("td", {}, q), h("td", {}, h("button", { class: "btn", onClick: () => (entries.splice(k, 1), renderList()) }, "削除"))));
    });
  };
  renderList();
  const view = h("div", { "data-k": "nest-view", style: "overflow:auto;max-height:360px;border:1px solid var(--line, #ccc);background:#fafafa" });
  const info = h("div", { "data-k": "nest-result" });
  let last: { r: NestResult; sheet: { w: number; h: number }; opt: ContourOptions } | null = null;
  const run = async () => {
    const sheet = { w: num(iW), h: num(iH) };
    const spacing = num(iGap), margin = num(iM);
    if (!(sheet.w > 0 && sheet.h > 0 && spacing >= 0 && margin >= 0)) return toast("板の寸法・間隔は正の値にしてください", "warn");
    const opt: ContourOptions = { corner: corner.value as ContourOptions["corner"] };
    const parts = entries.filter((e) => e.qty > 0).map((e) => {
      const ct = flatContour(e.fp, e.s, opt);
      const outline = ct.outer.reduce((a, b) => (Math.abs(polyArea(b)) > Math.abs(polyArea(a)) ? b : a));
      return { id: e.id, name: e.name, outline, area: ct.area, qty: e.qty };
    });
    if (!parts.length) return toast("数量を 1 以上にしてください", "warn");
    info.textContent = "配置中…";
    const r = await jobs.run({
      title: "板取り",
      pool: "compute",
      priority: "interactive",
      run: (ctx) => nest(parts, { sheet, spacing, margin, rotations: rot.value.split(",").map(Number) }, async (f) => {
        ctx.progress(f, "部品を配置中");
        if (ctx.signal.aborted) throw new Error("取り消しました");
        await new Promise((res) => setTimeout(res, 0));
      }),
    });
    last = { r, sheet, opt };
    const placed = r.placements.length;
    info.innerHTML = "";
    Object.assign(info.dataset, { placed: String(placed), unplaced: String(r.unplaced.length), sheets: String(r.sheets), util: r.total.toFixed(4) });
    info.appendChild(
      h(
        "table",
        { class: "lib-spec" },
        h("tr", {}, h("th", {}, "配置"), h("td", {}, `${placed} 個 / 板 ${r.sheets} 枚${r.unplaced.length ? ` (配置できない部品 ${r.unplaced.length} 個)` : ""}`)),
        h("tr", {}, h("th", {}, "歩留まり"), h("td", {}, r.utilisation.map((u, k) => `${k + 1} 枚目 ${formatNumber(u * 100, 1)} % (使用範囲 ${formatNumber(r.usedUtilisation[k] * 100, 1)} %)`).join("、") || "—")),
        h("tr", {}, h("th", {}, "全体"), h("td", {}, `${formatNumber(r.total * 100, 1)} %`)),
      ),
    );
    view.innerHTML = nestSvg(r, sheet);
  };
  modal({
    title: "板取り",
    icon: "unfold",
    width: 820,
    body: h(
      "div",
      { class: "settings" },
      list,
      h("p", { class: "muted" }, "ほかのパーツを加えるには、そのパーツを開いてもう一度「板取り」を開きます (この作業中は一覧が残ります)。"),
      h("div", { style: "display:flex;gap:12px;flex-wrap:wrap" }, field("板 幅", iW, "mm"), field("板 長さ", iH, "mm"), field("部品間隔", iGap, "mm"), field("板端の余白", iM, "mm"), field("回転", rot), field("角の処理", corner)),
      h("div", { style: "margin:6px 0" }, h("button", { class: "btn", "data-k": "nest-run", onClick: () => void run().catch((e) => toast(`板取りできません: ${(e as Error).message}`, "error")) }, "配置")),
      info,
      view,
    ),
    buttons: [
      {
        label: "DXF 書き出し",
        primary: true,
        onClick: () => {
          if (!last) return (toast("先に「配置」を実行してください", "warn"), false);
          const m = new Map(entries.map((e) => [e.id, { fp: e.fp, s: e.s, name: e.name }]));
          download(`${name}_板取り.dxf`, nestDxf(last.r, last.sheet, m, last.opt), "application/dxf");
          return false;
        },
      },
      { label: "閉じる" },
    ],
  });
}

function nestSvg(r: NestResult, sheet: { w: number; h: number }): string {
  const gap = 40;
  const W = r.sheets * (sheet.w + gap) - gap, H = sheet.h;
  const scale = Math.min(1, 760 / Math.max(1, W));
  const parts = r.placements
    .map((p) => {
      const x0 = p.sheet * (sheet.w + gap);
      return `<polygon class="nest-part" points="${p.poly.map(([x, y]) => `${(x + x0).toFixed(1)},${(H - y).toFixed(1)}`).join(" ")}" fill="#cfe0f7" stroke="#1b5fb4" stroke-width="${1 / scale}"/>`;
    })
    .join("");
  const sheets = Array.from({ length: r.sheets }, (_, k) => `<rect x="${k * (sheet.w + gap)}" y="0" width="${sheet.w}" height="${sheet.h}" fill="#fff" stroke="#666" stroke-width="${1.5 / scale}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -5 ${W + 10} ${H + 10}" width="${(W + 10) * scale}" height="${(H + 10) * scale}">${sheets}${parts}</svg>`;
}
