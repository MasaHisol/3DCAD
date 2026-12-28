// End-to-end (段階 7): sheet metal automation and DFM in the built app.
//  - builds a Z bracket (base + up / down flanges, a hole), verifies the bend order and the
//    suggested order, exports the layered flat DXF, nests 10 copies and exports the nested DXF
//  - DFM: a machining sample, a moulded sample and the bracket with injected issues; each rule
//    category is detected, faces are highlighted, HTML / CSV reports download
//   npm run build && node scripts/e2e-sheet-dfm.mjs
import { readFile } from "node:fs/promises";
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 4930);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 860 }, acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const settle = async () => {
  await page.waitForTimeout(200);
  await page.waitForFunction(() => !document.querySelector(".busy.show"), null, { timeout: 180000 });
  await page.waitForTimeout(300);
};
const volume = () => page.evaluate(async () => (await window.cad.kernel.massProps()).volume);
const waitVolume = async (v, tol = 0.5) => {
  const t0 = Date.now();
  let last = NaN;
  while (Date.now() - t0 < 180000) {
    await settle();
    last = await volume();
    if (Math.abs(last - v) < tol) return last;
    await page.waitForTimeout(300);
  }
  return last;
};
const downloadText = async (click) => {
  const [d] = await Promise.all([page.waitForEvent("download"), click()]);
  return { name: d.suggestedFilename(), text: await readFile(await d.path(), "utf8") };
};
const closeModal = () => page.locator(".modal-foot .btn", { hasText: "閉じる" }).last().click();

/**
 * Replaces the document with sketches / features built from a compact spec (runs in the page).
 * spec: { sheet?: {t, r}, parts: [...] } — see the calls below.
 */
const build = (spec) =>
  page.evaluate(async (spec) => {
    window.cad.store.dirty = false;
    await window.cad.newDocument();
    let n = 0;
    const id = (p) => `${p}${++n}`;
    const XY = (z = 0) => ({ origin: [0, 0, z], xDir: [1, 0, 0], normal: [0, 0, 1] });
    const YZ = { origin: [0, 0, 0], xDir: [0, 1, 0], normal: [1, 0, 0] };
    const planes = { XY: XY(0), YZ };
    window.cad.store.mutate("e2e", (d) => {
      if (spec.sheet) {
        d.params.push({ name: "板厚", expr: String(spec.sheet.t), unit: "mm", kind: "user" }, { name: "曲げ半径", expr: String(spec.sheet.r), unit: "mm", kind: "user" }, { name: "K係数", expr: "0.44", unit: "ul", kind: "user" });
        d.sheetMetal = { thickness: "板厚", radius: "曲げ半径", kFactor: "K係数" };
      }
      for (const f of spec.features) {
        const ents = [];
        const pt = (x, y) => {
          const pid = id("p");
          ents.push({ id: pid, type: "point", x, y });
          return pid;
        };
        const loop = ([x0, y0, x1, y1]) => {
          const a = pt(x0, y0), b = pt(x1, y0), c = pt(x1, y1), e = pt(x0, y1);
          for (const [p, q] of [[a, b], [b, c], [c, e], [e, a]]) ents.push({ id: id("l"), type: "line", p1: p, p2: q });
        };
        for (const r of f.rects ?? []) loop(r);
        for (const [x, y, r] of f.circles ?? []) ents.push({ id: id("c"), type: "circle", c: pt(x, y), r });
        const sk = id("sk");
        const plane = f.z !== undefined ? XY(f.z) : planes[f.plane ?? "XY"];
        d.features.push({ id: sk, type: "sketch", name: sk, plane, planeLabel: "e2e", entities: ents, constraints: [], dimensions: [] });
        if (f.sheetFace) d.features.push({ id: "face", type: "sheetFace", name: "面1", sketch: sk, profiles: [0], profilePts: [f.at], op: "new", flip: false });
        else d.features.push({ id: id("x"), type: "extrude", name: "押し出し", sketch: sk, profiles: [0], profilePts: [f.at], op: f.op, extent: f.through ? "through" : "distance", distance: String(f.d ?? 10), flip: !!f.flip });
        for (const fl of f.flanges ?? []) d.features.push({ id: id("fl"), type: "flange", name: "フランジ", base: "face", edges: [fl.edge], height: String(fl.h), angle: "90", down: !!fl.down });
      }
      d.endOfPart = d.features.length;
    });
  }, spec);

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.cad);
  await page.mouse.click(5, 5);

  // ---- Z bracket: 100 × 60 base, flange up (30) on y = 0, flange down (25) on y = 60, Ø6 hole ----
  const T = 2, R = 2, K = 0.44;
  await build({ sheet: { t: T, r: R }, features: [{ rects: [[0, 0, 100, 60]], circles: [[50, 30, 3]], at: [10, 10], sheetFace: true, flanges: [{ edge: [50, 0], h: 30 }, { edge: [50, 60], h: 25, down: true }] }] });
  const leg = (H) => H - (T + R);
  const ba = (Math.PI / 2) * (R + K * T);
  const vb = 100 * 60 * T - Math.PI * 9 * T + 100 * ((Math.PI / 4) * ((R + T) ** 2 - R ** 2) + T * (leg(30) + leg(25)) + (Math.PI / 4) * ((R + T) ** 2 - R ** 2));
  const v = await waitVolume(vb, 1);
  check("bracket built (face + 2 flanges + hole)", Math.abs(v - vb) < 1 && (await page.evaluate(() => Object.keys(window.cad.featureErrors).length)) === 0, `volume=${v.toFixed(1)} expected ${vb.toFixed(1)}`);

  // bend order
  await page.locator(".rb-tab", { hasText: "板金" }).click();
  await page.locator('[data-cmd="sm-bendseq"]').click();
  await page.waitForSelector('[data-k="bs-result"] .bs-step');
  const seq1 = await page.evaluate(() => ({ ok: document.querySelector('[data-k="bs-result"]').dataset.ok, steps: [...document.querySelectorAll(".bs-step")].map((e) => e.dataset.ok), svg: document.querySelectorAll(".bs-step svg").length }));
  check("bend order b1, b2 verified on the press brake (Z bend, part turned over)", seq1.ok === "true" && seq1.steps.join() === "true,true" && seq1.svg === 2, JSON.stringify(seq1));
  // a V 50 die needs 35 mm flanges: infeasible; back to the standard V 16 and ask for an order
  await page.fill('[data-k="bs-v"]', "50");
  await page.locator('[data-k="bs-verify"]').click();
  const bad = await page.evaluate(() => document.querySelector('[data-k="bs-result"]').dataset.ok);
  await page.fill('[data-k="bs-v"]', "16");
  await page.fill('[data-k="bs-order"]', "b2, b1");
  await page.locator('[data-k="bs-suggest"]').click();
  const sug = await page.evaluate(() => ({ ok: document.querySelector('[data-k="bs-result"]').dataset.ok, order: document.querySelector('[data-k="bs-order"]').value }));
  check("infeasible order detected (flange vs V 50 die); feasible order suggested", bad === "false" && sug.ok === "true" && sug.order.split(",").length === 2, `${bad} ${JSON.stringify(sug)}`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/bendseq.png` });
  await closeModal();

  // flat pattern DXF with layers, notes and round corner relief
  await page.locator('[data-cmd="sm-flat"]').click();
  await page.waitForSelector(".flat-view svg");
  const flatTxt = await page.locator(".modal .lib-spec").first().innerText();
  const want = (60 + ba + leg(30) + ba + leg(25)).toFixed(2);
  await page.selectOption('[data-k="flat-material"]', "spcc");
  const table = await page.locator('[data-k="flat-table"]').innerText();
  await page.selectOption('[data-k="flat-corner"]', "round");
  const dxf = await downloadText(() => page.locator(".modal-foot .btn", { hasText: "DXF 書き出し" }).click());
  const layers = ["OUTER", "INNER", "BEND_UP", "BEND_DOWN", "BEND_NOTE"].filter((l) => dxf.text.includes(`\r\n8\r\n${l}\r\n`));
  check("flat pattern size", flatTxt.includes(want), `${flatTxt.split("\n")[0]} (expected … × ${want})`);
  check("flat DXF: cut contour / hole / up & down bend lines / notes on separate layers", layers.length === 5 && dxf.text.includes("UP 90%%d R2") && dxf.text.includes("DOWN 90%%d R2") && dxf.text.includes("TABLE\r\n2\r\nLAYER"), `${dxf.name} layers=${layers.join(",")}`);
  check("material bend table (SPCC T2 R2: measured BD 3.6)", table.includes("BD = 3.6") && table.includes("実測表"), table.replace(/\n/g, " | "));
  await closeModal();

  // nesting: 10 copies
  await page.locator('[data-cmd="sm-nest"]').click();
  await page.waitForSelector('[data-k="nest-parts"]');
  await page.fill('[data-k="nest-qty-0"]', "10");
  await page.fill('[data-k="nest-w"]', "1000");
  await page.fill('[data-k="nest-h"]', "1000");
  await page.locator('[data-k="nest-run"]').click();
  await page.waitForFunction(() => document.querySelector('[data-k="nest-result"]')?.dataset.placed, null, { timeout: 120000 });
  const nr = await page.evaluate(() => {
    const d = document.querySelector('[data-k="nest-result"]').dataset;
    const polys = [...document.querySelectorAll(".nest-part")].map((p) => p.getAttribute("points").split(" ").map((s) => s.split(",").map(Number)));
    // bounding boxes of the drawn parts must not overlap (spacing 5 mm)
    const bb = polys.map((p) => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))]);
    return { ...d, drawn: polys.length, bb };
  });
  const util = Number(nr.util);
  check("10 copies nested on one sheet", nr.placed === "10" && nr.unplaced === "0" && nr.sheets === "1" && nr.drawn === 10, JSON.stringify({ ...nr, bb: undefined }));
  const partArea = 100 * 60 - Math.PI * 9 + 100 * (ba + leg(30)) + 100 * (ba + leg(25));
  check("nesting utilisation = part area / sheet area", Math.abs(util - (10 * partArea) / 1e6) < 1e-3, `utilisation=${(util * 100).toFixed(2)} % expected ${((10 * partArea) / 1e4).toFixed(2)} %`);
  const nd = await downloadText(() => page.locator(".modal-foot .btn", { hasText: "DXF 書き出し" }).click());
  const labels = (nd.text.match(/\r\n1\r\n[^\r]*-\d+\r\n/g) ?? []).length;
  check("nested DXF: sheet outline and 10 labelled flat patterns", nd.text.includes("\r\n8\r\nSHEET\r\n") && labels === 10 && (nd.text.match(/\r\n8\r\nBEND_UP\r\n/g) ?? []).length === 10, `${nd.name} labels=${labels}`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/nest.png` });
  await closeModal();

  // ---- DFM: sheet metal (same bracket with a short flange, small radius, hole near a bend) ----
  await build({ sheet: { t: 2, r: 1 }, features: [{ rects: [[0, 0, 100, 60]], circles: [[50, 4, 1.5]], at: [10, 30], sheetFace: true, flanges: [{ edge: [50, 0], h: 30 }, { edge: [50, 60], h: 6 }] }] });
  await settle();
  await page.waitForFunction(() => window.cad.bodies.length === 1 && Object.keys(window.cad.featureErrors).length === 0, null, { timeout: 120000 });
  await page.evaluate(() => window.cad.commands.run("dfm"));
  await page.waitForSelector('[data-k="dfm-proc"]');
  const runDfm = async (proc, extra) => {
    await page.selectOption('[data-k="dfm-proc"]', proc);
    if (extra) await extra();
    await page.evaluate(() => document.querySelector('[data-k="dfm-summary"]')?.remove());
    await page.locator('[data-k="dfm-run"]').click();
    await page.waitForSelector('[data-k="dfm-summary"]', { timeout: 180000 });
    return page.evaluate(() => [...document.querySelectorAll(".dfm-item")].map((e) => ({ rule: e.dataset.rule, sev: e.dataset.sev, faces: Number(e.dataset.faces) })));
  };
  const sh = await runDfm("sheet", () => page.selectOption('[data-k="dfm-material"]', "sus304"));
  const shRules = new Set(sh.map((i) => i.rule));
  check("DFM sheet metal: short flange, hole near bend, bend radius", ["min-flange", "hole-bend", "bend-radius"].every((r) => shRules.has(r)) && sh.filter((i) => i.rule !== "bend-radius").every((i) => i.faces > 0), JSON.stringify(sh));
  await page.evaluate(() => window.cad.finishCommand(window.cad.command, true));
  await settle();

  // ---- DFM: machining sample (deep narrow pocket, Ø4.7 deep hole, 0.6 mm wall, side slot) ----
  await build({
    features: [
      { rects: [[0, 0, 100, 60]], at: [1, 1], op: "new", d: 30 },
      { z: 30, rects: [[10, 10, 16, 40]], at: [12, 20], op: "cut", d: 25, flip: true },
      { z: 30, rects: [[60, 10, 99.4, 50]], at: [70, 20], op: "cut", d: 20, flip: true },
      { z: 30, circles: [[40, 30, 2.35]], at: [40, 30], op: "cut", through: true, flip: true },
      { plane: "YZ", rects: [[45, 12, 55, 18]], at: [50, 15], op: "cut", d: 20 },
    ],
  });
  const vm = 100 * 60 * 30 - 6 * 30 * 25 - 39.4 * 40 * 20 - Math.PI * 2.35 ** 2 * 30 - 10 * 6 * 20;
  const vm1 = await waitVolume(vm, 2);
  check("machining sample built", Math.abs(vm1 - vm) < 2, `volume=${vm1.toFixed(1)} expected ${vm.toFixed(1)}`);
  await page.locator(".rb-tab", { hasText: "検査" }).click();
  await page.locator('[data-cmd="dfm"]').first().click();
  await page.waitForSelector('[data-k="dfm-proc"]');
  const mc = await runDfm("machining");
  const mcRules = new Set(mc.map((i) => i.rule));
  check("DFM machining: deep pocket, sharp corner, hole depth, hole size, thin wall, unreachable", ["deep-pocket", "sharp-corner", "hole-depth", "hole-size", "thin-wall", "unreachable"].every((r) => mcRules.has(r)) && mc.every((i) => i.faces > 0), [...mcRules].join(","));
  // highlight: select the deep-hole row → its faces are coloured, the rest stay neutral
  await page.locator('.dfm-item[data-rule="hole-depth"]').first().click();
  const hl = await page.evaluate(() => ({ sel: document.querySelectorAll(".dfm-item.sel").length, faces: Number(document.querySelector(".dfm-item.sel")?.dataset.faces) }));
  check("issue row selects and highlights its faces", hl.sel === 1 && hl.faces > 0, JSON.stringify(hl));
  const csv = await downloadText(() => page.locator('[data-k="dfm-csv"]').click());
  const html = await downloadText(() => page.locator('[data-k="dfm-html"]').click());
  check("DFM report export (CSV / HTML)", csv.text.split("\r\n").length === mc.length + 2 && csv.text.includes("深穴") && html.text.includes("<table") && html.text.includes("data:image/png"), `${csv.name} ${html.name}`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/dfm-machining.png` });

  // ---- DFM: moulded sample (box with a thick rib, thick boss, lump, thin spot) ----
  await page.evaluate(() => window.cad.finishCommand(window.cad.command, true));
  await settle();
  await build({
    features: [
      { rects: [[0, 0, 80, 60]], at: [40, 30], op: "new", d: 2 },
      { rects: [[0, 0, 80, 60], [2, 2, 78, 58]], at: [1, 1], op: "join", d: 25 },
      { z: 2, rects: [[39, 2, 41, 58]], at: [40, 30], op: "join", d: 13 },
      { z: 2, circles: [[20, 30, 5], [20, 30, 1.5]], at: [23, 30], op: "join", d: 10 },
      { z: 2, rects: [[55, 20, 70, 40]], at: [60, 30], op: "join", d: 10 },
      { rects: [[5, 40, 25, 55]], at: [10, 45], op: "cut", d: 1.2 },
    ],
  });
  const vp = 80 * 60 * 2 + (80 * 60 - 76 * 56) * 23 + 2 * 56 * 13 + Math.PI * (25 - 2.25) * 10 + 15 * 20 * 10 - 20 * 15 * 1.2;
  const vp1 = await waitVolume(vp, 2);
  check("moulded sample built", Math.abs(vp1 - vp) < 2, `volume=${vp1.toFixed(1)} expected ${vp.toFixed(1)}`);
  await page.evaluate(() => window.cad.commands.run("dfm"));
  await page.waitForSelector('[data-k="dfm-proc"]');
  const md = await runDfm("molding");
  const mdRules = new Set(md.map((i) => i.rule));
  check("DFM moulding: draft, rib, boss, sink, wall uniformity", ["draft", "rib", "boss", "sink", "wall-uniformity"].every((r) => mdRules.has(r)) && md.every((i) => i.faces > 0), [...mdRules].join(","));
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/dfm-molding.png` });
  await page.evaluate(() => window.cad.finishCommand(window.cad.command, true));

  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("e2e sheet / DFM: all checks passed");
