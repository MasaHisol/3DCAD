// JIS / ISO drawing checker (検図): pure rules on a sheet + its view geometry,
// so the drawing environment, the 検図ドリル and the unit tests share them.
//
// Categories (JIS Z 8114 / Z 8317 / B 0001, ISO 128 / 129-1 / 7200):
//   linetype  — centre lines not thin chain lines, hidden lines in section / iso views, missing centre marks
//   duplicate — the same size dimensioned twice (also across views)
//   missing   — overall sizes, hole / fillet sizes or hole positions without a dimension
//   tolerance — fit diameters without tolerance, no general tolerance, GD&T datum not defined
//   title     — empty title-block fields, non-standard scale
//   overlap   — annotation texts overlapping each other, another view or the title block

import type { Vec2, Vec3 } from "../../core/types";
import type { ViewGeometry } from "../../kernel/protocol";
import { boundVertex, labelWidth } from "../annolayout";
import { dimValue, linearPoints, toSheet, viewBox, yAxisOf } from "../geom";
import { SCALES, sheetSize, type Anno, type DimAnno, type DrawingDoc, type DView, type Sheet, type TitleBlock } from "../types";

export type CheckCat = "linetype" | "duplicate" | "missing" | "tolerance" | "title" | "overlap";

export const CAT_LABEL: Record<CheckCat, string> = {
  linetype: "線の種類",
  duplicate: "重複寸法",
  missing: "寸法の不足",
  tolerance: "公差",
  title: "表題欄",
  overlap: "注記の重なり",
};

export interface Finding {
  /** Stable key (category + subject) — the drill compares marks against it. */
  key: string;
  cat: CheckCat;
  msg: string;
  /** Anno id, view id or "__title" — selected / highlighted on the sheet. */
  target?: string;
  /** Sheet mm where the problem is (marker / drill hit test). */
  at?: Vec2;
  /** Suggested dimension that fixes a "missing" finding (used by 図面の自動作成). */
  fix?: DimAnno;
}

export interface CheckInput {
  doc: DrawingDoc;
  sheet: Sheet;
  geom: ReadonlyMap<string, ViewGeometry>;
}

type Circle = Extract<ViewGeometry["visible"][number], { t: "circle" }>;
type Arc = Extract<ViewGeometry["visible"][number], { t: "arc" }>;

const TOL = 0.01;
const eq = (a: number, b: number) => Math.abs(a - b) < TOL;

/** Orthographic view (looks along a model axis). */
export const isOrtho = (v: DView) => v.dir.filter((c) => Math.abs(c) > 1e-6).length === 1;
const isIso = (v: DView) => !isOrtho(v) && v.kind !== "section" && v.kind !== "detail";

/** Model axis (0..2) and sign of a unit view axis, null when oblique. */
function modelAxis(a: Vec3): { k: number; s: number } | null {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  for (let k = 0; k < 3; k++) if (Math.abs(a[k] / l) > 0.999) return { k, s: Math.sign(a[k]) };
  return null;
}

/** Interval measured along a model axis. */
interface Measure {
  k: number;
  lo: number;
  hi: number;
  id: string;
}

function axisOf(v: DView, which: "x" | "y") {
  return modelAxis(which === "x" ? v.xAxis : yAxisOf(v));
}

/** Linear (horizontal / vertical) measures of the dimensions, in model coordinates. */
function measuresOf(sheet: Sheet, views: Map<string, DView>): Measure[] {
  const out: Measure[] = [];
  for (const a of sheet.annos) {
    const v = views.get(a.type === "dim" || a.type === "ordinate" ? a.view : "");
    if (!v) continue;
    if (a.type === "dim") {
      if (a.kind !== "horizontal" && a.kind !== "vertical" && a.kind !== "linear") continue;
      const p = linearPoints(a);
      if (!p) continue;
      let which: "x" | "y" | null = a.kind === "horizontal" ? "x" : a.kind === "vertical" ? "y" : null;
      if (!which) which = eq(p[0][1], p[1][1]) ? "x" : eq(p[0][0], p[1][0]) ? "y" : null;
      if (!which) continue;
      const ax = axisOf(v, which);
      if (!ax) continue;
      const i = which === "x" ? 0 : 1;
      const c0 = ax.s * p[0][i], c1 = ax.s * p[1][i];
      out.push({ k: ax.k, lo: Math.min(c0, c1), hi: Math.max(c0, c1), id: a.id });
    } else if (a.type === "ordinate") {
      const ax = axisOf(v, a.axis);
      if (!ax) continue;
      const i = a.axis === "x" ? 0 : 1;
      for (const p of a.pts) {
        const c0 = ax.s * a.origin[i], c1 = ax.s * p[i];
        out.push({ k: ax.k, lo: Math.min(c0, c1), hi: Math.max(c0, c1), id: a.id });
      }
    }
  }
  return out;
}

const isDia = (a: Anno): a is DimAnno => a.type === "dim" && (a.kind === "hole" || a.kind === "diameter") && !a.text;
const noTol = (d: DimAnno) => !d.tol || d.tol.kind === "none";

function dedupeCircles(list: Circle[]): Circle[] {
  const out: Circle[] = [];
  for (const c of list) if (!out.some((u) => eq(u.c[0], c.c[0]) && eq(u.c[1], c.c[1]) && eq(u.r, c.r))) out.push(c);
  return out;
}

const fixId = (s: string) => `fix-${s}`;

/** Runs every rule on one sheet. */
export function checkSheet(inp: CheckInput): Finding[] {
  return [...lineTypes(inp), ...duplicates(inp), ...missing(inp), ...tolerances(inp), ...titleBlock(inp), ...overlaps(inp)];
}

// ----------------------------------------------------------------- line types

function lineTypes({ sheet, geom }: CheckInput): Finding[] {
  const out: Finding[] = [];
  const views = new Map(sheet.views.map((v) => [v.id, v]));
  for (const v of sheet.views) {
    const g = geom.get(v.id);
    const at: Vec2 | undefined = g ? [(viewBox(v, g)[0] + viewBox(v, g)[2]) / 2, viewBox(v, g)[1]] : undefined;
    if (v.kind === "section" && v.hidden) out.push({ key: `linetype:hidden-section:${v.id}`, cat: "linetype", msg: `断面図 ${v.label} にかくれ線 (破線) が表示されています — 断面図では原則かかない (JIS Z 8316)`, target: v.id, at });
    if (isIso(v) && v.hidden) out.push({ key: `linetype:hidden-iso:${v.id}`, cat: "linetype", msg: `${v.label || "等角図"} にかくれ線が表示されています — 立体図ではかくれ線を省く`, target: v.id, at });
    if ((v.kind === "base" || v.kind === "projected") && isOrtho(v) && !v.centerMarks && g?.visible.some((q) => q.t === "circle"))
      out.push({ key: `linetype:centermarks:${v.id}`, cat: "linetype", msg: `${v.label || "投影ビュー"} の穴に中心線 (細い一点鎖線) がありません`, target: v.id, at });
  }
  for (const a of sheet.annos) {
    if (a.type !== "centerline" || !a.lineType || a.lineType === "chain") continue;
    const v = views.get(a.view);
    out.push({
      key: `linetype:centerline:${a.id}`,
      cat: "linetype",
      msg: `中心線が${a.lineType === "solid" ? "実線" : "破線"}になっています — 中心線は細い一点鎖線 (JIS Z 8114)`,
      target: a.id,
      at: v ? toSheet(v, [(a.a[0] + a.b[0]) / 2, (a.a[1] + a.b[1]) / 2]) : undefined,
    });
  }
  return out;
}

// ----------------------------------------------------------------- duplicates

function dimAt(sheet: Sheet, d: DimAnno): Vec2 | undefined {
  const v = sheet.views.find((x) => x.id === d.view);
  return v ? toSheet(v, d.pos) : undefined;
}

function duplicates({ sheet }: CheckInput): Finding[] {
  const out: Finding[] = [];
  const views = new Map(sheet.views.map((v) => [v.id, v]));
  const ms = measuresOf(sheet, views).filter((m) => sheet.annos.some((a) => a.id === m.id && a.type === "dim"));
  const flagged = new Set<string>();
  ms.forEach((m, i) => {
    const prev = ms.slice(0, i).find((o) => o.id !== m.id && o.k === m.k && eq(o.lo, m.lo) && eq(o.hi, m.hi));
    if (!prev || flagged.has(m.id)) return;
    flagged.add(m.id);
    const d = sheet.annos.find((a) => a.id === m.id) as DimAnno;
    out.push({ key: `duplicate:${m.id}`, cat: "duplicate", msg: `寸法 ${+(m.hi - m.lo).toFixed(2)} が重複しています (同じ大きさを 2 か所以上に記入しない — JIS Z 8317)`, target: m.id, at: dimAt(sheet, d) });
  });
  const seen: DimAnno[] = [];
  for (const a of sheet.annos) {
    if (a.type !== "dim" || flagged.has(a.id)) continue;
    if (a.kind !== "hole" && a.kind !== "diameter" && a.kind !== "radius") continue;
    const same = seen.find((o) => o.view === a.view && (o.kind === "radius") === (a.kind === "radius") && (o.text ?? "") === (a.text ?? "") && eq(dimValue(o), dimValue(a)));
    seen.push(a);
    if (!same) continue;
    flagged.add(a.id);
    out.push({ key: `duplicate:${a.id}`, cat: "duplicate", msg: `${a.kind === "radius" ? "R" : "φ"}${+dimValue(a).toFixed(2)} が同じビューに重複しています (同径はまとめて n×φ で記入)`, target: a.id, at: dimAt(sheet, a) });
  }
  return out;
}

// -------------------------------------------------------------------- missing

function missing({ sheet, geom }: CheckInput): Finding[] {
  const out: Finding[] = [];
  const views = new Map(sheet.views.map((v) => [v.id, v]));
  const ms = measuresOf(sheet, views);
  const dims = sheet.annos.filter((a): a is DimAnno => a.type === "dim");
  const tabled = new Set(sheet.annos.filter((a) => a.type === "holetable").map((a) => (a as { view: string }).view));
  const ortho = sheet.views.filter((v) => (v.kind === "base" || v.kind === "projected") && isOrtho(v) && geom.has(v.id));
  ortho.sort((a, b) => Number(b.kind === "base") - Number(a.kind === "base"));
  const hasMeasure = (k: number, lo: number, hi: number) => ms.some((m) => m.k === k && eq(m.lo, lo) && eq(m.hi, hi));
  const hasEnd = (k: number, t: number) => ms.some((m) => m.k === k && (eq(m.lo, t) || eq(m.hi, t)));
  const done = new Set<string>();
  const AX = "XYZ";
  for (const v of ortho) {
    const g = geom.get(v.id)!;
    const [x0, y0, x1, y1] = g.bounds;
    const s = v.scale;
    const box = viewBox(v, g);
    // overall sizes
    for (const which of ["x", "y"] as const) {
      const ax = axisOf(v, which);
      if (!ax) continue;
      const [a0, a1] = which === "x" ? [x0, x1] : [y0, y1];
      const lo = Math.min(ax.s * a0, ax.s * a1), hi = Math.max(ax.s * a0, ax.s * a1);
      const key = `missing:size:${AX[ax.k]}`;
      if (done.has(key) || hi - lo < TOL) continue;
      done.add(key);
      if (hasMeasure(ax.k, lo, hi)) continue;
      const fix: DimAnno =
        which === "x"
          ? { id: fixId(key), type: "dim", view: v.id, kind: "horizontal", refs: [{ kind: "point", p: boundVertex(g, 0, "min", "max") }, { kind: "point", p: boundVertex(g, 0, "max", "max") }], pos: [(x0 + x1) / 2, y1 + 12 / s] }
          : { id: fixId(key), type: "dim", view: v.id, kind: "vertical", refs: [{ kind: "point", p: boundVertex(g, 1, "min", "max") }, { kind: "point", p: boundVertex(g, 1, "max", "max") }], pos: [x1 + 12 / s, (y0 + y1) / 2] };
      out.push({ key, cat: "missing", msg: `${AX[ax.k]} 方向の全体寸法 (${+(hi - lo).toFixed(2)}) がありません`, target: v.id, at: which === "x" ? [(box[0] + box[2]) / 2, box[3]] : [box[2], (box[1] + box[3]) / 2], fix });
    }
    // hole / boss diameters and positions
    const circles = dedupeCircles(g.visible.filter((q): q is Circle => q.t === "circle"));
    for (const c of circles) {
      const d = 2 * c.r;
      const dk = `missing:dia:${d.toFixed(2)}`;
      const sheetC = toSheet(v, c.c);
      if (!done.has(dk)) {
        done.add(dk);
        const ok = dims.some((a) => (a.kind === "hole" || a.kind === "diameter") && eq(dimValue(a), d)) || ms.some((m) => eq(m.hi - m.lo, d)) || tabled.has(v.id);
        if (!ok)
          out.push({
            key: dk,
            cat: "missing",
            msg: `穴径 φ${+d.toFixed(2)} の寸法がありません`,
            target: v.id,
            at: sheetC,
            fix: { id: fixId(dk), type: "dim", view: v.id, kind: "hole", refs: [{ kind: "circle", p: c.c, r: c.r }], pos: [c.c[0] + c.r + 8 / s, c.c[1] + c.r + 8 / s] },
          });
      }
      if (tabled.has(v.id)) continue;
      for (const which of ["x", "y"] as const) {
        const ax = axisOf(v, which);
        if (!ax) continue;
        const i = which === "x" ? 0 : 1;
        const t = ax.s * c.c[i];
        const [b0, b1] = which === "x" ? [x0, x1] : [y0, y1];
        if (eq(c.c[i], (b0 + b1) / 2)) continue; // on the centre line of the part (symmetric)
        const pk = `missing:pos:${AX[ax.k]}:${t.toFixed(2)}`;
        if (done.has(pk)) continue;
        done.add(pk);
        if (hasEnd(ax.k, t)) continue;
        const fix: DimAnno =
          which === "x"
            ? { id: fixId(pk), type: "dim", view: v.id, kind: "horizontal", refs: [{ kind: "point", p: boundVertex(g, 0, "min", "min") }, { kind: "circle", p: c.c, r: c.r }], pos: [(x0 + c.c[0]) / 2, y0 - 10 / s] }
            : { id: fixId(pk), type: "dim", view: v.id, kind: "vertical", refs: [{ kind: "point", p: boundVertex(g, 1, "min", "min") }, { kind: "circle", p: c.c, r: c.r }], pos: [x0 - 10 / s, (y0 + c.c[1]) / 2] };
        out.push({ key: pk, cat: "missing", msg: `φ${+d.toFixed(2)} の穴の ${AX[ax.k]} 方向の位置寸法がありません`, target: v.id, at: sheetC, fix });
      }
    }
    // fillet / corner radii (one per size)
    for (const a of g.visible.filter((q): q is Arc => q.t === "arc")) {
      const rk = `missing:r:${a.r.toFixed(2)}`;
      if (done.has(rk)) continue;
      done.add(rk);
      if (dims.some((d) => d.kind === "radius" && !d.text && eq(dimValue(d), a.r)) || dims.some((d) => (d.kind === "hole" || d.kind === "diameter") && eq(dimValue(d), 2 * a.r))) continue;
      const mid = (a.a0 + a.a1) / 2 + (a.a1 < a.a0 ? Math.PI : 0);
      const dd = a.r + 8 / s;
      out.push({
        key: rk,
        cat: "missing",
        msg: `R${+a.r.toFixed(2)} の寸法がありません`,
        target: v.id,
        at: toSheet(v, a.c),
        fix: { id: fixId(rk), type: "dim", view: v.id, kind: "radius", refs: [{ kind: "circle", p: a.c, r: a.r }], pos: [a.c[0] + Math.cos(mid) * dd, a.c[1] + Math.sin(mid) * dd] },
      });
    }
  }
  return out;
}

// ----------------------------------------------------------------- tolerances

function tolerances({ doc, sheet }: CheckInput): Finding[] {
  const out: Finding[] = [];
  const t = { ...doc.title, ...sheet.title };
  const dims = sheet.annos.filter((a): a is DimAnno => a.type === "dim");
  // はめあい径: diameter dimensions (not hole notes) mark fitted bores / shafts
  for (const d of dims)
    if (d.kind === "diameter" && isDia(d) && noTol(d))
      out.push({ key: `tolerance:fit:${d.id}`, cat: "tolerance", msg: `はめあい径 φ${+dimValue(d).toFixed(2)} に公差 (H7 / ±0.01 など) がありません`, target: d.id, at: dimAt(sheet, d) });
  if (!t.generalTol?.trim() && dims.some(noTol)) out.push({ key: "tolerance:general", cat: "tolerance", msg: "公差のない寸法がありますが、表題欄に普通公差 (JIS B 0405 など) の指示がありません", target: "__title" });
  const datums = new Set(sheet.annos.flatMap((a) => (a.type === "datum" ? [a.letter.trim()] : [])));
  for (const a of sheet.annos) {
    if (a.type !== "gdt") continue;
    const miss = a.datums.split(/[\s,|-]+/).filter((l) => l && !datums.has(l));
    if (miss.length) out.push({ key: `tolerance:datum:${a.id}`, cat: "tolerance", msg: `幾何公差のデータム ${miss.join("・")} が図面に指示されていません`, target: a.id, at: [a.x, a.y] });
  }
  return out;
}

// ---------------------------------------------------------------- title block

const TITLE_FIELDS: [keyof TitleBlock, string][] = [
  ["title", "名称"],
  ["number", "図番"],
  ["material", "材質"],
  ["designer", "設計者"],
  ["date", "日付"],
];

function titleBlock({ doc, sheet }: CheckInput): Finding[] {
  const out: Finding[] = [];
  const t = { ...doc.title, ...sheet.title };
  const [w, h] = sheetSize(sheet);
  const at: Vec2 = [w - 100, h - 30];
  for (const [k, label] of TITLE_FIELDS) {
    const v = String(t[k] ?? "").trim();
    if (!v || v === "—") out.push({ key: `title:${k}`, cat: "title", msg: `表題欄の「${label}」が空欄です`, target: "__title", at });
  }
  if (t.date?.trim() && !/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(t.date.trim())) out.push({ key: "title:date-format", cat: "title", msg: `表題欄の日付「${t.date}」が年月日の形式ではありません`, target: "__title", at });
  const base = sheet.views.find((v) => v.kind === "base");
  if (base && !SCALES.some((s) => Math.abs(s - base.scale) < 1e-9)) out.push({ key: "title:scale", cat: "title", msg: `尺度 ${+base.scale.toFixed(3)} は推奨尺度 (JIS Z 8314: 1:2, 1:5, 2:1 …) ではありません`, target: base.id, at });
  return out;
}

// ------------------------------------------------------------------- overlaps

interface Box {
  id: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Approximate sheet-mm box of an annotation's text (dimensions and notes). */
export function annoBox(sheet: Sheet, a: Anno): Box | null {
  if (a.type === "dim") {
    const v = sheet.views.find((x) => x.id === a.view);
    if (!v) return null;
    const p = toSheet(v, a.pos);
    const w = labelWidth(a), hh = 3.6;
    const leader = a.kind === "radius" || a.kind === "hole" || a.kind === "diameter";
    const cx = leader ? p[0] + w / 2 : p[0];
    if (a.kind === "vertical") return { id: a.id, x0: p[0] - hh / 2, y0: p[1] - w / 2, x1: p[0] + hh / 2, y1: p[1] + w / 2 };
    return { id: a.id, x0: cx - w / 2, y0: p[1] - hh / 2, x1: cx + w / 2, y1: p[1] + hh / 2 };
  }
  if (a.type === "note") {
    const size = a.size ?? 3.5;
    const lines = a.text.split("\n");
    const wide = Math.max(...lines.map((l) => [...l].reduce((n, ch) => n + (ch.charCodeAt(0) > 0xff ? 1 : 0.6), 0)));
    return { id: a.id, x0: a.x, y0: a.y - size, x1: a.x + wide * size, y1: a.y + (lines.length - 1) * size * 1.5 + size * 0.3 };
  }
  return null;
}

const hit = (a: Box, b: Box, m = 0.3) => a.x0 + m < b.x1 && b.x0 + m < a.x1 && a.y0 + m < b.y1 && b.y0 + m < a.y1;

function overlaps({ sheet, geom }: CheckInput): Finding[] {
  const out: Finding[] = [];
  const boxes = sheet.annos.map((a) => annoBox(sheet, a)).filter((b): b is Box => !!b);
  const [w, h] = sheetSize(sheet);
  const title: Box = { id: "__title", x0: w - 10 - 180, y0: h - 10 - 40, x1: w - 10, y1: h - 10 };
  const viewBoxes: Box[] = sheet.views.map((v) => {
    const b = viewBox(v, geom.get(v.id));
    return { id: v.id, x0: b[0], y0: b[1], x1: b[2], y1: b[3] };
  });
  const flagged = new Set<string>();
  boxes.forEach((b, i) => {
    const a = sheet.annos.find((x) => x.id === b.id)!;
    const own = a.type === "dim" ? a.view : a.type === "note" ? a.leader?.view : undefined;
    const other = boxes.slice(0, i).find((o) => hit(o, b));
    const view = viewBoxes.find((vb) => vb.id !== own && hit(vb, b, 0.5));
    const what = other ? "ほかの注記" : view ? "ほかのビュー" : hit(title, b) ? "表題欄" : null;
    if (!what || flagged.has(b.id)) return;
    flagged.add(b.id);
    out.push({ key: `overlap:${b.id}`, cat: "overlap", msg: `${a.type === "dim" ? "寸法" : "注記"}の文字が${what}と重なっています`, target: b.id, at: [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2] });
  });
  return out;
}
