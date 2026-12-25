// End-to-end (stage 6): sketch constraint solver #7 and shape stability.
//  - a fully constrained rectangle is drawn black; an extra parallel constraint is reported as
//    redundant (red glyph / red curves, status bar) and the 「拘束の状態」 suggestion deletes it;
//  - an upstream sketch edit cuts the corner a fillet was on: 「再構築エラーの診断」 shows the
//    feature, the reference and the cause, and a repair candidate fixes it (and is remembered);
//  - a markup pin stays on its face (same topology name) after the model is revised.
//   npm run build && node scripts/e2e-sketch-stability.mjs
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 4810);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
page.setDefaultTimeout(60000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const settle = async () => {
  await page.waitForTimeout(200);
  await page.waitForFunction(() => !document.querySelector(".busy.show"));
  await page.waitForTimeout(300);
};
const S = (u, v) => page.evaluate(([u, v]) => window.cad.sketchToScreen(u, v), [u, v]);
const clickUV = async (u, v) => {
  const p = await S(u, v);
  await page.mouse.click(p.x, p.y);
};
/** Count sketch curves drawn in a colour (hex). */
const curvesIn = (hex) =>
  page.evaluate((hex) => {
    let n = 0;
    window.cad.sketchEditor.renderer.group.traverse((o) => o.type === "Line" && o.material.color.getHex() === hex && n++);
    return n;
  }, hex);

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.cad);
  await page.mouse.click(5, 5);

  // ---- 40 x 25 rectangle at the origin (fully constrained by the rectangle tool + typed size)
  await page.evaluate(() => window.cad.createSketch({ origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, "XY 平面"));
  await page.waitForFunction(() => window.cad.sketchEditor);
  await page.waitForTimeout(500);
  await page.keyboard.press("r");
  await clickUV(0, 0);
  const p = await S(20, 10);
  await page.mouse.move(p.x, p.y);
  await page.keyboard.type("40");
  await page.keyboard.press("Tab");
  await page.keyboard.type("25");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.cad.sketchEditor.analysis?.dof === 0);
  const st0 = await page.evaluate(() => [...window.cad.sketchEditor.analysis.status.values()]);
  check("fully constrained rectangle: every entity full", st0.length > 0 && st0.every((s) => s === "full"), JSON.stringify(st0));
  check("fully constrained curves drawn black", (await curvesIn(0x11161f)) === 4 && (await curvesIn(0xdc2626)) === 0);

  // ---- under-constrained: a free line is drawn blue
  await page.evaluate(() =>
    window.cad.store.mutate("線分", (d) => {
      const sk = d.features.find((f) => f.type === "sketch");
      sk.entities.push({ id: "fp1", type: "point", x: 10, y: 40 }, { id: "fp2", type: "point", x: 30, y: 45 }, { id: "fl", type: "line", p1: "fp1", p2: "fp2" });
    }),
  );
  await page.waitForFunction(() => window.cad.sketchEditor.analysis?.status.get("fl") === "under");
  const blue = await curvesIn(0x1565e0), fdof = await page.evaluate(() => window.cad.sketchEditor.analysis.entityDof.get("fl"));
  check("free line is under-constrained (blue)", blue === 1 && fdof === 4, `blue=${blue} dof=${fdof}`);
  await page.evaluate(() =>
    window.cad.store.mutate("削除", (d) => {
      const sk = d.features.find((f) => f.type === "sketch");
      sk.entities = sk.entities.filter((e) => !["fp1", "fp2", "fl"].includes(e.id));
    }),
  );

  // ---- redundant constraint: parallel between the (already horizontal) top and bottom lines
  const lines = await page.evaluate(() => {
    const sk = window.cad.store.doc.features.find((f) => f.type === "sketch");
    const pt = (id) => sk.entities.find((e) => e.id === id);
    const hz = sk.entities.filter((e) => e.type === "line" && Math.abs(pt(e.p1).y - pt(e.p2).y) < 1e-6);
    return hz.map((l) => l.id);
  });
  await page.evaluate((ls) => window.cad.store.mutate("平行", (d) => d.features.find((f) => f.type === "sketch").constraints.push({ id: "par1", type: "parallel", refs: ls })), lines);
  await page.waitForFunction(() => window.cad.sketchEditor.analysis?.issues.length === 1);
  const iss = await page.evaluate(() => window.cad.sketchEditor.analysis.issues[0]);
  check("parallel reported redundant with its loop", iss.owner === "par1" && iss.kind === "redundant" && iss.loop.length >= 2, JSON.stringify(iss));
  check("redundant glyph highlighted", (await page.locator('.cons-glyph.issue[data-cid="par1"]').count()) === 1);
  check("over-constrained curves drawn red", (await curvesIn(0xdc2626)) >= 2);
  await page.waitForFunction(() => document.querySelector(".st-dof")?.textContent.includes("冗長"));
  check("status bar shows the redundant constraint", true);
  await page.locator('[data-cmd="sk-status"]').first().click();
  await page.waitForSelector('#sk-status-panel .sk-issue[data-owner="par1"]');
  const sug = page.locator('#sk-status-panel .sk-issue[data-owner="par1"] button[data-suggest]').first();
  check("suggestion proposes deleting the parallel constraint", (await sug.getAttribute("data-suggest")) === "par1", await sug.textContent());
  await sug.click();
  await page.waitForFunction(() => window.cad.sketchEditor.analysis?.issues.length === 0 && !window.cad.store.doc.features[0].constraints?.some((c) => c.id === "par1"));
  await page.waitForSelector("#sk-status-panel .muted");
  check("after deleting: no issues, fully constrained again", (await page.evaluate(() => window.cad.sketchEditor.analysis.dof)) === 0 && (await curvesIn(0xdc2626)) === 0);
  await page.locator("#sk-status-panel .fp-close").click();

  // ---- extrude + fillet the (40, 25) vertical corner edge
  await page.keyboard.press("Control+Enter");
  await settle();
  await page.keyboard.press("e");
  await settle();
  await page.locator(".prop-panel input.expr").first().fill("12");
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await settle();
  await page.evaluate(() => window.cad.commands.run("fillet"));
  await page.evaluate(() => {
    const b = window.cad.bodies[0];
    let bi = 0;
    const d = (m) => Math.hypot(m[0] - 40, m[1] - 25, m[2] - 6);
    b.edges.forEach((e, i) => d(e.mid) < d(b.edges[bi].mid) && (bi = i));
    const r = window.cad.edgeRef({ kind: "edge", body: 0, index: bi, point: b.edges[bi].mid });
    window.cad.command.update((x) => x.edges.push(r));
  });
  await settle();
  await page.keyboard.press("Enter");
  await settle();
  const v0 = (await page.evaluate(() => window.cad.kernel.massProps())).volume;
  check("fillet built", Math.abs(v0 - (40 * 25 * 12 - (4 - Math.PI) * 12)) < 1e-2, `volume=${v0.toFixed(2)}`);

  // ---- upstream edit: cut the rectangle corner (a chamfer line in the sketch) -> the fillet edge is gone
  await page.evaluate(() =>
    window.cad.store.mutate("角を切る", (d) => {
      const sk = d.features.find((f) => f.type === "sketch");
      const pt = (id) => sk.entities.find((e) => e.id === id);
      const corner = sk.entities.find((e) => e.type === "point" && Math.abs(e.x - 40) < 1e-6 && Math.abs(e.y - 25) < 1e-6);
      const ls = sk.entities.filter((e) => e.type === "line" && (e.p1 === corner.id || e.p2 === corner.id));
      sk.entities.push({ id: "cq1", type: "point", x: 40, y: 20 }, { id: "cq2", type: "point", x: 35, y: 25 }, { id: "cl", type: "line", p1: "cq1", p2: "cq2" });
      for (const l of ls) {
        const other = pt(l.p1 === corner.id ? l.p2 : l.p1);
        const nid = Math.abs(other.x - 40) < 1e-6 ? "cq1" : "cq2";
        if (l.p1 === corner.id) l.p1 = nid;
        else l.p2 = nid;
      }
      sk.entities = sk.entities.filter((e) => e !== corner);
      sk.constraints = sk.constraints.filter((c) => !c.refs.includes(corner.id));
    }),
  );
  await settle();
  await page.waitForFunction(() => Object.keys(window.cad.brokenRefs).length > 0);
  const fid = await page.evaluate(() => window.cad.store.doc.features.find((f) => f.type === "fillet").id);
  check("fillet edge reference broke", await page.evaluate((id) => !!window.cad.brokenRefs[id], fid));
  await page.locator('[data-cmd="rebuild-diagnose"]').first().click();
  const diag = page.locator(`#rb-diag-panel .rb-diag[data-feature="${fid}"]`);
  await diag.waitFor();
  const title = await diag.locator(".rb-diag-title").textContent();
  const cause = await diag.locator(".rb-diag-cause").textContent();
  check("diagnosis names the feature and the reference", title.includes("フィレット") && title.includes("エッジ 1"), title);
  check("diagnosis names the cause (upstream feature)", cause.includes("押し出し"), cause);
  const kinds = await diag.locator("button[data-repair]").evaluateAll((bs) => bs.map((b) => b.dataset.repair));
  check("repair candidates offered", kinds.includes("candidate") && kinds.includes("reselect") && kinds.includes("editSketch") && kinds.includes("suppress"), kinds.join(","));
  await diag.locator('button[data-repair="candidate"]').first().click();
  await settle();
  await page.waitForFunction(() => Object.keys(window.cad.brokenRefs).length === 0 && Object.keys(window.cad.featureErrors).length === 0);
  const after = await page.evaluate(async () => ({ v: (await window.cad.kernel.massProps()).volume, mem: window.cad.store.doc.refMemory }));
  const box = 40 * 25 * 12 - 12.5 * 12;
  check("repair candidate fixes the fillet", after.v < box - 1e-3 && after.v > box - 10, `volume=${after.v.toFixed(2)} (chamfered box ${box})`);
  check("the choice is remembered", after.mem && Object.keys(after.mem).length === 1, JSON.stringify(after.mem));
  await page.waitForSelector("#rb-diag-panel .rb-diag-ok");
  check("diagnosis panel clears", true);

  // ---- markup pin on the +X face stays on the same face after a model revision
  await page.evaluate(() => window.cad.commands.run("markup-pin"));
  const pick = await page.evaluate(() => {
    const b = window.cad.pickBodies[0];
    let best = -1;
    b.faces.forEach((f, i) => f.type === "PLANE" && f.normal[0] > 0.99 && (best < 0 || f.center[0] > b.faces[best].center[0]) && (best = i));
    return { kind: "face", body: 0, index: best, point: b.faces[best].center };
  });
  const pin = await page.evaluate((p) => window.cad.command.place(p, null, "端面を確認"), pick);
  const name0 = pin.anchor.ref.ref.name;
  check("pin carries the face topology name", typeof name0 === "string" && name0.includes(":side:"), name0);
  await page.keyboard.press("Escape");
  // revision: width 40 -> 70 (moves the +X face far beyond the geometric tolerance)
  await page.evaluate(() =>
    window.cad.store.mutate("改訂", (d) => {
      const sk = d.features.find((f) => f.type === "sketch");
      const ps = sk.dimensions.map((x) => d.params.find((q) => q.name === x.param)).filter(Boolean);
      ps.find((q) => q.expr === "40").expr = "70";
    }),
  );
  await settle();
  await page.waitForFunction(() => window.cad.markup.items()[0]?.anchor.point[0] > 60);
  const it = await page.evaluate(() => {
    const x = window.cad.markup.items()[0];
    return { name: x.anchor.ref.ref.name, x: x.anchor.point[0], broken: !!x.broken, errs: Object.keys(window.cad.featureErrors).length };
  });
  check("pin stays on its face after the revision", it.name === name0 && !it.broken && Math.abs(it.x - 70) < 1e-3, JSON.stringify(it));
  check("model still rebuilds after the revision", it.errs === 0);
} catch (e) {
  check("run", false, e.message);
} finally {
  check("no page errors", errors.length === 0, errors.join("; "));
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
