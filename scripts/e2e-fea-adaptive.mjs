// End-to-end: stage 7 adaptive mesh analysis (plate with a hole).
//  - plate 200 × 40 × 5 mm with a 10 mm hole (d/W = 0.25): one end fixed, 10 kN on the other
//  - stress panel -> 「適応メッシュ」: convergence plot grows step by step, the run converges,
//    and the peak stress gives Kt_net ≈ Heywood 2 + (1 - d/W)³ = 2.42
//  - thermal stress: the same plate, heated end + cooled end, adaptive run reports the temperature range
//   npm run build && node scripts/e2e-fea-adaptive.mjs
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 4910);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const T = { timeout: 180000 };
const L = 200, W = 40, t = 5, d = 10, F = 10000;

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady, null, T);
  await page.mouse.click(5, 5);
  await page.evaluate(({ L, W, t, d }) => {
    const XY = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
    window.cad.openPartDocument({
      format: "3dcad-part", version: 1, name: "穴あき板", units: "mm",
      params: [],
      features: [
        { id: "bx", type: "box", name: "板", plane: XY, center: [0, 0], a: String(L), b: String(W), c: String(t), op: "new" },
        { id: "sk", type: "sketch", name: "穴位置", plane: { origin: [0, 0, t], xDir: [1, 0, 0], normal: [0, 0, 1] }, planeLabel: "上面", entities: [{ id: "p0", type: "point", x: 0, y: 0 }], constraints: [], dimensions: [] },
        { id: "ho", type: "hole", name: "穴1", sketch: "sk", points: [], holeType: "simple", diameter: String(d), depth: String(t), through: true, cbDiameter: "0", cbDepth: "0", csDiameter: "0", csAngle: "90", flip: false, standard: "clearance", size: "M8" },
      ],
      endOfPart: 3, material: { name: "鋼", density: 7.85, color: "#b9bec5" }, iprops: {},
    });
  }, { L, W, t, d });
  if (await page.locator(".modal-foot .btn", { hasText: "破棄して続行" }).count()) await page.locator(".modal-foot .btn", { hasText: "破棄して続行" }).click();
  await page.waitForFunction(() => window.cad.env === "part" && window.cad.store.doc.name === "穴あき板", null, T);
  const V = L * W * t - (Math.PI * d * d * t) / 4;
  await page.waitForFunction(async (v) => Math.abs(((await window.cad.kernel.massProps())?.volume ?? 0) - v) < 1, V, { ...T, polling: 200 }).catch(() => {});
  const vol = (await page.evaluate(() => window.cad.kernel.massProps())).volume;
  check("plate with a hole built", Math.abs(vol - V) < 1, `volume=${vol.toFixed(1)}`);

  // supports and load: the x-min and x-max end faces
  const pickEnds = async () =>
    page.evaluate(() => {
      const cmd = window.cad.command;
      const faces = window.cad.bodies[0].faces;
      let lo = -1, hi = -1;
      faces.forEach((f, i) => {
        if (f.type !== "PLANE") return;
        if (f.normal[0] < -0.99 && (lo < 0 || f.center[0] < faces[lo].center[0])) lo = i;
        if (f.normal[0] > 0.99 && (hi < 0 || f.center[0] > faces[hi].center[0])) hi = i;
      });
      return { lo, hi, cmd: !!cmd };
    });
  await page.evaluate(() => window.cad.commands.run("stress"));
  await page.waitForSelector('[data-k="adaptive"]', T);
  const ends = await pickEnds();
  await page.evaluate(({ lo, hi }) => {
    const cmd = window.cad.command;
    const faces = window.cad.bodies[0].faces;
    cmd.sets.fixed.push({ kind: "face", body: 0, index: lo, point: faces[lo].center });
    cmd.sets.load.push({ kind: "face", body: 0, index: hi, point: faces[hi].center });
  }, ends);
  // load direction +X ("pull" = along the face normal, away from the part), 10 kN
  await page.evaluate((F) => {
    const cmd = window.cad.command;
    cmd.dir = "pull";
    cmd.force = String(F);
  }, F);

  await page.locator('[data-k="adaptive"]').click();
  await page.waitForSelector(".modal-foot .btn >> text=実行", T);
  await page.locator(".adapt-dlg input").first().fill("0.5");
  await page.locator(".adapt-dlg input").first().dispatchEvent("change");
  await page.locator(".modal-foot .btn", { hasText: "実行" }).click();
  // the plot appears while the job runs, then the result table
  await page.waitForSelector('[data-k="adaptive-out"] svg.adapt-plot', T);
  await page.waitForSelector('[data-k="adaptive-out"] table.adapt-table', T);
  const res = await page.evaluate(() => {
    const out = document.querySelector('[data-k="adaptive-out"]');
    const plot = out.querySelector("svg.adapt-plot");
    const pts = plot.querySelectorAll("circle.pe").length;
    const txt = out.querySelector("table").innerText;
    const s1 = Number(/最大主応力\s*([\d.]+) MPa/.exec(txt)?.[1]);
    return { pts, txt, s1, conv: out.querySelector("table").dataset.converged, map: out.querySelectorAll("svg.adapt-map path").length, nan: out.innerHTML.includes("NaN") };
  });
  const nominal = F / ((W - d) * t);
  const kt = res.s1 / nominal, heywood = 2 + (1 - d / W) ** 3;
  check("convergence plot with several refinement steps", res.pts >= 3 && !res.nan, `steps=${res.pts}`);
  check("adaptive run converged", res.conv === "true", res.txt.split("\n")[0]);
  check("stress concentration Kt_net ≈ Heywood", Math.abs(kt / heywood - 1) < 0.05, `Kt=${kt.toFixed(3)} (Heywood ${heywood.toFixed(3)})`);
  check("stress map of the refined mesh", res.map > 200, `triangles=${res.map}`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/fea-adaptive.png` });
  await page.locator(".modal-foot .btn", { hasText: "閉じる" }).click();

  // thermal stress: hot end (fixed face) 120 °C, convection elsewhere is not needed (cold end 20 °C)
  await page.evaluate(() => {
    const sel = document.querySelector('[data-k="kind"]');
    sel.value = "thermalStress";
    sel.dispatchEvent(new Event("change"));
  });
  await page.waitForSelector('[data-k="adaptive"]', T);
  await page.evaluate(({ lo, hi }) => {
    const cmd = window.cad.command;
    const faces = window.cad.bodies[0].faces;
    const P = (i) => ({ kind: "face", body: 0, index: i, point: faces[i].center });
    cmd.sets.fixed = [P(lo)];
    cmd.sets.load = [];
    cmd.sets.temp = [P(hi)];
    cmd.tempT = "120";
    cmd.tref = "20";
  }, ends);
  await page.locator('[data-k="adaptive"]').click();
  await page.locator(".modal-foot .btn", { hasText: "実行" }).click();
  await page.waitForSelector('[data-k="adaptive-out"] table.adapt-table', T).catch(() => {});
  const th = await page.evaluate(() => document.querySelector('[data-k="adaptive-out"]')?.innerText ?? "");
  // one fixed temperature and no other heat path: uniform 120 °C, the clamped end restrains the expansion
  check("thermal stress (steady conduction -> thermal strain)", /温度\s*120(\.0)? 〜 120(\.0)? °C/.test(th) && /最大ミーゼス応力\s*[\d.]+ MPa/.test(th), th.split("\n").filter((l) => /温度|ミーゼス/.test(l)).join(" | "));
  check("no page errors", errors.length === 0, errors.join("; "));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  server.httpServer.close();
}
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
