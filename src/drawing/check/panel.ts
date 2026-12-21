// 検図結果パネル: runs the JIS / ISO checker on the active sheet and lists the
// findings; clicking one selects (highlights) its element on the sheet.
import type { App } from "../../app";
import { h, iconEl } from "../../ui/dom";
import { panel } from "../../ui/kit/panel";
import type { DrawingEnv } from "../env";
import { CAT_LABEL, checkSheet, type CheckCat, type Finding } from "./rules";

const ORDER: CheckCat[] = ["missing", "duplicate", "tolerance", "linetype", "overlap", "title"];

/** Findings of the active sheet. */
export function checkActive(d: DrawingEnv): Finding[] {
  return checkSheet({ doc: d.doc, sheet: d.sheet, geom: d.geom });
}

export function openCheckPanel(app: App, d: DrawingEnv): Finding[] {
  const body = h("div", { class: "dw-check" });
  let findings: Finding[] = [];
  const fill = () => {
    findings = checkActive(d);
    body.innerHTML = "";
    const counts = h("div", { class: "dw-check-sum" });
    for (const c of ORDER) {
      const n = findings.filter((f) => f.cat === c).length;
      counts.appendChild(h("span", { class: "dw-check-chip" + (n ? " bad" : " ok"), "data-cat": c }, `${CAT_LABEL[c]} ${n}`));
    }
    const list = h("ul", { class: "dw-check-list" });
    for (const c of ORDER)
      for (const f of findings.filter((x) => x.cat === c))
        list.appendChild(
          h(
            "li",
            {},
            h(
              "button",
              {
                class: "dw-check-item",
                "data-cat": f.cat,
                "data-key": f.key,
                title: "クリックで図面上の該当箇所を選択します",
                onClick: () => {
                  d.selected.clear();
                  if (f.target) d.selected.add(f.target);
                  d.render();
                  for (const el of list.querySelectorAll(".dw-check-item.on")) el.classList.remove("on");
                  list.querySelector(`[data-key="${CSS.escape(f.key)}"]`)?.classList.add("on");
                },
              },
              h("b", {}, CAT_LABEL[f.cat]),
              " ",
              f.msg,
            ),
          ),
        );
    body.append(
      h(
        "div",
        { class: "dw-check-head" },
        h("span", {}, findings.length ? `${findings.length} 件の指摘があります` : "指摘はありません (JIS / ISO の基本ルールを満たしています)"),
        h("button", { class: "btn", onClick: () => fill() }, iconEl("check"), "再チェック"),
      ),
      counts,
      findings.length ? list : h("p", { class: "dw-check-ok" }, "✓ 線の種類・重複寸法・寸法の不足・公差・表題欄・注記の重なり"),
    );
  };
  fill();
  panel({ id: "dw-check-panel", title: "検図 (JIS・ISO チェック)", icon: "check", body, host: app.vp.el, width: 400 });
  return findings;
}
