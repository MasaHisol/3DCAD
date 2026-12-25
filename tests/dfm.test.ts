import { beforeAll, describe, expect, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { GeometryEngine } from "../src/kernel/geometry";
import type { PlaneDef, Vec2 } from "../src/core/types";
import { machiningChecks, moldingChecks, DEFAULT_MACHINING, DEFAULT_MOLDING } from "../src/analysis/dfm";
import { sheetChecks } from "../src/analysis/dfmSheet";
import { dfmCsv, dfmHtml } from "../src/analysis/dfmReport";
import { bendMaterial } from "../src/sheetmetal/bendTables";
import { flatPattern, outerEdges } from "../src/sheetmetal/sheet";

beforeAll(async () => {
  setOC((await (opencascade as unknown as () => Promise<unknown>)()) as never);
}, 60000);

const XY: PlaneDef = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
const YZ: PlaneDef = { origin: [0, 0, 0], xDir: [0, 1, 0], normal: [1, 0, 0] };
const L = (a: Vec2, b: Vec2) => ({ t: "line" as const, a, b });
const loop = (x0: number, y0: number, x1: number, y1: number) => [L([x0, y0], [x1, y0]), L([x1, y0], [x1, y1]), L([x1, y1], [x0, y1]), L([x0, y1], [x0, y0])];
const rect = (x0: number, y0: number, x1: number, y1: number, holes: ReturnType<typeof loop>[] = []) => ({ outer: loop(x0, y0, x1, y1), holes });
const circ = (x: number, y: number, r: number, hole?: number) => ({ outer: [{ t: "circle" as const, c: [x, y] as Vec2, r }], holes: hole ? [[{ t: "circle" as const, c: [x, y] as Vec2, r: hole }]] : [] });
const ext = (id: string, regions: unknown[], op: "new" | "join" | "cut", from: number, to: number, plane = XY) => ({ id, type: "extrude" as const, plane, regions: regions as never, op, from, to, through: false, flip: false });

const rules = (issues: { rule: string }[]) => new Set(issues.map((i) => i.rule));

describe("DFM", { timeout: 120000 }, () => {
  it("machining: pocket, corner, hole, thin wall, undercut", async () => {
    const eng = new GeometryEngine();
    const r = await eng.rebuild([
      ext("a", [rect(0, 0, 100, 60)], "new", 0, 30),
      ext("p1", [rect(10, 10, 16, 40)], "cut", 5, 31), // 6 wide, 25 deep
      ext("p2", [rect(60, 10, 99.4, 50)], "cut", 10, 31), // leaves a 0.6 mm wall
      ext("h", [circ(40, 30, 2.35)], "cut", -1, 31), // Ø4.7 through 30
      ext("s", [rect(45, 12, 55, 18)], "cut", -1, 20, YZ), // side slot under material
    ]);
    expect(r.errors).toEqual({});
    const is = machiningChecks(r.bodies, DEFAULT_MACHINING);
    const got = rules(is);
    for (const k of ["deep-pocket", "sharp-corner", "hole-depth", "hole-size", "thin-wall", "unreachable"]) expect(got.has(k), k).toBe(true);
    const hole = is.find((i) => i.rule === "hole-depth")!;
    expect(hole.value).toBeCloseTo(30 / 4.7, 2);
    const pocket = is.find((i) => i.rule === "deep-pocket")!;
    expect(pocket.value).toBeCloseTo(25 / 6, 1);
    const thin = is.find((i) => i.rule === "thin-wall")!;
    expect(thin.value).toBeCloseTo(0.6, 2);
    expect(is.every((i) => i.faces.length > 0)).toBe(true);
    // a plain block passes
    const eng2 = new GeometryEngine();
    const r2 = await eng2.rebuild([ext("a", [rect(0, 0, 50, 40)], "new", 0, 20)]);
    expect(machiningChecks(r2.bodies)).toEqual([]);
    expect(dfmCsv(is).split("\r\n").length).toBe(is.length + 2);
    expect(dfmHtml("DFM", is)).toContain("深穴");
  });

  it("moulding: draft, ribs, bosses, sink, uniformity", async () => {
    const eng = new GeometryEngine();
    const r = await eng.rebuild([
      ext("plate", [rect(0, 0, 80, 60)], "new", 0, 2),
      ext("wall", [rect(0, 0, 80, 60, [loop(2, 2, 78, 58)])], "join", 0, 25),
      ext("rib", [rect(39, 2, 41, 58)], "join", 2, 15),
      ext("boss", [circ(20, 30, 5, 1.5)], "join", 2, 12),
      ext("lump", [rect(55, 20, 70, 40)], "join", 2, 12),
      ext("thin", [rect(5, 40, 25, 55)], "cut", -1, 1.2),
    ]);
    expect(r.errors).toEqual({});
    const { issues, nominal } = moldingChecks(r.bodies, DEFAULT_MOLDING);
    expect(nominal).toBeCloseTo(2, 1);
    const got = rules(issues);
    for (const k of ["draft", "rib", "boss", "sink", "wall-uniformity"]) expect(got.has(k), k).toBe(true);
    expect(issues.find((i) => i.rule === "rib")!.value).toBeCloseTo(1, 1);
    expect(issues.find((i) => i.rule === "boss")!.value).toBeCloseTo(3.5 / 2, 1);
  });

  it("sheet metal: flange, hole to bend, radius, relief", () => {
    // L-shaped base: the flange on the inner edge ends at the reflex corner
    const outer: Vec2[] = [[0, 0], [100, 0], [100, 40], [40, 40], [40, 80], [0, 80]];
    const segs = outer.map((p, i) => L(p, outer[(i + 1) % outer.length]));
    const e = outerEdges(segs);
    const s = { thickness: 2, radius: 1, k: 0.4 };
    const fp = flatPattern({ outerPoly: outer, holePolys: [[[10, 3], [14, 3], [14, 7], [10, 7]]], flanges: [{ edge: e[0], angle: 90, length: 4, down: false }, { edge: e[2], angle: 90, length: 20, down: false }] }, s);
    const is = sheetChecks(fp, s, { material: bendMaterial("sus304") });
    const got = rules(is);
    for (const k of ["min-flange", "hole-bend", "bend-radius", "relief"]) expect(got.has(k), k).toBe(true);
    expect(is.every((i) => i.category === "sheet" && i.uv.length > 0)).toBe(true);
    const ok = sheetChecks(flatPattern({ outerPoly: [[0, 0], [100, 0], [100, 60], [0, 60]], holePolys: [], flanges: [{ edge: outerEdges(loopSegs(100, 60))[0], angle: 90, length: 20, down: false }] }, { thickness: 2, radius: 2, k: 0.4 }), { thickness: 2, radius: 2, k: 0.4 }, { material: bendMaterial("spcc") });
    expect(ok).toEqual([]);
  });
});

function loopSegs(w: number, h: number) {
  return loop(0, 0, w, h);
}
