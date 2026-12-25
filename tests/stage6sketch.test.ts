import { describe, expect, it } from "vitest";
import type { PartDocument, SketchFeature, SkPoint } from "../src/core/types";
import { blockHold, createBlock, explodeBlock, insertBlock, moveBlock } from "../src/sketch/blocks";
import { underlayFromDxf, underlaySnapPoints } from "../src/sketch/underlay";
import { solveSketch } from "../src/core/resolve";
import { diagnose, rememberChoice, rememberedCandidate } from "../src/stability/diagnose";
import type { BrokenRef } from "../src/core/naming";

function tri(): SketchFeature {
  return {
    id: "sk1", type: "sketch", name: "スケッチ1", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, planeLabel: "XY",
    entities: [
      { id: "a", type: "point", x: 0, y: 0 }, { id: "b", type: "point", x: 10, y: 0 }, { id: "c", type: "point", x: 0, y: 10 },
      { id: "l1", type: "line", p1: "a", p2: "b" }, { id: "l2", type: "line", p1: "b", p2: "c" }, { id: "l3", type: "line", p1: "c", p2: "a" },
    ],
    constraints: [{ id: "h", type: "horizontal", refs: ["l1"] }], dimensions: [],
  } as SketchFeature;
}
const P = (sk: SketchFeature, id: string) => sk.entities.find((e) => e.id === id) as SkPoint;

describe("sketch blocks", () => {
  it("create / rigid move / insert / explode", () => {
    const sk = tri();
    const b = createBlock(sk, ["l1", "l2", "l3"])!;
    expect(b.entities.sort()).toEqual(["a", "b", "c", "l1", "l2", "l3"]);
    expect([...blockHold(sk)].sort()).toEqual(["a", "b", "c"]);
    moveBlock(sk, b.id, 5, 0, 90);
    const d = (p: string, q: string) => Math.hypot(P(sk, p).x - P(sk, q).x, P(sk, p).y - P(sk, q).y);
    expect(d("a", "b")).toBeCloseTo(10);
    expect(d("b", "c")).toBeCloseTo(Math.hypot(10, 10));
    const inst = insertBlock(sk, b.id, 30, 0)!;
    expect(inst.entities).toHaveLength(6);
    expect(sk.constraints).toHaveLength(2);
    expect(sk.entities).toHaveLength(12);
    // held: solving with a contradicting constraint inside cannot deform it
    const r = solveSketch(sk, new Map());
    expect(d("a", "b")).toBeCloseTo(10);
    expect(r).toBeTruthy();
    expect(explodeBlock(sk, inst.id)).toBe(true);
    expect(sk.blocks).toHaveLength(1);
  });
});

describe("DXF underlay", () => {
  it("reads lines and circles as reference segments with snap points", () => {
    const dxf = ["0", "SECTION", "2", "ENTITIES", "0", "LINE", "8", "0", "10", "0", "20", "0", "11", "50", "21", "0", "0", "LINE", "8", "0", "10", "50", "20", "0", "11", "50", "21", "30", "0", "CIRCLE", "8", "0", "10", "20", "20", "15", "40", "5", "0", "ENDSEC", "0", "EOF"].join("\n");
    const u = underlayFromDxf("a.dxf", dxf)!;
    expect(u.segs.length).toBeGreaterThan(10);
    const pts = underlaySnapPoints(u);
    expect(pts.some(([x, y]) => x === 50 && y === 30)).toBe(true);
    expect(underlaySnapPoints({ ...u, visible: false })).toHaveLength(0);
  });
});

describe("rebuild diagnosis", () => {
  const doc = {
    features: [
      { id: "sk1", type: "sketch", name: "スケッチ1" },
      { id: "ex1", type: "extrude", name: "押し出し1", sketch: "sk1" },
      { id: "fl1", type: "fillet", name: "フィレット1", edges: [{}] },
    ],
  } as unknown as PartDocument;
  const br: BrokenRef = { kind: "edge", slot: 0, name: "E[ex1:side:l1 | ex1:side:l2]", reason: "lost", message: "x", candidates: [{ body: 0, index: 3, name: "E[ex1:side:l9 | ex1:side:l2]", score: 1 }, { body: 0, index: 4, name: "E[ex1:end | ex1:side:l2]", score: 2 }] };
  it("names the feature, the reference, the upstream cause and repairs", () => {
    const d = diagnose(doc, { fl1: "x", ex1: "プロファイルが閉じていません" }, { fl1: [br] });
    expect(d.map((x) => x.featureId)).toEqual(["ex1", "fl1"]);
    const f = d[1];
    expect(f.reference).toContain("エッジ 1");
    expect(f.cause).toContain("押し出し1");
    expect(f.options.map((o) => o.kind)).toEqual(["candidate", "candidate", "reselect", "editSketch", "suppress"]);
    expect(f.options.find((o) => o.kind === "editSketch")?.target).toBe("sk1");
    expect(d[0].options.map((o) => o.kind)).toEqual(["editFeature", "editSketch", "suppress"]);
  });
  it("remembers the chosen replacement", () => {
    const dd = structuredClone(doc);
    expect(rememberedCandidate(dd, br)).toBe(-1);
    rememberChoice(dd, br.name, br.candidates[1].name);
    expect(rememberedCandidate(dd, br)).toBe(1);
  });
});
