// Sketch environment UI for the constraint solver #7: status bar text, the
// 「拘束の状態」 panel (DOF, status counts, redundant / conflicting constraints
// with delete suggestions), sketch blocks and the DXF underlay commands.

import type { App } from "../app";
import type { SketchFeature, SkPoint, SkSpline } from "../core/types";
import { curvatureComb } from "./spline";
import { h, pickFile, toast } from "../ui/dom";
import { panel, type PanelHandle } from "../ui/kit";
import type { ConstraintIssue, SketchAnalysis } from "./analysis";
import { createBlock, explodeBlock, insertBlock } from "./blocks";
import { underlayFromDxf } from "./underlay";

const CONS_LABEL: Record<string, string> = {
  coincident: "一致",
  pointOnCurve: "曲線上の点",
  horizontal: "水平",
  vertical: "垂直",
  parallel: "平行",
  perpendicular: "直交",
  collinear: "同一直線上",
  equal: "等値",
  tangent: "正接",
  concentric: "同心",
  midpoint: "中点",
  fix: "固定",
  symmetric: "対称",
};

let statusPanel: PanelHandle | null = null;

function sketchOf(app: App): SketchFeature | null {
  const ed = app.sketchEditor;
  return ed ? (app.store.feature<SketchFeature>(ed.sketchId) ?? null) : null;
}

/** Human-readable name of a constraint or dimension. */
export function ownerLabel(sk: SketchFeature, id: string, app?: App): string {
  const c = sk.constraints.find((x) => x.id === id);
  if (c) return `${CONS_LABEL[c.type] ?? c.type}拘束`;
  const d = sk.dimensions.find((x) => x.id === id);
  if (d) {
    const p = app?.store.param(d.param);
    return `寸法 ${d.param}${p ? ` = ${p.expr}` : ""}`;
  }
  return id;
}

/** Status bar: DOF + issue count; refreshes the open status panel. */
export function analysisChanged(app: App, a: SketchAnalysis) {
  const red = a.issues.filter((i) => i.kind === "redundant").length;
  const con = a.issues.length - red;
  if (con || red) {
    app.statusDof.textContent = con ? `⚠ 矛盾する拘束 ${con} 件` : `⚠ 冗長な拘束 ${red} 件`;
    app.statusDof.className = "st-dof bad";
    app.statusDof.title = "「拘束の状態」で削除する拘束の候補を確認できます";
  } else app.statusDof.title = "";
  if (statusPanel) renderStatus(app, a);
  combChanged(app);
}

function deleteOwner(app: App, id: string) {
  const ed = app.sketchEditor;
  if (!ed) return;
  ed.selected = new Set([id]);
  ed.deleteSelection();
  toast("拘束を削除しました", "ok");
}

function issueRow(app: App, sk: SketchFeature, is: ConstraintIssue): HTMLElement {
  const label = ownerLabel(sk, is.owner, app);
  const what = is.kind === "conflict" ? "他の拘束と矛盾しています" : "他の拘束で決まっているため不要です (冗長)";
  return h(
    "div",
    { class: "sk-issue", "data-owner": is.owner, "data-kind": is.kind },
    h("div", { class: "sk-issue-title" }, `${is.kind === "conflict" ? "矛盾" : "冗長"}: ${label} — ${what}`),
    is.loop.length ? h("div", { class: "sk-issue-loop" }, "関係する拘束: " + is.loop.map((x) => ownerLabel(sk, x, app)).join("、")) : null,
    h(
      "div",
      { class: "sk-issue-fix" },
      "修正の候補 (どれか 1 つを削除): ",
      ...is.suggest.slice(0, 4).map((id) =>
        h(
          "button",
          { class: "btn small", "data-suggest": id, title: "この拘束 / 寸法を削除します", onClick: () => deleteOwner(app, id), onMouseenter: () => app.sketchEditor && ((app.sketchEditor.selected = new Set([id])), app.sketchEditor.redraw()) },
          `${ownerLabel(sk, id, app)} を削除`,
        ),
      ),
    ),
  );
}

function renderStatus(app: App, a: SketchAnalysis) {
  const sk = sketchOf(app);
  if (!statusPanel || !sk) return;
  const body = statusPanel.el.querySelector(".sk-status-body") as HTMLElement;
  const count = { full: 0, under: 0, over: 0 };
  for (const [id, s] of a.status) if (sk.entities.find((e) => e.id === id && e.type !== "point")) count[s]++;
  body.replaceChildren(
    h("div", { class: "sk-status-sum", "data-dof": String(a.dof) }, !a.ok ? "拘束を解けません (矛盾があります)" : a.dof === 0 ? "完全拘束" : `残りの自由度: ${a.dof}`, ` (独立したまとまり ${a.clusters} 個)`),
    h(
      "div",
      { class: "sk-status-legend" },
      h("span", { class: "sk-st full" }, `完全拘束 ${count.full}`),
      h("span", { class: "sk-st under" }, `拘束不足 ${count.under}`),
      h("span", { class: "sk-st over" }, `過拘束 ${count.over}`),
    ),
    a.issues.length ? h("div", { class: "sk-issues" }, ...a.issues.map((is) => issueRow(app, sk, is))) : h("div", { class: "muted" }, "冗長・矛盾する拘束はありません"),
  );
}

export function openSketchStatus(app: App) {
  if (!app.sketchEditor) return;
  statusPanel = panel({ id: "sk-status-panel", title: "拘束の状態", icon: "info", body: h("div", { class: "sk-status-body" }), host: app.vp.el, width: 380, onClose: () => (statusPanel = null) });
  const a = app.sketchEditor.analysis;
  if (a) renderStatus(app, a);
}

function mutateSketch(app: App, label: string, fn: (sk: SketchFeature) => void) {
  const ed = app.sketchEditor;
  if (!ed) return;
  app.store.mutate(label, (d) => fn(d.features.find((f) => f.id === ed.sketchId) as SketchFeature));
}

function selectedBlock(app: App) {
  const sk = sketchOf(app), sel = app.sketchEditor?.selected;
  return sk && sel ? sk.blocks?.find((b) => b.entities.some((e) => sel.has(e))) : undefined;
}

export function blockCreate(app: App) {
  const sel = [...(app.sketchEditor?.selected ?? [])];
  if (!sel.length) return toast("ブロックにするジオメトリを選択してください", "info");
  let name = "";
  mutateSketch(app, "ブロックを作成", (sk) => (name = createBlock(sk, sel)?.name ?? ""));
  if (name) toast(`${name} を作成しました (ドラッグで一体に移動します)`, "ok");
}

export function blockInsert(app: App, dx = 20, dy = 0) {
  const b = selectedBlock(app);
  if (!b) return toast("挿入するブロックを選択してください", "info");
  mutateSketch(app, "ブロックを挿入", (sk) => insertBlock(sk, b.id, dx, dy));
}

export function blockExplode(app: App) {
  const b = selectedBlock(app);
  if (!b) return toast("分解するブロックを選択してください", "info");
  mutateSketch(app, "ブロックを分解", (sk) => explodeBlock(sk, b.id));
}

/** Load a DXF as the sketch's underlay (from a file picker, or the given text). */
export async function underlayImport(app: App, text?: string, name = "underlay.dxf") {
  if (text === undefined) {
    const f = await pickFile(".dxf");
    if (!f) return;
    text = await f.text();
    name = f.name;
  }
  const u = underlayFromDxf(name, text);
  if (!u) return toast("DXF に下絵にできる図形がありません", "warn");
  mutateSketch(app, "DXF 下絵", (sk) => (sk.underlay = u));
  toast(`${name} を下絵にしました (${u.segs.length} 本の線。端点にスナップできます)`, "ok");
}

export function underlayToggle(app: App) {
  const sk = sketchOf(app);
  if (!sk?.underlay) return toast("下絵がありません (「DXF 下絵」で読み込みます)", "info");
  mutateSketch(app, "下絵の表示", (s) => s.underlay && (s.underlay.visible = s.underlay.visible === false));
}

export function underlayRemove(app: App) {
  mutateSketch(app, "下絵を削除", (s) => delete s.underlay);
}

// ------------------------------------------------------------ curvature comb ---

let combPanel: PanelHandle | null = null;

/** Largest curvature over the sketch's splines (the selected ones when any are selected). */
export function combReadout(app: App): { maxCurvature: number; minRadius: number; splines: number } {
  const sk = sketchOf(app);
  const sel = app.sketchEditor?.selected ?? new Set<string>();
  const all = (sk?.entities ?? []).filter((e): e is SkSpline => e.type === "spline");
  const list = all.some((e) => sel.has(e.id)) ? all.filter((e) => sel.has(e.id)) : all;
  const pts = new Map((sk?.entities ?? []).filter((e): e is SkPoint => e.type === "point").map((p) => [p.id, p]));
  let maxK = 0;
  for (const e of list) {
    const P = e.pts.map((id) => pts.get(id)).filter((p): p is SkPoint => !!p).map((p) => [p.x, p.y] as [number, number]);
    maxK = Math.max(maxK, curvatureComb(P, 1, 24, e.pts.length > 3 && e.pts[0] === e.pts[e.pts.length - 1]).maxCurvature);
  }
  return { maxCurvature: maxK, minRadius: maxK > 1e-12 ? 1 / maxK : Infinity, splines: list.length };
}

function renderComb(app: App) {
  const ed = app.sketchEditor;
  if (!combPanel || !ed) return;
  const r = combReadout(app);
  const out = combPanel.el.querySelector(".sk-comb-readout") as HTMLElement;
  out.dataset.kmax = String(r.maxCurvature);
  out.textContent = r.splines
    ? `最大曲率 ${r.maxCurvature.toFixed(4)} 1/mm (最小半径 ${Number.isFinite(r.minRadius) ? r.minRadius.toFixed(2) + " mm" : "∞"})、対象 ${r.splines} 本`
    : "スプラインがありません";
}

export function openCombPanel(app: App) {
  const ed = app.sketchEditor;
  if (!ed) return;
  ed.comb.show = true;
  const show = h("input", { type: "checkbox", class: "sk-comb-show", checked: true }) as HTMLInputElement;
  const scale = h("input", { type: "range", class: "sk-comb-scale", min: "10", max: "2000", step: "10", value: String(ed.comb.scale) }) as HTMLInputElement;
  const val = h("span", { class: "sk-comb-scale-val" }, `${ed.comb.scale}`);
  show.addEventListener("change", () => ((ed.comb.show = show.checked), ed.redraw()));
  scale.addEventListener("input", () => {
    ed.comb.scale = Number(scale.value);
    val.textContent = scale.value;
    ed.redraw();
  });
  const body = h(
    "div",
    { class: "sk-status-body" },
    h("label", {}, show, " 曲率コームを表示"),
    h("label", {}, "倍率 ", scale, " ", val),
    h("div", { class: "sk-comb-readout" }),
  );
  combPanel = panel({ id: "sk-comb-panel", title: "曲率コーム", icon: "curvature", body, host: app.vp.el, width: 340, onClose: () => ((combPanel = null), (ed.comb.show = false), ed.redraw()) });
  ed.redraw();
  renderComb(app);
}

/** Refresh the readout after sketch changes (called from analysisChanged). */
export function combChanged(app: App) {
  if (combPanel) renderComb(app);
}
