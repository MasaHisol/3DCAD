import { describe, expect, it } from "vitest";
import type { SkConstraint, SkDimension, SkEntity } from "../src/core/types";
import { analyzeSketch } from "../src/sketch/analysis";
import { solve } from "../src/sketch/solver";

function rect(prefix = "", ox = 0) {
  const P = (id: string, x: number, y: number): SkEntity => ({ id: prefix + id, type: "point", x: x + ox, y });
  const L = (id: string, a: string, b: string): SkEntity => ({ id: prefix + id, type: "line", p1: prefix + a, p2: prefix + b });
  const entities: SkEntity[] = [P("a", 0, 0), P("b", 9, 0.3), P("c", 10, 5), P("d", 0.2, 6), L("l1", "a", "b"), L("l2", "b", "c"), L("l3", "c", "d"), L("l4", "d", "a")];
  const constraints: SkConstraint[] = [
    { id: prefix + "h1", type: "horizontal", refs: [prefix + "l1"] },
    { id: prefix + "h2", type: "horizontal", refs: [prefix + "l3"] },
    { id: prefix + "v1", type: "vertical", refs: [prefix + "l2"] },
    { id: prefix + "v2", type: "vertical", refs: [prefix + "l4"] },
  ];
  return { entities, constraints };
}
const dims = (p = ""): SkDimension[] => [
  { id: p + "dw", type: "length", refs: [p + "l1"], param: "w", pos: [0, 0] } as SkDimension,
  { id: p + "dh", type: "length", refs: [p + "l2"], param: "h", pos: [0, 0] } as SkDimension,
];

describe("sketch DOF analysis", () => {
  it("under-constrained rectangle: 4 DOF, every entity under", () => {
    const { entities, constraints } = rect();
    const a = analyzeSketch({ entities, constraints, dimensions: [], dimValues: new Map() });
    expect(a.ok).toBe(true);
    expect(a.dof).toBe(4);
    expect(a.issues).toHaveLength(0);
    expect(a.status.get("l1")).toBe("under");
    expect(a.entityDof.get("a")).toBe(2);
  });
  it("fully constrained rectangle", () => {
    const { entities, constraints } = rect();
    constraints.push({ id: "fx", type: "fix", refs: ["a"] });
    const d = dims();
    const a = analyzeSketch({ entities, constraints, dimensions: d, dimValues: new Map([["dw", 20], ["dh", 10]]) });
    expect(a.dof).toBe(0);
    expect([...a.status.values()].every((s) => s === "full")).toBe(true);
    expect(a.issues).toHaveLength(0);
  });
  it("partially constrained: fixed corner point is full, far corner is not", () => {
    const { entities, constraints } = rect();
    constraints.push({ id: "fx", type: "fix", refs: ["a"] });
    const a = analyzeSketch({ entities, constraints, dimensions: [], dimValues: new Map() });
    expect(a.dof).toBe(2);
    expect(a.status.get("a")).toBe("full");
    expect(a.entityDof.get("c")).toBe(2);
    expect(a.entityDof.get("b")).toBe(1);
  });
  it("redundant parallel constraint is found with a delete suggestion", () => {
    const { entities, constraints } = rect();
    constraints.push({ id: "par", type: "parallel", refs: ["l1", "l3"] });
    const a = analyzeSketch({ entities, constraints, dimensions: [], dimValues: new Map() });
    expect(a.ok).toBe(true);
    expect(a.issues).toHaveLength(1);
    expect(a.issues[0]).toMatchObject({ owner: "par", kind: "redundant" });
    expect(a.issues[0].loop.sort()).toEqual(["h1", "h2"]);
    expect(a.status.get("l1")).toBe("over");
  });
  it("conflicting dimension is reported as conflict", () => {
    const { entities, constraints } = rect();
    constraints.push({ id: "fx", type: "fix", refs: ["a"] });
    const d = [...dims(), { id: "d3", type: "length", refs: ["l3"], param: "x", pos: [0, 0] } as SkDimension];
    const a = analyzeSketch({ entities, constraints, dimensions: d, dimValues: new Map([["dw", 20], ["dh", 10], ["d3", 25]]) });
    expect(a.ok).toBe(false);
    const is = a.issues.find((x) => x.owner === "d3");
    expect(is?.kind).toBe("conflict");
    expect(is?.suggest[0]).toBe("d3");
    expect(is?.loop).toContain("dw");
  });
  it("independent clusters are solved separately with the same result", () => {
    const A = rect("A"), B = rect("B", 50);
    const inp = () => ({ entities: structuredClone([...A.entities, ...B.entities]), constraints: [...A.constraints, ...B.constraints], dimensions: [...dims("A"), ...dims("B")], dimValues: new Map([["Adw", 20], ["Adh", 10], ["Bdw", 5], ["Bdh", 7]]) });
    const i1 = inp(), i2 = inp();
    const r1 = solve(i1), r2 = solve({ ...i2, monolithic: true });
    expect(r1.clusters).toBe(2);
    expect(r1.ok && r2.ok).toBe(true);
    expect(r1.dof).toBe(r2.dof);
    expect(r1.dof).toBe(4);
  });
});

describe("free geometry", () => {
  it("an unconstrained line has 4 DOF", () => {
    const entities: SkEntity[] = [{ id: "p", type: "point", x: 0, y: 0 }, { id: "q", type: "point", x: 1, y: 2 }, { id: "l", type: "line", p1: "p", p2: "q" }];
    const a = analyzeSketch({ entities, constraints: [], dimensions: [], dimValues: new Map() });
    expect(a.entityDof.get("l")).toBe(4);
    expect(a.dof).toBe(4);
    expect(a.clusters).toBe(2);
  });
});
