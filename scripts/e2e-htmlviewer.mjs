// End-to-end: stage 3 「1 ファイル HTML ビューア」.
// Part (PMI, measure note, markup, saved view, drawing sheets) exported through the dialog with a
// password; assembly exported without measurement; an expired file. Each .html is opened from
// file:// in Chromium with the network disabled (every non-file request is aborted and counted).
//   npm run build && node scripts/e2e-htmlviewer.mjs
import { preview } from "vite";
import { chromium } from "playwright";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const port = Number(process.env.E2E_PORT || 5021);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const settle = async () => {
  await page.waitForTimeout(300);
  await page.waitForFunction(() => !document.querySelector(".busy.show"), null, { timeout: 120000 });
  await page.waitForTimeout(300);
};
const dir = await mkdtemp(join(tmpdir(), "hv-e2e-"));
const opts = (o = {}) => ({ title: "e2e", author: "tester", notes: "", drawings: true, pmi: true, markup: true, measureNotes: true, allowMeasure: true, password: "", expires: "", ...o });

/** Opens an exported file offline; returns the page and the list of attempted network requests. */
async function openOffline(file) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  const attempted = [];
  await ctx.route("**/*", (route) => {
    const u = route.request().url();
    if (u.startsWith("file:")) return route.continue();
    attempted.push(u);
    return route.abort();
  });
  const p = await ctx.newPage();
  p.on("request", (r) => {
    const u = r.url();
    if (!/^(file|blob|data):/.test(u)) attempted.push(u);
  });
  p.on("pageerror", (e) => errors.push(`viewer: ${e.message}`));
  await ctx.setOffline(true);
  await p.goto(pathToFileURL(file).href);
  return { p, ctx, attempted };
}

/** Share of non-background pixels in the viewer canvas. */
const modelPixels = (p) =>
  p.evaluate(() => {
    const c = document.querySelector(".hv-vp canvas");
    const t = document.createElement("canvas");
    t.width = 120;
    t.height = 80;
    const g = t.getContext("2d");
    g.drawImage(c, 0, 0, 120, 80);
    const d = g.getImageData(0, 0, 120, 80).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 238) + Math.abs(d[i + 1] - 241) + Math.abs(d[i + 2] - 245) > 30) n++;
    return n / (120 * 80);
  });

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady, null, { timeout: 120000 });
  await page.mouse.click(5, 5);
  await page.evaluate(() => window.cad.loadSample());
  await page.waitForFunction(() => window.cad.bodies.length > 0, null, { timeout: 60000 });
  await settle();

  // ---- part: drawing sheets, PMI note, measure note, markup pin, saved view
  await page.evaluate(() => window.cad.openDrawingEnv());
  await page.waitForFunction(() => window.cad.env === "drawing" && document.querySelectorAll(".dw-stage .dview").length >= 4, null, { timeout: 60000 });
  await settle();
  await page.evaluate(() => window.cad.leaveDrawingEnv());
  await settle();
  await page.evaluate(() => {
    const cad = window.cad;
    const b = cad.bodies[0];
    const fi = Math.max(0, b.faces.findIndex((f) => /plan/i.test(f.type)));
    const f = b.faces[fi];
    const n = f.center.map((c, i) => (c - b.bbox[0][i]) / Math.max(1e-9, b.bbox[1][i] - b.bbox[0][i]));
    cad.store.mutate("PMI", (d) => (d.pmi ??= []).push({ id: "pmi-e2e", type: "note", text: "E2E 注記", refs: [{ kind: "face", ref: { center: f.center, normal: f.normal, n, type: f.type } }] }));
    cad.store.mutate("測定注記", (d) => (d.measureNotes ??= []).push({ id: "mn-e2e", name: "距離 1", kind: "distance", value: 10, refs: [], points: [[0, 0, 0], [10, 0, 0]], created: new Date().toISOString() }));
    const v = cad.vp.view;
    const view = { target: v.target.toArray(), quat: v.quat.toArray(), height: v.height };
    cad.markup.mutate("ピン", (items) => items.push({ id: "mk-e2e", no: 1, kind: "pin", anchor: { type: "point", point: f.center }, view, author: "tester", created: "2026-12-18T00:00:00Z", updated: "2026-12-18T00:00:00Z", text: "ここを確認", status: "open", history: [], replies: [], priority: "normal" }));
    cad.store.mutate("ビュー", (d) => (d.views ??= []).push({ id: "pv-top", name: "上から", camera: { target: view.target, quat: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2], height: v.height * 2, perspective: false }, hidden: [], transparent: [], colors: {}, sections: [], style: "shadedEdges", saved: "2026-12-18" }));
  });
  await settle();
  const layers = await page.evaluate(() => ({ pmi: window.cad.vp.scene.getObjectByName("pmi").children.length, notes: window.cad.vp.scene.getObjectByName("measure-notes").children.length }));
  check("part annotations shown in the app", layers.pmi > 0 && layers.notes > 0, JSON.stringify(layers));

  // export through the command + dialog (password)
  await page.locator(".rb-tab", { hasText: "管理" }).click().catch(() => {});
  const btn = page.locator('[data-cmd="export-html"]:visible').first();
  if (!(await btn.count())) await page.evaluate(() => window.cad.runCommand?.("export-html"));
  else await btn.click();
  await page.waitForSelector(".hv-export");
  await page.fill('.hv-export input[name="title"]', "ブラケット e2e");
  await page.fill('.hv-export input[name="password"]', "pa55 word");
  await page.fill('.hv-export input[name="password2"]', "pa55 word");
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 120000 }), page.getByRole("button", { name: "書き出す" }).click()]);
  const partFile = join(dir, "part.html");
  await writeFile(partFile, await readFile(await dl.path()));
  const partHtml = await readFile(partFile, "utf8");
  check("download is one .html file", partHtml.startsWith("<!doctype html>") && partHtml.trimEnd().endsWith("</html>"), `${(partHtml.length / 1024).toFixed(0)} KB`);
  check("CSP forbids network, no URLs in file", partHtml.includes("connect-src 'none'") && !/https?:\/\//.test(partHtml));
  check("payload encrypted (no names in clear)", !partHtml.includes("E2E 注記") && !partHtml.includes("ここを確認") && /"enc":\{"salt"/.test(partHtml));
  const size = await page.evaluate(() => window.cadHtmlViewer.runtimeSize());
  console.log(`  runtime: ${(size.raw / 1024).toFixed(0)} KB raw, ${(size.compressed / 1024).toFixed(0)} KB deflated, ${(size.embedded / 1024).toFixed(0)} KB embedded`);
  // an empty-ish export of the same part without extras, for the size report
  const plain = await page.evaluate((o) => window.cadHtmlViewer.export(o), opts({ drawings: false, pmi: false, markup: false, measureNotes: false }));
  console.log(`  sizes: part (all, encrypted) ${(partHtml.length / 1024).toFixed(0)} KB, part (model only) ${(plain.length / 1024).toFixed(0)} KB`);

  // ---- open the part file offline
  {
    const { p, ctx, attempted } = await openOffline(partFile);
    await p.waitForFunction(() => window.hv && window.hv.phase === "password", null, { timeout: 30000 });
    check("password prompt", await p.locator(".hv-gate input[type=password]").isVisible());
    await p.fill(".hv-gate input", "wrong");
    await p.keyboard.press("Enter");
    await p.waitForFunction(() => /パスワードが違います/.test(document.querySelector(".hv-err")?.textContent ?? ""), null, { timeout: 30000 });
    check("wrong password rejected", (await p.evaluate(() => window.hv.ready)) === false);
    await p.fill(".hv-gate input", "pa55 word");
    await p.keyboard.press("Enter");
    await p.waitForFunction(() => window.hv.ready, null, { timeout: 30000 });
    await p.waitForTimeout(500);
    const px = await modelPixels(p);
    check("model visible (pixels)", px > 0.03, `${(px * 100).toFixed(1)} %`);
    check("PMI label shown", (await p.locator(".hv-lbl.pmi", { hasText: "E2E 注記" }).count()) > 0);
    check("measure note label shown", (await p.locator(".hv-lbl.note").count()) > 0);
    check("markup pin shown", (await p.locator(".hv-markup .markup-pin").count()) === 1);
    await p.click('[data-tab="markup"]');
    check("markup list", /ここを確認/.test(await p.locator("[data-markup-row]").innerText()));
    // saved view recall
    await p.click('[data-tab="views"]');
    await p.click('[data-view="pv-top"]');
    await p.waitForTimeout(500);
    const cam = await p.evaluate(() => window.hv.viewer.s.cameraState());
    check("saved view recalled", Math.abs(cam.quat[0] + Math.SQRT1_2) < 1e-3, JSON.stringify(cam.quat.map((x) => +x.toFixed(3))));
    // drawings
    await p.click('[data-tab="drawings"]');
    const sheets = await p.locator("[data-sheet]").count();
    if (sheets) await p.click('[data-sheet="0"]');
    await p.waitForTimeout(500);
    await p.waitForFunction(() => document.querySelector(".hv-sheet img")?.complete, null, { timeout: 10000 }).catch(() => {});
    const sheetInfo = await p.evaluate(() => { const i = document.querySelector(".hv-sheet img"); return i ? { w: i.naturalWidth, len: i.src.length, head: decodeURIComponent(i.src).slice(0, 300) } : null; });
    if (process.env.HV_DEBUG) console.log(sheetInfo);
    const sheetOk = (sheetInfo?.w ?? 0) > 0;
    check("drawing sheet shown", sheets > 0 && sheetOk, `${sheets} sheet(s)`);
    await p.click('[data-hv="sheet-close"]').catch(() => {});
    // measurement (allowed): vertex snap + distance
    await p.click('[data-hv="std-iso"]');
    await p.waitForTimeout(600);
    check("measure tool present", await p.locator('[data-hv="measure"]').isVisible());
    await p.click('[data-hv="measure"]');
    const pts = await p.evaluate(() => {
      const s = window.hv.viewer.s;
      const r = s.el.getBoundingClientRect();
      // two edge-polyline points of the body that are visible (pick hits them)
      const pos = s.objs[0].edges.geometry.getAttribute("position");
      const out = [];
      for (let i = 0; i < pos.count && out.length < 2; i += 7) {
        const w = [pos.getX(i), pos.getY(i), pos.getZ(i)];
        const q = s.project(w);
        const x = r.left + q.x + 2, y = r.top + q.y + 2;
        const hit = s.pick(x, y);
        if (hit && hit.point.distanceTo({ x: w[0], y: w[1], z: w[2] }) < s.pixelSize * 6 && (!out.length || Math.hypot(out[0].w[0] - w[0], out[0].w[1] - w[1], out[0].w[2] - w[2]) > 10)) out.push({ x, y, w });
      }
      return out;
    });
    if (pts.length === 2) {
      await p.mouse.move(pts[0].x, pts[0].y);
      await p.mouse.click(pts[0].x, pts[0].y);
      await p.mouse.move(pts[1].x, pts[1].y);
      await p.mouse.click(pts[1].x, pts[1].y);
    }
    await p.waitForTimeout(300);
    const m = await p.evaluate(() => window.hv.viewer.measure.results.map((r) => ({ a: r.a.toArray(), b: r.b.toArray(), d: r.dist })));
    const exp = pts.length === 2 ? Math.hypot(...pts[0].w.map((v, i) => v - pts[1].w[i])) : NaN;
    // both ends snapped exactly onto edge-polyline vertices near the clicked ones
    const snapped = await p.evaluate((m) => {
      const s = window.hv.viewer.s;
      const pos = s.objs[0].edges.geometry.getAttribute("position");
      const onVertex = (q) => { for (let i = 0; i < pos.count; i++) if (Math.hypot(pos.getX(i) - q[0], pos.getY(i) - q[1], pos.getZ(i) - q[2]) < 1e-4) return true; return false; };
      return { ok: m.every((r) => onVertex(r.a) && onVertex(r.b)), tol: 12 * s.pixelSize };
    }, m);
    check("measurement with vertex snapping", m.length === 1 && snapped.ok && Math.abs(m[0].d - exp) < 2 * snapped.tol, m.length ? `${m[0].d.toFixed(3)} mm (clicked vertices ${exp.toFixed(3)})` : "none");
    check("measurement label", /mm/.test((await p.locator("[data-measure]").first().textContent().catch(() => "")) ?? ""));
    check("no network requests (part)", attempted.length === 0, attempted.slice(0, 3).join(" "));
    if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/htmlviewer-part.png` });
    await ctx.close();
  }

  // ---- assembly without measurement
  await page.evaluate(() => window.cad.loadSampleAssembly());
  await page.waitForFunction(() => window.cad.env === "assembly" && window.cad.vp.bodies.length > 1, null, { timeout: 120000 });
  await settle();
  await page.evaluate(() => {
    const a = window.cad.asm;
    const v = window.cad.vp.view;
    const first = a.doc.components[0].id;
    a.store.mutate("ビュー", (d) => (d.views ??= []).push({ id: "av-1", name: "1 つ隠す", camera: { target: v.target.toArray(), quat: v.quat.toArray(), height: v.height, perspective: false }, hidden: [first], transparent: [], explode: 0, sections: [], style: "shadedEdges", colorMode: "none", saved: "2026-12-18" }));
  });
  await settle();
  const asmHtml = await page.evaluate((o) => window.cadHtmlViewer.export(o), opts({ title: "アセンブリ e2e", allowMeasure: false, drawings: false }));
  const asmFile = join(dir, "asm.html");
  await writeFile(asmFile, asmHtml);
  console.log(`  sizes: assembly ${(asmHtml.length / 1024).toFixed(0)} KB`);
  {
    const { p, ctx, attempted } = await openOffline(asmFile);
    await p.waitForFunction(() => window.hv && window.hv.ready, null, { timeout: 30000 });
    await p.waitForTimeout(400);
    const n = await p.evaluate(() => window.hv.viewer.doc.items.length);
    const px0 = await modelPixels(p);
    check("assembly visible", n > 1 && px0 > 0.02, `${n} items, ${(px0 * 100).toFixed(1)} %`);
    check("measurement absent", (await p.locator('[data-hv="measure"]').count()) === 0 && (await p.evaluate(() => window.hv.features.measure === false && window.hv.viewer.measure === null)));
    // right-click a tree row → hide
    const row = p.locator(".hv-row[data-item]").first();
    await row.click({ button: "right" });
    check("context menu without measure", (await p.locator('.hv-menu [data-act="measure"]').count()) === 0 && (await p.locator('.hv-menu [data-act="hide"]').count()) === 1);
    await p.click('.hv-menu [data-act="hide"]');
    check("hide via right-click", (await p.evaluate(() => window.hv.viewer.s.hidden.size)) === 1);
    await p.keyboard.press("m");
    check("M key does nothing", (await p.locator('[data-hv="measure"]').count()) === 0);
    // isolate the second component
    await p.locator(".hv-row[data-item]").nth(1).click({ button: "right" });
    await p.click('.hv-menu [data-act="isolate"]');
    const iso = await p.evaluate(() => ({ hidden: window.hv.viewer.s.hidden.size, items: window.hv.viewer.doc.items.length }));
    check("isolate via right-click", iso.hidden === iso.items - 1, JSON.stringify(iso));
    await p.waitForTimeout(200);
    const px1 = await modelPixels(p);
    check("isolate changes the picture", px1 < px0, `${(px0 * 100).toFixed(1)} → ${(px1 * 100).toFixed(1)} %`);
    // transparent + show all from the viewport menu
    await p.locator(".hv-row[data-item]").nth(1).click({ button: "right" });
    await p.click('.hv-menu [data-act="ghostThis"]');
    check("transparent", (await p.evaluate(() => window.hv.viewer.s.transparent.size)) === 1);
    await p.locator(".hv-row[data-item]").nth(1).click({ button: "right" });
    await p.click('.hv-menu [data-act="showAll"]');
    check("show all", (await p.evaluate(() => window.hv.viewer.s.hidden.size + window.hv.viewer.s.transparent.size)) === 0);
    // eye toggle in the tree
    await p.locator(".hv-row[data-item] .eye").first().click();
    check("tree eye toggle", (await p.evaluate(() => window.hv.viewer.s.hidden.size)) === 1);
    // saved view recall
    await p.click('[data-tab="views"]');
    await p.click('[data-view="av-1"]');
    check("assembly saved view (hidden component)", (await p.evaluate(() => [...window.hv.viewer.s.hidden])).length === 1);
    // section plane
    await p.click('[data-hv="section"]');
    check("section plane", await p.evaluate(() => !!window.hv.viewer.s.section));
    check("no network requests (assembly)", attempted.length === 0, attempted.slice(0, 3).join(" "));
    if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/htmlviewer-asm.png` });
    await ctx.close();
  }

  // ---- expired file
  const expHtml = await page.evaluate((o) => window.cadHtmlViewer.export(o), opts({ expires: "2020-01-01" }));
  const expFile = join(dir, "expired.html");
  await writeFile(expFile, expHtml);
  {
    const { p, ctx, attempted } = await openOffline(expFile);
    await p.waitForFunction(() => window.hv && window.hv.phase === "expired", null, { timeout: 30000 });
    check("expired file shows the expiry message", /有効期限 \(2020-01-01\)/.test(await p.locator(".hv-gate").innerText()) && !(await p.evaluate(() => window.hv.ready)));
    check("no network requests (expired)", attempted.length === 0);
    await ctx.close();
  }
  check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
console.log(failed ? `${failed} check(s) failed` : "all html viewer checks passed");
process.exit(failed ? 1 : 0);
