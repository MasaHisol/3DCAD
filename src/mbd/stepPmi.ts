// 段階 4 「3D 図面」: PMI (the part's 3D annotations) written into an exported STEP AP242 file.
//
// The bundled OpenCascade builds (replicad-opencascadejs and the custom kernel, docs/kernel-build.md)
// do not expose XCAFDoc_DimTolTool / XCAFDimTolObjects, so STEPCAFControl_Writer cannot write
// PMI. Instead the PMI entities are appended to the STEP text the kernel wrote:
//  - semantic PMI: SHAPE_ASPECT + DIMENSIONAL_SIZE / DIMENSIONAL_LOCATION with a
//    DIMENSIONAL_CHARACTERISTIC_REPRESENTATION (nominal value, ± tolerance as PLUS_MINUS_TOLERANCE),
//    GEOMETRIC_TOLERANCE subtypes (with a DATUM_SYSTEM when datums are given), DATUM_FEATURE / DATUM.
//    Limit: the shape aspects are not linked to individual B-rep faces
//    (no GEOMETRIC_ITEM_SPECIFIC_USAGE), so they apply to the product as a whole.
//  - graphical PMI: polyline presentation (DRAUGHTING_CALLOUT → ANNOTATION_CURVE_OCCURRENCE →
//    GEOMETRIC_CURVE_SET of POLYLINE) collected in a DRAUGHTING_MODEL and tied to the semantic
//    entity with DRAUGHTING_MODEL_ITEM_ASSOCIATION. Text is carried in the callout name, not as
//    stroked characters.
// Pure string processing (no kernel / DOM) so it is unit-tested directly.

import type { Vec3 } from "../core/types";
import type { PmiAnno } from "./pmi";
import { pmiText } from "./pmi";
import type { PmiGeom } from "./resolve";

export interface PmiStepItem {
  anno: PmiAnno;
  geom: PmiGeom | null;
}

/** ISO 10303-21 string literal (non-ASCII as \X2\…\X0\). */
export function stepString(s: string): string {
  let out = "";
  let wide = "";
  const flush = () => {
    if (wide) out += `\\X2\\${wide}\\X0\\`;
    wide = "";
  };
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x20 && c < 0x7f) {
      flush();
      out += ch === "'" ? "''" : ch === "\\" ? "\\\\" : ch;
    } else if (c > 0xffff) {
      // surrogate pair as two UTF-16 units (X2 is UCS-2)
      const u = ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0") + ch.charCodeAt(1).toString(16).toUpperCase().padStart(4, "0");
      wide += u;
    } else if (c >= 0x80) wide += c.toString(16).toUpperCase().padStart(4, "0");
  }
  flush();
  return `'${out}'`;
}

const num = (v: number) => {
  if (!Number.isFinite(v)) return "0.";
  const s = String(Math.round(v * 1e9) / 1e9);
  return /[.eE]/.test(s) ? s : `${s}.`;
};

/** GD&T symbol → AP242 geometric tolerance entity (and whether it takes datums). */
const GDT_ENTITY: Record<string, [string, boolean]> = {
  "⏤": ["STRAIGHTNESS_TOLERANCE", false],
  "⏥": ["FLATNESS_TOLERANCE", false],
  "○": ["ROUNDNESS_TOLERANCE", false],
  "⌭": ["CYLINDRICITY_TOLERANCE", false],
  "⌒": ["LINE_PROFILE_TOLERANCE", true],
  "⌓": ["SURFACE_PROFILE_TOLERANCE", true],
  "∥": ["PARALLELISM_TOLERANCE", true],
  "⟂": ["PERPENDICULARITY_TOLERANCE", true],
  "∠": ["ANGULARITY_TOLERANCE", true],
  "⌖": ["POSITION_TOLERANCE", true],
  "◎": ["COAXIALITY_TOLERANCE", true],
  "⌯": ["SYMMETRY_TOLERANCE", true],
  "↗": ["CIRCULAR_RUNOUT_TOLERANCE", true],
  "⌰": ["TOTAL_RUNOUT_TOLERANCE", true],
};

/** Polylines (3D) presenting one annotation: dimension / extension lines or a leader. */
export function pmiPolylines(a: PmiAnno, g: PmiGeom): Vec3[][] {
  const sub = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const add = (p: Vec3, q: Vec3): Vec3 => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
  const mul = (p: Vec3, s: number): Vec3 => [p[0] * s, p[1] * s, p[2] * s];
  const dot = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  if (a.type === "dim" && g.p1 && g.p2) {
    const d = sub(g.p2, g.p1);
    const L2 = dot(d, d) || 1;
    const mid = mul(add(g.p1, g.p2), 0.5);
    const rel = sub(g.label, mid);
    const off = sub(rel, mul(d, dot(rel, d) / L2));
    const q1 = add(g.p1, off), q2 = add(g.p2, off);
    return [[g.p1, q1], [g.p2, q2], [q1, q2]];
  }
  // leader + a short shoulder under the text
  const lead = sub(g.label, g.anchor);
  const len = Math.hypot(...lead) || 1;
  const sh = mul(lead, Math.min(3, len * 0.3) / len);
  return [[g.anchor, g.label, add(g.label, sh)]];
}

/**
 * Appends AP242 PMI (semantic + polyline presentation) to an exported STEP file.
 * Returns the text unchanged when it has no product shape or no annotation to write.
 */
export function addPmiToStep(step: string, items: PmiStepItem[]): { text: string; semantic: number; graphical: number } {
  const none = { text: step, semantic: 0, graphical: 0 };
  const live = items.filter((x) => !x.anno.hidden);
  if (!live.length) return none;
  const dataEnd = step.lastIndexOf("ENDSEC;");
  const dataStart = step.indexOf("DATA;");
  if (dataStart < 0 || dataEnd < dataStart) return none;
  const body = step.slice(dataStart, dataEnd);
  const pds = /#(\d+)\s*=\s*PRODUCT_DEFINITION_SHAPE\s*\(/.exec(body)?.[1];
  // the 3D context of the product's shape representation
  const sdr = /SHAPE_DEFINITION_REPRESENTATION\s*\(\s*#\d+\s*,\s*#(\d+)\s*\)/.exec(body)?.[1];
  let ctx: string | undefined;
  if (sdr) {
    const rep = new RegExp(`#${sdr}\\s*=\\s*[A-Z_]+\\s*\\(([\\s\\S]*?)\\)\\s*;`).exec(body)?.[1];
    ctx = rep ? /#(\d+)\s*$/.exec(rep.trim())?.[1] : undefined;
  }
  const lenUnit = /#(\d+)\s*=\s*\(\s*LENGTH_UNIT\s*\(\s*\)\s*NAMED_UNIT/.exec(body)?.[1];
  if (!pds || !ctx || !lenUnit) return none;
  let next = 0;
  for (const m of body.matchAll(/#(\d+)\s*=/g)) next = Math.max(next, +m[1]);
  const out: string[] = [];
  const e = (s: string) => {
    const id = ++next;
    out.push(`#${id} = ${s};`);
    return `#${id}`;
  };
  const P = `#${pds}`, C = `#${ctx}`, U = `#${lenUnit}`;
  const lmu = (v: number, name: string) => e(`( LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(${num(v)}),${U}) MEASURE_REPRESENTATION_ITEM() REPRESENTATION_ITEM(${stepString(name)}) )`);
  // presentation style shared by all callouts
  const colour = e(`DRAUGHTING_PRE_DEFINED_COLOUR('black')`);
  const font = e(`DRAUGHTING_PRE_DEFINED_CURVE_FONT('continuous')`);
  const cstyle = e(`CURVE_STYLE('',${font},POSITIVE_LENGTH_MEASURE(0.25),${colour})`);
  const psa = e(`PRESENTATION_STYLE_ASSIGNMENT((${cstyle}))`);
  const datums = new Map<string, string>();
  const datumOf = (letter: string) => {
    let d = datums.get(letter);
    if (!d) {
      d = e(`DATUM(${stepString(letter)},'',${P},.F.,${stepString(letter)})`);
      datums.set(letter, d);
    }
    return d;
  };
  // datums first so geometric tolerances can reference them
  for (const { anno } of live) if (anno.type === "datum") datumOf(anno.letter);
  const callouts: string[] = [];
  let semantic = 0, graphical = 0;
  for (const { anno, geom } of live) {
    const text = pmiText(anno);
    let sem: string | null = null;
    if (anno.type === "dim" || anno.type === "diameter") {
      const sa = e(`SHAPE_ASPECT(${stepString(anno.id)},'',${P},.F.)`);
      let ch: string;
      if (anno.type === "dim") {
        const sb = e(`SHAPE_ASPECT(${stepString(`${anno.id}-2`)},'',${P},.F.)`);
        ch = e(`DIMENSIONAL_LOCATION('linear distance','',${sa},${sb})`);
      } else ch = e(`DIMENSIONAL_SIZE(${sa},${stepString(anno.radius ? "radius" : "diameter")})`);
      const v = anno.value !== undefined ? (anno.type === "diameter" && anno.radius ? anno.value / 2 : anno.value) : undefined;
      const reps: string[] = [];
      if (v !== undefined && Number.isFinite(v)) reps.push(lmu(v, "nominal value"));
      const t = anno.tol;
      const tv = (lo: number, hi: number) => {
        const l = lmu(lo, "lower limit"), u = lmu(hi, "upper limit");
        e(`PLUS_MINUS_TOLERANCE(${e(`TOLERANCE_VALUE(${l},${u})`)},${ch})`);
      };
      if (t?.kind === "sym" && Number.isFinite(parseFloat(t.value))) tv(-Math.abs(parseFloat(t.value)), Math.abs(parseFloat(t.value)));
      else if (t?.kind === "dev" && Number.isFinite(parseFloat(t.upper)) && Number.isFinite(parseFloat(t.lower))) tv(parseFloat(t.lower), parseFloat(t.upper));
      const rep = e(`SHAPE_DIMENSION_REPRESENTATION('',(${reps.join(",")}),${C})`);
      e(`DIMENSIONAL_CHARACTERISTIC_REPRESENTATION(${ch},${rep})`);
      sem = ch;
    } else if (anno.type === "gdt") {
      const sa = e(`SHAPE_ASPECT(${stepString(anno.id)},'',${P},.F.)`);
      const [ent, takesDatum] = GDT_ENTITY[anno.symbol] ?? ["GEOMETRIC_TOLERANCE", false];
      const mag = lmu(parseFloat(anno.value.replace(/[^\d.+-]/g, "")) || 0, "tolerance");
      const letters = anno.datums.split(/[\s,|]+/).filter(Boolean);
      const name = stepString(text);
      if (takesDatum && letters.length) {
        const comps = letters.map((l, i) => e(`DATUM_REFERENCE_COMPARTMENT('',${stepString(String(i + 1))},${P},.F.,${datumOf(l.replace(/[^A-Za-z]/g, "") || l)},$)`));
        const sys = e(`DATUM_SYSTEM(${stepString(letters.join("|"))},'',${P},.F.,(${comps.join(",")}))`);
        // complex instance: supertype + subtypes in alphabetical order
        const parts = [`GEOMETRIC_TOLERANCE(${name},'',${mag},${sa})`, `GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE((${sys}))`, `${ent}()`].sort((x, y) => (x.split("(")[0] < y.split("(")[0] ? -1 : 1));
        sem = e(`( ${parts.join(" ")} )`);
      } else sem = e(`${ent}(${name},'',${mag},${sa})`);
    } else if (anno.type === "datum") {
      const df = e(`DATUM_FEATURE(${stepString(anno.letter)},'',${P},.T.)`);
      e(`SHAPE_ASPECT_RELATIONSHIP('','',${df},${datumOf(anno.letter)})`);
      sem = df;
    }
    if (sem) semantic++;
    if (geom) {
      const lines = pmiPolylines(anno, geom).map((pl) => e(`POLYLINE('',(${pl.map((p) => e(`CARTESIAN_POINT('',(${p.map(num).join(",")}))`)).join(",")}))`));
      const set = e(`GEOMETRIC_CURVE_SET('',(${lines.join(",")}))`);
      const occ = e(`ANNOTATION_CURVE_OCCURRENCE(${stepString(text)},(${psa}),${set})`);
      const callout = e(`DRAUGHTING_CALLOUT(${stepString(text)},(${occ}))`);
      callouts.push(callout);
      graphical++;
      if (sem) out.push(`__DMIA__${sem}__${callout}`);
    }
  }
  if (!semantic && !graphical) return none;
  let fixed: string[] = out;
  if (callouts.length) {
    const axis = e(`AXIS2_PLACEMENT_3D('',${e(`CARTESIAN_POINT('',(0.,0.,0.))`)},${e(`DIRECTION('',(0.,0.,1.))`)},${e(`DIRECTION('',(1.,0.,0.))`)})`);
    const dm = e(`DRAUGHTING_MODEL('PMI',(${axis},${callouts.join(",")}),${C})`);
    e(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${callouts.join(",")}),${C})`);
    e(`SHAPE_REPRESENTATION_RELATIONSHIP('','',#${sdr},${dm})`);
    fixed = out.map((l) => {
      const m = /^__DMIA__(#\d+)__(#\d+)$/.exec(l);
      return m ? `#${++next} = DRAUGHTING_MODEL_ITEM_ASSOCIATION('PMI representation to presentation','',${m[1]},${dm},${m[2]});` : l;
    });
  }
  const text = step.slice(0, dataEnd) + fixed.join("\n") + "\n" + step.slice(dataEnd);
  return { text, semantic, graphical };
}
