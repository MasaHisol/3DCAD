// 段階 3 閲覧 UX: measurement snapping candidates, walk camera math, component search.
import { describe, expect, it } from "vitest";
import { nearestSnap, snapCandidates } from "../src/viewer/ux/snap";
import { NO_KEYS, walkDir, walkFrom, walkLook, walkStep } from "../src/viewer/ux/walk";
import { meshVolume, searchItems } from "../src/viewer/ux/search";
import { movingPixelRatio } from "../src/viewer/viewport/interaction";
import type { Vec3 } from "../src/core/types";

const close = (a: readonly number[], b: readonly number[], eps = 1e-9) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], -Math.log10(eps)));

describe("snap candidates", () => {
  const line = { a: [0, 0, 0] as Vec3, b: [10, 0, 0] as Vec3, mid: [5, 0, 0] as Vec3, type: "LINE" };
  const circle = { a: [25, 5, 0] as Vec3, b: [25, 5, 0] as Vec3, mid: [15, 5, 0] as Vec3, type: "CIRCLE", axis: { origin: [20, 5, 0] as Vec3, radius: 5 } };
  it("lists vertices, midpoints and circle centres without duplicates", () => {
    const c = snapCandidates([line, { ...line, a: [10, 0, 0], b: [10, 5, 0], mid: [10, 2.5, 0] }, circle], [[1, 1, 1]]);
    const kinds = c.map((x) => x.kind).sort();
    expect(kinds.filter((k) => k === "vertex").length).toBe(4); // (0,0,0) (10,0,0) (10,5,0) (25,5,0)
    expect(kinds.filter((k) => k === "midpoint").length).toBe(2); // a closed circle has no midpoint
    expect(c.find((x) => x.kind === "center")?.p).toEqual([20, 5, 0]);
    expect(c.find((x) => x.kind === "face")?.p).toEqual([1, 1, 1]);
  });
  it("picks the nearest within the radius, preferring vertices on ties", () => {
    const c = snapCandidates([line, circle]);
    const proj = (p: Vec3) => ({ x: p[0] * 10, y: p[1] * 10 });
    expect(nearestSnap(c, { x: 49, y: 3 }, proj)?.kind).toBe("midpoint");
    expect(nearestSnap(c, { x: 201, y: 50 }, proj)?.kind).toBe("center");
    expect(nearestSnap(c, { x: 300, y: 300 }, proj)).toBeNull();
    // a vertex and a midpoint at the same spot: the vertex wins
    const tie = [{ kind: "midpoint" as const, p: [0, 0, 0] as Vec3 }, { kind: "vertex" as const, p: [0.1, 0, 0] as Vec3 }];
    expect(nearestSnap(tie, { x: 0, y: 0 }, proj)?.kind).toBe("vertex");
    expect(nearestSnap(c, { x: 0, y: 0 }, () => null)).toBeNull();
  });
});

describe("walk camera", () => {
  it("round-trips eye / target to yaw / pitch", () => {
    const s = walkFrom([0, 0, 10], [0, 0, 0]);
    close(walkDir(s), [0, 0, -1]);
    const t = walkFrom([0, 0, 0], [3, 4, 0]);
    close(walkDir(t), [0.6, 0.8, 0]);
  });
  it("moves forward / sideways on the ground plane and up with E", () => {
    let s = walkFrom([0, 2, 0], [0, 2, -1]);
    s = walkStep(s, { ...NO_KEYS, forward: true }, 1, 10);
    close(s.eye, [0, 2, -10]);
    s = walkStep(s, { ...NO_KEYS, right: true }, 0.5, 10);
    close(s.eye, [5, 2, -10]);
    s = walkStep(s, { ...NO_KEYS, up: true, fast: true }, 1, 1);
    close(s.eye, [5, 5, -10]);
    // diagonal moves are not faster
    const d = walkStep(walkFrom([0, 0, 0], [0, 0, -1]), { ...NO_KEYS, forward: true, left: true }, 1, 1);
    expect(Math.hypot(...d.eye)).toBeCloseTo(1, 9);
  });
  it("clamps the pitch", () => {
    const s = walkLook(walkFrom([0, 0, 0], [0, 0, -1]), 0, -100000);
    expect(s.pitch).toBeCloseTo((85 * Math.PI) / 180, 9);
    expect(walkLook(s, 100, 0).yaw).toBeCloseTo(-0.4, 9);
  });
});

describe("component search", () => {
  const items = [
    { id: "a", name: "ブラケット:1", partName: "ブラケット", partNo: "BR-100", material: "鋼" },
    { id: "b", name: "ピン:1", partName: "ピン", partNo: "PN-7", description: "Φ8 ﾋﾟﾝ" },
    { id: "c", name: "Bolt M8", material: "ステンレス鋼" },
  ];
  it("matches every word against name, part number, description and material", () => {
    expect(searchItems(items, "")).toEqual(["a", "b", "c"]);
    expect(searchItems(items, "br-100")).toEqual(["a"]);
    expect(searchItems(items, "鋼")).toEqual(["a", "c"]);
    expect(searchItems(items, "bolt ステンレス")).toEqual(["c"]);
    expect(searchItems(items, "ピン")).toEqual(["b"]); // half-width katakana normalised (NFKC)
    expect(searchItems(items, "xyz")).toEqual([]);
  });
  it("computes the volume of a closed mesh", () => {
    // unit cube from 12 triangles
    const p = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1];
    const t = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
    expect(meshVolume(p, t)).toBeCloseTo(1, 9);
  });
});

describe("interaction LOD", () => {
  it("lowers the pixel ratio but never below 0.5", () => {
    expect(movingPixelRatio(2, 0.6)).toBeCloseTo(1.2);
    expect(movingPixelRatio(1, 0.3)).toBe(0.5);
    expect(movingPixelRatio(1, 1)).toBe(1);
  });
});
