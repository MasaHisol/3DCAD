// 段階 3: 3D の比較 — Manifold booleans, deviation map, structure diff, best-fit alignment.
import { describe, expect, it } from "vitest";
import { booleanDiff } from "../src/compare/manifold";
import { deviation, heatColor } from "../src/compare/deviation";
import { boxMesh, meshVolume, placedMesh, subdivide, weld, type TriMesh } from "../src/compare/mesh";
import { fitRigid, icpAlign } from "../src/compare/icp";
import { structureDiff, structureSummary, type StructItem } from "../src/compare/structure";
import { TriangleBVH } from "../src/viewer/bvh";

/** A box split into 2 triangles per face but with unshared vertices (like per-face tessellation). */
function soupBox(min: [number, number, number], max: [number, number, number]): TriMesh {
  const b = boxMesh(min, max);
  const positions = new Float32Array(b.indices.length * 3);
  b.indices.forEach((v, i) => positions.set(b.positions.subarray(v * 3, v * 3 + 3), i * 3));
  return { positions, indices: Uint32Array.from(b.indices, (_, i) => i) };
}

describe("compare: meshes", () => {
  it("welds per-face vertices and keeps the volume", () => {
    const s = soupBox([0, 0, 0], [10, 20, 30]);
    const w = weld(s);
    expect(w.positions.length / 3).toBe(8);
    expect(meshVolume(w)).toBeCloseTo(6000, 6);
  });
  it("places bodies by a column-major matrix", () => {
    const m = placedMesh([{ mesh: boxMesh([0, 0, 0], [1, 1, 1]), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1] }]);
    expect(Math.min(...Array.from(m.positions).filter((_, i) => i % 3 === 0))).toBe(5);
  });
});

describe("compare: Manifold booleans", () => {
  it("box minus box: added / removed volumes", async () => {
    // A: 10 x 10 x 10, B: same box moved +4 in x -> 4*100 added, 4*100 removed
    const r = await booleanDiff([soupBox([0, 0, 0], [10, 10, 10])], [soupBox([4, 0, 0], [14, 10, 10])]);
    expect(r.volumeA).toBeCloseTo(1000, 3);
    expect(r.addedVolume).toBeCloseTo(400, 3);
    expect(r.removedVolume).toBeCloseTo(400, 3);
    expect(meshVolume(r.added)).toBeCloseTo(400, 3);
    expect(r.skipped).toEqual([]);
  });
  it("lengthened box: only added material", async () => {
    const r = await booleanDiff([boxMesh([0, 0, 0], [10, 10, 10])], [boxMesh([0, 0, 0], [10, 10, 12])]);
    expect(r.addedVolume).toBeCloseTo(200, 3);
    expect(r.removedVolume).toBeCloseTo(0, 6);
  });
  it("skips open meshes", async () => {
    const open = boxMesh([0, 0, 0], [1, 1, 1]);
    const r = await booleanDiff([{ positions: open.positions, indices: open.indices.slice(0, 30) }], [boxMesh([0, 0, 0], [1, 1, 1])]);
    expect(r.skipped.length).toBe(1);
    expect(r.addedVolume).toBeCloseTo(1, 6);
  });
});

describe("compare: deviation", () => {
  it("closest point on the BVH", () => {
    const b = boxMesh([0, 0, 0], [10, 10, 10]);
    const bvh = new TriangleBVH(b.positions, b.indices);
    const c = bvh.closestPoint([5, 5, 13])!;
    expect(Math.sqrt(c.d2)).toBeCloseTo(3, 9);
    expect(c.point[2]).toBeCloseTo(10, 9);
    expect(Math.sqrt(bvh.closestPoint([12, 13, 5])!.d2)).toBeCloseTo(Math.hypot(2, 3), 9);
  });
  it("a shifted face deviates by the shift (signed)", () => {
    const a = boxMesh([0, 0, 0], [10, 10, 10]);
    const up = deviation(a, boxMesh([0, 0, 0], [10, 10, 12.5]));
    expect(up.max).toBeCloseTo(2.5, 6);
    expect(up.min).toBeCloseTo(0, 6);
    // vertices of large faces lie on A's side faces: sample the face interiors
    const down = deviation(a, subdivide(boxMesh([0, 0, 0], [10, 10, 8]), 2));
    expect(down.min).toBeCloseTo(-2, 6);
    expect(down.maxAbs).toBeCloseTo(2, 6);
  });
  it("subdivision keeps the surface", () => {
    const s = subdivide(boxMesh([0, 0, 0], [10, 10, 10]), 3);
    expect(s.indices.length / 3).toBeGreaterThan(12 * 4);
    expect(meshVolume(s)).toBeCloseTo(1000, 3);
  });
  it("colours: grey inside the tolerance band, red / blue at the ends", () => {
    expect(heatColor(0.001, 1, 0.01)).toEqual([0.72, 0.72, 0.72]);
    const red = heatColor(1, 1, 0), blue = heatColor(-1, 1, 0);
    expect(red[0]).toBeGreaterThan(red[2]);
    expect(blue[2]).toBeGreaterThan(blue[0]);
  });
});

describe("compare: structure diff", () => {
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const item = (id: string, name: string, x = 0, hash = "h"): StructItem => ({ id, name, partName: name, matrix: [...I.slice(0, 12), x, 0, 0, 1], partHash: hash });
  it("classifies added / removed / moved / changed", () => {
    const a = [item("c1", "ベース"), item("c2", "ピン"), item("c3", "ナット"), item("c4", "ワッシャ")];
    const b = [item("c1", "ベース"), item("c2", "ピン", 5), item("c4", "ワッシャ", 0, "h2"), item("c9", "ボルト")];
    const rows = structureDiff(a, b);
    const by = Object.fromEntries(rows.map((r) => [(r.b ?? r.a)!.name, r.status]));
    expect(by).toEqual({ ベース: "same", ピン: "moved", ワッシャ: "changed", ボルト: "added", ナット: "removed" });
    expect(rows.find((r) => r.status === "moved")!.move!.distance).toBeCloseTo(5, 9);
    expect(structureSummary(rows)).toMatchObject({ added: 1, removed: 1, moved: 1, changed: 1, same: 1 });
  });
  it("matches by name when ids differ", () => {
    const rows = structureDiff([item("x1", "ピン")], [item("y7", "ピン")]);
    expect(rows.map((r) => r.status)).toEqual(["same"]);
  });
});

describe("compare: best-fit alignment", () => {
  it("fitRigid recovers a rotation and translation", () => {
    const c = Math.cos(0.3), s = Math.sin(0.3);
    const P = [[0, 0, 0], [10, 0, 0], [0, 5, 0], [0, 0, 7], [3, 4, 5]];
    const Q = P.map(([x, y, z]) => [c * x - s * y + 1, s * x + c * y + 2, z - 3]);
    const m = fitRigid(P, Q);
    expect(m[0]).toBeCloseTo(c, 9);
    expect(m[1]).toBeCloseTo(s, 9);
    expect(m[12]).toBeCloseTo(1, 9);
    expect(m[14]).toBeCloseTo(-3, 9);
  });
  it("ICP aligns a translated mesh", () => {
    const a = boxMesh([0, 0, 0], [10, 20, 30]);
    const b = boxMesh([3, -2, 1], [13, 18, 31]);
    const r = icpAlign(a, b);
    expect(r.rms).toBeLessThan(1e-4);
    expect(r.matrix[12]).toBeCloseTo(-3, 4);
    expect(r.matrix[13]).toBeCloseTo(2, 4);
  });
});
