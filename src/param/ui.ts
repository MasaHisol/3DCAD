// Stage 6 dialogs: 方程式 (equations) and 構成 (configurations / extended design table).
import type { App } from "../app";
import { formatNumber } from "../core/expr";
import { evaluateParams, PARAM_NAME_RE } from "../core/params";
import type { FamilyTable, Parameter } from "../core/types";
import { download, h, iconEl, modal, pickFile, toast } from "../ui/dom";
import { designTableCsv, ensureFamily, familyFromCsv, managedFeatures, applyConfig } from "./config";
import { dependentsOf, findCycles, formatEquations, parseEquations } from "./equations";
import { exportConfigs } from "./service";

// --------------------------------------------------------------- equations ---
export function openEquations(app: App) {
  const doc = app.store.doc;
  const ta = h("textarea", { class: "field-input eq-text", rows: 12, spellcheck: "false" }) as HTMLTextAreaElement;
  ta.value = formatEquations(doc.params);
  const table = h("table", { class: "fam-table eq-table" });
  const status = h("div", { class: "muted eq-status" });
  let draft: Parameter[] = [];
  const build = (): Parameter[] => {
    const eq = parseEquations(ta.value);
    return eq.map((e) => {
      const old = doc.params.find((p) => p.name === e.name);
      const unit: Parameter["unit"] = old?.unit ?? (/\b(deg|rad)\b/.test(e.expr) ? "deg" : "mm");
      return { ...(old ?? { kind: "user" as const }), name: e.name, expr: e.expr, unit, ...(e.comment !== undefined ? { comment: e.comment } : {}) };
    });
  };
  const preview = () => {
    draft = build();
    evaluateParams(draft);
    const cycles = findCycles(draft);
    const inCycle = new Set(cycles.flat());
    table.innerHTML = "";
    table.appendChild(h("tr", {}, h("th", {}, "名前"), h("th", {}, "式"), h("th", {}, "値"), h("th", {}, "影響先")));
    for (const p of draft)
      table.appendChild(
        h(
          "tr",
          { class: p.error || inCycle.has(p.name) ? "eq-bad" : "" },
          h("td", {}, p.name),
          h("td", {}, p.expr),
          h("td", { title: p.error ?? "" }, p.error ? `⚠ ${p.error}` : `${formatNumber(p.value ?? NaN)} ${p.unit === "ul" ? "" : p.unit}`),
          h("td", { class: "muted" }, dependentsOf(draft, p.name).join(", ")),
        ),
      );
    const bad = draft.filter((p) => !PARAM_NAME_RE.test(p.name)).map((p) => p.name);
    const removed = doc.params.filter((p) => p.kind === "model" && !draft.some((d) => d.name === p.name)).map((p) => p.name);
    status.textContent = cycles.length ? `循環参照: ${cycles.map((c) => c.join(" → ")).join(" / ")}` : removed.length ? `寸法のパラメータは削除できません: ${removed.join(", ")}` : bad.length ? `名前が不正です: ${bad.join(", ")}` : `${draft.length} 個の式`;
    return !cycles.length && !removed.length && !bad.length;
  };
  ta.addEventListener("input", () => void preview());
  preview();
  modal({
    title: "方程式",
    icon: "params",
    width: 760,
    resizable: true,
    body: h(
      "div",
      { class: "eq-dlg" },
      h("p", { class: "muted" }, "1 行に「名前 = 式」を書きます (# 以降はコメント)。関数 sqrt・sin・cos・min・max・if(条件, 真, 偽)・比較 (<, >=, ==) と単位 (mm・cm・in・deg・rad) が使えます。"),
      ta,
      status,
      h("div", { class: "fam-wrap" }, table),
    ),
    buttons: [
      {
        label: "適用",
        primary: true,
        onClick: () => {
          if (!preview()) {
            toast(status.textContent ?? "", "error");
            return false;
          }
          app.store.mutate("方程式", (d) => {
            const keep = d.params.filter((p) => p.kind === "model");
            d.params = [...draft.map((p) => ({ ...p, value: undefined, error: undefined })), ...keep.filter((k) => !draft.some((p) => p.name === k.name))];
          });
          return true;
        },
      },
      { label: "キャンセル" },
    ],
  });
}

// ---------------------------------------------------------- configurations ---
export function openConfigurations(app: App) {
  if (app.env !== "part") return void toast("構成はパーツ環境で使用します", "info");
  const doc = app.store.doc;
  const tmp = structuredClone(doc);
  let fam: FamilyTable = structuredClone(ensureFamily(tmp));
  const managed = managedFeatures(fam);
  const feats = doc.features.filter((f) => f.type !== "sketch");
  const table = h("table", { class: "fam-table cfg-table" });
  const picks = h("div", { class: "rl-chips" });
  const render = () => {
    table.innerHTML = "";
    const mf = feats.filter((f) => managed.has(f.id));
    table.appendChild(h("tr", {}, h("th", {}, "有効"), h("th", {}, "構成名"), h("th", {}, "パーツ番号"), ...fam.columns.map((c) => h("th", {}, c)), ...mf.map((f) => h("th", { title: "チェック = この構成で抑制" }, `抑制: ${f.name}`)), h("th", {}, "")));
    fam.rows.forEach((r, i) => {
      const radio = h("input", { type: "radio", name: "cfg-active", checked: i === fam.active, "data-cfg": String(i) }) as HTMLInputElement;
      radio.addEventListener("change", () => (fam.active = i));
      const cell = (v: string, set: (s: string) => void) => {
        const inp = h("input", { class: "field-input", value: v }) as HTMLInputElement;
        inp.addEventListener("input", () => set(inp.value));
        return h("td", {}, inp);
      };
      const sup = (fid: string) => {
        const cb = h("input", { type: "checkbox", checked: (r.suppress ?? []).includes(fid) }) as HTMLInputElement;
        cb.addEventListener("change", () => {
          const s = new Set(r.suppress ?? []);
          if (cb.checked) s.add(fid);
          else s.delete(fid);
          r.suppress = [...s];
        });
        return h("td", { class: "cfg-sup" }, cb);
      };
      table.appendChild(
        h(
          "tr",
          {},
          h("td", {}, radio),
          cell(r.name, (s) => (r.name = s)),
          cell(r.iprops?.["パーツ番号"] ?? "", (s) => ((r.iprops ??= {})["パーツ番号"] = s)),
          ...fam.columns.map((_, k) => cell(r.values[k] ?? "", (s) => (r.values[k] = s))),
          ...mf.map((f) => sup(f.id)),
          h("td", {}, h("button", { class: "icon-btn small", title: "構成を削除", onClick: () => (fam.rows.length > 1 ? (fam.rows.splice(i, 1), (fam.active = Math.min(fam.active, fam.rows.length - 1)), render()) : toast("構成は 1 つ以上必要です", "warn")) }, iconEl("trash"))),
        ),
      );
    });
    picks.innerHTML = "";
    picks.appendChild(h("span", { class: "muted" }, "列:"));
    for (const p of doc.params) {
      const on = fam.columns.includes(p.name);
      picks.appendChild(
        h("button", {
          class: "chip" + (on ? " on" : ""),
          onClick: () => {
            if (on) {
              const k = fam.columns.indexOf(p.name);
              fam.columns.splice(k, 1);
              for (const r of fam.rows) r.values.splice(k, 1);
            } else {
              fam.columns.push(p.name);
              for (const r of fam.rows) r.values.push(p.expr);
            }
            render();
          },
        }, p.name),
      );
    }
    picks.appendChild(h("span", { class: "muted" }, " 抑制:"));
    for (const f of feats)
      picks.appendChild(
        h("button", {
          class: "chip" + (managed.has(f.id) ? " on" : ""),
          onClick: () => {
            if (managed.has(f.id)) {
              managed.delete(f.id);
              for (const r of fam.rows) r.suppress = (r.suppress ?? []).filter((x) => x !== f.id);
            } else managed.add(f.id);
            render();
          },
        }, f.name),
      );
  };
  render();
  const commit = (label: string) =>
    app.store.mutate(label, (d) => {
      d.family = structuredClone(fam);
      applyConfig(d, fam.active);
    });
  modal({
    title: "構成 (複数の型番)",
    icon: "rectPattern",
    width: 900,
    resizable: true,
    body: h(
      "div",
      { class: "cfg-dlg" },
      h("p", { class: "muted" }, "1 つのファイルに型番違いの構成を持たせます。構成ごとにパラメータの値・抑制するフィーチャ・パーツ番号 (部品表の品番) を設定し、「有効」の構成がモデルに反映されます。"),
      picks,
      h("div", { class: "fam-wrap" }, table),
      h(
        "div",
        { class: "drive-btns" },
        h("button", { class: "btn", onClick: () => (fam.rows.push({ name: `構成${fam.rows.length + 1}`, values: fam.columns.map((c) => doc.params.find((p) => p.name === c)?.expr ?? ""), suppress: [], iprops: { パーツ番号: `${doc.name}-${fam.rows.length + 1}` } }), render()) }, iconEl("plus"), "構成を追加"),
        h("button", { class: "btn", title: "デザイン テーブルを CSV (Excel) に書き出します", onClick: () => (((tmp.family = fam), download(`${doc.name}_構成.csv`, designTableCsv(tmp), "text/csv"))) }, iconEl("export"), "CSV 書き出し"),
        h("button", {
          class: "btn",
          onClick: async () => {
            const f = await pickFile(".csv,.txt");
            if (!f) return;
            try {
              fam = familyFromCsv(doc, await f.text());
              for (const id of managedFeatures(fam)) managed.add(id);
              render();
            } catch (e) {
              toast(`読み込めませんでした: ${(e as Error).message}`, "error");
            }
          },
        }, iconEl("import"), "CSV 読み込み"),
        h("button", {
          class: "btn",
          title: "すべての構成を STEP で書き出します (ZIP)",
          onClick: async () => {
            commit("構成");
            try {
              const z = await exportConfigs(app, "step");
              download(z.name, z.bytes as Uint8Array<ArrayBuffer>, "application/zip");
              toast(`${z.files.length} 個の構成を書き出しました`, "ok");
            } catch (e) {
              toast(`書き出せませんでした: ${(e as Error).message}`, "error");
            }
          },
        }, iconEl("export"), "構成ごとに書き出し"),
      ),
    ),
    buttons: [{ label: "適用", primary: true, onClick: () => commit(`構成「${fam.rows[fam.active]?.name ?? ""}」`) }, { label: "閉じる" }],
  });
}
