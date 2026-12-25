// 段階 6 専用フィーチャ: weldment cut list (butt joints, end caps, gussets) and draft / undercut analysis.
import { beforeAll, describe, expect, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { GeometryEngine } from "../src/kernel/geometry";
import type { RFeature } from "../src/kernel/protocol";
import type { PlaneDef } from "../src/core/types";
import { cutList, cutListCsv, findSize, GUSSET_T, loopArea, sectionHalf, sectionShape } from "../src/library/steel";
import { draftAnalysis, draftAngle } from "../src/analysis/draft";

beforeAll(async () => {
  setOC((await (opencascade as unknown as () => Promise<unknown>)()) as never);
}, 60000);

type V = [number, number, number];
const up: V = [0, 0, 1];
const square: { a: V; b: V; up: V }[] = [
  { a: [0, 0, 0], b: [400, 0, 0], up },
  { a: [400, 0, 0], b: [400, 300, 0], up },
  { a: [400, 300, 0], b: [0, 300, 0], up },
  { a: [0, 300, 0], b: [0, 0, 0], up },
];
const z = findSize("sqtube", "□50×50×2.3")!;
const sec = sectionShape("sqtube", z.d);
const frame = (x: Partial<Extract<RFeature, { type: "frame" }>>): RFeature => ({ id: "f", type: "frame", members: square, outer: sec.outer, holes: sec.holes, miter: false, rotate: 0, ...x });

describe("weldment frame", { timeout: 120000 }, () => {
  it("butt joints: cut lengths and volume", async () => {
    const half = sectionHalf(sec.outer);
    expect(half).toBe(25);
    const rows = cutList(square, z.name, sec.area, false, { butt: true, half });
    expect(rows.map((r) => [r.length, r.qty, r.angles.join()])).toEqual([[450, 1, "0,0"], [400, 1, "0,0"], [300, 1, "0,0"], [250, 1, "0,0"]]);
    const eng = new GeometryEngine();
    const r = await eng.rebuild([frame({ butt: true })]);
    expect(r.errors).toEqual({});
    expect(r.bodies.length).toBe(4);
    expect(eng.massProps().volume / (sec.area * 1400)).toBeCloseTo(1, 4);
    expect(cutListCsv(rows).split("\n")[1]).toBe(`${z.name},450,0,0,1,${rows[0].mass.toFixed(3)}`);
  });

  it("open U frame: end caps on the free ends, gussets at the corners", async () => {
    const u = square.slice(0, 3);
    const capA = loopArea(sec.outer);
    expect(capA).toBeCloseTo(2500, 6);
    const rows = cutList(u, z.name, sec.area, true, { cap: 5, capArea: capA, gusset: 60 });
    const caps = rows.find((r) => r.section.startsWith("端板"))!;
    const gus = rows.find((r) => r.section.startsWith("ガセット"))!;
    expect(caps.qty).toBe(2);
    expect(gus.qty).toBe(2);
    expect(rows.filter((r) => r.section === z.name).map((r) => [r.length, r.qty, r.angles.join()])).toEqual([[400, 2, "0,45"], [300, 1, "45,45"]]);
    const eng = new GeometryEngine();
    const r = await eng.rebuild([frame({ members: u, miter: true, cap: 5, gusset: 60 })]);
    expect(r.errors).toEqual({});
    // 3 members + 2 caps + 2 gussets
    expect(r.bodies.length).toBe(7);
    const L = 25 + 60;
    const vol = sec.area * 1100 + 2 * capA * 5 + 2 * ((L * L) / 2) * GUSSET_T;
    expect(eng.massProps().volume / vol).toBeCloseTo(1, 3);
  });
});

const XY: PlaneDef = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
const rect = (x0: number, y0: number, x1: number, y1: number) => ({
  outer: [
    { t: "line" as const, a: [x0, y0] as [number, number], b: [x1, y0] as [number, number] },
    { t: "line" as const, a: [x1, y0] as [number, number], b: [x1, y1] as [number, number] },
    { t: "line" as const, a: [x1, y1] as [number, number], b: [x0, y1] as [number, number] },
    { t: "line" as const, a: [x0, y1] as [number, number], b: [x0, y0] as [number, number] },
  ],
  holes: [],
});

describe("draft analysis", { timeout: 120000 }, () => {
  it("signed draft angle", () => {
    expect(draftAngle([0, 0, 1], [0, 0, 1])).toBeCloseTo(90, 9);
    expect(draftAngle([1, 0, 0], [0, 0, 1])).toBeCloseTo(0, 9);
    const s = Math.sin((3 * Math.PI) / 180);
    expect(draftAngle([Math.sqrt(1 - s * s), 0, s], [0, 0, 1])).toBeCloseTo(3, 9);
  });

  it("classifies the faces of a box with one drafted side", async () => {
    const eng = new GeometryEngine();
    const r = await eng.rebuild([
      { id: "a", type: "extrude", plane: XY, regions: [rect(0, 0, 40, 20)], op: "new", from: 0, to: 10, through: false, flip: false },
      { id: "d", type: "draft", faces: [{ center: [40, 10, 5], normal: [1, 0, 0] }], neutral: { center: [20, 10, 0], normal: [0, 0, -1] }, angle: 5, flip: true },
    ]);
    expect(r.errors).toEqual({});
    const res = draftAnalysis(r.bodies, { pull: [0, 0, 1], threshold: 1, undercut: true });
    const b = r.bodies[0];
    const cls = (pred: (c: number[], n: number[]) => boolean) => res.faces.filter((f) => pred(b.faces[f.face].center, b.faces[f.face].normal)).map((f) => f.cls);
    expect(cls((c, n) => n[2] > 0.99)).toEqual(["positive"]); // top
    expect(cls((c, n) => n[2] < -0.99)).toEqual(["negative"]); // bottom
    const drafted = res.faces.find((f) => b.faces[f.face].normal[0] > 0.9)!;
    expect(drafted.cls).toBe("positive");
    expect(drafted.min).toBeCloseTo(5, 3);
    expect(cls((c, n) => Math.abs(n[2]) < 1e-6)).toEqual(["insufficient", "insufficient", "insufficient"]);
    expect(res.area.undercut).toBe(0);
  });

  it("finds the undercut under an overhang", async () => {
    const eng = new GeometryEngine();
    const r = await eng.rebuild([
      { id: "a", type: "extrude", plane: XY, regions: [rect(0, 0, 40, 40)], op: "new", from: 0, to: 5, through: false, flip: false },
      { id: "b", type: "extrude", plane: XY, regions: [rect(15, 15, 25, 25)], op: "join", from: 5, to: 20, through: false, flip: false },
      { id: "c", type: "extrude", plane: XY, regions: [rect(5, 5, 35, 35)], op: "join", from: 20, to: 25, through: false, flip: false },
    ]);
    expect(r.errors).toEqual({});
    const res = draftAnalysis(r.bodies, { pull: [0, 0, 1], threshold: 1, undercut: true });
    // underside of the top plate (z = 20, facing −Z) is blocked by the base plate below
    const b = r.bodies[0];
    const under = res.faces.filter((f) => f.cls === "undercut").map((f) => b.faces[f.face]);
    expect(under.some((f) => Math.abs(f.center[2] - 20) < 1e-6 && f.normal[2] < -0.99)).toBe(true);
    expect(res.area.undercut).toBeGreaterThan(0);
  });
});
