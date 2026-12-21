// End-to-end: stage 4 「2D と 3D の連動」 and the drawing view engine.
// Sample part -> drawing (standard views + automatic dimensions); a dimension is
// clicked and 「3D で表示」 highlights the 3D edge it is attached to (by topology
// name) plus its faces; clicking a view follows the selection.
//   npm run build && node scripts/e2e-drawing-link.mjs
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 4610);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const idle = () => page.waitForFunction(() => !document.querySelector(".busy.show"), null, { timeout: 120000 });

/** Share of highlight-orange pixels in the preview canvas. */
const orangeShare = () =>
  page.evaluate(() => {
    const c = document.querySelector("#dw-link-preview canvas");
    const t = document.createElement("canvas");
    t.width = c.width;
    t.height = c.height;
    const g = t.getContext("2d");
    g.drawImage(c, 0, 0);
    const d = g.getImageData(0, 0, t.width, t.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 120 && d[i] > 1.5 * d[i + 1] && d[i] > 2.5 * d[i + 2]) n++;
    return n / (t.width * t.height);
  });

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.cad);
  await page.evaluate(() => window.cad.loadSample());
  await page.waitForFunction(() => window.cad.bodies.length > 0, null, { timeout: 60000 });
  await idle();

  const t0 = Date.now();
  await page.evaluate(() => window.cad.openDrawingEnv());
  await page.waitForFunction(() => window.cad.env === "drawing" && document.querySelectorAll(".dw-stage .dview").length >= 4 && document.querySelectorAll(".dw-stage .visible-lines").length >= 4, null, { timeout: 60000 });
  check("standard views created", true, `${Date.now() - t0} ms`);

  await page.locator('[data-cmd="dw-autodim"]').click();
  await page.waitForFunction(() => window.cad.drawing.sheet.annos.some((a) => a.type === "dim" && a.refs.some((r) => r.topo)), null, { timeout: 30000 });
  // a diameter dimension (circle reference attached by topology name), else any attached one
  const dim = await page.evaluate(() => {
    const dims = window.cad.drawing.sheet.annos.filter((a) => a.type === "dim" && a.refs.some((r) => r.topo));
    const d = dims.find((a) => a.refs.some((r) => r.kind === "circle" && r.topo)) ?? dims[0];
    return { id: d.id, names: d.refs.filter((r) => r.topo).map((r) => r.topo.name), kind: d.kind };
  });
  check("dimension attached to a named 3D edge", dim.names.length > 0, `${dim.kind} ${dim.names.join(" ")}`);

  // select it with a real click on the sheet, then 「3D で表示」
  await page.locator(`.dw-stage [data-id="${dim.id}"] text`).first().click();
  await page.waitForFunction((id) => window.cad.drawing.selected.has(id), dim.id);
  await page.locator('[data-cmd="dw-show3d"]').click();
  await page.waitForFunction(() => document.querySelector("#dw-link-preview")?.dataset.edges, null, { timeout: 15000 });
  const hl = await page.evaluate(() => {
    const el = document.querySelector("#dw-link-preview");
    const edges = el.dataset.edges.split(",").filter(Boolean).map((k) => k.split(":").map(Number));
    const b = window.cad.bodies;
    return { names: edges.map(([bi, i]) => b[bi].edgeNames?.[i]), faces: el.dataset.faces.split(",").filter(Boolean).length, info: el.querySelector(".dw-link-info").textContent };
  });
  check("3D edge of the dimension highlighted (same topology name)", hl.names.length > 0 && hl.names.every((n) => dim.names.includes(n)), JSON.stringify(hl.names));
  check("adjacent 3D faces highlighted", hl.faces > 0, hl.info);
  await page.waitForFunction(() => document.querySelector("#dw-link-preview canvas")?.width > 0);
  const share = await orangeShare();
  if (process.env.E2E_SHOTS) await page.locator("#dw-link-preview").screenshot({ path: `${process.env.E2E_SHOTS}/drawing-link.png` });
  check("highlight drawn in the 3D preview", share > 0.002, `${(share * 100).toFixed(2)} % orange`);

  // clicking a view: the preview follows (whole model, view direction)
  const viewId = await page.evaluate(() => window.cad.drawing.sheet.views.find((v) => v.kind === "base").id);
  await page.evaluate((id) => {
    window.cad.drawing.selected = new Set([id]);
    window.cad.drawing.render();
  }, viewId);
  await page.waitForFunction(() => document.querySelector("#dw-link-preview")?.dataset.edges === "", null, { timeout: 10000 });
  const vinfo = await page.locator("#dw-link-preview .dw-link-info").innerText();
  check("view selection follows in the preview", vinfo.includes("ビュー"), vinfo);

  // context menu entry on a dimension
  await page.locator(`.dw-stage [data-id="${dim.id}"] text`).first().click({ button: "right" });
  const hasItem = await page.locator(".ctx-menu, .context-menu").getByText("3D で表示").count();
  check("context menu offers 3D で表示", hasItem > 0);
  await page.keyboard.press("Escape");

  // leaving the drawing closes the preview
  await page.evaluate(() => window.cad.leaveDrawingEnv());
  await page.waitForFunction(() => !document.querySelector("#dw-link-preview"), null, { timeout: 10000 });
  check("preview closed with the drawing", true);
} catch (e) {
  check("run", false, e.message);
} finally {
  check("no page errors", errors.length === 0, errors.join("; "));
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
