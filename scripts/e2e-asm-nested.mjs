// End-to-end: nested assemblies and in-context design (stage 5).
//  - a 3-level assembly (台車 > 車軸組 > ホイール組:n > parts) built from a placed .3dca,
//    a mate across levels moves the rigid sub-assembly as one body
//  - indented / flat BOM, saved as a v2 archive and reopened intact
//  - STEP export -> import keeps the hierarchy (paths and sub-assembly placements)
//  - a part created in the assembly context follows the face it references when
//    the referenced part changes
//   npm run build && node scripts/e2e-asm-nested.mjs
import { readFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 4175);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, acceptDownloads: true });
const errors = [];
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const open = async () => {
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => window.cad && window.cad.kernelReady, null, { timeout: 120000 });
  return page;
};
/** Waits until the assembly finished rebuilding / solving. */
const settle = (page, n) =>
  page.waitForFunction((n) => window.cad.asm.parts.size >= n && !window.cad.asm.loading && [...window.cad.asm.parts.values()].every((p) => p.bodies.length), n, { timeout: 120000 }).then(() => page.evaluate(() => window.cad.asm.update()));

let page;
try {
  page = await open();
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise((r) => {
      const q = indexedDB.deleteDatabase("3dcad");
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });
  });
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady, null, { timeout: 120000 });

  // ------------------------------------------------------ 3-level build ---
  await page.evaluate(async () => {
    const box = (name, w, d, h) => ({
      format: "3dcad-part", version: 1, name, units: "mm",
      params: [{ name: "w", expr: String(w), unit: "mm", kind: "user" }, { name: "d", expr: String(d), unit: "mm", kind: "user" }, { name: "h", expr: String(h), unit: "mm", kind: "user" }],
      features: [{ id: "b", type: "box", name: "直方体1", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, center: [0, 0], a: "w", b: "d", c: "h", op: "new" }],
      endOfPart: 1, material: { name: "鋼", density: 7.85, color: "#b9bec5" }, iprops: { パーツ番号: name },
    });
    const I = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
    const wheel = {
      format: "3dcad-assembly", version: 1, name: "ホイール組",
      parts: [{ id: "pw", name: "ホイール", kind: "part", doc: box("ホイール", 30, 30, 8) }, { id: "pa", name: "軸", kind: "part", doc: box("軸", 6, 6, 30) }],
      components: [{ id: "w1", name: "ホイール:1", partId: "pw", matrix: I(0, 0, 0), grounded: true }, { id: "a1", name: "軸:1", partId: "pa", matrix: I(0, 0, 8), grounded: false }],
      constraints: [], params: [], iprops: {},
    };
    window.__wheel = wheel;
    const cad = window.cad;
    cad.loadAssembly({ format: "3dcad-assembly", version: 1, name: "台車", parts: [{ id: "pf", name: "フレーム", kind: "part", doc: box("フレーム", 200, 60, 10) }], components: [{ id: "f1", name: "フレーム:1", partId: "pf", matrix: I(0, 0, 0), grounded: true }], constraints: [], params: [], iprops: {} }, "台車.3dca");
  });
  await settle(page, 1);
  const built = await page.evaluate(async () => {
    const a = window.cad.asm;
    const p1 = await a.nested.placeAssembly(structuredClone(window.__wheel), "ホイール組.3dca");
    const p2 = await a.nested.placeAssembly(structuredClone(window.__wheel), "ホイール組.3dca");
    const ids = a.doc.components.filter((c) => c.path?.length).map((c) => c.id);
    a.select(ids);
    a.nested.createFromSelection("車軸組");
    return { p1, p2, depth: 1 + Math.max(...a.doc.components.map((c) => c.path?.length ?? 0)), parts: a.doc.parts.length };
  });
  await settle(page, 3);
  check("3-level assembly built from a placed .3dca", built.depth === 3 && built.parts === 3, JSON.stringify(built));
  const tree = await page.$$eval("#browser .vw-group .br-label, .vw-group .br-label", (els) => [...new Set(els.map((e) => e.textContent))]);
  check("browser tree shows the sub-assembly levels", ["車軸組", "ホイール組:1", "ホイール組:2"].every((n) => tree.includes(n)), JSON.stringify(tree));

  // mate across levels: the wheel of ホイール組:1 onto the frame top -> the whole rigid 車軸組 moves
  const mate = await page.evaluate(async () => {
    const a = window.cad.asm;
    const w = a.doc.components.find((c) => c.name === "ホイール:1" && c.path?.[1] === "ホイール組:1");
    const before = a.doc.components.filter((c) => c.path?.length).map((c) => [c.id, c.matrix[14]]);
    a.store.mutate("e2e", (d) =>
      d.constraints.push({ id: "kx", name: "メイト:x", type: "mate", a: { comp: "f1", geom: "plane", point: [0, 0, 10], dir: [0, 0, 1], label: "" }, b: { comp: w.id, geom: "plane", point: [0, 0, 0], dir: [0, 0, -1], label: "" }, offset: "0" }),
    );
    await a.update();
    const after = new Map(a.doc.components.map((c) => [c.id, c.matrix[14]]));
    return { dz: before.map(([id, z]) => Math.round((after.get(id) - z) * 1000) / 1000), err: a.solveError };
  });
  check("mate across levels moves the rigid sub-assembly as one body", mate.err === 0 && mate.dz.every((d) => d === mate.dz[0]) && mate.dz[0] === 10, JSON.stringify(mate));

  // BOM: indented and flat
  await page.evaluate(() => window.cad.asm.openBom());
  await page.waitForSelector("#bom-panel tr.bom-row");
  await page.evaluate(() => document.querySelectorAll("#bom-panel .bom-mode")[1].click());
  await page.waitForFunction(() => document.querySelectorAll("#bom-panel tr.bom-row").length >= 8);
  const treeRows = await page.$$eval("#bom-panel tr.bom-row", (trs) => trs.map((t) => t.children[0].textContent.trim()));
  check("indented BOM numbers the levels", ["2", "2.1", "2.1.1", "2.2.2"].every((n) => treeRows.includes(n)), JSON.stringify(treeRows));
  await page.evaluate(() => document.querySelectorAll("#bom-panel .bom-mode")[0].click());
  await page.waitForFunction(() => document.querySelectorAll("#bom-panel tr.bom-row").length === 3);
  const flat = await page.$$eval("#bom-panel tr.bom-row", (trs) => trs.map((t) => t.children[4].textContent.trim()).join(","));
  check("flat BOM totals parts over all levels", flat === "1,2,2", flat);

  // visibility per level: hide 車軸組 from its group row
  const hid = await page.evaluate(async () => {
    const row = [...document.querySelectorAll(".vw-group")].find((r) => r.querySelector(".br-label")?.textContent === "ホイール組:2");
    row?.querySelector(".vw-eye")?.click();
    await new Promise((r) => requestAnimationFrame(r));
    const a = window.cad.asm;
    const hidden = new Set(a.viewing.displayState().hidden);
    const inLevel = a.doc.components.filter((c) => c.path?.[1] === "ホイール組:2").map((c) => c.id);
    const res = { level: inLevel.every((id) => hidden.has(id)), others: hidden.size === inLevel.length };
    a.showAll();
    return res;
  });
  check("eye on a level hides just that sub-assembly", hid.level && hid.others, JSON.stringify(hid));

  // ------------------------------------------------- save and reopen (v2) ---
  const beforeSave = await page.evaluate(() => JSON.stringify({ c: window.cad.asm.doc.components.map((c) => [c.name, c.path, c.matrix.map((v) => Math.round(v * 1e6))]), s: window.cad.asm.doc.subassemblies, k: window.cad.asm.doc.constraints.length }));
  const [dl] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => window.cad.save())]);
  const saved = readFileSync(await dl.path());
  check("saved as a v2 archive", saved[0] === 0x50 && saved[1] === 0x4b);
  const page2 = await open();
  await page2.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await window.cad.openOrImport(new File([bytes], "台車.3dca"));
  }, saved.toString("base64"));
  await settle(page2, 3);
  const afterOpen = await page2.evaluate(() => JSON.stringify({ c: window.cad.asm.doc.components.map((c) => [c.name, c.path, c.matrix.map((v) => Math.round(v * 1e6))]), s: window.cad.asm.doc.subassemblies, k: window.cad.asm.doc.constraints.length }));
  check("3-level assembly reopened intact", afterOpen === beforeSave, afterOpen.length + "/" + beforeSave.length);

  // ------------------------------------------------------ STEP round trip ---
  const [sdl] = await Promise.all([page2.waitForEvent("download"), page2.evaluate(() => window.cad.asm.exportStep())]);
  const step = readFileSync(await sdl.path(), "utf8");
  check("STEP export has the sub-assembly products", /PRODUCT\('車軸組'/.test(step) && /PRODUCT\('ホイール組'/.test(step), "");
  const rt = await page2.evaluate(async (text) => {
    const cad = window.cad;
    cad.loadAssembly({ format: "3dcad-assembly", version: 1, name: "再読込", parts: [], components: [], constraints: [], params: [], iprops: {} });
    await cad.asm.importStep("台車.stp", text);
    await cad.asm.update();
    return {
      paths: cad.asm.doc.components.map((c) => `${(c.path ?? []).join("/")}|${c.name}`).sort(),
      subs: (cad.asm.doc.subassemblies ?? []).map((s) => `${s.path.join("/")}@${Math.round(s.matrix[12])},${Math.round(s.matrix[14])}`).sort(),
    };
  }, step);
  const want = JSON.parse(beforeSave).c.map(([n, p]) => `${(p ?? []).join("/")}|${n}`).sort();
  check("STEP import keeps the hierarchy", JSON.stringify(rt.paths) === JSON.stringify(want), JSON.stringify(rt.paths));
  const wantSubs = JSON.parse(beforeSave).s.map((x) => `${x.path.join("/")}@${Math.round(x.matrix[12])},${Math.round(x.matrix[14])}`).sort();
  check("STEP import restores the sub-assembly placements", JSON.stringify(rt.subs) === JSON.stringify(wantSubs), JSON.stringify(rt.subs));

  // ------------------------------------------------------- in context ---
  const ic = await page2.evaluate(async () => {
    const cad = window.cad;
    const a = cad.asm;
    const box = (name, w, d, h) => ({
      format: "3dcad-part", version: 1, name, units: "mm",
      params: [{ name: "w", expr: String(w), unit: "mm", kind: "user" }, { name: "d", expr: String(d), unit: "mm", kind: "user" }, { name: "h", expr: String(h), unit: "mm", kind: "user" }],
      features: [{ id: "b", type: "box", name: "直方体1", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, center: [0, 0], a: "w", b: "d", c: "h", op: "new" }],
      endOfPart: 1, material: { name: "鋼", density: 7.85, color: "#b9bec5" }, iprops: {},
    });
    cad.loadAssembly({ format: "3dcad-assembly", version: 1, name: "ケース", parts: [{ id: "pb", name: "ベース", kind: "part", doc: box("ベース", 80, 50, 20) }], components: [{ id: "b1", name: "ベース:1", partId: "pb", matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], grounded: true }], constraints: [], params: [], iprops: {} });
    return true;
  });
  void ic;
  await settle(page2, 1);
  const created = await page2.evaluate(async () => {
    const a = window.cad.asm;
    const body = a.parts.get("pb").bodies[0];
    const top = body.faces.findIndex((f) => f.type === "PLANE" && f.normal[2] > 0.99);
    const f = body.faces[top];
    const ref = { center: f.center, normal: f.normal, type: f.type, ...(body.faceNames?.[top] ? { name: body.faceNames[top] } : {}) };
    const id = await a.nested.createInContext("b1", ref, { name: "カバー", depth: 5 });
    return { id, named: !!ref.name };
  });
  await settle(page2, 2);
  const bbox = (id) =>
    page2.evaluate((id) => {
      const bs = window.cad.asm.parts.get(id).bodies;
      const b = bs[0].bbox;
      return [b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2], b[0][2]].map((v) => Math.round(v * 100) / 100);
    }, id);
  const c0 = await bbox(created.id);
  check("in-context part made from the referenced face", c0[0] === 80 && c0[1] === 50 && c0[2] === 5 && c0[3] === 20, JSON.stringify(c0) + (created.named ? " (named ref)" : ""));
  // change the referenced part: 120 x 70 x 30 -> the new part follows (outline and height)
  await page2.evaluate(async () => {
    const a = window.cad.asm;
    a.store.mutate("e2e: ベースを変更", (d) => {
      const p = d.parts.find((x) => x.id === "pb").doc.params;
      p.find((x) => x.name === "w").expr = "120";
      p.find((x) => x.name === "d").expr = "70";
      p.find((x) => x.name === "h").expr = "30";
    });
    await a.update();
  });
  await page2.waitForFunction((id) => {
    const b = window.cad.asm.parts.get(id)?.bodies[0]?.bbox;
    return b && Math.round(b[1][0] - b[0][0]) === 120;
  }, created.id, { timeout: 60000 }).catch(() => {});
  const c1 = await bbox(created.id);
  check("changing the referenced part propagates to the in-context part", c1[0] === 120 && c1[1] === 70 && c1[2] === 5 && c1[3] === 30, JSON.stringify(c1));
  const undo = await page2.evaluate(async () => {
    const a = window.cad.asm;
    return { ctx: !!a.doc.parts.find((p) => p.context)?.context, broken: !!a.doc.parts.find((p) => p.context)?.context?.broken };
  });
  check("link stays resolved", undo.ctx && !undo.broken, JSON.stringify(undo));

  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
if (failed) {
  console.log(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("all nested assembly checks passed");
