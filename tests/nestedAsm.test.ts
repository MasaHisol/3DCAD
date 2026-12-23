/// <reference types="node" />
// Nested assemblies (stage 5 U1) and in-context design: hierarchy edits, BOM,
// archive save / reopen, STEP round trip of the hierarchy, associative outline.
import { beforeAll, describe, expect, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import * as R from "replicad";
import { setOC } from "replicad";
import { exportStepTree, importStepAssembly, type AsmNode } from "../src/kernel/exchange";
import { extKernel, setExtLoader } from "../src/kernel/ext";
import { compsIn, createSubassembly, dissolveSubassembly, exportTree, extractSubassembly, hierarchyDepth, insertAssembly, listSubs, rigidSubJoints, subsFromStepTree, transformSubassembly } from "../src/assembly/nested/nested";
import { faceOutline, outlineEntities, syncContext } from "../src/assembly/nested/inContext";
import { buildBom, flattenRows } from "../src/assembly/bom";
import { newAssembly, type AssemblyDocument } from "../src/assembly/types";
import { openDocumentBytes, writeArchive } from "../src/io/fileV2";
import { validateAssembly } from "../src/core/validate";
import { newDocument } from "../src/core/document";
import type { BodyMesh } from "../src/kernel/protocol";

const T = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

/** Wheel sub-assembly (axle + wheel), placed twice in an axle-set, which goes into a cart. */
function cart(): AssemblyDocument {
  const wheel = newAssembly("ホイール組");
  wheel.parts.push({ id: "pw", name: "ホイール", kind: "part", doc: newDocument("ホイール") }, { id: "pa", name: "軸", kind: "part", doc: newDocument("軸") });
  wheel.components.push({ id: "w1", name: "ホイール:1", partId: "pw", matrix: T(0, 0, 0), grounded: true }, { id: "a1", name: "軸:1", partId: "pa", matrix: T(0, 0, 5), grounded: false });
  wheel.constraints.push({ id: "k", name: "挿入:1", type: "insert", a: { comp: "w1", geom: "axis", point: [0, 0, 0], dir: [0, 0, 1], label: "" }, b: { comp: "a1", geom: "axis", point: [0, 0, 0], dir: [0, 0, 1], label: "" }, offset: "0" });
  const top = newAssembly("台車");
  top.parts.push({ id: "pf", name: "フレーム", kind: "part", doc: newDocument("フレーム") });
  top.components.push({ id: "f1", name: "フレーム:1", partId: "pf", matrix: T(0, 0, 0), grounded: true });
  const left = insertAssembly(top, wheel, { name: "ホイール組:1", matrix: T(100, 0, 0) });
  const right = insertAssembly(top, wheel, { name: "ホイール組:2", matrix: T(-100, 0, 0) });
  // both wheel sets into an axle-set level: 3 levels (台車 > 車軸組 > ホイール組 > parts)
  createSubassembly(top, [...compsIn(top, left), ...compsIn(top, right)].map((c) => c.id), "車軸組");
  return top;
}

describe("nested assembly structure", () => {
  it("builds a 3-level hierarchy with shared parts and copied mates", () => {
    const d = cart();
    expect(hierarchyDepth(d)).toBe(3);
    expect(d.parts.map((p) => p.name).sort()).toEqual(["フレーム", "ホイール", "軸"]);
    expect(listSubs(d).map((s) => s.path.join("/"))).toEqual(["車軸組", "車軸組/ホイール組:1", "車軸組/ホイール組:2"]);
    expect(d.constraints.length).toBe(2);
    const a = d.components.find((c) => c.name === "軸:1" && c.path?.[1] === "ホイール組:2")!;
    expect(a.matrix[12]).toBe(-100);
    expect(a.matrix[14]).toBe(5);
    // a rigid level keeps its components together: hidden rigid joints per outermost rigid level
    expect(rigidSubJoints(d).length).toBe(3);
    d.subassemblies!.find((s) => s.path.length === 1)!.flexible = true;
    expect(rigidSubJoints(d).length).toBe(2);
  });

  it("moves, dissolves and extracts levels", () => {
    const d = cart();
    transformSubassembly(d, ["車軸組", "ホイール組:1"], T(0, 50, 0));
    expect(compsIn(d, ["車軸組", "ホイール組:1"]).every((c) => c.matrix[13] === 50)).toBe(true);
    const ex = extractSubassembly(d, ["車軸組", "ホイール組:1"]);
    expect(ex.components.map((c) => [c.name, c.matrix[12], c.matrix[13], c.matrix[14]])).toEqual([["ホイール:1", 0, 0, 0], ["軸:1", 0, 0, 5]]);
    expect(ex.constraints.length).toBe(1);
    dissolveSubassembly(d, ["車軸組"]);
    expect(listSubs(d).map((s) => s.path.join("/"))).toEqual(["ホイール組:1", "ホイール組:2"]);
  });

  it("indented and flat BOM", () => {
    const d = cart();
    const tree = buildBom(d, "tree");
    expect(flattenRows(tree).map((r) => `${r.no} ${r.name}`)).toEqual(["1 フレーム:1", "2 車軸組", "2.1 ホイール組:1", "2.1.1 ホイール:1", "2.1.2 軸:1", "2.2 ホイール組:2", "2.2.1 ホイール:1", "2.2.2 軸:1"]);
    expect(tree[1].compIds.length).toBe(4);
    const flat = buildBom(d, "flat");
    expect(flat.map((r) => [r.name, r.qty])).toEqual([["フレーム", 1], ["ホイール", 2], ["軸", 2]]);
  });

  it("saves to a v2 archive and reopens intact", async () => {
    const d = cart();
    const bytes = await writeArchive({ kind: "assembly", name: d.name, doc: d });
    const r = await openDocumentBytes(bytes);
    const back = validateAssembly(r.doc).doc;
    expect(back.subassemblies).toEqual(d.subassemblies);
    expect(back.components.map((c) => c.path)).toEqual(d.components.map((c) => c.path));
    expect(hierarchyDepth(back)).toBe(3);
  });
});

describe("STEP keeps the hierarchy", { timeout: 120000 }, () => {
  beforeAll(async () => {
    const OC = await (opencascade as unknown as () => Promise<unknown>)();
    setOC(OC as never);
    setExtLoader(async () => {
      const entry = "opencascade.js/dist/node.js";
      const mod = await import(/* @vite-ignore */ entry);
      return mod.default();
    });
    await extKernel();
  }, 120000);

  it("export tree -> STEP -> import gives the same paths and placements", async () => {
    const d = cart();
    const keys = d.parts.map((p) => p.id);
    const shapes: Record<string, R.Shape3D> = { フレーム: R.makeBaseBox(200, 40, 10) as unknown as R.Shape3D, ホイール: R.makeCylinder(20, 8) as unknown as R.Shape3D, 軸: R.makeCylinder(4, 30) as unknown as R.Shape3D };
    const parts = d.parts.map((p) => ({ name: p.name, shapes: [shapes[p.name]] }));
    const conv = (n: ReturnType<typeof exportTree>[number]): AsmNode => ({ name: n.name, product: n.product, matrix: n.matrix, part: n.comp !== undefined ? keys.indexOf(d.components[n.comp].partId) : undefined, children: n.children.map(conv) });
    const text = await exportStepTree(parts, exportTree(d).map(conv), d.name).text();
    const asm = await importStepAssembly(text);
    expect(asm.native).toBe(true);
    const got = asm.comps.map((c) => `${(c.path ?? []).slice(1, -1).join("/")}|${c.name}|${Math.round(c.matrix[12])},${Math.round(c.matrix[14])}`).sort();
    const want = d.components.map((c) => `${(c.path ?? []).join("/")}|${c.name}|${c.matrix[12]},${c.matrix[14]}`).sort();
    expect(got).toEqual(want);
    const subs = subsFromStepTree(asm.tree!);
    expect(subs.map((s) => `${s.path.join("/")}@${Math.round(s.matrix[12])}`).sort()).toEqual(listSubs(d).map((s) => `${s.path.join("/")}@${s.matrix[12]}`).sort());
  });
});

// ------------------------------------------------------------ in context ---

/** A box body mesh with only what faceOutline / resolveFace need (top face + its 4 edges + 1 side edge). */
function boxMesh(w: number, h: number, z: number): BodyMesh {
  const edges: [number, number, number][][] = [
    [[0, 0, z], [w, 0, z]],
    [[w, 0, z], [w, h, z]],
    [[w, h, z], [0, h, z]],
    [[0, h, z], [0, 0, z]],
    [[0, 0, 0], [0, 0, z]],
  ];
  return {
    name: "b",
    bbox: [[0, 0, 0], [w, h, z]],
    positions: new Float32Array(),
    normals: new Float32Array(),
    indices: new Uint32Array(),
    faceRanges: new Int32Array(),
    faces: [{ center: [w / 2, h / 2, z], normal: [0, 0, 1], type: "PLANE", plane: { origin: [w / 2, h / 2, z], xDir: [1, 0, 0], normal: [0, 0, 1] } }],
    faceNames: ["top"],
    edgePositions: new Float32Array(edges.flat(2)),
    edgeRanges: new Int32Array(edges.flatMap((_, i) => [i * 2, 2])),
    edges: edges.map(([a, b]) => ({ a, b, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], type: "LINE", length: 1 })),
  };
}

describe("in-context design", () => {
  it("outline of a face: 4 shared fixed points and 4 lines", () => {
    const o = faceOutline(boxMesh(40, 20, 10), 0)!;
    const ents = outlineEntities(o.segs, o.circles);
    expect(ents.filter((e) => e.type === "point").length).toBe(4);
    expect(ents.filter((e) => e.type === "line").length).toBe(4);
  });

  it("follows the referenced face when the part changes (topology name)", () => {
    const d = newAssembly();
    d.parts.push({ id: "ref", name: "ベース", kind: "part", doc: newDocument("ベース") });
    d.components.push({ id: "c1", name: "ベース:1", partId: "ref", matrix: T(0, 0, 0), grounded: true });
    const doc = newDocument("カバー");
    doc.features.push({ id: "ctx-sketch", type: "sketch", name: "s", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, planeLabel: "", entities: [], constraints: [], dimensions: [] });
    d.parts.push({ id: "new", name: "カバー", kind: "part", doc, context: { comp: "c1", face: { center: [20, 10, 10], normal: [0, 0, 1], type: "PLANE", name: "top" }, sketch: "ctx-sketch" } });
    d.components.push({ id: "c2", name: "カバー:1", partId: "new", matrix: T(0, 0, 0), grounded: false });
    let bodies = [boxMesh(40, 20, 10)];
    const r1 = syncContext(d, () => bodies);
    expect(r1.changed).toEqual(["new"]);
    d.parts = r1.parts;
    expect(syncContext(d, () => bodies).changed).toEqual([]);
    // the referenced part grows: same named face, new outline
    bodies = [boxMesh(60, 20, 15)];
    const r2 = syncContext(d, () => bodies);
    expect(r2.changed).toEqual(["new"]);
    const sk = r2.parts[1].doc!.features[0] as import("../src/core/types").SketchFeature;
    const xs = sk.entities.filter((e) => e.type === "point").map((e) => (e as { x: number }).x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(60, 6);
    expect(sk.plane.origin[2]).toBeCloseTo(15, 6);
  });
});
