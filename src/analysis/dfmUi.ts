// 段階 7 DFM (加工しやすさ判定) panel: choose the process, run the rules (through the job
// manager, compute pool), list the issues with severity / fix, highlight an issue's faces in
// the 3D view and export the report (HTML / CSV). The rule modules load on the first run.

import type { App } from "../app";
import type { Command } from "../commands/command";
import { jobs } from "../core/jobs";
import { evalWith } from "../core/params";
import type { PartDocument, SheetFaceFeature, SketchFeature, Vec3 } from "../core/types";
import { download, h, toast } from "../ui/dom";
import { PropertyPanel } from "../ui/panel";
import type { DfmCategory, DfmIssue } from "./dfm";

const DIRS: Record<string, Vec3> = { "+Z": [0, 0, 1], "-Z": [0, 0, -1], "+Y": [0, 1, 0], "-Y": [0, -1, 0], "+X": [1, 0, 0], "-X": [-1, 0, 0] };
const SETUPS: Record<string, string[]> = { "+Z": ["+Z"], "±Z": ["+Z", "-Z"], "6": ["+Z", "-Z", "+X", "-X", "+Y", "-Y"] };
const SEV_ICON = { error: "⛔", warning: "⚠", info: "ℹ" } as const;
const BASE: Vec3 = [0.78, 0.8, 0.84];
const COLORS = { error: [0.9, 0.2, 0.2], warning: [0.95, 0.6, 0.1], info: [0.25, 0.5, 0.9] } as const;

export class DfmCommand implements Command {
  readonly id = "dfm";
  private panel: PropertyPanel;
  private out: HTMLElement;
  private issues: DfmIssue[] = [];
  private sel = -1;
  private st = { proc: "machining" as DfmCategory, setups: "±Z", minWall: "1", pull: "+Z", draft: "1", nominal: "0", material: "spcc", v: "0" };
  constructor(private app: App) {
    this.panel = new PropertyPanel(app.panelHost, "加工しやすさ判定 (DFM)", "printcheck", { onOk: () => app.finishCommand(this, true), onCancel: () => app.finishCommand(this, false) }, () => app.values());
    const p = this.panel;
    const s = p.section("条件");
    p.select(s, "加工方法", [{ value: "machining", label: "切削" }, { value: "sheet", label: "板金" }, { value: "molding", label: "樹脂成形" }], this.st.proc, (v) => ((this.st.proc = v as DfmCategory), this.sync())).dataset.k = "dfm-proc";
    const mach = h("div", { "data-k": "dfm-mach" });
    p.select(mach, "セットアップ (工具の向き)", [{ value: "+Z", label: "+Z (1 工程)" }, { value: "±Z", label: "±Z (表裏 2 工程)" }, { value: "6", label: "6 方向" }], this.st.setups, (v) => (this.st.setups = v)).dataset.k = "dfm-setups";
    p.expr(mach, "最小肉厚", this.st.minWall, "mm", (e) => (this.st.minWall = e));
    const mold = h("div", { "data-k": "dfm-mold" });
    p.select(mold, "型抜き方向", Object.keys(DIRS).map((k) => ({ value: k, label: k })), this.st.pull, (v) => (this.st.pull = v)).dataset.k = "dfm-pull";
    p.expr(mold, "必要な勾配", this.st.draft, "deg", (e) => (this.st.draft = e));
    p.expr(mold, "基本肉厚 (0 = 自動)", this.st.nominal, "mm", (e) => (this.st.nominal = e));
    const sheet = h("div", { "data-k": "dfm-sheet" });
    p.select(sheet, "材料", [{ value: "spcc", label: "SPCC" }, { value: "sus304", label: "SUS304" }, { value: "a5052", label: "A5052" }], this.st.material, (v) => (this.st.material = v)).dataset.k = "dfm-material";
    p.expr(sheet, "ダイの V 幅 (0 = 標準)", this.st.v, "mm", (e) => (this.st.v = e));
    s.append(mach, mold, sheet);
    this.groups = { machining: mach, molding: mold, sheet };
    s.appendChild(h("button", { class: "btn", "data-k": "dfm-run", onClick: () => void this.run() }, "判定"));
    const r = p.section("結果");
    this.out = h("div", { class: "measure-out", "data-k": "dfm-out" });
    r.appendChild(this.out);
    r.appendChild(
      h(
        "div",
        { class: "row", style: "display:flex;gap:6px;margin-top:6px" },
        h("button", { class: "btn", "data-k": "dfm-html", onClick: () => this.exportHtml() }, "HTML レポート"),
        h("button", { class: "btn", "data-k": "dfm-csv", onClick: () => void this.exportCsv() }, "CSV"),
      ),
    );
    p.note(r, "行をクリックすると、該当する面を 3D ビューで強調します (赤: エラー、橙: 警告、青: 情報)。判定はルールに基づく目安です。");
    this.sync();
  }
  private groups: Record<DfmCategory, HTMLElement>;
  private sync() {
    for (const [k, el] of Object.entries(this.groups)) el.style.display = k === this.st.proc ? "" : "none";
  }
  private num(s: string): number {
    try {
      return evalWith(this.app.values(), s);
    } catch {
      return NaN;
    }
  }
  async run() {
    const bodies = this.app.bodies;
    if (!bodies.length) return void (this.out.textContent = "ボディがありません");
    const st = this.st;
    this.out.textContent = "判定中…";
    try {
      const issues = await jobs.run({
        title: "加工しやすさ判定",
        pool: "compute",
        priority: "interactive",
        run: async (ctx) => {
          ctx.progress(undefined, "ルールを確認中");
          const m = await import("./dfm");
          if (st.proc === "machining") {
            const minWall = this.num(st.minWall);
            if (!(minWall > 0)) throw new Error("最小肉厚は正の値にしてください");
            return m.machiningChecks(bodies, { ...m.DEFAULT_MACHINING, setups: SETUPS[st.setups].map((k) => DIRS[k]), minWall });
          }
          if (st.proc === "molding") {
            const draft = this.num(st.draft), nominal = this.num(st.nominal);
            if (!(draft >= 0 && draft < 90) || !(nominal >= 0)) throw new Error("勾配は 0〜90°、基本肉厚は 0 以上にしてください");
            return m.moldingChecks(bodies, { ...m.DEFAULT_MOLDING, pull: DIRS[st.pull], minDraft: draft, nominal }).issues;
          }
          return this.sheetIssues();
        },
      });
      this.issues = issues;
      this.sel = -1;
      this.render();
      this.paint();
    } catch (e) {
      this.out.textContent = "";
      this.panel.setError((e as Error).message);
      return;
    }
    this.panel.setError(null);
  }
  private async sheetIssues(): Promise<DfmIssue[]> {
    const doc = this.app.store.doc;
    const res = this.app.resolved;
    if (!doc.sheetMetal || !res) throw new Error("板金のパーツではありません (「板金」タブで作成してください)");
    const [{ sheetFlat }, { sheetStyle, uvToWorld }, { sheetChecks }, { bendMaterial }] = await Promise.all([import("../sheetmetal/flat"), import("../sheetmetal/sheet"), import("./dfmSheet"), import("../sheetmetal/bendTables")]);
    const fp = sheetFlat(doc, res);
    if (!fp) throw new Error("板金の面がありません");
    const s = sheetStyle(doc, res.values);
    const v = this.num(this.st.v);
    const is = sheetChecks(fp, s, { material: bendMaterial(this.st.material), v: v > 0 ? v : undefined });
    const plane = sheetPlane(doc);
    // map sketch-plane points to the nearest faces of the body
    for (const i of is) {
      if (!plane) continue;
      const pts = i.uv.map((p) => uvToWorld(plane, p));
      i.at = pts;
      i.faces = nearestFaces(this.app, pts, s.thickness * 3 + s.radius);
    }
    return is;
  }
  private render() {
    this.out.innerHTML = "";
    const n = (s: string) => this.issues.filter((i) => i.severity === s).length;
    this.out.appendChild(h("div", { "data-k": "dfm-summary", "data-count": String(this.issues.length) }, this.issues.length ? `エラー ${n("error")} / 警告 ${n("warning")} / 情報 ${n("info")}` : "✓ 問題は見つかりませんでした"));
    const list = h("div", { class: "dfm-list", style: "max-height:340px;overflow:auto" });
    this.issues.forEach((i, k) =>
      list.appendChild(
        h(
          "div",
          { class: `dfm-item${k === this.sel ? " sel" : ""}`, "data-rule": i.rule, "data-sev": i.severity, "data-faces": String(i.faces.length), style: `padding:4px;border-bottom:1px solid var(--line, #ddd);cursor:pointer;${k === this.sel ? "background:var(--sel-bg, #e3eefc)" : ""}`, onClick: () => ((this.sel = k === this.sel ? -1 : k), this.render(), this.paint()) },
          h("div", { style: "font-weight:600" }, `${SEV_ICON[i.severity]} ${i.title}`),
          h("div", {}, i.message),
          h("div", { class: "muted" }, `対策: ${i.fix}`),
        ),
      ),
    );
    this.out.appendChild(list);
  }
  /** Colours: every issue face by severity, the selected issue's faces only when one is selected. */
  private paint() {
    const bodies = this.app.bodies;
    const pick = this.sel >= 0 ? [this.issues[this.sel]] : this.issues;
    const rank = { info: 1, warning: 2, error: 3 } as const;
    const per = bodies.map((b) => {
      const sev = new Map<number, keyof typeof rank>();
      return { b, sev };
    });
    for (const i of pick) for (const f of i.faces) {
      const s = per[f.body]?.sev;
      if (s && (!s.has(f.face) || rank[i.severity] > rank[s.get(f.face)!])) s.set(f.face, i.severity);
    }
    this.app.vp.setResult(
      per.map(({ b, sev }) => {
        const colors = new Float32Array(b.positions.length);
        for (let v = 0; v < colors.length; v += 3) colors.set(BASE, v);
        for (const [face, s] of sev) {
          const st = b.faceRanges[2 * face], cnt = b.faceRanges[2 * face + 1];
          for (let k = st; k < st + cnt; k++) colors.set(COLORS[s], 3 * b.indices[k]);
        }
        return { colors };
      }),
    );
  }
  private name() {
    return this.app.store.doc.name || "part";
  }
  private exportHtml() {
    if (!this.issues.length && !this.out.textContent) return toast("先に「判定」を実行してください", "warn");
    void import("./dfmReport").then((m) => download(`${this.name()}_DFM.html`, m.dfmHtml(`加工しやすさ判定 — ${this.name()}`, this.issues, this.app.vp.capture(2)), "text/html"));
  }
  private async exportCsv() {
    const m = await import("./dfmReport");
    download(`${this.name()}_DFM.csv`, m.dfmCsv(this.issues), "text/csv");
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

function sheetPlane(doc: PartDocument) {
  const face = doc.features.find((f): f is SheetFaceFeature => f.type === "sheetFace");
  const sk = face && (doc.features.find((f) => f.id === face.sketch) as SketchFeature | undefined);
  return sk?.plane;
}

function nearestFaces(app: App, pts: Vec3[], tol: number) {
  const out: { body: number; face: number }[] = [];
  app.bodies.forEach((b, bi) =>
    b.faces.forEach((_, fi) => {
      const st = b.faceRanges[2 * fi], cnt = b.faceRanges[2 * fi + 1];
      const P = (i: number): Vec3 => [b.positions[3 * i], b.positions[3 * i + 1], b.positions[3 * i + 2]];
      let d = Infinity;
      for (let k = st; k + 2 < st + cnt && d > tol; k += 3) for (const p of pts) d = Math.min(d, triDist(p, P(b.indices[k]), P(b.indices[k + 1]), P(b.indices[k + 2])));
      if (d <= tol) out.push({ body: bi, face: fi });
    }),
  );
  return out;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function segDist(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1e-18)));
  const q: Vec3 = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  return Math.hypot(...sub(p, q));
}
/** Distance from a point to a triangle. */
function triDist(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const e1 = sub(b, a), e2 = sub(c, a);
  const n: Vec3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const nn = dot(n, n);
  if (nn > 1e-18) {
    const h = dot(sub(p, a), n) / nn;
    const q = sub(p, [n[0] * h, n[1] * h, n[2] * h]);
    const w = sub(q, a);
    const d00 = dot(e1, e1), d01 = dot(e1, e2), d11 = dot(e2, e2), d20 = dot(w, e1), d21 = dot(w, e2);
    const den = d00 * d11 - d01 * d01;
    const v = (d11 * d20 - d01 * d21) / den, u = (d00 * d21 - d01 * d20) / den;
    if (v >= 0 && u >= 0 && u + v <= 1) return Math.abs(h) * Math.sqrt(nn);
  }
  return Math.min(segDist(p, a, b), segDist(p, b, c), segDist(p, c, a));
}
