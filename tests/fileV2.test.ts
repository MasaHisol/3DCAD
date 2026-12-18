// R4 file format v2: archive round trip, v1 migration, damaged archives, mesh cache versions, entries API.
import { describe, expect, it } from "vitest";
import { sampleAssembly, sampleDocument } from "../src/samples";
import { validatePart } from "../src/core/validate";
import { DocEntries, contentHash, openDocumentBytes, usableMeshes, writeArchive } from "../src/io/fileV2";
import { crc32, isZip, zipRead, zipStore, zipWrite } from "../src/io/zip";
import { decodeMeshes, encodeMeshes } from "../src/io/meshCodec";
import type { BodyMesh } from "../src/kernel/protocol";

const enc = new TextEncoder();

function mesh(name = "ソリッド1", version = "v-test"): BodyMesh {
  return {
    name,
    bbox: [[0, 0, 0], [1, 1, 1]],
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
    faceRanges: new Int32Array([0, 3]),
    faces: [{ type: "plane" } as unknown as BodyMesh["faces"][number]],
    edgePositions: new Float32Array([0, 0, 0, 1, 0, 0]),
    edgeRanges: new Int32Array([0, 2]),
    edges: [],
    faceNames: ["f1"],
    tess: { quality: "normal", tolerance: 0.1, linear: 0.1, angular: 0.5, version },
  };
}

describe("zip", () => {
  it("writes DEFLATE entries and reads them back (and stored ZIPs)", async () => {
    const big = enc.encode("abc".repeat(5000));
    const z = await zipWrite([{ name: "a.txt", data: big }, { name: "日本語/b.bin", data: new Uint8Array([1, 2, 3]) }]);
    expect(isZip(z)).toBe(true);
    expect(z.length).toBeLessThan(big.length / 4);
    const r = await zipRead(z);
    expect(r.errors).toEqual([]);
    expect(r.entries.get("a.txt")).toEqual(big);
    expect([...r.entries.get("日本語/b.bin")!]).toEqual([1, 2, 3]);
    const s = await zipRead(zipStore([["x", big]]));
    expect(s.entries.get("x")).toEqual(big);
    expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
  });
});

describe("mesh codec", () => {
  it("round-trips BodyMesh[]", () => {
    const m = [mesh("a"), mesh("b")];
    const d = decodeMeshes(encodeMeshes(m));
    expect(d.length).toBe(2);
    expect(d[1].name).toBe("b");
    expect([...d[0].positions]).toEqual([...m[0].positions]);
    expect([...d[0].indices]).toEqual([0, 1, 2]);
    expect(d[0].edgeRanges).toBeInstanceOf(Int32Array);
    expect(d[0].faceNames).toEqual(["f1"]);
  });
});

describe("file format v2", () => {
  it("v1 JSON → open → save v2 → reopen gives the same document", async () => {
    const v1 = enc.encode(JSON.stringify(sampleDocument(), null, 1));
    const a = await openDocumentBytes(v1);
    expect(a.version).toBe(1);
    expect(a.kind).toBe("part");
    const doc = validatePart(a.doc).doc;
    const v2 = await writeArchive({ kind: "part", name: doc.name, doc, thumbnail: new Uint8Array([0x89, 0x50]) });
    expect(isZip(v2)).toBe(true);
    const b = await openDocumentBytes(v2);
    expect(b.version).toBe(2);
    expect(b.problems).toEqual([]);
    expect(b.manifest?.formatVersion).toBe(2);
    expect(b.manifest?.units).toBe("mm");
    expect(b.doc).toEqual(doc);
    expect([...b.thumbnail!]).toEqual([0x89, 0x50]);
  });

  it("assemblies keep embedded part documents and per-part meshes", async () => {
    const asm = sampleAssembly();
    const v2 = await writeArchive({ kind: "assembly", name: asm.name, doc: asm, meshes: [{ id: asm.parts[0].id, hash: "h1", version: "v-test", bodies: [mesh()] }] });
    const r = await openDocumentBytes(v2);
    expect(r.kind).toBe("assembly");
    expect(r.doc).toEqual(asm);
    expect(usableMeshes(r, asm.parts[0].id, "h1", "v-test")?.length).toBe(1);
    // also detected by content when the old JSON is given
    expect((await openDocumentBytes(enc.encode(JSON.stringify(asm)))).kind).toBe("assembly");
  });

  it("ignores cached meshes of another tessellation version or content", async () => {
    const v2 = await writeArchive({ kind: "part", name: "p", doc: sampleDocument(), meshes: [{ id: "main", hash: contentHash("x"), version: "old", bodies: [mesh()] }] });
    const r = await openDocumentBytes(v2);
    expect(usableMeshes(r, "main", contentHash("x"), "new")).toBeUndefined();
    expect(usableMeshes(r, "main", contentHash("y"), "old")).toBeUndefined();
    expect(usableMeshes(r, "main", contentHash("x"), "old")).toBeDefined();
  });

  it("opens what it can from damaged / truncated archives and reports the rest", async () => {
    const doc = sampleDocument();
    const v2 = await writeArchive({ kind: "part", name: "p", doc, meshes: [{ id: "main", hash: "h", version: "v", bodies: [mesh()] }], thumbnail: new Uint8Array(200).fill(7) });
    // corrupt the mesh entry's bytes (after the document)
    const r0 = await zipRead(v2);
    expect(r0.errors).toEqual([]);
    const bad = v2.slice();
    const at = findEntryData(bad, "meshes/main.bin");
    bad[at + 5] ^= 0xff;
    const r = await openDocumentBytes(bad);
    expect(r.doc).toEqual(doc);
    expect(r.meshes.length).toBe(0);
    expect(r.problems.join()).toMatch(/meshes\/main\.bin/);
    // truncated: no central directory, entries before the cut still read
    const cut = v2.slice(0, findEntryData(v2, "thumbnail.png") + 10);
    const t = await openDocumentBytes(cut);
    expect(t.doc).toEqual(doc);
    expect(t.problems.length).toBeGreaterThan(0);
    // nothing usable → an error
    await expect(openDocumentBytes(v2.slice(0, 40))).rejects.toThrow();
  });

  it("entries API stores arbitrary named entries (markup/) and keeps them across save / open", async () => {
    const e = new DocEntries();
    e.set("markup/sheet1.json", { strokes: [[0, 0, 1, 1]] });
    e.set("markup/note.txt", "メモ");
    e.set("notes/measure.json", [{ d: 12.5 }]);
    expect(() => e.set("document.json", "x")).toThrow();
    expect(() => e.set("meshes/a.bin", "x")).toThrow();
    expect(() => e.set("../evil", "x")).toThrow();
    expect(e.list("markup/")).toEqual(["markup/note.txt", "markup/sheet1.json"]);
    const r = await openDocumentBytes(await writeArchive({ kind: "part", name: "p", doc: sampleDocument(), entries: e }));
    expect(r.entries.getJSON("markup/sheet1.json")).toEqual({ strokes: [[0, 0, 1, 1]] });
    expect(r.entries.getText("markup/note.txt")).toBe("メモ");
    expect(r.entries.list()).toEqual(["markup/note.txt", "markup/sheet1.json", "notes/measure.json"]);
    r.entries.delete("markup/note.txt");
    expect(r.entries.size).toBe(2);
  });
});

/** Offset of an entry's data in a ZIP (from its local header). */
function findEntryData(b: Uint8Array, name: string): number {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const nb = enc.encode(name);
  for (let p = 0; p + 30 < b.length; p++) {
    if (dv.getUint32(p, true) !== 0x04034b50 || dv.getUint16(p + 26, true) !== nb.length) continue;
    if (nb.every((c, i) => b[p + 30 + i] === c)) return p + 30 + nb.length + dv.getUint16(p + 28, true);
  }
  throw new Error("entry not found");
}
