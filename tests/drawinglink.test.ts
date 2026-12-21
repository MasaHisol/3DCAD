// 2D -> 3D link of drawings (stage 4): dimension references -> 3D edges / faces.
import { beforeAll, describe, expect, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { GeometryEngine } from "../src/kernel/geometry";
import type { BodyMesh } from "../src/kernel/protocol";
import type { PlaneDef } from "../src/core/types";
import { linkTargets } from "../src/drawing/link/targets";
import type { DimAnno, DView, Sheet } from "../src/drawing/types";

const XY: PlaneDef = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
const L = (a: [number, number], b: [number, number]) => ({ t: "line" as const, a, b });
let bodies: BodyMesh[] = [];

beforeAll(async () => {
  const OC = await (opencascade as unknown as () => Promise<unknown>)();
  setOC(OC as never);
  const eng = new GeometryEngine();
  const r = await eng.rebuild([
    { id: "e", type: "extrude", plane: XY, regions: [{ outer: [L([0, 0], [40, 0]), L([40, 0], [40, 20]), L([40, 20], [0, 20]), L([0, 20], [0, 0])], holes: [] }], op: "new", from: 0, to: 10, through: false, flip: false },
    { id: "h", type: "hole", plane: { ...XY, origin: [0, 0, 10] }, points: [[20, 10]], holeType: "simple", diameter: 10, depth: 0, through: true, cbDiameter: 0, cbDepth: 0, csDiameter: 0, csAngle: 90, flip: false },
  ]);
  bodies = r.bodies;
}, 60000);

const top: DView = { id: "v1", label: "", kind: "base", dir: [0, 0, 1], xAxis: [1, 0, 0], scale: 1, x: 0, y: 0 } as DView;
const sheet = (annos: DimAnno[]): Sheet => ({ id: "s", name: "s", size: "A3", landscape: true, views: [top], annos });

describe("drawing 2D -> 3D link", () => {
  it("bodies carry topology names", () => {
    expect(bodies[0].edgeNames?.length).toBe(bodies[0].edges.length);
  });

  it("a length dimension on the top edge highlights that edge and its two faces", () => {
    const dim: DimAnno = { id: "d1", type: "dim", view: "v1", kind: "linear", refs: [{ kind: "line", p: [0, 20], p2: [40, 20] }], pos: [20, 30] } as DimAnno;
    const t = linkTargets(sheet([dim]), ["d1"], bodies);
    expect(t.edges.length).toBe(1);
    const e = bodies[0].edges[t.edges[0].index];
    expect(e.mid[2]).toBeCloseTo(10, 6); // the edge nearest the viewer
    expect(e.mid[1]).toBeCloseTo(20, 6);
    expect(t.faces.length).toBe(2);
    const normals = t.faces.map((f) => bodies[0].faces[f.index].normal.map((x) => Math.round(x)).join(","));
    expect(normals.sort()).toEqual(["0,0,1", "0,1,0"]);
    expect(t.frame?.dir).toEqual([0, 0, 1]);
  });

  it("a diameter dimension highlights the hole rim and the bore", () => {
    const dim: DimAnno = { id: "d2", type: "dim", view: "v1", kind: "diameter", refs: [{ kind: "circle", p: [20, 10], r: 5 }], pos: [30, 30] } as DimAnno;
    const t = linkTargets(sheet([dim]), ["d2"], bodies);
    expect(t.edges.length).toBe(1);
    expect(bodies[0].edges[t.edges[0].index].axis?.radius).toBeCloseTo(5, 6);
    expect(t.faces.some((f) => bodies[0].faces[f.index].type.startsWith("CYLIND"))).toBe(true);
  });

  it("a view links to the model along its direction; unlinked references are counted", () => {
    const stray: DimAnno = { id: "d3", type: "dim", view: "v1", kind: "linear", refs: [{ kind: "point", p: [99, 99] }], pos: [0, 0] } as DimAnno;
    const t = linkTargets(sheet([stray]), ["v1", "d3"], bodies);
    expect(t.edges.length).toBe(0);
    expect(t.unresolved).toBe(1);
    expect(t.frame?.dir).toEqual([0, 0, 1]);
  });
});
