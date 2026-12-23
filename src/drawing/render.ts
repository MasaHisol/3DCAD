// Renders a drawing sheet to SVG (sheet millimetres, y down). The same markup
// is shown in the editor, printed to PDF and converted to DXF.

import type { Vec2 } from "../core/types";
import type { Seg2, ViewGeometry } from "../kernel/protocol";
import { holeTable } from "./annolayout";
import { formatNumber } from "../core/expr";
import { breakBands, cuttingLine, dimText, dimValue, holeThread, linearPoints, sameCircles, toSheet } from "./geom";
import { scaleText, sheetSize, type Anno, type DimAnno, type DrawingDoc, type DView, type Sheet } from "./types";

export interface BomRow {
  item: number;
  name: string;
  qty: number;
  material: string;
  note: string;
}

export interface RenderCtx {
  doc: DrawingDoc;
  sheet: Sheet;
  geom: Map<string, ViewGeometry>;
  bom: BomRow[];
  /** Placement index -> BOM item number (balloons). */
  itemOfTag: (tag: number) => number | undefined;
  selected?: Set<string>;
  sheetIndex: number;
  /** Revision history (改訂表), oldest first. */
  revisions?: { rev: string; date: string; note: string; author: string }[];
}

const W = { thick: 0.5, thin: 0.25, fine: 0.18, border: 0.7 };
const FONT = `'Yu Gothic UI','Hiragino Sans','Noto Sans CJK JP','Noto Sans JP',sans-serif`;
const f = (n: number) => (Math.abs(n) < 1e-9 ? "0" : n.toFixed(3).replace(/\.?0+$/, ""));
const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

function segPath(v: DView, s: Seg2): string {
  const P = (p: Vec2) => {
    const q = toSheet(v, p);
    return `${f(q[0])} ${f(q[1])}`;
  };
  if (s.t === "line") return `M${P(s.a)}L${P(s.b)}`;
  if (s.t === "poly") return "M" + s.pts.map(P).join("L");
  const r = s.r * v.scale;
  if (s.t === "circle") {
    const c = toSheet(v, s.c);
    return `M${f(c[0] + r)} ${f(c[1])}A${f(r)} ${f(r)} 0 1 0 ${f(c[0] - r)} ${f(c[1])}A${f(r)} ${f(r)} 0 1 0 ${f(c[0] + r)} ${f(c[1])}`;
  }
  const a: Vec2 = [s.c[0] + s.r * Math.cos(s.a0), s.c[1] + s.r * Math.sin(s.a0)];
  const b: Vec2 = [s.c[0] + s.r * Math.cos(s.a1), s.c[1] + s.r * Math.sin(s.a1)];
  let span = s.a1 - s.a0;
  while (span < 0) span += 2 * Math.PI;
  // view CCW becomes sheet CW (y flipped) -> sweep flag 0
  return `M${P(a)}A${f(r)} ${f(r)} 0 ${span > Math.PI ? 1 : 0} 0 ${P(b)}`;
}

function arrow(tip: Vec2, from: Vec2, len = 3, wid = 0.9): string {
  const dx = tip[0] - from[0], dy = tip[1] - from[1];
  const l = Math.hypot(dx, dy) || 1;
  const ux = dx / l, uy = dy / l;
  const bx = tip[0] - ux * len, by = tip[1] - uy * len;
  return `<path d="M${f(tip[0])} ${f(tip[1])}L${f(bx - uy * wid)} ${f(by + ux * wid)}L${f(bx + uy * wid)} ${f(by - ux * wid)}Z" fill="#000" stroke="none"/>`;
}

function text(x: number, y: number, s: string, size = 3.5, anchor: "start" | "middle" | "end" = "middle", rot = 0, extra = ""): string {
  const tr = rot ? ` transform="rotate(${f(rot)} ${f(x)} ${f(y)})"` : "";
  return `<text x="${f(x)}" y="${f(y)}" font-size="${size}" text-anchor="${anchor}" font-family="${FONT}"${/\bfill=/.test(extra) ? "" : ' fill="#000"'} stroke="none"${tr}${extra}>${esc(s)}</text>`;
}

/** Dimension text block with optional stacked deviations / box / parentheses. */
function dimLabel(d: DimAnno, x: number, y: number, rot: number, holes: number): string {
  const t = dimText(d, holes);
  const size = 3.5;
  const main = t.paren ? `(${t.main})` : t.main;
  let out = text(x, y, main, size, "middle", rot);
  const w = main.length * size * 0.62;
  if (t.boxed) {
    out += `<rect x="${f(x - w / 2 - 1)}" y="${f(y - size - 0.6)}" width="${f(w + 2)}" height="${f(size + 1.8)}" fill="none" stroke="#000" stroke-width="${W.fine}"${rot ? ` transform="rotate(${f(rot)} ${f(x)} ${f(y)})"` : ""}/>`;
  }
  if (t.upper || t.lower) {
    const tr = rot ? ` transform="rotate(${f(rot)} ${f(x)} ${f(y)})"` : "";
    out += `<g${tr}>${text(x + w / 2 + 0.8, y - size * 0.55, t.upper ?? "", 2.5, "start")}${text(x + w / 2 + 0.8, y + 0.4, t.lower ?? "", 2.5, "start")}</g>`;
  }
  return out;
}

function renderDim(d: DimAnno, v: DView, g: ViewGeometry | undefined): string {
  const S = (p: Vec2) => toSheet(v, p);
  const P = S(d.pos);
  const parts: string[] = [];
  const line = (a: Vec2, b: Vec2) => parts.push(`<path d="M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}"/>`);
  const holes = d.kind === "hole" && g ? sameCircles(g, d.refs[0]?.r ?? 0) : 1;
  const thr = d.kind === "hole" ? holeThread(g, d.refs[0]) : null;
  if (d.kind === "diameter" || d.kind === "radius" || d.kind === "hole") {
    const r0 = d.refs[0];
    if (!r0) return "";
    const C = S(r0.p), r = (r0.r ?? 0) * v.scale;
    const dx = P[0] - C[0], dy = P[1] - C[1];
    const l = Math.hypot(dx, dy) || 1;
    const ux = dx / l, uy = dy / l;
    const edge: Vec2 = [C[0] + ux * r, C[1] + uy * r];
    if (d.kind === "diameter" && l < r) {
      // inside: full diameter line with two arrows
      const e2: Vec2 = [C[0] - ux * r, C[1] - uy * r];
      line(e2, edge);
      parts.push(arrow(edge, C), arrow(e2, C));
      const rot = (Math.atan2(uy, ux) * 180) / Math.PI;
      const rr = rot > 90 || rot < -90 ? rot + 180 : rot;
      parts.push(dimLabel(d, P[0], P[1] - 1, rr, holes));
    } else {
      const start: Vec2 = d.kind === "radius" ? C : edge;
      line(d.kind === "radius" ? C : edge, P);
      parts.push(arrow(edge, d.kind === "radius" ? C : P));
      const label = dimText(d, holes, thr).main;
      const sh = Math.max(8, label.length * 2.2 + 2);
      const dir = ux >= 0 ? 1 : -1;
      const E: Vec2 = [P[0] + dir * sh, P[1]];
      line(P, E);
      parts.push(dimLabel(d, (P[0] + E[0]) / 2, P[1] - 1, 0, holes));
      void start;
    }
  } else if (d.kind === "angle") {
    const [l1, l2] = d.refs;
    if (!l1?.p2 || !l2?.p2) return "";
    const a1 = S(l1.p), b1 = S(l1.p2), a2 = S(l2.p), b2 = S(l2.p2);
    const den = (a1[0] - b1[0]) * (a2[1] - b2[1]) - (a1[1] - b1[1]) * (a2[0] - b2[0]);
    if (Math.abs(den) < 1e-9) return "";
    const t = ((a1[0] - a2[0]) * (a2[1] - b2[1]) - (a1[1] - a2[1]) * (a2[0] - b2[0])) / den;
    const X: Vec2 = [a1[0] + t * (b1[0] - a1[0]), a1[1] + t * (b1[1] - a1[1])];
    const R = Math.hypot(P[0] - X[0], P[1] - X[1]);
    const la = Math.atan2(P[1] - X[1], P[0] - X[0]);
    const nrm = (x: number) => ((x % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
    const pick = (a: Vec2, b: Vec2) => {
      const ds = [Math.atan2(b[1] - a[1], b[0] - a[0]), Math.atan2(a[1] - b[1], a[0] - b[0])];
      return ds.reduce((p, c) => (Math.abs(nrm(c - la)) < Math.abs(nrm(p - la)) ? c : p));
    };
    let s = pick(a1, b1), e = pick(a2, b2);
    if (nrm(e - s) < 0) [s, e] = [e, s];
    const span = nrm(e - s);
    const A: Vec2 = [X[0] + R * Math.cos(s), X[1] + R * Math.sin(s)], B: Vec2 = [X[0] + R * Math.cos(s + span), X[1] + R * Math.sin(s + span)];
    parts.push(`<path d="M${f(A[0])} ${f(A[1])}A${f(R)} ${f(R)} 0 0 1 ${f(B[0])} ${f(B[1])}"/>`);
    const tA: Vec2 = [A[0] - Math.sin(s) * 3, A[1] + Math.cos(s) * 3], tB: Vec2 = [B[0] + Math.sin(s + span) * 3, B[1] - Math.cos(s + span) * 3];
    parts.push(arrow(A, tA), arrow(B, tB));
    parts.push(dimLabel(d, P[0], P[1], 0, 1));
  } else {
    const pts = linearPoints(d);
    if (!pts) return "";
    const A = S(pts[0]), B = S(pts[1]);
    let dir: Vec2;
    if (d.kind === "horizontal") dir = [1, 0];
    else if (d.kind === "vertical") dir = [0, 1];
    else {
      const l = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
      dir = [(B[0] - A[0]) / l, (B[1] - A[1]) / l];
    }
    const n: Vec2 = [-dir[1], dir[0]];
    const off = (p: Vec2) => (P[0] - p[0]) * n[0] + (P[1] - p[1]) * n[1];
    const A2: Vec2 = [A[0] + n[0] * off(A), A[1] + n[1] * off(A)];
    const B2: Vec2 = [B[0] + n[0] * off(B), B[1] + n[1] * off(B)];
    const ext = (p: Vec2, q: Vec2) => {
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const l = Math.hypot(dx, dy);
      if (l < 1e-6) return;
      line([p[0] + (dx / l) * 1, p[1] + (dy / l) * 1], [q[0] + (dx / l) * 2, q[1] + (dy / l) * 2]);
    };
    ext(A, A2);
    ext(B, B2);
    line(A2, B2);
    const len = Math.hypot(B2[0] - A2[0], B2[1] - A2[1]);
    const u: Vec2 = [(B2[0] - A2[0]) / (len || 1), (B2[1] - A2[1]) / (len || 1)];
    // no room for the value between the arrows: it goes outside, past B, on an extended dimension line (JIS)
    const tw = dimText(d, 1, null).main.length * 2.1 + 2;
    const outside = len < tw + 6;
    if (len > 8) parts.push(arrow(A2, B2), arrow(B2, A2));
    else {
      // small dimension: arrows outside
      parts.push(arrow(A2, [A2[0] - u[0] * 4, A2[1] - u[1] * 4]), arrow(B2, [B2[0] + u[0] * 4, B2[1] + u[1] * 4]));
      line([A2[0] - u[0] * 6, A2[1] - u[1] * 6], A2);
    }
    // the value goes past the end that is farther from the view centre (away from the part)
    const vc = g ? S([(g.bounds[0] + g.bounds[2]) / 2, (g.bounds[1] + g.bounds[3]) / 2]) : P;
    const flip = Math.hypot(A2[0] - vc[0], A2[1] - vc[1]) > Math.hypot(B2[0] - vc[0], B2[1] - vc[1]);
    const E = flip ? A2 : B2, eu: Vec2 = flip ? [-u[0], -u[1]] : u;
    if (len <= 8) line(B2, [B2[0] + u[0] * 6, B2[1] + u[1] * 6]);
    if (outside) line(E, [E[0] + eu[0] * (6 + tw), E[1] + eu[1] * (6 + tw)]);
    // text: along the dimension line, read from the bottom or the right (JIS)
    let rot = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
    if (rot > 90) rot -= 180;
    if (rot <= -90) rot += 180;
    const along = (P[0] - A2[0]) * dir[0] + (P[1] - A2[1]) * dir[1];
    const tPos = Math.abs(along) > 0 && Math.abs(along) < len ? along : len / 2;
    const T: Vec2 = outside ? [E[0] + eu[0] * (6 + tw / 2), E[1] + eu[1] * (6 + tw / 2)] : [A2[0] + dir[0] * tPos, A2[1] + dir[1] * tPos];
    const nn: Vec2 = [Math.sin((rot * Math.PI) / 180), -Math.cos((rot * Math.PI) / 180)];
    parts.push(dimLabel(d, T[0] + nn[0] * 1, T[1] + nn[1] * 1, rot, 1));
  }
  return parts.join("");
}

function renderAnno(a: Anno, views: Map<string, DView>, ctx: RenderCtx): string {
  const sel = ctx.selected?.has(a.id) ? " sel" : "";
  const open = (cls: string) => `<g class="anno ${cls}${sel}" data-id="${a.id}" stroke="#000" stroke-width="${W.fine}" fill="none">`;
  const vS = (vid: string, p: Vec2) => {
    const v = views.get(vid);
    return v ? toSheet(v, p) : null;
  };
  switch (a.type) {
    case "dim": {
      const v = views.get(a.view);
      return v ? open("dim") + renderDim(a, v, ctx.geom.get(v.id)) + "</g>" : "";
    }
    case "note": {
      const lines = a.text.split("\n");
      const size = a.size ?? 3.5;
      let out = open("note");
      lines.forEach((l, i) => (out += text(a.x, a.y + i * size * 1.5, l, size, "start")));
      if (a.leader) {
        const p = vS(a.leader.view, a.leader.p);
        if (p) {
          const s: Vec2 = [a.x - 1, a.y - size * 0.35];
          out += `<path d="M${f(s[0])} ${f(s[1])}L${f(p[0])} ${f(p[1])}"/>` + arrow(p, s);
        }
      }
      return out + "</g>";
    }
    case "surface": {
      const p = vS(a.view, a.p);
      if (!p) return "";
      const [x, y] = p;
      let out = open("surface");
      out += `<path d="M${f(x - 2.5)} ${f(y - 4.3)}L${f(x)} ${f(y)}L${f(x + 5)} ${f(y - 8.6)}L${f(x + 16)} ${f(y - 8.6)}"/>`;
      if (a.removal === "required") out += `<path d="M${f(x - 2.5)} ${f(y - 4.3)}L${f(x + 2.5)} ${f(y - 4.3)}"/>`;
      if (a.removal === "prohibited") out += `<circle cx="${f(x)}" cy="${f(y - 2.9)}" r="1.4"/>`;
      out += text(x + 6, y - 9.6, a.ra, 3, "start");
      return out + "</g>";
    }
    case "gdt": {
      const cells = [a.symbol, a.value, ...a.datums.split(/[\s,|]+/).filter(Boolean)];
      const widths = cells.map((c, i) => (i === 0 ? 7 : Math.max(7, c.length * 2.4 + 3)));
      let x = a.x;
      let out = open("gdt");
      cells.forEach((c, i) => {
        out += `<rect x="${f(x)}" y="${f(a.y)}" width="${f(widths[i])}" height="7"/>` + text(x + widths[i] / 2, a.y + 5, c, i === 0 ? 4.2 : 3.5);
        x += widths[i];
      });
      if (a.leader) {
        const p = vS(a.leader.view, a.leader.p);
        if (p) {
          const s: Vec2 = [a.x, a.y + 3.5];
          out += `<path d="M${f(s[0])} ${f(s[1])}L${f(s[0] - 4)} ${f(s[1])}L${f(p[0])} ${f(p[1])}"/>` + arrow(p, [s[0] - 4, s[1]]);
        }
      }
      return out + "</g>";
    }
    case "datum": {
      const p = vS(a.view, a.p), q = vS(a.view, a.pos);
      if (!p || !q) return "";
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const l = Math.hypot(dx, dy) || 1;
      const ux = dx / l, uy = dy / l;
      let out = open("datum");
      out += `<path d="M${f(p[0] - uy * 1.8)} ${f(p[1] + ux * 1.8)}L${f(p[0] + uy * 1.8)} ${f(p[1] - ux * 1.8)}L${f(p[0] + ux * 2.6)} ${f(p[1] + uy * 2.6)}Z" fill="#000"/>`;
      out += `<path d="M${f(p[0] + ux * 2.6)} ${f(p[1] + uy * 2.6)}L${f(q[0])} ${f(q[1])}"/>`;
      out += `<rect x="${f(q[0] - 3.5)}" y="${f(q[1] - 3.5)}" width="7" height="7"/>` + text(q[0], q[1] + 1.4, a.letter, 4);
      return out + "</g>";
    }
    case "balloon": {
      const p = vS(a.view, a.p), q = vS(a.view, a.pos);
      if (!p || !q) return "";
      const item = ctx.itemOfTag(a.tag);
      const dx = p[0] - q[0], dy = p[1] - q[1];
      const l = Math.hypot(dx, dy) || 1;
      const R = 4.5;
      let out = open("balloon");
      out += `<path d="M${f(q[0] + (dx / l) * R)} ${f(q[1] + (dy / l) * R)}L${f(p[0])} ${f(p[1])}"/><circle cx="${f(p[0])}" cy="${f(p[1])}" r="0.6" fill="#000"/>`;
      out += `<circle cx="${f(q[0])}" cy="${f(q[1])}" r="${R}"/>` + text(q[0], q[1] + 1.5, item ? String(item) : "?", 4.2);
      return out + "</g>";
    }
    case "weld": {
      const P = vS(a.view, a.p), Q = vS(a.view, a.pos);
      if (!P || !Q) return "";
      const L = 26, rx = Q[0] + (P[0] > Q[0] ? -L : L);
      const x0 = Math.min(Q[0], rx), x1 = Math.max(Q[0], rx);
      let out = open("weld");
      out += `<path d="M${f(Q[0])} ${f(Q[1])}L${f(P[0])} ${f(P[1])}"/>` + arrow(P, Q, 3, 0.9);
      out += `<path d="M${f(x0)} ${f(Q[1])}H${f(x1)}" stroke-width="${W.thin}"/>`;
      // symbol at the middle of the reference line; arrow side below, other side above (JIS)
      const sx = (x0 + x1) / 2;
      const sym = (dir: 1 | -1) => {
        const y = Q[1], s = 3.2 * dir;
        switch (a.kind) {
          case "fillet":
            return `<path d="M${f(sx - 1.6)} ${f(y)}V${f(y + s)}L${f(sx + 1.6)} ${f(y)}"/>`;
          case "v":
            return `<path d="M${f(sx - 1.8)} ${f(y + s)}L${f(sx)} ${f(y)}L${f(sx + 1.8)} ${f(y + s)}"/>`;
          case "bevel":
            return `<path d="M${f(sx - 1)} ${f(y)}V${f(y + s)}M${f(sx - 1)} ${f(y)}L${f(sx + 1.8)} ${f(y + s)}"/>`;
          case "square":
            return `<path d="M${f(sx - 1)} ${f(y)}V${f(y + s)}M${f(sx + 1)} ${f(y)}V${f(y + s)}"/>`;
          case "spot":
            return `<circle cx="${f(sx)}" cy="${f(y)}" r="1.8"/>`;
          case "plug":
            return `<path d="M${f(sx - 2)} ${f(y)}V${f(y + s)}H${f(sx + 2)}V${f(y)}"/>`;
        }
      };
      const label = (dir: 1 | -1) => {
        const ty = Q[1] + (dir > 0 ? 3.6 : -1);
        return (a.size ? text(sx - 2.6, ty, a.size, 2.8, "end") : "") + (a.length ? text(sx + 2.6, ty, a.length, 2.8, "start") : "");
      };
      if (a.kind === "spot") out += sym(1) + label(1);
      else {
        if (a.side !== "other") out += sym(1) + label(1);
        if (a.side !== "arrow") out += sym(-1) + label(-1);
      }
      if (a.allAround) out += `<circle cx="${f(Q[0])}" cy="${f(Q[1])}" r="1.5"/>`;
      if (a.field) out += `<path d="M${f(Q[0])} ${f(Q[1])}V${f(Q[1] - 5)}"/><path d="M${f(Q[0])} ${f(Q[1] - 5)}L${f(Q[0] + 3)} ${f(Q[1] - 4.2)}L${f(Q[0])} ${f(Q[1] - 3.4)}Z" fill="#000"/>`;
      return out + "</g>";
    }
    case "holetable": {
      const v = views.get(a.view), g = ctx.geom.get(a.view);
      if (!v || !g) return "";
      const rows = holeTable(g, a.origin);
      let out = open("holetable");
      // datum mark + tags at the holes
      const o = toSheet(v, a.origin);
      out += `<path d="M${f(o[0] - 3)} ${f(o[1])}H${f(o[0] + 3)}M${f(o[0])} ${f(o[1] - 3)}V${f(o[1] + 3)}"/><circle cx="${f(o[0])}" cy="${f(o[1])}" r="1.2"/>`;
      for (const r of rows) {
        const c = toSheet(v, r.c);
        const rr = (r.d / 2) * v.scale;
        out += text(c[0] + rr * 0.75 + 0.6, c[1] - rr * 0.75 - 0.6, r.tag, 2.5, "start");
      }
      const cols: [string, number][] = [["記号", 12], ["X", 18], ["Y", 18], ["サイズ", 20]];
      const rowH = 6;
      const data = [cols.map((c) => c[0]), ...rows.map((r) => [r.tag, formatNumber(r.x, 2), formatNumber(r.y, 2), `φ${formatNumber(r.d, 2)}`])];
      data.forEach((row, ri) => {
        let x = a.x;
        row.forEach((cell, ci) => {
          out += `<rect x="${f(x)}" y="${f(a.y + ri * rowH)}" width="${cols[ci][1]}" height="${rowH}" stroke-width="${W.thin}"${ri === 0 ? ` fill="#f0f0f0"` : ""}/>`;
          out += text(x + cols[ci][1] / 2, a.y + ri * rowH + 4.3, cell, 2.8);
          x += cols[ci][1];
        });
      });
      return out + "</g>";
    }
    case "ordinate": {
      const v = views.get(a.view);
      if (!v) return "";
      const ax = a.axis === "x" ? 0 : 1;
      const base = toSheet(v, a.axis === "x" ? [a.origin[0], a.pos] : [a.pos, a.origin[1]]);
      // spread the labels at least 4 mm apart (jogged extension lines)
      const items = a.pts
        .map((p) => ({ p, s: toSheet(v, p), val: p[ax] - a.origin[ax] }))
        .sort((p, q) => p.s[ax] - q.s[ax]);
      const pos = items.map((it) => it.s[ax]);
      for (let i = 1; i < pos.length; i++) pos[i] = Math.max(pos[i], pos[i - 1] + 4);
      let out = open("ordinate");
      const b = base[1 - ax];
      const sgn = a.axis === "x" ? (b > items[0]?.s[1] ? 1 : -1) : b > items[0]?.s[0] ? 1 : -1;
      items.forEach((it, i) => {
        const P = it.s, t = pos[i];
        const knee = b - sgn * 3;
        if (a.axis === "x") {
          out += `<path d="M${f(P[0])} ${f(P[1] + sgn * 1)}L${f(P[0])} ${f(knee - sgn * 2)}L${f(t)} ${f(knee)}L${f(t)} ${f(b)}"/>`;
          out += text(t + 1, b + sgn * 1.5, formatNumber(Math.abs(it.val) < 1e-9 ? 0 : it.val, 2), 3.2, sgn > 0 ? "end" : "start", -90);
        } else {
          out += `<path d="M${f(P[0] + sgn * 1)} ${f(P[1])}L${f(knee - sgn * 2)} ${f(P[1])}L${f(knee)} ${f(t)}L${f(b)} ${f(t)}"/>`;
          out += text(b + sgn * 1.5, t + 1.1, formatNumber(Math.abs(it.val) < 1e-9 ? 0 : it.val, 2), 3.2, sgn > 0 ? "start" : "end");
        }
      });
      return out + "</g>";
    }
    case "centerline": {
      const p = vS(a.view, a.a), q = vS(a.view, a.b);
      if (!p || !q) return "";
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const l = Math.hypot(dx, dy) || 1;
      const e = 2.5;
      return `${open("centerline")}<path d="M${f(p[0] - (dx / l) * e)} ${f(p[1] - (dy / l) * e)}L${f(q[0] + (dx / l) * e)} ${f(q[1] + (dy / l) * e)}"${a.lineType === "solid" ? "" : a.lineType === "dashed" ? ` stroke-dasharray="3 1.2"` : ` stroke-dasharray="8 1.5 1 1.5"`}/></g>`;
    }
  }
}

function renderView(v: DView, ctx: RenderCtx, views: Map<string, DView>): string {
  const g = ctx.geom.get(v.id);
  const sel = ctx.selected?.has(v.id) ? " sel" : "";
  let out = `<g class="dview${sel}" data-id="${v.id}" fill="none" stroke-linecap="round" stroke-linejoin="round">`;
  if (!g) return out + text(v.x, v.y, "計算中…", 3.5) + "</g>";
  const bands = breakBands(v);
  const clip = v.detail || bands.length ? ` clip-path="url(#clip-${v.id})"` : "";
  if (v.detail) out += `<clipPath id="clip-${v.id}"><circle cx="${f(v.x)}" cy="${f(v.y)}" r="${f(v.detail.r * v.scale)}"/></clipPath>`;
  let breakLines = "";
  if (bands.length) {
    // keep everything except the gap bands (evenodd: outer box minus the bands)
    const [bx0, by0, bx1, by1] = viewBounds(v, g);
    const X0 = bx0 - 20, Y0 = by0 - 20, X1 = bx1 + 20, Y1 = by1 + 20;
    let d = `M${f(X0)} ${f(Y0)}H${f(X1)}V${f(Y1)}H${f(X0)}Z`;
    for (const b of bands) {
      d += b.axis === "x" ? `M${f(b.s0)} ${f(Y0)}V${f(Y1)}H${f(b.s1)}V${f(Y0)}Z` : `M${f(X0)} ${f(b.s0)}H${f(X1)}V${f(b.s1)}H${f(X0)}Z`;
      // JIS break lines: thin zig-zag on both edges of the gap
      for (const s of [b.s0, b.s1]) {
        const pts: string[] = [];
        const lo = b.axis === "x" ? by0 - 2 : bx0 - 2, hi = b.axis === "x" ? by1 + 2 : bx1 + 2;
        const n = Math.max(4, Math.round((hi - lo) / 4));
        for (let i = 0; i <= n; i++) {
          const t = lo + ((hi - lo) * i) / n, w = i % 2 ? 0.9 : -0.9;
          pts.push(b.axis === "x" ? `${f(s + w)} ${f(t)}` : `${f(t)} ${f(s + w)}`);
        }
        breakLines += `<path d="M${pts.join("L")}" stroke="#000" stroke-width="${W.thin}" class="break-line"/>`;
      }
    }
    out += `<clipPath id="clip-${v.id}"><path d="${d}" clip-rule="evenodd"/></clipPath>`;
  }
  out += `<g${clip}>`;
  // section hatching (JIS: thin lines at 45°)
  if (g.hatch.length) {
    const d = g.hatch.map((face) => face.map((ring) => "M" + ring.map((p) => toSheet(v, p).map(f).join(" ")).join("L") + "Z").join("")).join("");
    out += `<path d="${d}" fill="url(#hatch)" fill-rule="evenodd" stroke="none"/>`;
  }
  if (v.hidden && g.hidden.length) out += `<path d="${g.hidden.map((s) => segPath(v, s)).join("")}" stroke="#000" stroke-width="${W.thin}" stroke-dasharray="3 1.2" class="hidden-lines"/>`;
  out += `<path d="${g.visible.map((s) => segPath(v, s)).join("")}" stroke="#000" stroke-width="${W.thick}" class="visible-lines"/>`;
  if (g.thin?.length) out += `<path d="${g.thin.map((s) => segPath(v, s)).join("")}" stroke="#000" stroke-width="${W.thin}" class="thread-lines"/>`;
  // centre marks for circles
  if (v.centerMarks) {
    const cm: string[] = [];
    const seen = new Set<string>();
    for (const s of g.visible) {
      if (s.t !== "circle" && s.t !== "arc") continue;
      const k = `${s.c[0].toFixed(3)},${s.c[1].toFixed(3)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const c = toSheet(v, s.c), r = s.r * v.scale + 2;
      cm.push(`M${f(c[0] - r)} ${f(c[1])}L${f(c[0] + r)} ${f(c[1])}M${f(c[0])} ${f(c[1] - r)}L${f(c[0])} ${f(c[1] + r)}`);
    }
    if (cm.length) out += `<path d="${cm.join("")}" stroke="#000" stroke-width="${W.fine}" stroke-dasharray="6 1.2 1 1.2"/>`;
  }
  out += "</g>" + breakLines;
  if (v.breakout && v.breakout.pts.length >= 3) {
    // irregular thin boundary (JIS: freehand line of the partial section)
    const pts = v.breakout.pts.map((q) => toSheet(v, q));
    const wav: string[] = [];
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(2, Math.round(l / 3));
      const nx = -(b[1] - a[1]) / (l || 1), ny = (b[0] - a[0]) / (l || 1);
      for (let k = 0; k < n; k++) {
        const t = k / n, w = Math.sin(k * 2.1 + i) * 0.6;
        wav.push(`${f(a[0] + (b[0] - a[0]) * t + nx * w)} ${f(a[1] + (b[1] - a[1]) * t + ny * w)}`);
      }
    });
    out += `<path d="M${wav.join("L")}Z" stroke="#000" stroke-width="${W.thin}" class="breakout-line"/>`;
  }
  if (v.detail) out += `<circle cx="${f(v.x)}" cy="${f(v.y)}" r="${f(v.detail.r * v.scale)}" stroke="#000" stroke-width="${W.fine}"/>`;
  // cutting line / detail circle on this view for its children
  for (const c of views.values()) {
    if (c.parent !== v.id) continue;
    if (c.kind === "section" && c.section) {
      const line = cuttingLine(v, c.section, c.dir).map((q) => toSheet(v, q));
      const stepped = line.length > 2;
      if (stepped) out += `<path d="M${line.map((q) => `${f(q[0])} ${f(q[1])}`).join("L")}" stroke="#000" stroke-width="${W.fine}" stroke-dasharray="10 1.5 1.5 1.5" class="stepped-cut"/>`;
      const A = line[0], B = line[line.length - 1];
      const sa = toSheet(v, c.section.a), sb = toSheet(v, c.section.b);
      const dx = sb[0] - sa[0], dy = sb[1] - sa[1];
      const l = Math.hypot(dx, dy) || 1;
      const ux = dx / l, uy = dy / l;
      // arrows point the viewing direction: away from the kept material
      const nx = -uy * (c.section.flip ? -1 : 1), ny = ux * (c.section.flip ? -1 : 1);
      if (!stepped) out += `<path d="M${f(A[0] - ux * 3)} ${f(A[1] - uy * 3)}L${f(B[0] + ux * 3)} ${f(B[1] + uy * 3)}" stroke="#000" stroke-width="${W.fine}" stroke-dasharray="10 1.5 1.5 1.5"/>`;
      for (const [P, s] of [
        [A, -1],
        [B, 1],
      ] as [Vec2, number][]) {
        const E: Vec2 = [P[0] + ux * 3 * s, P[1] + uy * 3 * s];
        out += `<path d="M${f(P[0])} ${f(P[1])}L${f(E[0])} ${f(E[1])}" stroke="#000" stroke-width="${W.thick * 1.4}"/>`;
        const T: Vec2 = [E[0] - nx * 6, E[1] - ny * 6];
        out += `<path d="M${f(E[0])} ${f(E[1])}L${f(T[0])} ${f(T[1])}" stroke="#000" stroke-width="${W.fine}"/>` + arrow(T, E, 3, 1);
        out += text(T[0] - nx * 3 + ux * 3 * s, T[1] - ny * 3 + uy * 3 * s + 1.8, c.label.split("-")[0], 5);
      }
    }
    if (c.kind === "detail" && c.detail) {
      const C = toSheet(v, c.detail.c), r = c.detail.r * v.scale;
      out += `<circle cx="${f(C[0])}" cy="${f(C[1])}" r="${f(r)}" stroke="#000" stroke-width="${W.thin}" stroke-dasharray="6 1.2 1 1.2"/>`;
      out += text(C[0] + r * 0.75 + 2, C[1] - r * 0.75 - 1, c.label, 5);
    }
  }
  // view label
  const b = viewBounds(v, g);
  const base = baseScale(ctx.sheet);
  let label = "";
  if (v.kind === "section") label = `断面 ${v.label}`;
  else if (v.kind === "detail") label = `詳細 ${v.label}`;
  else if (v.label && v.kind !== "projected") label = v.label;
  const sc = Math.abs(v.scale - base) > 1e-9 || v.kind === "detail" ? ` (${scaleText(v.scale)})` : "";
  // below the view and below its own dimensions, so the name never sits on a dimension
  let below = b[3];
  for (const a of ctx.sheet.annos) if (a.type === "dim" && a.view === v.id) below = Math.max(below, toSheet(v, a.pos)[1] + 3);
  if (label || sc) out += text((b[0] + b[2]) / 2, below + 7, `${label}${sc}`, 4);
  return out + "</g>";
}

function viewBounds(v: DView, g: ViewGeometry): [number, number, number, number] {
  if (v.detail) {
    const r = v.detail.r * v.scale;
    return [v.x - r, v.y - r, v.x + r, v.y + r];
  }
  const a = toSheet(v, [g.bounds[0], g.bounds[1]]), b = toSheet(v, [g.bounds[2], g.bounds[3]]);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

export function baseScale(s: Sheet): number {
  return s.views.find((v) => v.kind === "base")?.scale ?? 1;
}

/** 改訂表 above the title block (latest 6 revisions, newest on top). */
function revisionTable(ctx: RenderCtx, w: number, h: number): string {
  const revs = (ctx.revisions ?? []).slice(-6).reverse();
  if (!revs.length) return "";
  const m = 10, rowH = 6, cols: [string, number][] = [["版", 12], ["日付", 26], ["内容", 112], ["担当", 30]];
  const x0 = w - m - 180, y0 = h - m - 8 * 5 - rowH * (revs.length + 1);
  let out = `<g class="revision-table" stroke="#000" stroke-width="${W.thin}" fill="none">`;
  [["版", "日付", "内容", "担当"], ...revs.map((r) => [r.rev, r.date, r.note, r.author])].forEach((row, ri) => {
    let x = x0;
    row.forEach((c, ci) => {
      out += `<rect x="${f(x)}" y="${f(y0 + ri * rowH)}" width="${cols[ci][1]}" height="${rowH}"${ri === 0 ? ` fill="#f0f0f0"` : ""}/>`;
      out += text(ci === 2 ? x + 1.5 : x + cols[ci][1] / 2, y0 + ri * rowH + 4.2, c, 2.8, ci === 2 ? "start" : "middle");
      x += cols[ci][1];
    });
  });
  return out + "</g>";
}

function titleBlock(ctx: RenderCtx, w: number, h: number): string {
  const t = { ...ctx.doc.title, ...ctx.sheet.title };
  const m = 10;
  const tbW = 180, rowH = 8;
  const x0 = w - m - tbW, y0 = h - m - rowH * 5;
  const cell = (x: number, y: number, ww: number, hh: number, label: string, value: string, big = false) =>
    `<rect x="${f(x)}" y="${f(y)}" width="${f(ww)}" height="${f(hh)}"/>` +
    text(x + 1.2, y + 2.6, label, 2, "start", 0, ` fill="#444"`) +
    text(x + 2, y + hh - 1.6, value, big ? 5 : 3.2, "start");
  let out = `<g class="title-block${ctx.selected?.has("__title") ? " sel" : ""}" stroke="#000" stroke-width="${W.thin}" fill="none">`;
  out += cell(x0, y0, 120, rowH * 2, "名称", t.title, true);
  out += cell(x0 + 120, y0, 60, rowH * 2, "図番", t.number, true);
  out += cell(x0, y0 + rowH * 2, 50, rowH, "材質", t.material);
  out += cell(x0 + 50, y0 + rowH * 2, 30, rowH, "尺度", scaleText(baseScale(ctx.sheet)));
  out += cell(x0 + 80, y0 + rowH * 2, 30, rowH, "単位", "mm");
  out += `<rect x="${f(x0 + 110)}" y="${f(y0 + rowH * 2)}" width="30" height="${rowH}"/>`;
  // third-angle projection symbol
  const sx = x0 + 113, sy = y0 + rowH * 2 + 4;
  out += `<path d="M${f(sx)} ${f(sy - 2)}L${f(sx + 7)} ${f(sy - 3)}L${f(sx + 7)} ${f(sy + 3)}L${f(sx)} ${f(sy + 2)}Z"/><circle cx="${f(sx + 16)}" cy="${f(sy)}" r="3"/><circle cx="${f(sx + 16)}" cy="${f(sy)}" r="1.4"/>`;
  out += cell(x0 + 140, y0 + rowH * 2, 40, rowH, "版", t.revision);
  out += cell(x0, y0 + rowH * 3, 45, rowH, "設計", t.designer);
  out += cell(x0 + 45, y0 + rowH * 3, 45, rowH, "検図", t.checker);
  out += cell(x0 + 90, y0 + rowH * 3, 45, rowH, "承認", t.approver);
  out += cell(x0 + 135, y0 + rowH * 3, 45, rowH, "日付", t.date);
  out += cell(x0, y0 + rowH * 4, 110, rowH, "普通公差", t.generalTol);
  out += cell(x0 + 110, y0 + rowH * 4, 70, rowH, "会社", t.company);
  out += text(w - m - 1, y0 - 1.5, `シート ${ctx.sheetIndex + 1}/${ctx.doc.sheets.length}`, 2.5, "end");
  if (t.logo) out += `<image class="logo" href="${esc(t.logo)}" x="${f(x0)}" y="${f(y0 - 16)}" width="50" height="14" preserveAspectRatio="xMinYMax meet"/>`;
  return out + "</g>";
}

function partsList(ctx: RenderCtx): string {
  const pl = ctx.sheet.partsList;
  if (!pl || !ctx.bom.length || ctx.sheet.part) return "";
  const cols: [string, number][] = [
    ["品番", 12],
    ["品名", 52],
    ["数量", 14],
    ["材質", 36],
    ["備考", 26],
  ];
  const rowH = 7;
  let out = `<g class="anno partslist${ctx.selected?.has("__partslist") ? " sel" : ""}" data-id="__partslist" stroke="#000" stroke-width="${W.thin}" fill="none">`;
  const rows = [["品番", "品名", "数量", "材質", "備考"], ...ctx.bom.map((r) => [String(r.item), r.name, String(r.qty), r.material, r.note])];
  rows.forEach((row, ri) => {
    let x = pl.x;
    row.forEach((c, ci) => {
      out += `<rect x="${f(x)}" y="${f(pl.y + ri * rowH)}" width="${cols[ci][1]}" height="${rowH}"${ri === 0 ? ` fill="#f0f0f0"` : ""}/>`;
      out += text(x + (ci === 1 || ci === 4 ? 1.5 : cols[ci][1] / 2), pl.y + ri * rowH + 5, c, 3, ci === 1 || ci === 4 ? "start" : "middle");
      x += cols[ci][1];
    });
  });
  return out + "</g>";
}

export function renderSheet(ctx: RenderCtx, opts: { forExport?: boolean } = {}): string {
  const [w, h] = sheetSize(ctx.sheet);
  const views = new Map(ctx.sheet.views.map((v) => [v.id, v]));
  const m = 10;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}mm" height="${h}mm" font-family="${FONT}">`;
  out += `<defs><pattern id="hatch" patternUnits="userSpaceOnUse" width="2.5" height="2.5" patternTransform="rotate(45)"><path d="M0 0V2.5" stroke="#000" stroke-width="0.18"/></pattern></defs>`;
  out += `<rect class="paper" width="${w}" height="${h}" fill="#fff"/>`;
  out += `<rect x="${m}" y="${m}" width="${w - 2 * m}" height="${h - 2 * m}" fill="none" stroke="#000" stroke-width="${W.border}"/>`;
  // centring marks (JIS)
  out += `<path d="M${w / 2} 0V${m}M${w / 2} ${h}V${h - m}M0 ${h / 2}H${m}M${w} ${h / 2}H${w - m}" stroke="#000" stroke-width="${W.border}"/>`;
  for (const v of ctx.sheet.views) out += renderView(v, ctx, views);
  for (const a of ctx.sheet.annos) out += renderAnno(a, views, ctx);
  out += partsList(ctx);
  out += revisionTable(ctx, w, h);
  out += titleBlock(ctx, w, h);
  void opts;
  void dimValue;
  return out + "</svg>";
}
