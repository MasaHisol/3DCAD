/// <reference types="node" />
// 段階 6 ダイレクト編集 / 樹脂フィーチャ: face based edits recorded as features.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { GeometryEngine } from "../src/kernel/geometry";
import { setExtLoader } from "../src/kernel/ext";
import type { RFeature } from "../src/kernel/protocol";
import type { PlaneDef } from "../src/core/types";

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

beforeAll(async () => {
  setOC((await (opencascade as unknown as () => Promise<unknown>)()) as never);
  setExtLoader(async () => {
    const entry = "opencascade.js/dist/node.js";
    const mod = await import(/* @vite-ignore */ entry);
    return mod.default();
  });
}, 120000);
afterAll(() => setExtLoader(null));

const R = 2, HR = 4;
// 40 × 30 × 10 box, Ø8 through hole at (10, 15), R2 fillet on the vertical edge at (40, 30)
const part: RFeature[] = [
  { id: "a", type: "extrude", plane: XY, regions: [rect(0, 0, 40, 30)], op: "new", from: 0, to: 10, through: false, flip: false },
  { id: "h", type: "primitive", shape: "cylinder", plane: { ...XY, origin: [0, 0, -1] }, center: [10, 15], a: HR * 2, b: 0, c: 12, op: "cut" },
  { id: "f", type: "fillet", edges: [{ mid: [40, 30, 5], a: [40, 30, 0], b: [40, 30, 10] }], radius: R },
];
const box = 40 * 30 * 10;
const hole = Math.PI * HR * HR * 10;
const fillet = (R * R - (Math.PI * R * R) / 4) * 10;
const de = (x: Partial<Extract<RFeature, { type: "directEdit" }>>): RFeature => ({ id: "d", type: "directEdit", mode: "deleteFace", faces: [], distance: 0, translate: [0, 0, 0], angle: 0, axis: [0, 0, 1], ...x });
// the hole wall (picked off its axis) and the fillet face
const holeWall = { center: [10 - HR, 15, 5] as [number, number, number], normal: [1, 0, 0] as [number, number, number], type: "CYLINDRE" };
const filletFace = { center: [40 - R + R * Math.SQRT1_2, 30 - R + R * Math.SQRT1_2, 5] as [number, number, number], normal: [Math.SQRT1_2, Math.SQRT1_2, 0] as [number, number, number], type: "CYLINDRE" };

describe("direct edit (box with a hole and a fillet)", { timeout: 120000 }, () => {
  it("builds the base part", async () => {
    const eng = new GeometryEngine();
    const r = await eng.rebuild(part);
    expect(r.errors).toEqual({});
    expect(eng.massProps().volume).toBeCloseTo(box - hole - fillet, 3);
  });

  it("delete hole: volume of the box without the hole", async () => {
    const eng = new GeometryEngine();
    const r = await eng.rebuild([...part, de({ mode: "deleteHole", faces: [holeWall] })]);
    expect(r.errors).toEqual({});
    expect(eng.massProps().volume).toBeCloseTo(box - fillet, 3);
  });

  it("delete fillet: the sharp corner comes back", async () => {
    const eng = new GeometryEngine();
    const r = await eng.rebuild([...part, de({ mode: "deleteFillet", faces: [filletFace] })]);
    expect(r.errors).toEqual({});
    expect(eng.massProps().volume).toBeCloseTo(box - hole, 3);
  });

  it("offset face: top face up by 3 adds area × 3", async () => {
    const eng = new GeometryEngine();
    const top = { center: [20, 15, 10] as [number, number, number], normal: [0, 0, 1] as [number, number, number], type: "PLANE" };
    const r = await eng.rebuild([...part, de({ mode: "offsetFace", faces: [top], distance: 3 })]);
    expect(r.errors).toEqual({});
    const area = 40 * 30 - Math.PI * HR * HR - fillet / 10;
    expect(eng.massProps().volume - (box - hole - fillet)).toBeCloseTo(area * 3, 2);
  });

  it("move face: the hole moves sideways, volume unchanged", async () => {
    const eng = new GeometryEngine();
    const r = await eng.rebuild([...part, de({ mode: "moveFace", faces: [holeWall], translate: [8, 0, 0] })]);
    expect(r.errors).toEqual({});
    expect(eng.massProps().volume).toBeCloseTo(box - hole - fillet, 2);
    const wall = r.bodies[0].faces.find((f) => f.type === "CYLINDRE" && f.axis && Math.abs(f.axis.radius - HR) < 1e-6);
    expect(wall?.axis?.origin[0]).toBeCloseTo(18, 3);
  });

  it("works on an imported body without history", async () => {
    const eng = new GeometryEngine();
    await eng.rebuild(part);
    const step = await eng.exportFile("step", "p").text();
    const eng2 = new GeometryEngine();
    const r = await eng2.rebuild([{ id: "i", type: "import", format: "step", data: step }, de({ mode: "deleteHole", faces: [holeWall] })]);
    expect(r.errors).toEqual({});
    expect(eng2.massProps().volume).toBeCloseTo(box - fillet, 2);
  });
});

describe("plastic part features", { timeout: 120000 }, () => {
  const plate: RFeature = { id: "a", type: "extrude", plane: XY, regions: [rect(0, 0, 40, 30)], op: "new", from: 0, to: 2, through: false, flip: false };
  const top: PlaneDef = { ...XY, origin: [0, 0, 2] };
  const pl = (x: Partial<Extract<RFeature, { type: "plastic" }>>): RFeature => ({ id: "p", type: "plastic", kind: "boss", plane: top, pos: [20, 15], faces: [], a: 0, b: 0, c: 0, d: 0, e: 0, angle: 0, ...x });

  it("screw boss: outer cylinder minus the pilot hole", async () => {
    const eng = new GeometryEngine();
    const r = await eng.rebuild([plate, pl({ kind: "boss", a: 8, b: 3, c: 10, d: 8 })]);
    expect(r.errors).toEqual({});
    expect(eng.massProps().volume).toBeCloseTo(40 * 30 * 2 + Math.PI * 16 * 10 - Math.PI * 2.25 * 8, 2);
  });

  it("snap hook: beam + hook profile × width", async () => {
    const eng = new GeometryEngine();
    const r = await eng.rebuild([plate, pl({ kind: "snap", a: 12, b: 1.5, c: 6, d: 1, e: 3 })]);
    expect(r.errors).toEqual({});
    expect(eng.massProps().volume).toBeCloseTo(40 * 30 * 2 + (12 * 1.5 + 0.5 * 1 * 3) * 6, 2);
  });

  it("lip and groove: outer band of the rim face", async () => {
    const rim = { center: [20, 15, 2] as [number, number, number], normal: [0, 0, 1] as [number, number, number], type: "PLANE" };
    const band = 40 * 30 - 38 * 28;
    let eng = new GeometryEngine();
    let r = await eng.rebuild([plate, pl({ kind: "lip", faces: [rim], a: 1, b: 1.5 })]);
    expect(r.errors).toEqual({});
    expect(eng.massProps().volume).toBeCloseTo(40 * 30 * 2 + band * 1.5, 2);
    eng = new GeometryEngine();
    r = await eng.rebuild([plate, pl({ kind: "groove", faces: [rim], a: 1, b: 1 })]);
    expect(r.errors).toEqual({});
    expect(eng.massProps().volume).toBeCloseTo(40 * 30 * 2 - band * 1, 2);
  });
});
