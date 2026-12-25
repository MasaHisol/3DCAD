// 段階 7 板金の自動処理: the cut contour of a flat pattern (base face ∪ flange strips, with
// bend reliefs and corner treatment, minus holes) and its DXF for laser / punch with layers
//   OUTER      outer cut contour           INNER      holes and inner cut-outs
//   BEND_UP    up (mountain) bend lines    BEND_DOWN  down (valley) bend lines
//   BEND_NOTE  per-bend note: direction, angle, inner radius, bend allowance

import ClipperLib from "clipper-lib";
import { DxfWriter } from "../io/dxf";
import type { Vec2 } from "../core/types";
import type { FlatPattern, SheetStyle } from "./sheet";

export type CornerTreatment = "open" | "round" | "square";

export interface ContourOptions {
  /** Corner where two flanges meet: open (square notch of the strips), round or square relief hole. */
  corner?: CornerTreatment;
  /** Corner relief size (diameter / side, mm); default 2·T. */
  cornerSize?: number;
  /** Rectangular bend relief at flange ends that meet an edge without a flange. */
  bendRelief?: boolean;
  /** Bend relief width (default T) and depth past the bend zone (default T + R). */
  reliefWidth?: number;
  reliefDepth?: number;
}

export interface FlatContour {
  outer: Vec2[][];
  inner: Vec2[][];
  area: number;
}

const S = 1000;
type IntPath = { X: number; Y: number }[];
const toInt = (p: Vec2[]): IntPath => p.map(([x, y]) => ({ X: Math.round(x * S), Y: Math.round(y * S) }));
const toF = (p: IntPath): Vec2[] => p.map((q) => [q.X / S, q.Y / S]);

function circlePoly(c: Vec2, r: number, n = 32): Vec2[] {
  return Array.from({ length: n }, (_, i) => [c[0] + r * Math.cos((2 * Math.PI * i) / n), c[1] + r * Math.sin((2 * Math.PI * i) / n)] as Vec2);
}

const near = (a: Vec2, b: Vec2, tol = 1e-6) => Math.hypot(a[0] - b[0], a[1] - b[1]) < tol;

/** Signed polygon area (counter-clockwise positive). */
export function polyArea(p: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    a += p[i][0] * q[1] - q[0] * p[i][1];
  }
  return a / 2;
}

/** The cut contour of a flat pattern. */
export function flatContour(fp: FlatPattern, s: SheetStyle, opt: ContourOptions = {}): FlatContour {
  const nh = fp.holeCount ?? 0;
  const base = fp.outlines[0];
  const holes = fp.outlines.slice(1, 1 + nh);
  const strips = fp.outlines.slice(1 + nh);
  const add: Vec2[][] = [base, ...strips];
  const cut: Vec2[][] = [...holes];
  const corner = opt.corner ?? "open";
  const cs = opt.cornerSize ?? 2 * s.thickness;
  const withEdge = fp.bends.filter((b) => b.edge);
  for (const b of withEdge) {
    const e = b.edge!, ba = b.ba ?? 0;
    for (const end of [e.a, e.b] as Vec2[]) {
      const other = withEdge.find((o) => o !== b && (near(o.edge!.a, end) || near(o.edge!.b, end)));
      if (other) {
        if (corner === "open" || withEdge.indexOf(other) < withEdge.indexOf(b)) continue;
        if (corner === "round") cut.push(circlePoly(end, cs / 2));
        else {
          const o1 = e.out, o2 = other.edge!.out, h = cs / 2;
          const ext = Math.max(ba, (other.ba ?? 0));
          const P = (u: number, v: number): Vec2 => [end[0] + o1[0] * u + o2[0] * v, end[1] + o1[1] * u + o2[1] * v];
          cut.push([P(-h, -h), P(ext, -h), P(ext, ext), P(-h, ext)]);
        }
      } else if (opt.bendRelief) {
        // relief slot at the end of the bend zone, reaching past it into the base
        const w = opt.reliefWidth ?? s.thickness, d = opt.reliefDepth ?? s.thickness + s.radius;
        const dir: Vec2 = end === e.a ? [e.b[0] - e.a[0], e.b[1] - e.a[1]] : [e.a[0] - e.b[0], e.a[1] - e.b[1]];
        const l = Math.hypot(dir[0], dir[1]) || 1;
        const t: Vec2 = [dir[0] / l, dir[1] / l];
        const P = (u: number, v: number): Vec2 => [end[0] + t[0] * u + e.out[0] * v, end[1] + t[1] * u + e.out[1] * v];
        cut.push([P(0, -d), P(w, -d), P(w, ba), P(0, ba)]);
      }
    }
  }
  const orient = (p: IntPath) => (ClipperLib.Clipper.Orientation(p) ? p : p.reverse());
  const uni: IntPath[] = [];
  // union of the material, then difference of the cuts (two passes keep fill rules simple)
  const cu = new ClipperLib.Clipper();
  cu.AddPaths(add.map((p) => orient(toInt(p))), ClipperLib.PolyType.ptSubject, true);
  cu.Execute(ClipperLib.ClipType.ctUnion, uni, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  const cd = new ClipperLib.Clipper();
  cd.AddPaths(uni, ClipperLib.PolyType.ptSubject, true);
  cd.AddPaths(cut.map((p) => orient(toInt(p))), ClipperLib.PolyType.ptClip, true);
  const res: IntPath[] = [];
  cd.Execute(ClipperLib.ClipType.ctDifference, res, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  const outer: Vec2[][] = [], inner: Vec2[][] = [];
  let area = 0;
  for (const p of res) {
    const f = ClipperLib.Clipper.CleanPolygon(p, 0.5);
    const q = toF(f.length >= 3 ? f : p);
    const a = polyArea(q);
    area += a;
    (a > 0 ? outer : inner).push(q);
  }
  return { outer, inner, area };
}

const fmt = (n: number, d = 2) => (+n.toFixed(d)).toString();

/** Note text of a bend, e.g. "UP 90%%d R2 BA4.4" (%%d = degree sign in DXF). */
export function bendNote(b: FlatPattern["bends"][number], s: SheetStyle): string {
  return `${b.up ? "UP" : "DOWN"} ${fmt(b.angle, 1)}%%d R${fmt(s.radius)} BA${fmt(b.ba ?? 0)}`;
}

/** Places a flat pattern's entities into a writer, moved by (dx, dy) after rotating by `rot` degrees about the origin. */
export function writeFlat(w: DxfWriter, fp: FlatPattern, s: SheetStyle, opt: ContourOptions & { notes?: boolean } = {}, place?: { rot: number; dx: number; dy: number; label?: string }) {
  const r = ((place?.rot ?? 0) * Math.PI) / 180, c = Math.cos(r), sn = Math.sin(r);
  const T = (p: Vec2): [number, number] => [c * p[0] - sn * p[1] + (place?.dx ?? 0), sn * p[0] + c * p[1] + (place?.dy ?? 0)];
  const ct = flatContour(fp, s, opt);
  for (const p of ct.outer) w.polyline(p.map(T), true, "OUTER");
  for (const p of ct.inner) w.polyline(p.map(T), true, "INNER");
  const th = Math.max(2, s.thickness * 1.5);
  for (const b of fp.bends) {
    const a = T(b.a), e = T(b.b);
    w.line(a[0], a[1], e[0], e[1], b.up ? "BEND_UP" : "BEND_DOWN");
    if (opt.notes !== false) {
      const ang = (Math.atan2(e[1] - a[1], e[0] - a[0]) * 180) / Math.PI;
      const rot = ang > 90 || ang < -90 ? ang + 180 : ang;
      const m: [number, number] = [(a[0] + e[0]) / 2, (a[1] + e[1]) / 2];
      w.text(m[0], m[1] + th * 0.3, th, bendNote(b, s), rot, "BEND_NOTE");
    }
  }
  if (place?.label) {
    const [x0, y0, x1, y1] = fp.bounds;
    const m = T([(x0 + x1) / 2, (y0 + y1) / 2]);
    w.text(m[0], m[1], th, place.label, 0, "BEND_NOTE");
  }
  return ct;
}

/** DXF of one flat pattern with layers and bend notes. */
export function flatDxf(fp: FlatPattern, s: SheetStyle, opt: ContourOptions & { notes?: boolean } = {}): string {
  const w = new DxfWriter();
  writeFlat(w, fp, s, opt);
  return w.toString();
}
