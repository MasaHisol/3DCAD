// 段階 7: cross sections of a sheet metal part (base face + flanges) for the bend sequence
// check, and the nested DXF output.

import type { Vec2 } from "../core/types";
import { DxfWriter } from "../io/dxf";
import { writeFlat, type ContourOptions } from "./flatDxf";
import type { NestResult } from "./nest";
import type { SeqPart, SeqSection } from "./bendSeq";
import type { FlatPattern, SheetStyle } from "./sheet";

const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];

/** Bend ids of a flat pattern: b1, b2 … in pattern order. */
export const bendId = (i: number) => `b${i + 1}`;

/**
 * Sections along the bend lines: flanges on opposite parallel edges share a section
 * (leg, base span, leg — a U or Z channel); a flange without an opposite one forms
 * (leg, base span) with the base extent behind it.
 */
export function seqPartFromFlat(fp: FlatPattern, s: SheetStyle): SeqPart {
  const base = fp.outlines[0];
  const bends = fp.bends.map((b, i) => ({ b, i })).filter((x) => x.b.edge);
  const used = new Set<number>();
  const sections: SeqSection[] = [];
  const label = (i: number) => {
    const b = fp.bends[i];
    return `曲げ ${i + 1} (${(+b.angle.toFixed(1)).toString()}°${b.up ? "上" : "下"})`;
  };
  const sb = (i: number) => ({ id: bendId(i), label: label(i), angle: fp.bends[i].up ? fp.bends[i].angle : -fp.bends[i].angle, length: Math.hypot(fp.bends[i].b[0] - fp.bends[i].a[0], fp.bends[i].b[1] - fp.bends[i].a[1]) });
  for (const { b, i } of bends) {
    if (used.has(i)) continue;
    used.add(i);
    const e = b.edge!;
    const ba = b.ba ?? 0;
    const opp = bends.find((x) => !used.has(x.i) && dot(x.b.edge!.out, e.out) < -0.999);
    if (opp) {
      used.add(opp.i);
      const span = dot([e.a[0] - opp.b.edge!.a[0], e.a[1] - opp.b.edge!.a[1]], e.out);
      // straight base between the bend zones (each bend zone counts half on either side)
      sections.push({ legs: [(b.leg ?? 0) + ba / 2, span + ba / 2 + (opp.b.ba ?? 0) / 2, (opp.b.leg ?? 0) + (opp.b.ba ?? 0) / 2], bends: [sb(i), sb(opp.i)] });
    } else {
      const depth = Math.max(...base.map((p) => dot([e.a[0] - p[0], e.a[1] - p[1]], e.out)));
      sections.push({ legs: [(b.leg ?? 0) + ba / 2, depth + ba / 2], bends: [sb(i)] });
    }
  }
  return { thickness: s.thickness, sections };
}

/** DXF of a nesting result: every sheet side by side (gap 50 mm) on layer SHEET, parts as their flat patterns. */
export function nestDxf(r: NestResult, sheet: { w: number; h: number }, parts: Map<string, { fp: FlatPattern; s: SheetStyle; name: string }>, opt: ContourOptions = {}): string {
  const w = new DxfWriter();
  for (let k = 0; k < r.sheets; k++) {
    const x0 = k * (sheet.w + 50);
    w.polyline([[x0, 0], [x0 + sheet.w, 0], [x0 + sheet.w, sheet.h], [x0, sheet.h]], true, "SHEET");
    w.text(x0, -12, 8, `SHEET ${k + 1} ${sheet.w}x${sheet.h} ${(r.utilisation[k] * 100).toFixed(1)}%`, 0, "SHEET");
  }
  for (const p of r.placements) {
    const part = parts.get(p.part);
    if (!part) continue;
    writeFlat(w, part.fp, part.s, { ...opt, notes: false }, { rot: p.rot, dx: p.dx + p.sheet * (sheet.w + 50), dy: p.dy, label: `${part.name}-${p.copy}` });
  }
  return w.toString();
}
