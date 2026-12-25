import { describe, expect, it } from "vitest";
import { assemblyHoles, holeChains, nominalOf, partHoles, type Box } from "../src/assembly/fasteners/holes";
import { planFastener, standardLength } from "../src/assembly/fasteners/select";
import { holedPlate, sampleBoltedPlates } from "../src/assembly/fasteners/sample";

const boxes: Record<string, Box> = {};
const boxOf = (asm: ReturnType<typeof sampleBoltedPlates>) => (id: string): Box => {
  const t = Number(asm.parts.find((p) => p.id === id)!.doc!.params.find((p) => p.name === "t")!.expr);
  return (boxes[id] = [[-40, -30, 0], [40, 30, t]]);
};

describe("hole recognition", () => {
  it("finds hole feature points with direction and size", () => {
    const h = partHoles(holedPlate("p", 10, { dia: 9, size: "M8" }));
    expect(h).toHaveLength(4);
    expect(h[0].dir).toEqual([-0, -0, -1]);
    expect(h[0].point[2]).toBe(10);
    expect(h[0].depth).toBe(Infinity);
    expect(nominalOf({ dia: 9 })).toBe(8);
    expect(nominalOf({ dia: 6.6 })).toBe(6);
    expect(nominalOf({ dia: 6.8, thread: "M8" })).toBe(8);
  });
  it("chains coaxial holes through stacked plates", () => {
    const asm = sampleBoltedPlates();
    const chains = holeChains(assemblyHoles(asm, boxOf(asm)));
    expect(chains).toHaveLength(4);
    for (const c of chains) {
      expect(c.holes.map((h) => h.comp).sort()).toEqual(["ca", "cb"]);
      expect(c.grip).toBeCloseTo(20);
      expect(c.d).toBe(8);
      expect(c.tapped).toBe(false);
    }
  });
});

describe("fastener selection", () => {
  it("standard lengths round up", () => {
    expect(standardLength([16, 20, 25, 30, 35, 40], 32.5).length).toBe(35);
    expect(standardLength([16, 20, 25], 26, 24)).toEqual({ length: 20, ok: false });
  });
  it("through bolt: grip + washers + nut + 2 pitches", () => {
    const asm = sampleBoltedPlates();
    const [c] = holeChains(assemblyHoles(asm, boxOf(asm)));
    const p = planFastener(c, { bolt: "iso4017", washer: true, nut: true, engagement: 1.5 })!;
    expect(p.required).toBeCloseTo(20 + 1.6 + 1.6 + 6.8 + 2.5);
    expect(p.length).toBe(35);
    expect(p.items.map((i) => i.family)).toEqual(["iso7089", "iso4017", "iso7089", "iso4032"]);
    // bolt bearing face on the top washer (z = 10 + 1.6), shank (-Y) pointing down
    const bolt = p.items[1].matrix;
    expect(bolt[14]).toBeCloseTo(11.6);
    expect(bolt[5] * c.dir[1] + bolt[4] * c.dir[0] + bolt[6] * c.dir[2]).toBeCloseTo(-1);
    // nut under the lower washer
    expect(p.items[3].matrix[14]).toBeCloseTo(-10 - 1.6);
    const noW = planFastener(c, { bolt: "iso4017", washer: false, nut: true, engagement: 1.5 })!;
    expect(noW.length).toBe(30);
  });
  it("tapped block: screw from the clearance side with thread engagement", () => {
    const asm = sampleBoltedPlates(true);
    const chains = holeChains(assemblyHoles(asm, boxOf(asm)));
    expect(chains).toHaveLength(4);
    const c = chains[0];
    expect(c.tapped).toBe(true);
    expect(c.grip).toBeCloseTo(10);
    expect(c.dir[2]).toBeCloseTo(-1);
    const p = planFastener(c, { bolt: "iso4762", washer: true, nut: true, engagement: 1.5 })!;
    expect(p.items.map((i) => i.family)).toEqual(["iso7089", "iso4762"]);
    expect(p.required).toBeCloseTo(10 + 1.6 + 12);
    expect(p.length).toBe(25);
    expect(p.warning).toBeUndefined();
  });
});
