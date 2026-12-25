import { beforeAll, describe, expect, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { GeometryEngine } from "../src/kernel/geometry";
import type { PlaneDef, SkEntity, SketchFeature } from "../src/core/types";
import { findRegions } from "../src/sketch/profiles";
import { bezCurvature, curvatureComb, splineBeziers, bezPoint } from "../src/sketch/spline";
import { sketchToDxf, parseDxf } from "../src/io/dxf";
import { solve } from "../src/sketch/solver";

const XY: PlaneDef = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
const pt = (id: string, x: number, y: number): SkEntity => ({ id, type: "point", x, y });
/** A line along the x axis closed by a spline arching over it. */
function dome(): SkEntity[] {
  return [pt("a", 0, 0), pt("b", 40, 0), pt("s1", 30, 15), pt("s2", 10, 15), { id: "l", type: "line", p1: "a", p2: "b" }, { id: "sp", type: "spline", pts: ["b", "s1", "s2", "a"] }];
}

beforeAll(async () => {
  const OC = await (opencascade as unknown as () => Promise<unknown>)();
  setOC(OC as never);
}, 60000);

describe("sketch spline", () => {
  it("interpolates its points", () => {
    const P: [number, number][] = [[0, 0], [10, 5], [20, -3], [30, 2]];
    const bs = splineBeziers(P);
    expect(bs).toHaveLength(3);
    bs.forEach((b, i) => {
      expect(bezPoint(b, 0)).toEqual(P[i]);
      expect(bezPoint(b, 1)).toEqual(P[i + 1]);
    });
  });

  it("curvature of a circle-approximating closed spline ≈ 1/R", () => {
    const R = 20, n = 48;
    const P: [number, number][] = [];
    for (let k = 0; k <= n; k++) P.push([R * Math.cos((2 * Math.PI * k) / n), R * Math.sin((2 * Math.PI * k) / n)]);
    for (const b of splineBeziers(P, true)) for (const t of [0, 0.5]) expect(Math.abs(bezCurvature(b, t) * R - 1)).toBeLessThan(0.02);
    const comb = curvatureComb(P, 100, 8, true);
    expect(Math.abs(comb.maxCurvature * R - 1)).toBeLessThan(0.02);
    expect(Math.abs(comb.minRadius - R)).toBeLessThan(0.5);
    // the teeth point away from the centre (outside the bend)
    const [p, q] = comb.teeth[3];
    expect(Math.hypot(...q)).toBeGreaterThan(Math.hypot(...p));
  });

  it("a line + spline loop is a profile, split by a crossing line", () => {
    const r = findRegions(dome());
    expect(r).toHaveLength(1);
    expect(r[0].outer.filter((s) => s.t === "bezier")).toHaveLength(3);
    expect(r[0].area).toBeGreaterThan(400);
    const cut = findRegions([...dome(), pt("c1", 20, -5), pt("c2", 20, 30), { id: "lc", type: "line", p1: "c1", p2: "c2" }]);
    expect(cut).toHaveLength(2);
    expect(Math.abs(cut[0].area + cut[1].area - r[0].area)).toBeLessThan(0.5);
  });

  it("a profile with a spline extrudes to a solid", async () => {
    const reg = findRegions(dome())[0];
    const eng = new GeometryEngine();
    const res = await eng.rebuild([{ id: "e1", type: "extrude", plane: XY, regions: [{ outer: reg.outer, holes: [] }], op: "new", from: 0, to: 10, through: false, flip: false }]);
    expect(res.errors).toEqual({});
    expect(res.bodies).toHaveLength(1);
    const v = eng.massProps().volume;
    expect(Math.abs(v - reg.area * 10) / v).toBeLessThan(0.01);
  });

  it("solver moves spline points by their constraints; DXF round trip", () => {
    const ents = dome();
    const sp = ents.find((e) => e.id === "s1") as Extract<SkEntity, { type: "point" }>;
    const res = solve({ entities: ents, constraints: [{ id: "f", type: "fix", refs: ["a"] }, { id: "h", type: "horizontal", refs: ["s1", "s2"] }], dimensions: [], dimValues: new Map() });
    expect(res.ok).toBe(true);
    expect(sp.y).toBeCloseTo((ents.find((e) => e.id === "s2") as typeof sp).y);
    const dxf = sketchToDxf({ id: "s", type: "sketch", name: "s", plane: XY, planeLabel: "", entities: dome(), constraints: [], dimensions: [] } as SketchFeature);
    expect(dxf).toContain("SPLINE");
    const back = parseDxf(dxf).entities.filter((e) => e.type === "line");
    // the spline comes back as a polyline through the same points
    const pts = parseDxf(dxf).entities.filter((e): e is Extract<SkEntity, { type: "point" }> => e.type === "point");
    expect(back.length).toBeGreaterThan(10);
    expect(pts.some((p) => Math.hypot(p.x - 30, p.y - 15) < 0.3)).toBe(true);
  });
});
