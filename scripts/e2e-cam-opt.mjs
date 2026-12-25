// End-to-end: stage 7 analysis & manufacturing (3-axis CAM, shape optimisation).
//  1. 3 軸 CAM: a plate with a spherical dome; roughing + parallel finishing with
//     the default tool library -> toolpaths, stock simulation (coloured stock),
//     gouge check reports none, G-code export (Fanuc-like) with tool changes;
//  2. トポロジー最適化: cantilever plate, density filter + MMA + extrusion
//     constraint, through the analysis job; volume target met, STL export and
//     the smoothed shape added to the model;
//  3. FEA-driven size optimisation: plate thickness T minimised subject to a
//     maximum displacement (optimiser job, static FEA per evaluation).
//   npm run build && node scripts/e2e-cam-opt.mjs
import { preview } from "vite";
import { chromium } from "playwright";
import { readFileSync } from "node:fs";

const port = Number(process.env.E2E_PORT || 4920);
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
const T = { timeout: 120000 };
const XY = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
const P = (name, expr) => ({ name, expr, unit: "mm", kind: "user" });
const openPart = (doc) => page.evaluate((d) => window.cad.openPartDocument(d), doc);
/** Waits for the rebuilt single body with the given top height. */
const waitBodies = (zmax) => page.waitForFunction((z) => window.cad.bodies.length === 1 && Math.abs(window.cad.bodies[0].bbox[1][2] - z) < 0.05, zmax, { ...T, polling: 200 });
const readDownload = async (dl) => readFileSync(await dl.path());

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise((r) => {
      const q = indexedDB.deleteDatabase("3dcad");
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });
  });
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady, null, T);
  await page.mouse.click(5, 5);
  // each section opens a new part: skip the "discard changes?" prompt
  await page.evaluate(() => (window.cad.confirmDiscard = async () => true));

  // ------------------------------------------------------------ 3-axis CAM ---
  await openPart({
    format: "3dcad-part", version: 1, name: "ドーム", units: "mm",
    params: [],
    features: [
      { id: "base", type: "box", name: "ベース", plane: XY, center: [0, 0], a: "40", b: "30", c: "10", op: "new" },
      { id: "dome", type: "sphere", name: "ドーム", plane: { ...XY, origin: [0, 0, 10] }, center: [0, 0], a: "16", b: "16", c: "16", op: "join" },
    ],
    endOfPart: 2, material: { name: "アルミ", density: 2.7, color: "#c0c6cc" }, iprops: {},
  });
  await waitBodies(18);
  check("sample part (plate + dome)", true);
  await page.evaluate(() => window.cad.commands.run("cam3d"));
  await page.waitForFunction(() => window.cad.command?.id === "cam3d", null, T);
  check("3 軸 CAM panel: tool library + operations", (await page.locator(".cam3d-tools tr").count()) >= 6 && (await page.locator(".cam3d-ops tr").count()) === 5);
  // a finer finishing pitch for the dome
  await page.locator('[data-op="2-stepover"]').fill("0.8");
  await page.locator('[data-op="2-stepover"]').dispatchEvent("change");
  await page.locator('[data-k="cam3d-run"]').click();
  // the job shows up in the job manager while it runs
  const sawJob = await page.waitForFunction(() => window.jobs.list().some((j) => j.title.includes("3 軸 CAM")) || !!document.querySelector('[data-k="cam3d-result"]'), null, T).then(() => true);
  await page.waitForSelector('[data-k="cam3d-result"]', { timeout: 300000 });
  const res = await page.evaluate(() => {
    const t = document.querySelector('[data-k="cam3d-result"]');
    return { gouges: Number(t.dataset.gouges), overcut: Number(t.dataset.overcut), text: document.querySelector('[data-k="cam3d-out"]').innerText, ok: !!document.querySelector('[data-k="cam3d-ok"]'), preview: !!window.cad.vp.preview, toolpath: !!window.cad.vp.toolpath };
  });
  check("toolpaths generated (job)", sawJob && res.toolpath, res.text.split("\n").slice(0, 3).join(" / "));
  check("stock simulation shown (coloured stock)", res.preview && (await page.evaluate(() => !!window.cad.vp.preview.geometry.getAttribute("color"))));
  check("gouge check: no gouge", res.gouges === 0 && res.overcut === 0 && res.ok, res.text.split("\n").filter((l) => /削り込み|すき間|削り残し|加工時間/.test(l)).join(" / "));
  const [dl] = await Promise.all([page.waitForEvent("download", T), page.locator('[data-k="cam3d-gcode"]').click()]);
  const g = (await readDownload(dl)).toString("utf8");
  const zs = [...g.matchAll(/Z(-?\d+\.\d*)/g)].map((m) => Number(m[1]));
  check("G-code export", /^%\nO0001/.test(g) && g.includes("T1 M06") && g.includes("T4 M06") && g.includes("G43 H1") && /M30\n%$/.test(g.trim()) && Math.abs(Math.min(...zs) + 20) < 0.01, `${g.split("\n").length} lines, deepest Z${Math.min(...zs)} | ${g.slice(0, 40).replace(/\n/g, "⏎")} … ${g.slice(-20).replace(/\n/g, "⏎")}`);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !window.cad.command, null, T);

  // -------------------------------------------------- topology optimisation ---
  await openPart({
    format: "3dcad-part", version: 1, name: "片持ち板", units: "mm", params: [],
    features: [{ id: "plate", type: "box", name: "板", plane: XY, center: [30, 10], a: "60", b: "20", c: "4", op: "new" }],
    endOfPart: 1, material: { name: "鋼", density: 7.85, color: "#b9bec5" }, iprops: {},
  });
  await waitBodies(4);
  await page.evaluate(() => window.cad.commands.run("stress"));
  await page.waitForFunction(() => window.cad.command?.id === "stress", null, T);
  await page.locator('[data-k="kind"]').selectOption("topology");
  await page.evaluate(() => {
    const cmd = window.cad.command;
    const faces = window.cad.bodies[0].faces;
    const find = (s) => faces.findIndex((f) => f.type === "PLANE" && f.normal[0] * s > 0.99);
    const lo = find(-1), hi = find(1);
    cmd.sets.fixed = [{ kind: "face", body: 0, index: lo, point: faces[lo].center }];
    cmd.sets.load = [{ kind: "face", body: 0, index: hi, point: faces[hi].center }];
  });
  await page.locator('[data-k="mesh"]').selectOption("5000");
  await page.locator('[data-k="topoIters"]').selectOption("40");
  await page.locator('[data-k="topoUpdate"]').selectOption("mma");
  await page.locator('[data-k="topoFilter"]').selectOption("density");
  await page.locator('[data-k="topoExtrude"]').selectOption("z");
  await page.locator(".pp-body .btn", { hasText: "解析を実行" }).click();
  await page.waitForFunction(() => document.querySelector(".measure-out")?.textContent.includes("材料あたりの剛性"), null, { timeout: 300000 });
  const topo = await page.locator(".measure-out").innerText();
  const vf = Number(/体積\s*([\d.]+) %/.exec(topo)?.[1]);
  check("topology optimisation (MMA, density filter, extrusion)", Math.abs(vf - 40) < 1.5, topo.split("\n").slice(0, 4).join(" / "));
  const [stl] = await Promise.all([page.waitForEvent("download", T), page.locator(".measure-out .btn", { hasText: "STL 書き出し" }).click()]);
  const bin = await readDownload(stl);
  const ntri = bin.readUInt32LE(80);
  check("optimised shape exported as STL", ntri > 200 && bin.length === 84 + 50 * ntri, `${ntri} triangles, ${bin.length} bytes`);
  await page.locator(".measure-out .btn", { hasText: "モデルに追加" }).click();
  await page.waitForFunction(() => window.cad.store.doc.features.some((f) => f.type === "import" && f.name === "最適化形状"), null, T);
  check("optimised shape added to the model", true);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !window.cad.command, null, T);

  // ------------------------------------------- FEA-driven size optimisation ---
  await openPart({
    format: "3dcad-part", version: 1, name: "梁", units: "mm", params: [P("T", "12")],
    features: [{ id: "beam", type: "box", name: "梁", plane: XY, center: [40, 5], a: "80", b: "10", c: "T", op: "new" }],
    endOfPart: 1, material: { name: "鋼", density: 7.85, color: "#b9bec5" }, iprops: {},
  });
  await waitBodies(12);
  const opt = await page.evaluate(async () => {
    const m = await window.parametric();
    const fea = { fixed: "xmin", load: "xmax", force: [0, 0, -200], elements: 1500 };
    // reference: the displacement of the T = 8 beam is the limit
    const ref = await m.runOptimization(window.cad, { vars: [{ name: "T", lo: 8, hi: 8.0001 }], objective: "disp", constraints: [], maxEval: 10, fea });
    const limit = ref.f;
    const r = await m.runOptimization(window.cad, { vars: [{ name: "T", lo: 4, hi: 14 }], objective: "T", constraints: [`disp <= ${limit}`], maxEval: 40, fea });
    return { limit, T: r.x.T, feasible: r.feasible, evals: r.evals };
  });
  check("FEA-driven size optimisation (min T s.t. disp <= limit)", opt.feasible && opt.T > 7.2 && opt.T < 8.8, JSON.stringify(opt));

  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
