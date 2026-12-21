// 段階 4 「3D 図面」: PMI written into an exported STEP AP242 (semantic + polyline presentation).
import { beforeAll, describe, expect, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { GeometryEngine } from "../src/kernel/geometry";
import type { PlaneDef } from "../src/core/types";
import type { PmiAnno } from "../src/mbd/pmi";
import type { PmiGeom } from "../src/mbd/resolve";
import { addPmiToStep, stepString } from "../src/mbd/stepPmi";

let step = "";
beforeAll(async () => {
  setOC((await (opencascade as unknown as () => Promise<unknown>)()) as never);
  const XY: PlaneDef = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
  const L = (a: [number, number], b: [number, number]) => ({ t: "line" as const, a, b });
  const eng = new GeometryEngine();
  await eng.rebuild([{ id: "p", type: "extrude", plane: XY, regions: [{ outer: [L([0, 0], [40, 0]), L([40, 0], [40, 20]), L([40, 20], [0, 20]), L([0, 20], [0, 0])], holes: [] }], op: "new", from: 0, to: 10, through: false, flip: false }]);
  step = await eng.exportFile("step", "plate").text();
}, 120000);

const g = (anchor: [number, number, number], label: [number, number, number], p1?: [number, number, number], p2?: [number, number, number]): PmiGeom => ({ refs: [], anchor, label, offset: [0, 0, 0], p1, p2 });

const items: { anno: PmiAnno; geom: PmiGeom | null }[] = [
  { anno: { id: "d1", type: "dim", refs: [], value: 40, tol: { kind: "sym", value: "0.1" } }, geom: g([0, 0, 10], [20, -10, 10], [0, 0, 10], [40, 0, 10]) },
  { anno: { id: "d2", type: "diameter", refs: [], value: 6.6 }, geom: g([10, 10, 10], [20, 30, 10]) },
  { anno: { id: "a", type: "datum", refs: [], letter: "A" }, geom: g([0, 10, 0], [-10, 10, 0]) },
  { anno: { id: "t1", type: "gdt", refs: [], symbol: "⏥", value: "0.05", datums: "" }, geom: g([20, 10, 10], [30, 25, 15]) },
  { anno: { id: "t2", type: "gdt", refs: [], symbol: "⌖", value: "φ0.2", datums: "A" }, geom: g([10, 10, 10], [5, 30, 10]) },
  { anno: { id: "n", type: "note", refs: [], text: "面取り C1" }, geom: g([40, 20, 10], [50, 30, 10]) },
];

describe("STEP AP242 PMI", () => {
  it("adds semantic and graphical PMI entities", () => {
    expect(step).toContain("AP242");
    const r = addPmiToStep(step, items);
    expect(r.semantic).toBe(5);
    expect(r.graphical).toBe(6);
    const t = r.text;
    expect(t).toContain("DIMENSIONAL_SIZE(");
    expect(t).toContain("DIMENSIONAL_LOCATION(");
    expect(t).toContain("DIMENSIONAL_CHARACTERISTIC_REPRESENTATION(");
    expect(t).toMatch(/LENGTH_MEASURE_WITH_UNIT\(LENGTH_MEASURE\(40\.\)/);
    expect(t).toContain("PLUS_MINUS_TOLERANCE(");
    expect(t).toMatch(/FLATNESS_TOLERANCE\('/);
    expect(t).toMatch(/GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE\(\(#\d+\)\) POSITION_TOLERANCE\(\)/);
    expect(t).toContain("DATUM_FEATURE('A'");
    expect(t).toContain("DRAUGHTING_CALLOUT(");
    expect(t).toContain("ANNOTATION_CURVE_OCCURRENCE(");
    expect(t).toContain("DRAUGHTING_MODEL('PMI'");
    expect((t.match(/DRAUGHTING_MODEL_ITEM_ASSOCIATION\(/g) ?? []).length).toBe(5);
    expect(t).not.toContain("__DMIA__");
    // valid Part 21 shape: every referenced id is defined, ids unique, still ends properly
    const ids = [...t.matchAll(/^#(\d+)\s*=/gm)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    const defined = new Set(ids);
    const data = t.slice(t.indexOf("DATA;"));
    for (const m of data.matchAll(/#(\d+)/g)) expect(defined.has(m[1])).toBe(true);
    expect(t.trimEnd().endsWith("END-ISO-10303-21;")).toBe(true);
    // non-ASCII text encoded per ISO 10303-21
    expect(t).not.toMatch(/[^\x00-\x7f]/);
  });

  it("leaves the file unchanged without annotations", () => {
    expect(addPmiToStep(step, []).text).toBe(step);
    expect(addPmiToStep("ISO-10303-21;\nDATA;\nENDSEC;", items).semantic).toBe(0);
  });

  it("encodes strings", () => {
    expect(stepString("it's")).toBe("'it''s'");
    expect(stepString("C1 面")).toBe("'C1 \\X2\\9762\\X0\\'");
  });
});
