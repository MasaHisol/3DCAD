// 段階 7 DFM: sheet metal rules on the flat pattern — flange length vs the die, hole to bend
// distance, inner bend radius vs thickness (material table), bend relief at bend lines that end
// inside the material (reflex corners of the base face).

import type { Vec2 } from "../core/types";
import { minFlange, standardV, type BendMaterial } from "../sheetmetal/bendTables";
import type { FlatPattern, SheetStyle } from "../sheetmetal/sheet";
import { DFM_RULES, type DfmIssue, type DfmSeverity } from "./dfm";

export interface SheetDfmOptions {
  material: BendMaterial;
  /** Die V opening (mm); default the standard V for the thickness. */
  v?: number;
  /** Bend relief cut in the flat pattern. */
  bendRelief?: boolean;
}

export interface SheetIssue extends DfmIssue {
  /** Sketch-plane points (base face plane) to highlight. */
  uv: Vec2[];
}

const fmt = (n: number, d = 2) => (+n.toFixed(d)).toString();

function ptSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy || 1e-18;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

export function sheetChecks(fp: FlatPattern, s: SheetStyle, opt: SheetDfmOptions): SheetIssue[] {
  const out: SheetIssue[] = [];
  const T = s.thickness, R = s.radius;
  const V = opt.v ?? standardV(T);
  const push = (rule: string, severity: DfmSeverity, message: string, fix: string, uv: Vec2[], value?: number, limit?: number) =>
    out.push({ rule, category: "sheet", severity, title: DFM_RULES[rule].title, message, fix, faces: [], uv, value, limit });
  const mid = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

  // bend radius vs thickness
  const rt = R / T;
  if (rt < opt.material.minRT - 1e-9)
    push("bend-radius", rt === 0 ? "error" : "warning", `内側曲げ半径 R${fmt(R)} は板厚 ${fmt(T)} mm の ${fmt(rt, 2)} 倍です。${opt.material.name} は ${opt.material.minRT} T 以上が目安で、外側に割れが出ます。`, `曲げ半径を ${fmt(opt.material.minRT * T)} mm 以上にします (圧延方向と直角に曲げると割れにくくなります)。`, fp.bends.map((b) => mid(b.a, b.b)), rt, opt.material.minRT);
  else if (rt > 8 && fp.bends.length)
    push("bend-radius", "info", `曲げ半径 R${fmt(R)} は板厚の ${fmt(rt, 1)} 倍と大きく、スプリングバックが大きくなります。`, "R を小さくするか、R 曲げ用の金型・ボトミングを指定します。", fp.bends.map((b) => mid(b.a, b.b)), rt, 8);

  // flange length vs die shoulder
  const need = minFlange(V);
  fp.bends.forEach((b, i) => {
    const flat = (b.leg ?? 0) + (b.ba ?? 0) / 2;
    if (b.leg !== undefined && flat < need - 1e-9)
      push("min-flange", "error", `曲げ ${i + 1} のフランジ (曲げ線から ${fmt(flat, 1)} mm) は V 幅 ${V} mm のダイの肩に掛かりません (最小 ${fmt(need, 1)} mm)。`, `フランジを ${fmt(need, 1)} mm 以上にするか、V 幅 ${fmt(flat / 0.7, 1)} mm 以下の金型を使います (板厚の 6 倍程度まで)。`, [mid(b.a, b.b)], flat, need);
  });

  // holes near bends
  const nh = fp.holeCount ?? 0;
  const minDist = 2 * T + R;
  for (let k = 1; k <= nh; k++) {
    const hole = fp.outlines[k];
    fp.bends.forEach((b, i) => {
      if (!b.edge) return;
      // the bend zone starts at the base edge (e) and the bend is formed R + T beside it
      const d = Math.min(...hole.map((p) => ptSeg(p, b.edge!.a, b.edge!.b)));
      if (d < minDist - 1e-9) {
        const c = hole.reduce<Vec2>((a, p) => [a[0] + p[0] / hole.length, a[1] + p[1] / hole.length], [0, 0]);
        push("hole-bend", "warning", `穴が曲げ ${i + 1} の曲げ始めから ${fmt(d, 1)} mm にあります (目安 2T + R = ${fmt(minDist, 1)} mm 以上)。曲げで穴が変形します。`, `穴を ${fmt(minDist, 1)} mm 以上離すか、曲げた後に穴をあけます (または逃がしの長穴を追加)。`, [c], d, minDist);
      }
    });
  }

  // bend lines ending at a reflex corner of the base tear without a relief
  if (!opt.bendRelief) {
    const base = fp.outlines[0];
    let area = 0;
    for (let i = 0; i < base.length; i++) {
      const q = base[(i + 1) % base.length];
      area += base[i][0] * q[1] - q[0] * base[i][1];
    }
    const ccw = area > 0;
    base.forEach((p, i) => {
      const a = base[(i + base.length - 1) % base.length], c = base[(i + 1) % base.length];
      const cr = (p[0] - a[0]) * (c[1] - p[1]) - (p[1] - a[1]) * (c[0] - p[0]);
      const reflex = ccw ? cr < -1e-9 : cr > 1e-9;
      if (!reflex) return;
      fp.bends.forEach((b, j) => {
        if (!b.edge) return;
        const hit = [b.edge.a, b.edge.b].some((e) => Math.hypot(e[0] - p[0], e[1] - p[1]) < 1e-6);
        if (hit) push("relief", "warning", `曲げ ${j + 1} の曲げ線が入隅 (${fmt(p[0], 1)}, ${fmt(p[1], 1)}) で材料の中に終わっています。曲げ逃がしがないと角が裂けます。`, `幅 ${fmt(T)} mm 以上・深さ ${fmt(T + R)} mm 以上の曲げ逃がし (展開パターンの「曲げ逃がし」) を付けます。`, [p]);
      });
    });
  }
  return out;
}
