// Drawing view (HLR) benchmark (stage 4 #6). Skipped unless BENCH=1:
//   node scripts/bench-drawing.mjs
import { beforeAll, describe, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { drawView, GeometryEngine, placeShape } from "../src/kernel/geometry";
import type { ViewSpec } from "../src/kernel/protocol";
import { cachedViews, ViewCache } from "../src/kernel/viewcache";
import { partFeatures } from "../src/compare/sources";
import { sampleAssembly, sampleDocument } from "../src/samples";
import { projectedFrame } from "../src/drawing/geom";
import type { DView } from "../src/drawing/types";

const run = process.env.BENCH === "1";

beforeAll(async () => {
  if (!run) return;
  const OC = await (opencascade as unknown as () => Promise<unknown>)();
  setOC(OC as never);
}, 60000);

function standardSpecs(): ViewSpec[] {
  const base = { dir: [0, 0, 1], xAxis: [1, 0, 0] } as unknown as DView;
  return [
    { dir: base.dir, xAxis: base.xAxis, hidden: true },
    ...(["top", "right", "iso"] as const).map((s) => ({ ...projectedFrame(base, s, 1, 1), hidden: s !== "iso" })),
  ];
}

describe.skipIf(!run)("drawing benchmark", () => {
  it("standard views of the sample part and assembly", async () => {
    const part = new GeometryEngine();
    await part.rebuild(partFeatures(sampleDocument()));
    const asm = sampleAssembly();
    const engs = new Map<string, GeometryEngine>();
    for (const p of asm.parts) {
      const e = new GeometryEngine();
      await e.rebuild(partFeatures(p.doc!));
      engs.set(p.id, e);
    }
    const items = asm.components.flatMap((c, index) => engs.get(c.partId)!.bodies.map((b) => ({ shape: placeShape(b, c.matrix), tag: index })));
    const specs = standardSpecs();
    const time = (f: () => void) => {
      const t0 = performance.now();
      f();
      return Math.round(performance.now() - t0);
    };
    const rows: Record<string, number> = {};
    rows["part: 4 standard views"] = time(() => specs.forEach((s) => drawView(part.bodies.map((shape, i) => ({ shape, tag: i })), s, part.threads)));
    rows["assembly: 4 standard views"] = time(() => specs.forEach((s) => drawView(items, s)));
    rows["part: again (same geometry)"] = time(() => specs.forEach((s) => drawView(part.bodies.map((shape, i) => ({ shape, tag: i })), s, part.threads)));
    rows["assembly: again"] = time(() => specs.forEach((s) => drawView(items, s)));
    // worker path: cache keyed by geometry identity + view parameters
    const cache = new ViewCache();
    const viaCache = () => cachedViews(cache, "asm", specs, (todo) => todo.map((s) => drawView(items, s)));
    rows["assembly: worker cache, cold"] = time(viaCache);
    rows["assembly: worker cache, warm"] = time(viaCache);
    const moved = specs.map((s, i) => (i === 3 ? { ...s, hidden: true } : s));
    rows["assembly: 1 of 4 views changed"] = time(() => cachedViews(cache, "asm", moved, (todo) => todo.map((s) => drawView(items, s))));
    console.log("BENCH drawing\n" + Object.entries(rows).map(([k, v]) => `  ${k.padEnd(32)} ${String(v).padStart(6)} ms`).join("\n"));
  }, 600000);
});
