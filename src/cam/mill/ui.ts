// 3 軸 CAM command: tool library, stock, operation list, toolpath generation
// (job in the `compute` pool, worker thread), stock simulation with colours,
// gouge check against the model and G-code post.
import type { App } from "../../app";
import type { Command } from "../../commands/command";
import { formatNumber } from "../../core/expr";
import { jobs, workerTask, isCancel, type JobHandle } from "../../core/jobs";
import { joinMeshes } from "../../param/feaObjective";
import { download, h, toast } from "../../ui/dom";
import { PropertyPanel } from "../../ui/panel";
import type { MillOp } from "./ops";
import { DEFAULT_OPS, OP_LABEL, postOps, TOOL_LIBRARY, type MillSetup, type MillTool, type PlanResult } from "./plan";
import { DEFAULT_POST, postGcode, type PostConfig } from "./post";

const KIND_LABEL = { flat: "スクエア", ball: "ボール", bull: "ラジアス" };
const fmtTime = (s: number) => `${Math.floor(s / 60)} 分 ${Math.round(s % 60)} 秒`;

export class Mill3dCommand implements Command {
  readonly id = "cam3d";
  private panel: PropertyPanel;
  private out: HTMLElement;
  private tools: MillTool[] = structuredClone(TOOL_LIBRARY);
  private ops: MillOp[] = structuredClone(DEFAULT_OPS);
  private margin = { xy: 2, top: 2 };
  private clearance = 5;
  private post: PostConfig = { ...DEFAULT_POST };
  private result: PlanResult | null = null;
  private job: JobHandle<PlanResult> | null = null;
  /** Last G-code (also for automation). */
  gcode = "";
  private showSim = true;

  constructor(private app: App) {
    this.panel = new PropertyPanel(app.panelHost, "3 軸 CAM", "cam3d", { onOk: () => app.finishCommand(this, true), onCancel: () => app.finishCommand(this, false) }, () => app.values());
    const p = this.panel;
    const num = (sec: HTMLElement, label: string, get: () => number, set: (v: number) => void, unit: string) => p.expr(sec, label, String(get()), unit, (e) => set(Number(e)));
    const st = p.section("素材・安全高さ");
    num(st, "素材の余白 (XY)", () => this.margin.xy, (v) => (this.margin.xy = v), "mm");
    num(st, "素材の余白 (上面)", () => this.margin.top, (v) => (this.margin.top = v), "mm");
    num(st, "安全高さ (素材上面から)", () => this.clearance, (v) => (this.clearance = v), "mm");
    p.note(st, "素材はモデルの外形を余白だけ広げた直方体です。工具軸は +Z、G コードの原点は X / Y がモデル座標、Z0 が素材上面です。");
    this.toolTable(p.section("工具ライブラリ", true));
    this.opTable(p.section("加工"));
    const ps = p.section("ポスト (G コード)", true);
    num(ps, "プログラム番号", () => this.post.program, (v) => (this.post.program = Math.max(1, Math.round(v) || 1)), "");
    p.checkbox(ps, "クーラント (M08 / M09)", this.post.coolant, (v) => (this.post.coolant = v));
    p.checkbox(ps, "工具長補正 (G43 H)", this.post.lengthComp, (v) => (this.post.lengthComp = v));
    p.checkbox(ps, "シーケンス番号 (N)", this.post.lineStep > 0, (v) => (this.post.lineStep = v ? 10 : 0));
    num(ps, "早送り速度 (時間計算)", () => this.post.rapidRate, (v) => (this.post.rapidRate = v || 10000), "mm/min");
    num(ps, "工具交換時間", () => this.post.toolChange, (v) => (this.post.toolChange = v), "秒");
    const r = p.section("結果");
    this.out = h("div", { class: "measure-out", "data-k": "cam3d-out" }, "「計算」を押すと工具経路を作り、削り残し・削り込みを確認します。");
    r.append(
      h(
        "div",
        { class: "drive-btns" },
        h("button", { class: "btn primary", "data-k": "cam3d-run", onClick: () => void this.run() }, "計算"),
        h("button", { class: "btn", "data-k": "cam3d-view", onClick: () => this.toggleView() }, "モデル / 素材 表示切替"),
        h("button", { class: "btn", "data-k": "cam3d-gcode", onClick: () => this.exportGcode() }, "G コード書き出し (.nc)"),
      ),
      this.out,
    );
    p.note(r, "素材の色: 緑 = 仕上がり、黄〜橙 = 削り残し、赤 = 削り込み (モデルより深い)。削り込みはモデルに対する工具の接触計算 (ドロップカッター) で全経路を確認します。");
    app.vp.setSelection([]);
  }

  private toolTable(sec: HTMLElement) {
    const t = h("table", { class: "fam-table cam3d-tools" });
    t.appendChild(h("tr", {}, ...["T", "名前", "種類", "径", "R", "回転", "送り", "突込み"].map((x) => h("th", {}, x))));
    for (const tool of this.tools) {
      const inp = (v: number, set: (n: number) => void, w = 52) => h("input", { class: "field-input", style: `width:${w}px`, value: String(v), onChange: (e: Event) => set(Number((e.target as HTMLInputElement).value) || v) });
      t.appendChild(
        h(
          "tr",
          {},
          h("td", {}, String(tool.no)),
          h("td", {}, tool.name),
          h("td", {}, KIND_LABEL[tool.cutter.kind]),
          h("td", {}, inp(tool.cutter.d, (n) => (tool.cutter.d = n), 40)),
          h("td", {}, tool.cutter.kind === "bull" ? inp(tool.cutter.cr ?? 0, (n) => (tool.cutter.cr = n), 36) : "—"),
          h("td", {}, inp(tool.rpm, (n) => (tool.rpm = n))),
          h("td", {}, inp(tool.feed, (n) => (tool.feed = n))),
          h("td", {}, inp(tool.plunge, (n) => (tool.plunge = n))),
        ),
      );
    }
    sec.appendChild(h("div", { class: "fam-wrap" }, t));
  }

  private opTable(sec: HTMLElement) {
    const t = h("table", { class: "fam-table cam3d-ops" });
    t.appendChild(h("tr", {}, ...["", "加工", "工具", "ピッチ", "切込み", "取り代"].map((x) => h("th", {}, x))));
    this.ops.forEach((op, i) => {
      const sel = h("select", { class: "field-input", "data-op-tool": String(i), onChange: (e: Event) => (op.tool = (e.target as HTMLSelectElement).value) }, ...this.tools.map((x) => h("option", { value: x.id }, `T${x.no} ${x.name}`))) as HTMLSelectElement;
      sel.value = op.tool;
      const inp = (k: "stepover" | "stepdown" | "allowance") => h("input", { class: "field-input", style: "width:48px", value: String(op[k]), "data-op": `${i}-${k}`, onChange: (e: Event) => (op[k] = Math.max(0, Number((e.target as HTMLInputElement).value) || 0)) });
      const on = h("input", { type: "checkbox", checked: op.enabled !== false, "data-op-on": op.kind, onChange: (e: Event) => (op.enabled = (e.target as HTMLInputElement).checked) });
      t.appendChild(h("tr", {}, h("td", {}, on), h("td", {}, OP_LABEL[op.kind]), h("td", {}, sel), h("td", {}, inp("stepover")), h("td", {}, inp("stepdown")), h("td", {}, inp("allowance"))));
    });
    sec.appendChild(h("div", { class: "fam-wrap" }, t));
    this.panel.note(sec, "荒取り: Z 段ごとに取り代を残して除去。等高線: 一定 Z の輪郭 (急斜面向き)。走査線: 往復の平行経路 (緩斜面向き)。外形輪郭: 最外周の等高線のみ。ピッチ = 経路の間隔、切込み = Z 段の間隔 (mm)。");
  }

  setup(): MillSetup {
    return { tools: this.tools, ops: this.ops, margin: this.margin, clearance: this.clearance, post: this.post };
  }

  /** Generates, simulates and verifies (job in the compute pool, own worker). */
  async run(): Promise<PlanResult | null> {
    const bodies = this.app.bodies;
    if (!bodies.length) return void toast("加工するボディがありません", "warn"), null;
    const { positions, indices } = joinMeshes(bodies);
    this.job?.cancel();
    this.out.textContent = "工具経路を計算中…";
    const setup = structuredClone(this.setup());
    const handle = jobs.submit<PlanResult>({
      title: "3 軸 CAM (工具経路・シミュレーション)",
      pool: "compute",
      priority: "background",
      memoryMB: 64 + positions.length / 20000,
      run: (ctx) =>
        workerTask<PlanResult>(
          ctx,
          () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
          (w) => w.postMessage({ positions, indices, setup }),
          (data) => {
            const d = data as { progress?: number; text?: string; result?: PlanResult; error?: string };
            if (d.progress !== undefined) {
              ctx.progress(d.progress, d.text);
              this.out.textContent = `${d.text ?? "計算中"}… ${Math.round(d.progress * 100)} %`;
              return undefined;
            }
            return d.result ? { done: d.result } : { error: d.error ?? "CAM の計算に失敗しました" };
          },
        ),
    });
    this.job = handle;
    try {
      this.result = await handle.promise;
      this.gcode = postGcode(this.app.store.doc.name, postOps(this.result), this.result.stock.max[2], this.result.safeZ, this.post);
      this.show();
      return this.result;
    } catch (e) {
      this.result = null;
      this.gcode = "";
      this.out.textContent = isCancel(e) ? "取り消しました" : `計算できませんでした: ${(e as Error).message}`;
      return null;
    } finally {
      if (this.job === handle) this.job = null;
    }
  }

  private show() {
    const r = this.result!;
    const cut: number[] = [], rapid: number[] = [];
    for (const o of r.ops) for (let i = 1; i < o.moves.length; i++) (o.moves[i].rapid ? rapid : cut).push(...o.moves[i - 1].p, ...o.moves[i].p);
    this.app.vp.setToolpath(Float32Array.from(cut), Float32Array.from(rapid));
    this.app.vp.setPreviewMesh(this.showSim ? r.sim : null);
    this.out.innerHTML = "";
    const tbl = h("table", { class: "kv", "data-k": "cam3d-result", "data-gouges": String(r.gouges), "data-overcut": String(r.overcut) });
    for (const o of r.ops) tbl.appendChild(h("tr", {}, h("th", {}, `${o.label} (T${o.tool.no})`), h("td", {}, `${formatNumber(o.cutLength, 0)} mm / ${fmtTime(o.time)}`)));
    const rows: [string, string][] = [
      ["加工時間 (目安)", fmtTime(r.totalTime)],
      ["削り込み", r.gouges ? `${r.gouges} 点 (最大 ${formatNumber(-r.minClearance, 3)} mm)` : "なし"],
      ["モデルとの最小すき間", `${formatNumber(r.minClearance, 3)} mm`],
      ["削り残し (最大)", `${formatNumber(r.maxRemaining, 2)} mm`],
      ["仕上がり面の割合", `${formatNumber(r.nearNetFraction * 100, 1)} %`],
      ["素材", `${r.stock.max.map((v, k) => formatNumber(v - r.stock.min[k], 1)).join(" × ")} mm`],
    ];
    for (const [k, v] of rows) tbl.appendChild(h("tr", {}, h("th", {}, k), h("td", {}, v)));
    this.out.appendChild(tbl);
    for (const w of r.warnings) this.out.appendChild(h("div", { class: "warn" }, `⚠ ${w}`));
    if (!r.gouges && !r.overcut) this.out.appendChild(h("div", { class: "ok", "data-k": "cam3d-ok" }, "✓ 削り込みはありません"));
  }

  private toggleView() {
    this.showSim = !this.showSim;
    this.app.vp.setPreviewMesh(this.showSim && this.result ? this.result.sim : null);
  }

  private exportGcode() {
    if (!this.gcode) return void toast("先に「計算」で工具経路を作成してください", "warn");
    download(`${this.app.store.doc.name}_3軸.nc`, this.gcode, "text/plain");
  }

  private close() {
    this.job?.cancel();
    this.app.vp.setToolpath(null);
    this.app.vp.setPreviewMesh(null);
    this.panel.close();
  }
  ok() {
    this.close();
  }
  cancel() {
    this.close();
  }
}
