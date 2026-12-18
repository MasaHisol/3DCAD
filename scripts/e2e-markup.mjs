// End-to-end: markup (stage 3) in the built app. Pin on a face, freehand stroke, stamp,
// dimension remark, status change and reply in the list panel, reload (markup persists,
// model not marked modified), upstream edit (the pin follows its face), CSV and PDF report.
//   npm run build && node scripts/e2e-markup.mjs
import { preview } from "vite";
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

/** The saved document: file format v2 (zip with document.json) or v1 JSON. */
function readSavedDocument(buf) {
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) return JSON.parse(buf.toString("utf8"));
  // walk the local file headers
  for (let o = 0; o + 30 <= buf.length && buf.readUInt32LE(o) === 0x04034b50; ) {
    const method = buf.readUInt16LE(o + 8), size = buf.readUInt32LE(o + 18), nameLen = buf.readUInt16LE(o + 26), extra = buf.readUInt16LE(o + 28);
    const name = buf.toString("utf8", o + 30, o + 30 + nameLen);
    const start = o + 30 + nameLen + extra;
    const data = buf.subarray(start, start + size);
    if (name === "document.json") return JSON.parse((method === 8 ? inflateRawSync(data) : data).toString("utf8"));
    o = start + size;
  }
  throw new Error("document.json not found in the saved archive");
}

const port = Number(process.env.E2E_PORT || 4993);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 860 }, acceptDownloads: true });
page.setDefaultTimeout(60000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const settle = async () => {
  await page.waitForTimeout(300);
  await page.waitForFunction(() => !document.querySelector(".busy.show"));
  await page.waitForTimeout(400);
};
/** Face pick of the plate's +X / +Y face. */
const facePick = (axis) =>
  page.evaluate((axis) => {
    const b = window.cad.pickBodies[0];
    let best = -1;
    b.faces.forEach((f, i) => {
      if (f.type === "PLANE" && f.normal[axis] > 0.99 && (best < 0 || f.center[axis] > b.faces[best].center[axis])) best = i;
    });
    return { kind: "face", body: 0, index: best, point: b.faces[best].center };
  }, axis);
const items = () => page.evaluate(() => window.cad.markup.items().map((x) => ({ no: x.no, kind: x.kind, status: x.status, text: x.text, broken: !!x.broken, point: x.anchor.point, replies: x.replies.length, stamp: x.stamp })));

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.cad);
  await page.evaluate(() => window.cad.loadSample());
  await page.waitForFunction(() => window.cad.bodies.length > 0, null, { timeout: 60000 });
  await settle();
  await page.evaluate(() => window.cad.vp.setStandardView([1, 1, 1], false));

  // ---- pin on the +X face
  await page.evaluate(() => window.cad.commands.run("markup-pin"));
  const px = await facePick(0);
  const p1 = await page.evaluate((p) => window.cad.command.place(p, null, "端面の公差を確認"), px);
  check("pin on a face", p1 && p1.no === 1 && p1.anchor.type === "ref" && p1.anchor.ref.kind === "face", JSON.stringify(p1 && p1.anchor.type));
  // ---- freehand stroke
  await page.evaluate(() => window.cad.commands.run("markup-freehand"));
  const p2 = await page.evaluate(() => window.cad.command.addStroke([[0.3, 0.3], [0.33, 0.36], [0.38, 0.33], [0.42, 0.4]], null, "形状を見直し"));
  check("freehand stroke", p2 && p2.kind === "freehand" && p2.strokes[0].points.length === 4);
  check("stroke drawn in its view", (await page.locator(".markup-overlay polyline").count()) >= 1);
  // ---- stamp (reject) on the top face
  await page.evaluate(() => window.cad.commands.run("markup-stamp"));
  await page.evaluate(() => (window.cad.command.stamp = "reject"));
  const p3 = await page.evaluate((p) => window.cad.command.place(p, null, "差戻し: R 不足"), await facePick(1));
  check("stamp", p3 && p3.kind === "stamp" && p3.stamp === "reject" && (await page.locator(".markup-stamp").count()) === 1);
  // ---- dimension remark between the +X and +Y faces' centres
  await page.evaluate(() => window.cad.commands.run("markup-dim"));
  const p4 = await page.evaluate(([a, b]) => window.cad.command.setPoints(a, b, "寸法を確認"), [px, await facePick(1)]);
  check("dimension remark", p4 && p4.dim && p4.dim.value > 0 && (await page.locator(".markup-dim").count()) === 1, String(p4 && p4.dim.value));
  await page.evaluate(() => window.cad.finishCommand(window.cad.command, true));
  check("4 numbered pins shown", (await page.locator(".markup-overlay .markup-pin").count()) === 4);
  check("model not marked modified", (await page.evaluate(() => window.cad.store.dirty)) === false);
  // undo / redo of a markup step (non-dirty)
  await page.evaluate(() => window.cad.undo());
  check("undo removes the last markup", (await items()).length === 3);
  await page.evaluate(() => window.cad.redo());
  check("redo restores it", (await items()).length === 4);

  // ---- list panel: open item 1, change status, reply
  await page.evaluate(() => window.cad.commands.run("markup-list"));
  check("list shows 4 rows", (await page.locator("[data-markup-row]").count()) === 4);
  await page.locator("[data-markup-row]").first().click();
  await page.waitForTimeout(500);
  check("click moves to the item and highlights it", (await page.locator(".markup-pin.sel").count()) === 1 && (await page.evaluate(() => window.cad.markup.highlight)) === p1.id);
  await page.locator('[data-markup-status="resolved"]').click();
  await page.locator('[data-markup="reply"]').fill("修正しました");
  await page.locator('[data-markup="reply"]').press("Enter");
  let it = await items();
  check("status changed to resolved", it[0].status === "resolved", it[0].status);
  check("reply added", it[0].replies === 1);
  await page.locator('[data-markup-filter="status"]').selectOption("resolved");
  check("status filter", (await page.locator("[data-markup-row]").count()) === 1);
  await page.locator('[data-markup-filter="status"]').selectOption("");
  await page.evaluate(() => window.cad.finishCommand(window.cad.command, true));

  // ---- reload: markup persists (autosave)
  await page.waitForTimeout(1800);
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.bodies.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => window.cad.markup && window.cad.markup.items().length === 4, null, { timeout: 30000 }).catch(() => undefined);
  await settle();
  it = await items();
  check("markup persists after reload", it.length === 4 && it[0].status === "resolved" && it[0].replies === 1 && it[2].stamp === "reject", JSON.stringify(it.map((x) => x.kind)));
  check("pins re-displayed", (await page.locator(".markup-overlay .markup-pin").count()) === 4);
  const x0 = it[0].point[0];

  // ---- upstream edit: plate width 80 -> 100, the pin on the +X face follows
  const r0 = await page.evaluate(() => window.cad.markup.reresolved);
  await page.evaluate(() => window.cad.store.mutate("幅", (d) => (d.params.find((p) => p.name === "幅").expr = "100")));
  await page.waitForFunction((r) => window.cad.markup.reresolved > r, r0, { timeout: 60000 });
  it = await items();
  check("pin follows its face", Math.abs(it[0].point[0] - x0 - 10) < 1e-6 && !it[0].broken, `${x0} -> ${it[0].point[0]}`);

  // ---- CSV
  await page.evaluate(() => window.cad.commands.run("markup-list"));
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator('[data-markup="csv"]').click()]);
  const csv = readFileSync(await dl.path(), "utf8");
  const rows = csv.trim().split(/\r\n/);
  check("CSV export", rows.length === 5 && /番号,種類,状態/.test(rows[0]) && /対応済み/.test(rows[1]) && /修正しました/.test(rows[1]) && /差戻し/.test(csv) && /手書き/.test(csv), JSON.stringify(rows[1]));

  // ---- PDF report (desktop route mocked: capture the HTML, print it to PDF with Chromium)
  await page.evaluate(() => {
    window.desktop = { printPdf: async (html, w, h, name) => ((window.__report = { html, name }), true) };
  });
  await page.locator('[data-markup="pdf"]').click();
  await page.waitForFunction(() => window.__report, null, { timeout: 30000 });
  const rep = await page.evaluate(() => window.__report);
  check("report has one screenshot per item", (rep.html.match(/<img src="data:image\//g) ?? []).length === 4 && /指摘レポート/.test(rep.html) && /端面の公差を確認/.test(rep.html) && /修正しました/.test(rep.html) && /未対応 → 対応済み|未対応 &rarr;/.test(rep.html), rep.name);
  const pdfPage = await browser.newPage();
  await pdfPage.setContent(rep.html);
  const pdf = await pdfPage.pdf({ format: "A4" });
  await pdfPage.close();
  check("PDF produced", pdf.subarray(0, 4).toString() === "%PDF" && pdf.length > 20000, `${pdf.length} bytes`);
  await page.evaluate(() => window.cad.finishCommand(window.cad.command, true));


  // ---- unsaved markup prompt (normal mode): cancel keeps it, the wording names the markup
  await page.evaluate(() => window.cad.commands.run("markup-pin"));
  await page.evaluate((p) => window.cad.command.place(p, null, "未保存の指摘"), await facePick(0));
  await page.evaluate(() => window.cad.finishCommand(window.cad.command, true));
  check("markup marked unsaved", await page.evaluate(() => window.cad.markup.dirty));
  await page.evaluate(() => {
    window.__guard = window.cad.confirmDiscard();
  });
  await page.waitForSelector(".confirm-msg");
  check("unsaved prompt names the markup", /マークアップ/.test(await page.locator(".confirm-msg").innerText()));
  await page.getByRole("button", { name: "キャンセル" }).click();
  await page.waitForFunction(() => /破棄/.test(document.querySelector(".confirm-msg")?.textContent ?? ""));
  await page.getByRole("button", { name: "キャンセル" }).click();
  check("cancel keeps the markup", (await page.evaluate(() => window.__guard)) === false && (await page.evaluate(() => window.cad.markup.dirty)));
  // "保存" saves the document with the markup
  await page.evaluate(() => {
    window.__guard = window.cad.confirmDiscard();
  });
  await page.waitForSelector(".confirm-msg");
  const [docDl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "保存", exact: true }).click()]);
  const saved = readSavedDocument(readFileSync(await docDl.path()));
  check("save from the prompt writes the markup into the document", (await page.evaluate(() => window.__guard)) === true && saved.markup?.items?.length === 5 && !(await page.evaluate(() => window.cad.markup.dirty)), String(saved.markup?.items?.length));

  // ---- viewer mode, STEP file: sidecar save / prompt / automatic reload
  const step = readFileSync(new URL("../tests/fixtures/assembly-colors.step", import.meta.url)).toString("base64");
  const openStep = () =>
    page.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      window.__open = window.cad.viewer.open(new File([bytes], "assembly-colors.step"));
      return undefined;
    }, step);
  await page.evaluate(() => window.cad.viewer.enter());
  await openStep();
  await page.evaluate(() => window.__open);
  await page.waitForFunction(() => window.cad.bodies.length === 3, null, { timeout: 120000 });
  await settle();
  check("viewed STEP: markup source set, no markup", await page.evaluate(() => window.cad.markup.source === "assembly-colors.step" && window.cad.markup.items().length === 0));
  check("markup tools on the viewer tab", await page.evaluate(() => ["markup-pin", "markup-list", "markup-save"].every((c) => document.querySelector(`.rb-btn[data-cmd="${c}"]`))));
  await page.evaluate(() => window.cad.commands.run("markup-pin"));
  const vp = await page.evaluate(() => {
    const b = window.cad.pickBodies[0];
    return { kind: "face", body: 0, index: 0, point: b.faces[0].center };
  });
  await page.evaluate((p) => window.cad.command.place(p, null, "STEP への指摘"), vp);
  await page.evaluate(() => window.cad.finishCommand(window.cad.command, true));
  const [sc] = await Promise.all([page.waitForEvent("download"), page.locator('.rb-btn[data-cmd="markup-save"]').click()]);
  const side = JSON.parse(readFileSync(await sc.path(), "utf8"));
  check("sidecar saved", sc.suggestedFilename() === "assembly-colors.step.markup.json" && side.format === "3dcad-markup" && side.markup.items[0].text === "STEP への指摘", sc.suggestedFilename());
  // add another, reopen the same file: the prompt offers the sidecar, saving continues
  await page.evaluate(() => window.cad.commands.run("markup-pin"));
  await page.evaluate((p) => window.cad.command.place(p, null, "2 件目"), vp);
  await page.evaluate(() => window.cad.finishCommand(window.cad.command, true));
  await openStep();
  await page.waitForSelector(".confirm-msg");
  check("viewer prompt offers the sidecar", /markup\.json/.test(await page.locator(".confirm-msg").innerText()));
  await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "保存", exact: true }).click()]);
  await page.evaluate(() => window.__open);
  await page.waitForFunction(() => window.cad.bodies.length === 3, null, { timeout: 120000 });
  await settle();
  const re = await page.evaluate(() => ({ n: window.cad.markup.items().map((x) => x.text), dirty: window.cad.markup.dirty }));
  check("same-named sidecar loaded automatically", re.n.join() === "STEP への指摘,2 件目" && !re.dirty, JSON.stringify(re));
} catch (e) {
  check("run", false, e.message);
} finally {
  check("no page errors", errors.length === 0, errors.join("; "));
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
