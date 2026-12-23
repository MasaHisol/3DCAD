// 検図ドリル tab of the learning center: the learner clicks the elements of a
// seeded drawing that are wrong (dimension, note, view, title block), then
// the marks are scored against the JIS / ISO checker.
import { renderSheet } from "../../drawing/render";
import { CAT_LABEL } from "../../drawing/check/rules";
import { h } from "../../ui/dom";
import { loadProgress, updateProgress } from "../progress";
import { DRILLS, drillDrawing, drillFindings, scoreDrill, type DrillProblem } from "./problems";

const stars = (n: number) => "★".repeat(n) + "☆".repeat(3 - n);

export function drillPane(): HTMLElement {
  const root = h("div", { class: "ln-drill" });
  const list = () => {
    root.innerHTML = "";
    const p = loadProgress();
    root.appendChild(h("p", { class: "ln-intro" }, "検図 (図面のチェック) の練習です。誤りのある部品図が表示されるので、間違っている寸法・注記・ビュー・表題欄をクリックして印を付け、「採点」を押します。答えは図面環境の「検図」コマンドと同じ JIS・ISO のルールで判定されます。"));
    for (const d of DRILLS) {
      const best = p.drills?.[d.id];
      root.appendChild(
        h(
          "section",
          { class: "ln-ex" + (best === 100 ? " done" : ""), "data-drill": d.id },
          h("div", { class: "ln-chapter-head" }, h("h3", {}, d.title), h("span", { class: "ln-lesson-meta" }, stars(d.level), best !== undefined ? h("span", { class: "ln-quiz-score" + (best === 100 ? " perfect" : "") }, `最高 ${best} 点`) : null)),
          h("p", { class: "ln-chapter-desc" }, d.brief),
          h("div", { class: "ln-actions" }, h("span", { class: "spacer" }), h("button", { class: "btn primary", onClick: () => solve(d) }, "挑戦")),
        ),
      );
    }
  };
  const solve = (d: DrillProblem) => {
    root.innerHTML = "";
    const fx = drillDrawing(d);
    const marks = new Set<string>();
    const sheetEl = h("div", { class: "ln-drill-sheet" });
    const status = h("div", { class: "ln-drill-status" });
    const result = h("div", { class: "ln-drill-result" });
    let scored = false;
    const draw = () => {
      sheetEl.innerHTML = renderSheet({ doc: fx.doc, sheet: fx.sheet, geom: fx.geom, bom: [], itemOfTag: () => undefined, selected: marks, sheetIndex: 0 });
      status.textContent = `印: ${marks.size} か所`;
    };
    sheetEl.addEventListener("click", (e) => {
      if (scored) return;
      const t = e.target as Element;
      const id = t.closest(".title-block") ? "__title" : ((t.closest("[data-id]") as HTMLElement | null)?.dataset.id ?? null);
      if (!id) return;
      if (marks.has(id)) marks.delete(id);
      else marks.add(id);
      draw();
    });
    const grade = () => {
      scored = true;
      const r = scoreDrill(d, marks);
      updateProgress((p) => {
        p.drills ??= {};
        p.drills[d.id] = Math.max(p.drills[d.id] ?? 0, r.score);
      });
      const findings = drillFindings(d);
      result.innerHTML = "";
      result.append(
        h("div", { class: "ln-drill-score" + (r.score === 100 ? " perfect" : "") }, `${r.score} 点`, h("small", {}, ` 正解 ${r.hit} / ${r.total}・誤った印 ${r.wrong}`)),
        h("ul", {}, ...findings.map((f) => h("li", { class: f.target && marks.has(f.target) ? "hit" : "miss" }, f.target && marks.has(f.target) ? "✓ " : "✗ ", h("b", {}, CAT_LABEL[f.cat]), " ", f.msg))),
      );
      // show the answer key on the sheet
      for (const f of findings) if (f.target) marks.add(f.target);
      draw();
    };
    root.append(
      h("div", { class: "ln-chapter-head" }, h("h3", {}, d.title), h("span", { class: "spacer" })),
      h("p", { class: "ln-chapter-desc" }, d.brief, " 誤りの箇所 (寸法の不足はそのビュー、表題欄の空欄は表題欄) をクリックしてください。もう一度クリックで印を外します。"),
      sheetEl,
      h(
        "div",
        { class: "ln-actions" },
        status,
        h("span", { class: "spacer" }),
        h("button", { class: "btn", onClick: () => list() }, "一覧に戻る"),
        h("button", { class: "btn", onClick: () => solve(d) }, "やり直す"),
        h("button", { class: "btn primary ln-drill-grade", onClick: () => grade() }, "採点"),
      ),
      result,
    );
    draw();
  };
  list();
  return root;
}
