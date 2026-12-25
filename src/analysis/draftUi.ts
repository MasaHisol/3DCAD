import type { App } from "../app";
import type { Command } from "../commands/command";
import { formatNumber } from "../core/expr";
import { evalWith } from "../core/params";
import { h } from "../ui/dom";
import { PropertyPanel } from "../ui/panel";
import { DRAFT_COLORS, DRAFT_LABELS, draftAnalysis, type DraftClass } from "./draft";

const DIRS: Record<string, [number, number, number]> = { "+Z": [0, 0, 1], "-Z": [0, 0, -1], "+Y": [0, 1, 0], "-Y": [0, -1, 0], "+X": [1, 0, 0], "-X": [-1, 0, 0] };
const hex = (c: [number, number, number]) => `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;

/** 勾配解析: colours faces by draft angle against the pull direction, and finds undercuts. */
export class DraftAnalysisCommand implements Command {
  readonly id = "draftcheck";
  private panel: PropertyPanel;
  private out: HTMLElement;
  private st = { dir: "+Z", threshold: "1", undercut: true };
  constructor(private app: App) {
    this.panel = new PropertyPanel(app.panelHost, "勾配解析", "draft", { onOk: () => app.finishCommand(this, true), onCancel: () => app.finishCommand(this, false) }, () => app.values());
    const p = this.panel;
    const s = p.section("条件");
    p.select(s, "型抜き方向", Object.keys(DIRS).map((k) => ({ value: k, label: k })), this.st.dir, (v) => ((this.st.dir = v), this.run()));
    p.expr(s, "必要な勾配", this.st.threshold, "deg", (e) => ((this.st.threshold = e), this.run()));
    p.checkbox(s, "アンダーカットを調べる", this.st.undercut, (v) => ((this.st.undercut = v), this.run()));
    s.appendChild(h("button", { class: "btn", "data-k": "dc-run", onClick: () => this.run() }, "解析"));
    const r = p.section("結果");
    this.out = h("div", { class: "measure-out" });
    r.appendChild(this.out);
    p.note(r, "面ごとに、型抜き方向に対する勾配角 (面の法線と方向の角度の余角) で色分けします。アンダーカットは、型抜き方向 (+ / −) から見えない面です。");
    this.run();
  }
  private run() {
    let thr = NaN;
    try {
      thr = evalWith(this.app.values(), this.st.threshold);
    } catch {
      /* invalid */
    }
    if (!(thr >= 0 && thr < 90)) return this.panel.setError("必要な勾配は 0〜90° で指定してください");
    this.panel.setError(null);
    const bodies = this.app.bodies;
    if (!bodies.length) return void (this.out.textContent = "ボディがありません");
    const r = draftAnalysis(bodies, { pull: DIRS[this.st.dir], threshold: thr, undercut: this.st.undercut });
    this.app.vp.setResult(r.colors.map((colors) => ({ colors })));
    const total = Object.values(r.area).reduce((a, b) => a + b, 0) || 1;
    const count = (c: DraftClass) => r.faces.filter((f) => f.cls === c).length;
    const classes = Object.keys(DRAFT_LABELS) as DraftClass[];
    this.out.innerHTML = "";
    this.out.appendChild(
      h(
        "table",
        { class: "kv", "data-k": "dc-result" },
        ...classes.map((c) =>
          h("tr", { "data-cls": c, "data-count": String(count(c)) }, h("th", {}, h("span", { style: `display:inline-block;width:10px;height:10px;margin-right:4px;background:${hex(DRAFT_COLORS[c])}` }), DRAFT_LABELS[c]), h("td", {}, `${count(c)} 面 / ${formatNumber(r.area[c], 1)} mm² (${formatNumber((100 * r.area[c]) / total, 1)} %)`)),
        ),
      ),
    );
  }
  private close() {
    this.app.vp.setResult(null);
    this.panel.close();
  }
  ok() {
    this.close();
  }
  cancel() {
    this.close();
  }
}
