// Sketch solver benchmark (拘束ソルバ #7). Skipped unless BENCH=1:
//   BENCH=1 npx vitest run tests/bench-sketch.test.ts
import { describe, expect, it } from "vitest";
import type { SkConstraint, SkDimension, SkEntity } from "../src/core/types";
import { analyzeSketch } from "../src/sketch/analysis";
import { solve, type SolveInput } from "../src/sketch/solver";

const run = process.env.BENCH === "1";

/** `n` perturbed rectangles in a row, each fully dimensioned and fixed at one corner. */
export function bigSketch(n: number): SolveInput {
  const entities: SkEntity[] = [], constraints: SkConstraint[] = [], dimensions: SkDimension[] = [];
  const dimValues = new Map<string, number>();
  for (let k = 0; k < n; k++) {
    const p = `r${k}`, ox = k * 30;
    const pts = [[0, 0], [19, 0.7], [21, 9], [0.4, 11]];
    pts.forEach(([x, y], i) => entities.push({ id: `${p}p${i}`, type: "point", x: x + ox, y }));
    for (let i = 0; i < 4; i++) entities.push({ id: `${p}l${i}`, type: "line", p1: `${p}p${i}`, p2: `${p}p${(i + 1) % 4}` });
    constraints.push({ id: `${p}h0`, type: "horizontal", refs: [`${p}l0`] }, { id: `${p}h2`, type: "horizontal", refs: [`${p}l2`] }, { id: `${p}v1`, type: "vertical", refs: [`${p}l1`] }, { id: `${p}v3`, type: "vertical", refs: [`${p}l3`] });
    entities.push({ id: `${p}o`, type: "point", x: ox, y: 0, fixed: true });
    constraints.push({ id: `${p}c`, type: "coincident", refs: [`${p}p0`, `${p}o`] });
    dimensions.push({ id: `${p}w`, type: "length", refs: [`${p}l0`], param: "w", pos: [0, 0] } as SkDimension, { id: `${p}hh`, type: "length", refs: [`${p}l1`], param: "h", pos: [0, 0] } as SkDimension);
    dimValues.set(`${p}w`, 20), dimValues.set(`${p}hh`, 10);
  }
  return { entities, constraints, dimensions, dimValues };
}

describe.skipIf(!run)("sketch solver benchmark", () => {
  it("large sketch: monolithic vs decomposed", () => {
    const rows: string[] = [];
    for (const n of [10, 25, 50, 100]) {
      const time = (mono: boolean) => {
        const inp = bigSketch(n);
        const t0 = performance.now();
        const r = solve({ ...inp, monolithic: mono });
        expect(r.ok).toBe(true);
        expect(r.dof).toBe(0);
        return performance.now() - t0;
      };
      const a = time(true), b = time(false);
      const t0 = performance.now();
      analyzeSketch(bigSketch(n));
      const c = performance.now() - t0;
      rows.push(`| ${n} | ${n * 9} | ${n * 7} | ${a.toFixed(1)} | ${b.toFixed(1)} | ${(a / b).toFixed(1)}x | ${c.toFixed(1)} |`);
    }
    process.stderr.write(["| 長方形 | 要素 | 拘束+寸法 | 一括 (ms) | 分割 (ms) | 速度比 | 解析 (ms) |", "|---|---|---|---|---|---|---|", ...rows].join("\n") + "\n");
  }, 600000);
});
