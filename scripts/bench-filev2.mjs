// Open time of a large model, old v1 (JSON, kernel rebuild) vs v2 (archive with cached
// display meshes): time from the open call to the model on screen, fresh page per run.
//   npm run build && node scripts/bench-filev2.mjs
// CHROMIUM_PATH: Chromium binary, E2E_PORT (default 4992), PARTS (default 40), RUNS (default 3).
import { readFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright";

const port = +(process.env.E2E_PORT || 4992);
const N = +(process.env.PARTS || 40);
const runs = +(process.env.RUNS || 3);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
// a fresh context per page: no autosave / recovery or IndexedDB mesh cache carried over
const open = async () => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 860 }, acceptDownloads: true });
  const page = await context.newPage();
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => window.cad);
  await page.waitForTimeout(500);
  return page;
};
const built = (page, n) => page.waitForFunction((n) => window.cad.asm.parts.size === n && !window.cad.asm.loading, n, { timeout: 600000 });

// N distinct parts (each a bracket with its own parameter, so every part needs its own build)
let page = await open();
await page.evaluate((N) => {
  const cad = window.cad;
  cad.loadSample();
  const base = cad.store.doc;
  const parts = [], components = [];
  for (let i = 0; i < N; i++) {
    const doc = structuredClone(base);
    doc.params.push({ name: `bench${i}`, expr: String(i), unit: "mm", kind: "user" });
    parts.push({ id: `p${i}`, name: `部品${i}`, kind: "part", doc });
    components.push({ id: `c${i}`, name: `部品${i}:1`, partId: `p${i}`, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, (i % 8) * 150, 0, Math.floor(i / 8) * 150, 1], grounded: i === 0 });
  }
  cad.loadAssembly({ format: "3dcad-assembly", version: 1, name: "bench", parts, components, constraints: [], params: [], iprops: {} }, "bench.3dca");
}, N);
await built(page, N);
const v1 = await page.evaluate(() => JSON.stringify(window.cad.asm.doc));
const [dl] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => window.cad.save())]);
const v2 = readFileSync(await dl.path());
await page.context().close();

async function time(name, bytes) {
  const page = await open();
  page.on("console", (m) => process.env.VERBOSE && console.log(m.text()));
  const ms = await page.evaluate(
    async ([name, b64, N]) => {
      const cad = window.cad;
      const f = new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name);
      const t0 = performance.now();
      await cad.openOrImport(f);
      await new Promise((res) => {
        const poll = () => (cad.asm.parts.size === N && !cad.asm.loading ? requestAnimationFrame(() => res()) : setTimeout(poll, 5));
        poll();
      });
      const ms = performance.now() - t0;
      console.log(JSON.stringify({ ms, open: cad.lastOpen, build: cad.asm.lastBuild }));
      return ms;
    },
    [name, Buffer.from(bytes).toString("base64"), N],
  );
  await page.context().close();
  return ms;
}

const res = { v1: [], v2: [] };
for (let i = 0; i < runs; i++) {
  res.v1.push(await time("bench.3dca", Buffer.from(v1)));
  res.v2.push(await time("bench.3dca", v2));
}
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
console.log(`assembly with ${N} distinct parts — file size v1 ${(v1.length / 1024).toFixed(0)} KB, v2 ${(v2.length / 1024).toFixed(0)} KB (with meshes + thumbnail)`);
console.log(`open → model shown, median of ${runs}: v1 ${med(res.v1).toFixed(0)} ms, v2 ${med(res.v2).toFixed(0)} ms (${(med(res.v1) / med(res.v2)).toFixed(1)}× faster)`);
console.log(JSON.stringify(res));
await browser.close();
await server.close();
