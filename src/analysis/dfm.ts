// 段階 7 DFM (加工しやすさ判定): rule-based checks on the display meshes.
//   切削 (machining): deep narrow pockets vs tool L/D, sharp internal corners (EDM), thin
//                    walls, hole depth / diameter, non-standard hole sizes, faces no setup reaches
//   樹脂 (moulding):  wall thickness uniformity, draft (analysis/draft.ts), rib and boss
//                    thickness ratios, thick sections (sink marks)
// Sheet metal rules are in dfmSheet.ts. Every issue names the faces to highlight and a fix.

import { draftAnalysis } from "./draft";
import { facePoints, localThickness, meshModel, sharpEdges, triCentroid, visible, V3, type DfmMesh, type FaceStat, type MeshModel } from "./dfmMesh";

type Vec3 = [number, number, number];

export type DfmCategory = "machining" | "sheet" | "molding";
export type DfmSeverity = "error" | "warning" | "info";

export interface DfmIssue {
  rule: string;
  category: DfmCategory;
  severity: DfmSeverity;
  title: string;
  message: string;
  fix: string;
  faces: { body: number; face: number }[];
  /** Measured value and the limit it was checked against. */
  value?: number;
  limit?: number;
  /** Points (world) for issues without faces (sheet metal). */
  at?: Vec3[];
}

export const DFM_CATEGORY_LABELS: Record<DfmCategory, string> = { machining: "切削", sheet: "板金", molding: "樹脂成形" };
export const DFM_SEVERITY_LABELS: Record<DfmSeverity, string> = { error: "エラー", warning: "警告", info: "情報" };

export const DFM_RULES: Record<string, { category: DfmCategory; title: string }> = {
  "deep-pocket": { category: "machining", title: "深く狭いポケット" },
  "sharp-corner": { category: "machining", title: "鋭い内角 (放電加工が必要)" },
  "thin-wall": { category: "machining", title: "薄肉" },
  "hole-depth": { category: "machining", title: "深穴 (深さ / 径)" },
  "hole-size": { category: "machining", title: "非標準の穴径" },
  "unreachable": { category: "machining", title: "どのセットアップからも届かない面" },
  "min-flange": { category: "sheet", title: "フランジが短い" },
  "hole-bend": { category: "sheet", title: "穴と曲げ線が近い" },
  "bend-radius": { category: "sheet", title: "曲げ半径と板厚" },
  "relief": { category: "sheet", title: "曲げ逃がしが必要" },
  "wall-uniformity": { category: "molding", title: "肉厚の不均一" },
  "draft": { category: "molding", title: "抜き勾配" },
  "rib": { category: "molding", title: "リブの厚さ" },
  "boss": { category: "molding", title: "ボスの肉厚" },
  "sink": { category: "molding", title: "ヒケのリスク (厚肉部)" },
};

/** Preferred drill / reamer sizes (mm) incl. tap drills and ISO 273 clearance holes. */
export const STANDARD_HOLES = [1, 1.5, 1.6, 2, 2.4, 2.5, 2.9, 3, 3.3, 3.4, 3.5, 4, 4.2, 4.5, 5, 5.5, 6, 6.6, 6.8, 7, 8, 8.5, 9, 10, 10.2, 11, 12, 13, 13.5, 14, 15, 16, 17.5, 18, 20, 22, 24, 25, 26, 30];

export interface MachiningOptions {
  /** Tool approach directions (one per setup). */
  setups: Vec3[];
  minWall: number;
  /** Pocket depth / width above which a long tool is needed (warning) / not practical (error). */
  pocketWarn: number;
  pocketError: number;
  holeWarn: number;
  holeError: number;
}

export interface MoldingOptions {
  pull: Vec3;
  minDraft: number;
  /** Nominal wall (mm); 0 = estimated from the model. */
  nominal: number;
  ribRatio: number;
  bossRatio: number;
  sinkRatio: number;
  thinRatio: number;
}

export const DEFAULT_MACHINING: MachiningOptions = { setups: [[0, 0, 1], [0, 0, -1]], minWall: 1, pocketWarn: 3, pocketError: 6, holeWarn: 5, holeError: 10 };
export const DEFAULT_MOLDING: MoldingOptions = { pull: [0, 0, 1], minDraft: 1, nominal: 0, ribRatio: 0.6, bossRatio: 0.7, sinkRatio: 1.5, thinRatio: 0.6 };

const fmt = (n: number, d = 2) => (+n.toFixed(d)).toString();
const ref = (f: FaceStat) => ({ body: f.body, face: f.face });

// ------------------------------------------------------------------ holes ---

interface Cyl {
  f: FaceStat;
  r: number;
  axis: Vec3;
  origin: Vec3;
  concave: boolean;
  depth: number;
  coverage: number;
}

function cylinders(m: MeshModel): Cyl[] {
  const out: Cyl[] = [];
  for (const f of m.faces) {
    const ax = f.info.axis;
    if (!ax || (f.info.type !== "CYLINDRE" && f.info.type !== "CYLINDER") || !f.tris.length) continue;
    const d = V3.norm(ax.dir);
    let tMin = Infinity, tMax = -Infinity, conc = 0;
    for (const t of f.tris) {
      for (const p of [t.a, t.b, t.c]) {
        const s = V3.dot(V3.sub(p, ax.origin), d);
        (tMin = Math.min(tMin, s)), (tMax = Math.max(tMax, s));
      }
      const c = triCentroid(t);
      const rel = V3.sub(c, ax.origin);
      const radial = V3.sub(rel, [d[0] * V3.dot(rel, d), d[1] * V3.dot(rel, d), d[2] * V3.dot(rel, d)]);
      conc += V3.dot(t.n, radial) < 0 ? t.area : -t.area;
    }
    const depth = tMax - tMin;
    out.push({ f, r: ax.radius, axis: d, origin: ax.origin, concave: conc > 0, depth, coverage: depth > 0 ? f.area / (2 * Math.PI * ax.radius * depth) : 0 });
  }
  return out;
}

// -------------------------------------------------------------- machining ---

export function machiningChecks(bodies: DfmMesh[], opt: MachiningOptions = DEFAULT_MACHINING, model?: MeshModel): DfmIssue[] {
  const m = model ?? meshModel(bodies);
  const issues: DfmIssue[] = [];
  const setups = opt.setups.map(V3.norm);
  const push = (rule: string, severity: DfmSeverity, message: string, fix: string, faces: FaceStat[], value?: number, limit?: number) =>
    issues.push({ rule, category: "machining", severity, title: DFM_RULES[rule].title, message, fix, faces: faces.map(ref), value, limit });

  // holes
  for (const c of cylinders(m)) {
    if (!c.concave || c.coverage < 0.9) continue;
    const d = 2 * c.r, ratio = c.depth / d;
    if (ratio > opt.holeWarn)
      push("hole-depth", ratio > opt.holeError ? "error" : "warning", `穴 Ø${fmt(d)} の深さ ${fmt(c.depth, 1)} mm は径の ${fmt(ratio, 1)} 倍です (目安 ${opt.holeWarn} 倍以下)。`, ratio > opt.holeError ? "ガンドリル加工になります。穴を浅くするか、両側から加工できる通し穴にします。" : "ステップ送り (ペック) の深穴加工になります。径を大きくするか深さを減らします。", [c.f], ratio, opt.holeWarn);
    if (!STANDARD_HOLES.some((s) => Math.abs(s - d) <= 0.02))
      push("hole-size", "info", `穴径 Ø${fmt(d, 3)} は標準のドリル径ではありません。`, `標準径 (例: Ø${STANDARD_HOLES.reduce((b, s) => (Math.abs(s - d) < Math.abs(b - d) ? s : b), STANDARD_HOLES[0])}) に変えると、ドリル 1 本で加工できます (リーマ・ボーリングが不要)。`, [c.f], d);
  }

  // sharp internal corners parallel to a tool axis
  for (const e of sharpEdges(m, 60)) {
    if (!e.concave || e.length < 1e-3) continue;
    const along = setups.find((s) => Math.abs(V3.dot(s, e.dir)) > 0.99);
    if (!along) continue;
    const fa = m.faces.find((f) => f.body === e.body && f.face === e.faces[0])!, fb = m.faces.find((f) => f.body === e.body && f.face === e.faces[1])!;
    const n1 = fa.tris[0]?.n, n2 = fb.tris[0]?.n;
    if (!n1 || !n2) continue;
    // a floor facing another setup makes the edge a floor / wall corner from there
    const floorElsewhere = setups.some((t) => Math.abs(V3.dot(t, e.dir)) < 0.01 && (V3.dot(n1, t) > 0.999 || V3.dot(n2, t) > 0.999));
    if (floorElsewhere) continue;
    push("sharp-corner", "warning", `工具軸に平行な内角 (長さ ${fmt(e.length, 1)} mm) が丸められていません。エンドミルでは R が残ります。`, "内角に R (工具半径以上、例: 深さの 1/6 以上) を付けるか、放電加工 (ワイヤ / 型彫り) を指定します。", [fa, fb], e.length);
  }

  // deep narrow pockets
  for (const s of setups) {
    const top = Math.max(...m.tris.flatMap((t) => [t.a, t.b, t.c].map((p) => V3.dot(p, s))));
    for (const f of m.faces) {
      if (f.info.type !== "PLANE" || !f.tris.length) continue;
      const tri = [...f.tris].sort((a, b) => b.area - a.area)[0];
      if (V3.dot(tri.n, s) < 0.999) continue;
      const c = triCentroid(tri);
      const depth = top - V3.dot(c, s);
      if (depth < 0.5 || !visible(m, tri, s)) continue;
      const q: Vec3 = [c[0] + s[0] * Math.min(depth / 2, 0.5), c[1] + s[1] * Math.min(depth / 2, 0.5), c[2] + s[2] * Math.min(depth / 2, 0.5)];
      const a: Vec3 = Math.abs(s[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const u = V3.norm(V3.cross(s, a)), v = V3.cross(s, u);
      let width = Infinity;
      for (let k = 0; k < 4; k++) {
        const th = (k * Math.PI) / 4;
        const d: Vec3 = [u[0] * Math.cos(th) + v[0] * Math.sin(th), u[1] * Math.cos(th) + v[1] * Math.sin(th), u[2] * Math.cos(th) + v[2] * Math.sin(th)];
        const h1 = m.bvh.cast(q, d, 0), h2 = m.bvh.cast(q, [-d[0], -d[1], -d[2]], 0);
        if (h1 && h2) width = Math.min(width, h1.t + h2.t);
      }
      if (!Number.isFinite(width) || width <= 0) continue;
      const ratio = depth / width;
      if (ratio > opt.pocketWarn)
        push("deep-pocket", ratio > opt.pocketError ? "error" : "warning", `ポケットの深さ ${fmt(depth, 1)} mm に対して幅 ${fmt(width, 1)} mm (深さ / 幅 = ${fmt(ratio, 1)})。工具径 Ø${fmt(width, 1)} 以下で突き出し ${fmt(depth, 1)} mm 以上が必要です。`, ratio > opt.pocketError ? "幅を広げるか浅くします。届かない場合は放電加工か、部品を分割します。" : "工具の L/D が大きく、たわみ・びびりが出ます。幅を広げるか、深さを減らします (目安 L/D ≤ 3)。", [f], ratio, opt.pocketWarn);
    }
  }

  // thin walls
  for (const f of m.faces) {
    if (!f.tris.length) continue;
    let tmin = Infinity;
    for (const { p, tri } of facePoints(f, 8)) tmin = Math.min(tmin, localThickness(m, p, tri.n).t);
    if (tmin < opt.minWall - 1e-6) push("thin-wall", tmin < opt.minWall / 2 ? "error" : "warning", `肉厚 ${fmt(tmin)} mm は最小 ${opt.minWall} mm を下回ります。`, "肉厚を増やすか、加工時に裏当て・低い切込みで加工します (びびり・変形)。", [f], tmin, opt.minWall);
  }

  // faces no setup reaches
  for (const f of m.faces) {
    if (!f.tris.length) continue;
    const reach = facePoints(f, 6).some(({ tri }) => setups.some((s) => V3.dot(tri.n, s) > -0.01 && visible(m, tri, s)));
    if (!reach) push("unreachable", "warning", `この面はどのセットアップ (${setups.map((s) => dirName(s)).join("・")}) からも工具が届きません (アンダーカット)。`, "セットアップを追加する (横から・5 軸)、T スロットカッタ等の特殊工具を指定する、または形状を変えます。", [f]);
  }
  return dedupe(issues);
}

export function dirName(d: Vec3): string {
  const k = [0, 1, 2].reduce((a, b) => (Math.abs(d[b]) > Math.abs(d[a]) ? b : a), 0);
  return `${d[k] >= 0 ? "+" : "−"}${"XYZ"[k]}`;
}

/** Merge issues of the same rule that share all faces. */
function dedupe(issues: DfmIssue[]): DfmIssue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const k = `${i.rule}|${i.faces.map((f) => `${f.body}:${f.face}`).sort().join(",")}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------------------------------------------------------------- moulding ---

interface FaceThick {
  f: FaceStat;
  tmin: number;
  tmax: number;
  tmed: number;
  /** Width-limited sample (rib top) with its width and the side hits. */
  rib?: { width: number; interior: boolean };
}

function thickness(m: MeshModel): FaceThick[] {
  const out: FaceThick[] = [];
  for (const f of m.faces) {
    if (!f.tris.length) continue;
    const ts: number[] = [];
    let rib: FaceThick["rib"];
    for (const { p, tri } of facePoints(f, 24)) {
      const r = localThickness(m, p, tri.n);
      if (!Number.isFinite(r.t)) continue;
      ts.push(r.t);
      if (r.width < r.normal * 0.7 && r.hits.length === 2 && !rib) {
        // both side faces look onto material (an inner rib), not out of the part (a wall rim)
        // (flat side walls only: the top of a boss is an annulus between cylinders)
        const interior = r.hits.every((h) => !visible(m, h.tri, h.tri.n) && m.faces.find((x) => x.body === h.tri.body && x.face === h.tri.face)?.info.type === "PLANE");
        rib = { width: r.width, interior };
      }
    }
    if (!ts.length) continue;
    ts.sort((a, b) => a - b);
    out.push({ f, tmin: ts[0], tmax: ts[ts.length - 1], tmed: ts[ts.length >> 1], rib });
  }
  return out;
}

/** Area-weighted median of the faces' median thickness. */
function nominalOf(ft: FaceThick[]): number {
  const s = [...ft].filter((x) => !x.rib).sort((a, b) => a.tmed - b.tmed);
  const tot = s.reduce((a, x) => a + x.f.area, 0);
  let acc = 0;
  for (const x of s) if ((acc += x.f.area) >= tot / 2) return x.tmed;
  return s[s.length - 1]?.tmed ?? 0;
}

export function moldingChecks(bodies: DfmMesh[], opt: MoldingOptions = DEFAULT_MOLDING, model?: MeshModel): { issues: DfmIssue[]; nominal: number } {
  const m = model ?? meshModel(bodies);
  const issues: DfmIssue[] = [];
  const push = (rule: string, severity: DfmSeverity, message: string, fix: string, faces: FaceStat[], value?: number, limit?: number) =>
    issues.push({ rule, category: "molding", severity, title: DFM_RULES[rule].title, message, fix, faces: faces.map(ref), value, limit });
  const ft = thickness(m);
  const nominal = opt.nominal > 0 ? opt.nominal : nominalOf(ft);

  for (const x of ft) {
    if (x.rib?.interior) {
      const ratio = x.rib.width / nominal;
      if (ratio > opt.ribRatio + 1e-6) push("rib", "warning", `リブ厚 ${fmt(x.rib.width)} mm は基本肉厚 ${fmt(nominal)} mm の ${fmt(ratio * 100, 0)} % です (目安 ${fmt(opt.ribRatio * 100, 0)} % 以下)。付け根の反対面にヒケが出ます。`, `リブ厚を ${fmt(nominal * opt.ribRatio)} mm 以下にし、必要な剛性は本数・高さで確保します。`, [x.f], ratio, opt.ribRatio);
      continue;
    }
    if (x.rib) continue;
    if (x.tmax > opt.sinkRatio * nominal + 1e-6) push("sink", "warning", `局所肉厚 ${fmt(x.tmax)} mm は基本肉厚 ${fmt(nominal)} mm の ${fmt(x.tmax / nominal, 1)} 倍です。ヒケ・ボイドが出やすい厚肉部です。`, "肉抜き (コア抜き) して肉厚をそろえます。", [x.f], x.tmax / nominal, opt.sinkRatio);
    if (x.tmin < opt.thinRatio * nominal - 1e-6) push("wall-uniformity", "warning", `肉厚 ${fmt(x.tmin)} mm が基本肉厚 ${fmt(nominal)} mm より大きく薄くなっています (${fmt((x.tmin / nominal) * 100, 0)} %)。充填不良・ウェルドの原因になります。`, `肉厚の変化を基本肉厚の ±25 % 以内にし、変わる所はなだらかに (3:1 のテーパ) つなぎます。`, [x.f], x.tmin / nominal, opt.thinRatio);
  }

  // bosses: convex cylinders along the pull direction
  const pull = V3.norm(opt.pull);
  const cyl = cylinders(m);
  for (const c of cyl) {
    if (c.concave || Math.abs(V3.dot(c.axis, pull)) < 0.95) continue;
    const inner = cyl.find((h) => h.concave && h.r < c.r && h.f.body === c.f.body && Math.abs(V3.dot(h.axis, c.axis)) > 0.999 && V3.len(V3.cross(V3.sub(h.origin, c.origin), c.axis)) < 1e-3);
    const wall = inner ? c.r - inner.r : c.r;
    const ratio = wall / nominal;
    if (ratio > opt.bossRatio + 1e-6)
      push("boss", "warning", inner ? `ボスの肉厚 ${fmt(wall)} mm は基本肉厚の ${fmt(ratio * 100, 0)} % です (目安 ${fmt(opt.bossRatio * 100, 0)} % 以下)。` : `中実のボス (Ø${fmt(2 * c.r)}) は厚肉になりヒケが出ます。`, inner ? `外径を Ø${fmt(2 * (inner.r + nominal * opt.bossRatio))} 以下にし、リブ (ガセット) で補強します。` : "中心に穴 (コア) をあけて肉厚を基本肉厚の 60〜70 % にします。", inner ? [c.f, inner.f] : [c.f], ratio, opt.bossRatio);
  }

  // draft (analysis/draft.ts)
  const dr = draftAnalysis(bodies, { pull, threshold: opt.minDraft, undercut: true });
  const byFace = (cls: string) => dr.faces.filter((f) => f.cls === cls).map((f) => m.faces.find((x) => x.body === f.body && x.face === f.face)!).filter(Boolean);
  const ins = byFace("insufficient");
  if (ins.length) push("draft", "warning", `${ins.length} 面の抜き勾配が ${opt.minDraft}° 未満です。`, `型抜き方向 ${dirName(pull)} に対して ${opt.minDraft}° 以上 (シボ面は 3° 以上) の勾配を付けます。`, ins, ins.length, opt.minDraft);
  const und = byFace("undercut");
  if (und.length) push("draft", "error", `${und.length} 面がアンダーカットです (型が抜けません)。`, "スライドコア・傾斜ピンを使うか、形状を型抜き方向から見える形に変えます。", und, und.length);
  const st = byFace("straddle");
  if (st.length) push("draft", "info", `${st.length} 面が型の分割面をまたいでいます。`, "パーティングラインで面を分割するか、勾配の向きをそろえます。", st, st.length);
  return { issues, nominal };
}
