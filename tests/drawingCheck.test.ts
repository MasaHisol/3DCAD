// Stage 4: JIS / ISO drawing checker, auto-draw layout helpers, 検図ドリル scoring.
import { describe, expect, it } from "vitest";
import { checkSheet, type CheckCat } from "../src/drawing/check/rules";
import { plateDrawing, seed } from "../src/drawing/check/sample";
import { needsSection, planLayout, sectionCut } from "../src/drawing/auto/autodraw";
import { DRILLS, drillTargets, scoreDrill } from "../src/learn/drill/problems";

const CATS: CheckCat[] = ["linetype", "duplicate", "missing", "tolerance", "title", "overlap"];
const run = (fx: ReturnType<typeof plateDrawing>) => checkSheet(fx);

describe("drawing checker", () => {
  it("passes a correct drawing", () => {
    expect(run(plateDrawing())).toEqual([]);
  });

  it("detects every injected category", () => {
    const f = run(seed(plateDrawing(), CATS));
    const cats = new Set(f.map((x) => x.cat));
    for (const c of CATS) expect(cats.has(c), c).toBe(true);
    expect(f.find((x) => x.cat === "linetype")?.target).toBe("cl");
    expect(f.find((x) => x.cat === "duplicate")?.target).toBe("dW2");
    expect(f.find((x) => x.cat === "missing")?.key).toBe("missing:pos:X:80.00");
    expect(f.find((x) => x.cat === "tolerance")?.target).toBe("dHole");
    expect(f.find((x) => x.cat === "title")?.key).toBe("title:material");
    expect(f.find((x) => x.cat === "overlap")?.target).toBe("nOver");
  });

  it("each category alone gives only that category", () => {
    for (const c of CATS) {
      const f = run(seed(plateDrawing(), [c]));
      expect(f.length, c).toBeGreaterThan(0);
      expect(f.every((x) => x.cat === c), `${c}: ${f.map((x) => x.key).join(",")}`).toBe(true);
    }
  });

  it("missing findings carry a fix that removes them", () => {
    const fx = plateDrawing();
    fx.sheet.annos = fx.sheet.annos.filter((a) => a.type !== "dim");
    const miss = run(fx).filter((f) => f.cat === "missing");
    expect(miss.length).toBeGreaterThanOrEqual(5);
    fx.sheet.annos.push(...miss.map((f) => f.fix!));
    expect(run(fx).filter((f) => f.cat === "missing")).toEqual([]);
  });

  it("more checks: hidden lines in sections, centre marks, scale, GD&T datums, general tolerance", () => {
    const fx = plateDrawing();
    fx.sheet.views[0].centerMarks = false;
    fx.sheet.views[0].scale = 0.7;
    fx.doc.title.generalTol = "";
    fx.sheet.annos.push({ id: "g1", type: "gdt", x: 300, y: 40, symbol: "⌖", value: "0.1", datums: "A" });
    const keys = run(fx).map((f) => f.key);
    expect(keys).toContain("linetype:centermarks:vF");
    expect(keys).toContain("title:scale");
    expect(keys).toContain("tolerance:general");
    expect(keys).toContain("tolerance:datum:g1");
  });
});

describe("auto draw helpers", () => {
  it("fits the views on the sheet with a standard scale", () => {
    const L = planLayout({ front: [400, 200], upper: [400, 50], right: [50, 200], iso: [300, 250], sheet: [420, 297] });
    expect(L.scale).toBe(0.2);
    expect(planLayout({ front: [100, 60], upper: [100, 10], right: [10, 60], iso: [90, 80], sheet: [420, 297] }).scale).toBe(1);
    expect(L.right[0]).toBeGreaterThan(L.front[0] + 400 * L.scale);
    expect(L.isoScale).toBeLessThanOrEqual(L.scale);
  });
  it("detects internal features and cuts through the hole row", () => {
    const g = plateDrawing().geom.get("vF")!;
    expect(needsSection(g)).toBe(true);
    const [a, b] = sectionCut(g);
    expect(a[0]).toBe(20);
    expect(b[0]).toBe(20);
    expect(a[1]).toBeGreaterThan(60);
    expect(b[1]).toBeLessThan(0);
    expect(needsSection({ ...g, visible: g.visible.filter((q) => q.t === "line") })).toBe(false);
  });
});

describe("検図ドリル", () => {
  it("each problem has seeded mistakes and a perfect answer scores 100", () => {
    expect(DRILLS.length).toBeGreaterThanOrEqual(3);
    for (const p of DRILLS) {
      const t = drillTargets(p);
      expect(t.size, p.id).toBeGreaterThanOrEqual(2);
      expect(scoreDrill(p, t).score).toBe(100);
      expect(scoreDrill(p, new Set()).score).toBe(0);
    }
  });
  it("wrong marks cost points", () => {
    const p = DRILLS[0];
    const t = [...drillTargets(p)];
    const r = scoreDrill(p, new Set([t[0], "dW"]));
    expect(r.hit).toBe(1);
    expect(r.wrong).toBe(1);
    expect(r.score).toBe(0);
    expect(scoreDrill(p, new Set(t.slice(0, -1))).score).toBeLessThan(100);
  });
});
