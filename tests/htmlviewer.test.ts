// 段階 3「1 ファイル HTML ビューア」: payload packing / encryption, expiry, option filtering, HTML shell.
import { describe, expect, it } from "vitest";
import { decodeMeshes, encodeMeshes } from "../src/io/meshCodec";
import type { BodyMesh } from "../src/kernel/protocol";
import { buildHtml, filterDoc, HV_CSP, isExpired, openDocument, PBKDF2_ITERATIONS, sealDocument, viewerFeatures, type HvDoc } from "../src/htmlviewer/payload";

const mesh = (): BodyMesh => ({
  name: "box",
  bbox: [[0, 0, 0], [1, 1, 1]],
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2]),
  faceRanges: new Int32Array(0),
  faces: [],
  edgePositions: new Float32Array([0, 0, 0, 1, 0, 0]),
  edgeRanges: new Int32Array([0, 2]),
  edges: [],
});

const doc = (): HvDoc => ({
  v: 1,
  title: "テスト <部品>",
  author: "a",
  notes: "",
  created: "2026-12-18T00:00:00Z",
  kind: "part",
  allowMeasure: true,
  items: [{ id: "b0", name: "box", bodies: [0] }],
  bodies: [{ name: "box", mesh: 0, color: "#888888" }],
  home: { target: [0, 0, 0], quat: [0, 0, 0, 1], height: 10 },
  views: [],
  pmi: { lines: [{ color: "#1565c0", pts: [0, 0, 0, 1, 1, 1] }], labels: [{ p: [0, 0, 0], text: "10" }] },
  measureNotes: { lines: [], labels: [{ p: [1, 0, 0], text: "距離 1 mm" }] },
  markup: [],
  drawings: [{ name: "シート1", svg: "<svg/>" }],
});

describe("html viewer payload", () => {
  it("packs and unpacks without a password", async () => {
    const bin = encodeMeshes([mesh()]);
    const { meta, data } = await sealDocument(doc(), bin);
    expect(meta.enc).toBeUndefined();
    const r = await openDocument(meta, data);
    expect(r.doc.title).toBe("テスト <部品>");
    const m = decodeMeshes(r.bin);
    expect(Array.from(m[0].positions)).toEqual(Array.from(mesh().positions));
    expect(Array.from(m[0].edgeRanges)).toEqual([0, 2]);
  });

  it("encrypts the whole payload; the right password opens it, a wrong one fails", async () => {
    const bin = encodeMeshes([mesh()]);
    const { meta, data } = await sealDocument(doc(), bin, "秘密 pass");
    expect(meta.enc?.iter).toBeGreaterThanOrEqual(200_000);
    expect(meta.enc?.iter).toBe(PBKDF2_ITERATIONS);
    expect(atob(meta.enc!.salt).length).toBe(16);
    expect(atob(meta.enc!.iv).length).toBe(12);
    // nothing of the document is readable in the clear part
    // (the random base64 salt / iv are left out: they can contain any letters)
    expect(JSON.stringify({ ...meta, enc: undefined })).not.toContain("box");
    await expect(openDocument(meta, data, "wrong")).rejects.toThrow("パスワードが違います");
    await expect(openDocument(meta, data, "")).rejects.toThrow();
    const r = await openDocument(meta, data, "秘密 pass");
    expect(r.doc.items[0].name).toBe("box");
    // random salt / iv: two exports differ
    const again = await sealDocument(doc(), bin, "秘密 pass");
    expect(again.meta.enc!.salt).not.toBe(meta.enc!.salt);
    expect(again.data).not.toBe(data);
  }, 30000);

  it("expiry is inclusive of the given day (viewer clock)", () => {
    expect(isExpired(undefined)).toBe(false);
    expect(isExpired("")).toBe(false);
    expect(isExpired("2026-12-18", new Date(2026, 11, 18, 23, 59))).toBe(false);
    expect(isExpired("2026-12-18", new Date(2026, 11, 19, 0, 0))).toBe(true);
    expect(isExpired("2020-01-01", new Date(2026, 0, 1))).toBe(true);
    expect(isExpired("garbage", new Date())).toBe(false);
  });

  it("filters by the export options; no measurement → no measure tool", () => {
    const all = { drawings: true, pmi: true, markup: true, measureNotes: true, allowMeasure: true };
    const f = viewerFeatures(filterDoc(doc(), all));
    expect(f).toMatchObject({ measure: true, pmi: true, notes: true, drawings: true, markup: false });
    const none = filterDoc(doc(), { drawings: false, pmi: false, markup: false, measureNotes: false, allowMeasure: false });
    expect(none.pmi).toBeUndefined();
    expect(none.drawings).toBeUndefined();
    expect(none.measureNotes).toBeUndefined();
    expect(viewerFeatures(none)).toMatchObject({ measure: false, pmi: false, notes: false, drawings: false });
  });

  it("builds an offline HTML shell with a CSP that forbids network access", () => {
    const html = buildHtml("UlVOVElNRQ==", { v: 1, title: "a</script><b>" }, "REFUQQ==");
    expect(html).toContain(`content="${HV_CSP}"`);
    expect(HV_CSP).toContain("connect-src 'none'");
    expect(HV_CSP).toContain("default-src 'none'");
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toContain("a</script><b>");
    expect(html.match(/<\/script>/g)!.length).toBe(4);
  });
});
