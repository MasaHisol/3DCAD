// Stage 6 parametric modelling: equations, configurations and the dimension optimiser.
import { describe, expect, it } from "vitest";
import { evaluate } from "../src/core/expr";
import { evaluateParams } from "../src/core/params";
import type { Parameter, PartDocument } from "../src/core/types";
import { dependentsOf, evaluationOrder, findCycles, formatEquations, parseEquations } from "../src/param/equations";
import { applyConfig, configVariant, designTableCsv, familyFromCsv } from "../src/param/config";
import { optimize, parseConstraint } from "../src/param/optimize";
import { applyOverrides, packLibrary, readPack, type LibItem } from "../src/library/user/model";

const P = (name: string, expr: string, unit: Parameter["unit"] = "mm"): Parameter => ({ name, expr, unit, kind: "user" });

describe("equations", () => {
  it("evaluates functions, units, comparisons and if()", () => {
    expect(evaluate("sqrt(9) + 1 cm")).toBe(13);
    expect(evaluate("sin(30)")).toBeCloseTo(0.5);
    expect(evaluate("max(2, 7, 3) - min(4, 1)")).toBe(6);
    expect(evaluate("if(5 > 3, 10, 20)")).toBe(10);
    expect(evaluate("if(2 >= 3, 10, 20)")).toBe(20);
    expect(evaluate("1 + 2 == 3")).toBe(1);
    expect(evaluate("1 in")).toBeCloseTo(25.4);
    const v = new Map([["L", 80]]);
    expect(evaluate("if(L < 100, L / 2, 50)", (n) => v.get(n))).toBe(40);
  });

  it("evaluates the table in dependency order and reports cycles", () => {
    const ps = [P("C", "A + B"), P("A", "10"), P("B", "A * 2")];
    const vals = evaluateParams(ps);
    expect(vals.get("C")).toBe(30);
    expect(evaluationOrder(ps)).toEqual(["A", "B", "C"]);
    expect(dependentsOf(ps, "A").sort()).toEqual(["B", "C"]);
    const cyc = [P("x", "y + 1"), P("y", "z"), P("z", "x * 2"), P("w", "w"), P("k", "3")];
    expect(findCycles(cyc).map((c) => c.join())).toEqual(expect.arrayContaining(["x,y,z", "w"]));
    evaluateParams(cyc);
    expect(cyc.find((p) => p.name === "x")!.error).toMatch(/循環|エラー/);
    expect(cyc.find((p) => p.name === "k")!.value).toBe(3);
  });

  it("parses and formats the equation text", () => {
    const eq = parseEquations("W = 120 # 幅\nH = W / 2\n\nbad line\nT == 3");
    expect(eq).toEqual([{ name: "W", expr: "120", comment: "幅" }, { name: "H", expr: "W / 2" }]);
    expect(formatEquations([{ ...P("W", "120"), comment: "幅" }])).toBe("W = 120  # 幅");
  });
});

const part = (): PartDocument => ({
  format: "3dcad-part",
  version: 1,
  name: "板",
  units: "mm",
  params: [P("W", "100"), P("T", "5")],
  features: [{ id: "b", type: "box", name: "直方体1", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, center: [0, 0], a: "W", b: "50", c: "T", op: "new" } as unknown as PartDocument["features"][number], { id: "h", type: "box", name: "ボス", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, center: [0, 0], a: "5", b: "5", c: "20", op: "join" } as unknown as PartDocument["features"][number]],
  endOfPart: 2,
  material: { name: "鋼", density: 7.85, color: "#999" },
  iprops: { パーツ番号: "P-100" },
  family: { columns: ["W"], active: 0, rows: [{ name: "A", values: ["100"], iprops: { パーツ番号: "P-100" } }, { name: "B", values: ["60"], suppress: ["h"], iprops: { パーツ番号: "P-060" } }] },
});

describe("configurations", () => {
  it("applies parameter values, suppression and part number", () => {
    const d = part();
    applyConfig(d, 1);
    expect(d.params[0].expr).toBe("60");
    expect(d.features[1].suppressed).toBe(true);
    expect(d.iprops["パーツ番号"]).toBe("P-060");
    applyConfig(d, 0);
    expect(d.features[1].suppressed).toBeFalsy();
    expect(d.iprops["パーツ番号"]).toBe("P-100");
    const v = configVariant(d, 1);
    expect(v.name).toBe("P-060");
    expect(d.params[0].expr).toBe("100");
  });

  it("round-trips the design table CSV", () => {
    const d = part();
    const csv = designTableCsv(d);
    expect(csv).toContain("抑制:ボス");
    expect(csv).toContain("iProp:パーツ番号");
    const fam = familyFromCsv(d, csv);
    expect(fam.rows[1]).toEqual({ name: "B", values: ["60"], suppress: ["h"], iprops: { パーツ番号: "P-060" } });
    expect(() => familyFromCsv(d, "構成名,ZZ\nA,1")).toThrow(/ZZ/);
  });
});

describe("optimizer", () => {
  it("minimises an unconstrained bowl", async () => {
    const r = await optimize([{ name: "x", lo: -10, hi: 10, x0: 7 }, { name: "y", lo: -10, hi: 10, x0: -6 }], async ({ x, y }) => ({ f: (x - 3) ** 2 + 2 * (y + 1) ** 2, g: [] }));
    expect(r.x.x).toBeCloseTo(3, 2);
    expect(r.x.y).toBeCloseTo(-1, 2);
  });

  it("hits the analytic optimum of a constrained plate (bound + active constraint)", async () => {
    // mass ~ W*t subject to stiffness W*t^3 >= 64000, W >= 20  ->  W = 20, t = 3200^(1/3)
    const r = await optimize([{ name: "W", lo: 20, hi: 200, x0: 100 }, { name: "t", lo: 2, hi: 20, x0: 10 }], async ({ W, t }) => ({ f: W * t, g: [64000 - W * t ** 3] }), { maxEval: 400 });
    expect(r.feasible).toBe(true);
    expect(r.x.W).toBeCloseTo(20, 2);
    expect(Math.abs(r.x.t - Math.cbrt(3200)) / Math.cbrt(3200)).toBeLessThan(0.002);
  });

  it("parses constraints", () => {
    expect(parseConstraint("mass <= 500")).toEqual({ lhs: "mass", rhs: "500", sense: "<=" });
    expect(parseConstraint("W*T^3 >= 64000").sense).toBe(">=");
    expect(() => parseConstraint("mass")).toThrow();
  });

  it("can be cancelled", async () => {
    const ac = new AbortController();
    let n = 0;
    await expect(optimize([{ name: "x", lo: 0, hi: 1, x0: 0.5 }], async ({ x }) => (++n === 5 && ac.abort(), { f: x, g: [] }), { signal: ac.signal })).rejects.toThrow(/取り消/);
  });
});

describe("user library", () => {
  it("applies exposed parameter overrides and packs items", () => {
    const item: LibItem = { id: "i1", name: "板", kind: "part", category: "社内標準", tags: ["板"], exposed: [{ name: "W", expr: "100" }], doc: part(), created: 0 };
    const d = applyOverrides(item, { W: "75" });
    expect(d.kind === "part" && d.doc.params[0].expr).toBe("75");
    expect((item.doc as PartDocument).params[0].expr).toBe("100");
    const pack = packLibrary([item]);
    expect(readPack(pack)[0].name).toBe("板");
    expect(() => readPack('{"format":"x"}')).toThrow();
  });
});
