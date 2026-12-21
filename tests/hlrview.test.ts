// Drawing view projection / hidden-line removal (stage 4 #6).
import { beforeAll, describe, expect, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import * as R from "replicad";
import { drawView } from "../src/kernel/geometry";
import { cachedViews, geomId, ViewCache } from "../src/kernel/viewcache";
import type { Seg2, ViewGeometry } from "../src/kernel/protocol";

type Shape = Parameters<typeof drawView>[0][number]["shape"];

beforeAll(async () => {
  const OC = await (opencascade as unknown as () => Promise<unknown>)();
  R.setOC(OC as never);
}, 60000);

const count = (segs: Seg2[], t: Seg2["t"]) => segs.filter((s) => s.t === t).length;
const lineLen = (s: Seg2) => (s.t === "line" ? Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) : 0);
const FRONT = { dir: [0, -1, 0] as [number, number, number], xAxis: [1, 0, 0] as [number, number, number] };
const TOP = { dir: [0, 0, 1] as [number, number, number], xAxis: [1, 0, 0] as [number, number, number] };

function boxWithHole(): Shape {
  const box = R.makeBaseBox(40, 20, 10).translate([20, 10, 0]);
  return box.cut(R.makeCylinder(5, 10, [20, 10, 0])) as unknown as Shape;
}

describe("drawing HLR", () => {
  it("box with a through hole: circle on top, hidden bore lines in front", () => {
    const s = boxWithHole();
    const top = drawView([{ shape: s, tag: 0 }], TOP);
    expect(count(top.visible, "line")).toBe(4);
    const circles = top.visible.filter((x) => x.t === "circle");
    expect(circles.length).toBe(1); // top rim (the bottom rim coincides and is hidden)
    expect(circles[0].t === "circle" && circles[0].r).toBeCloseTo(5, 9);
    expect(circles[0].t === "circle" && circles[0].c).toEqual([expect.closeTo(20, 9), expect.closeTo(10, 9)]);
    const front = drawView([{ shape: s, tag: 0 }], FRONT);
    // two hidden silhouette lines of the bore, full height, at x = 15 and 25
    const hl = front.hidden.filter((x) => x.t === "line" && lineLen(x) > 9.99);
    expect(hl.length).toBe(2);
    const xs = hl.map((x) => (x.t === "line" ? x.a[0] : 0)).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(15, 6);
    expect(xs[1]).toBeCloseTo(25, 6);
    expect(front.bounds).toEqual([0, 0, 40, 10].map((x) => expect.closeTo(x, 6)) as never);
  });

  it("cylinder: exact circle end view, silhouettes in side view, no hidden lines without depth", () => {
    const c = R.makeCylinder(8, 30) as unknown as Shape;
    const top = drawView([{ shape: c, tag: 0 }], TOP);
    expect(top.visible.length).toBe(1);
    expect(top.visible[0].t).toBe("circle");
    const side = drawView([{ shape: c, tag: 0 }], FRONT);
    const lines = side.visible.filter((x) => x.t === "line");
    // two silhouettes (outline) + top and bottom rims seen edge-on
    expect(lines.length).toBe(4);
    expect(side.visible.length).toBe(4);
    expect(side.hidden.length).toBe(0);
    expect(side.bounds).toEqual([-8, 0, 8, 30].map((x) => expect.closeTo(x, 6)) as never);
  });

  it("arcs keep exact centre and radius; tangent (smooth) edges are drawn", () => {
    const b = R.makeBaseBox(30, 30, 10).fillet(5, (e) => e.inDirection("Z")) as unknown as Shape;
    const top = drawView([{ shape: b, tag: 0 }], TOP);
    const arcs = top.visible.filter((x) => x.t === "arc");
    expect(arcs.length).toBe(4);
    for (const a of arcs) if (a.t === "arc") expect(a.r).toBeCloseTo(5, 9);
    // front view: the fillet / flat-face tangent lines are smooth edges, visible
    const front = drawView([{ shape: b, tag: 0 }], FRONT);
    const vert = front.visible.filter((x) => x.t === "line" && Math.abs(x.a[0] - x.b[0]) < 1e-9);
    expect(vert.length).toBe(4); // two outlines + two tangent edges
  });

  it("tags assembly edges by placement in one pass", () => {
    const a = R.makeBaseBox(10, 10, 10) as unknown as Shape;
    const b = R.makeCylinder(3, 10, [30, 0, 0]) as unknown as Shape;
    const g = drawView([{ shape: a, tag: 0 }, { shape: b, tag: 1 }], FRONT);
    const xsOf = (tag: number) => g.visible.filter((s) => s.tag === tag).flatMap((s) => (s.t === "line" ? [s.a[0], s.b[0]] : []));
    expect(Math.max(...xsOf(0))).toBeLessThanOrEqual(5 + 1e-9);
    expect(Math.min(...xsOf(1))).toBeGreaterThanOrEqual(27 - 1e-9);
    expect(g.visible.every((s) => s.tag === 0 || s.tag === 1)).toBe(true);
  });

  it("caches views by geometry identity and view parameters", () => {
    const cache = new ViewCache(4);
    const s = boxWithHole();
    let computed = 0;
    const compute = (todo: typeof FRONT[]) => todo.map((v) => (computed++, drawView([{ shape: s, tag: 0 }], v)));
    const src = String(geomId(s));
    const r1 = cachedViews(cache, src, [FRONT, TOP, FRONT], compute);
    expect(computed).toBe(2); // duplicate spec computed once
    expect(r1[0]).toBe(r1[2]);
    const r2: ViewGeometry[] = cachedViews(cache, src, [TOP, { ...FRONT, hidden: false }], compute);
    expect(computed).toBe(3); // only the changed view
    expect(r2[0]).toBe(r1[1]);
    expect(String(geomId(boxWithHole()))).not.toBe(src); // new geometry -> new key
  });
});
