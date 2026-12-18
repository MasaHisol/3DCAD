// Markup model: creation, status workflow, replies, filters, serialization, CSV / report,
// and face anchors following an upstream edit through the persistent topology names.
import { beforeAll, describe, expect, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { GeometryEngine } from "../src/kernel/geometry";
import type { BodyMesh, RFeature, RRegion } from "../src/kernel/protocol";
import type { PlaneDef, Vec2 } from "../src/core/types";
import { captureRef } from "../src/measure/notes";
import { addReply, canTransition, createMarkup, filterMarkup, loadMarkup, resolveAnchors, serializeMarkup, setStatus } from "../src/markup/model";
import { markupCsv, markupReportHtml } from "../src/markup/report";
import { History } from "../src/core/history";
import type { MarkupItem, MarkupView } from "../src/markup/types";
import { isSidecarName, parseSidecar, sidecarJson, sidecarName } from "../src/markup/sidecar";

const view: MarkupView = { target: [0, 0, 0], quat: [0, 0, 0, 1], height: 100 };
const pin = (items: MarkupItem[], text: string, author = "A") => createMarkup(items, { kind: "pin", anchor: { type: "point", point: [1, 2, 3] }, view, author, text }, "2026-01-01T00:00:00.000Z");

describe("markup model", () => {
  it("numbers items and runs the status workflow with history", () => {
    const items: MarkupItem[] = [];
    items.push(pin(items, "穴位置を確認"));
    items.push(pin(items, "R を追加", "B"));
    expect(items.map((x) => x.no)).toEqual([1, 2]);
    const it = items[0];
    expect(it.status).toBe("open");
    expect(canTransition("open", "verified")).toBe(false);
    expect(() => setStatus(it, "verified", "B")).toThrow();
    setStatus(it, "resolved", "B", "2026-01-02T00:00:00.000Z");
    setStatus(it, "verified", "A", "2026-01-03T00:00:00.000Z");
    setStatus(it, "open", "A");
    expect(it.history.map((h) => `${h.from}>${h.to}:${h.by}`)).toEqual(["open>resolved:B", "resolved>verified:A", "verified>open:A"]);
    addReply(it, "B", "修正しました");
    expect(it.replies[0]).toMatchObject({ author: "B", text: "修正しました" });
    expect(filterMarkup(items, { author: "B" }).map((x) => x.no)).toEqual([2]);
    expect(filterMarkup(items, { status: "open", kind: "pin" })).toHaveLength(2);
  });

  it("serializes and loads (dropping malformed entries)", () => {
    const items: MarkupItem[] = [];
    items.push(pin(items, "a"));
    items.push(createMarkup(items, { kind: "freehand", anchor: { type: "screen" }, view, author: "A", strokes: [{ points: [[0.1, 0.1], [0.2, 0.3]] }] }));
    items.push(createMarkup(items, { kind: "stamp", anchor: { type: "point", point: [0, 0, 0] }, view, author: "A", stamp: "approve" }));
    setStatus(items[0], "resolved", "B");
    const file = JSON.parse(JSON.stringify(serializeMarkup(items)));
    file.items.push({ id: 3, kind: "pin" }, { id: "x", no: 9, kind: "bogus", status: "open" }, null);
    const back = loadMarkup(file);
    expect(back).toEqual(items);
    expect(loadMarkup(undefined)).toEqual([]);
    expect(loadMarkup({ items: "x" })).toEqual([]);
  });

  it("round-trips a sidecar for non-native viewed files", () => {
    const items: MarkupItem[] = [];
    items.push(pin(items, "a"));
    setStatus(items[0], "resolved", "B");
    expect(sidecarName("bracket.step")).toBe("bracket.step.markup.json");
    expect(isSidecarName("Bracket.STEP.MARKUP.JSON")).toBe(true);
    expect(isSidecarName("part.3dcp")).toBe(false);
    const back = parseSidecar(sidecarJson("bracket.step", items));
    expect(back).toEqual({ source: "bracket.step", items });
    expect(parseSidecar('{"format":"3dcad-part"}')).toBeNull();
    expect(parseSidecar("not json")).toBeNull();
  });

  it("writes CSV and the report", () => {
    const items: MarkupItem[] = [];
    items.push(pin(items, 'コメント, "引用"'));
    addReply(items[0], "B", "了解");
    const csv = markupCsv(items);
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("番号,種類,状態,優先度,作成者,作成日時,更新日時,内容,スタンプ,寸法 (mm),参照,返信");
    expect(lines[1]).toContain('"コメント, ""引用"""');
    expect(lines[1]).toContain("B: 了解");
    const html = markupReportHtml("部品", items, { [items[0].id]: "data:image/png;base64,AA" });
    expect(html).toContain("指摘レポート — 部品");
    expect(html).toContain("未対応");
    expect(html).toContain('<img src="data:image/png;base64,AA"/>');
  });

  it("markup steps are non-dirty history entries (viewer-mode undo)", () => {
    const h = new History();
    let items: string[] = [];
    h.add("ピン", { domain: "markup", dirty: false, bytes: 1, undo: () => (items = []), redo: () => (items = ["x"]) });
    items = ["x"];
    expect(h.peekUndo()!.dirty).toBe(false);
    expect(h.canUndo(true)).toBe(true);
    h.undo(true);
    expect(items).toEqual([]);
  });
});

// ---------------------------------------------------------------- anchors ---

const XY: PlaneDef = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
const rect = (x: number, y: number, w: number, h: number): RRegion => {
  const p: Vec2[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  return { outer: p.map((a, i) => ({ t: "line" as const, a, b: p[(i + 1) % 4], src: `L${i + 1}` })), holes: [] };
};
const plate = (w: number, t: number): RFeature => ({ id: "p", type: "extrude", plane: XY, regions: [rect(0, 0, w, 40)], op: "new", from: 0, to: t, through: false, flip: false });
const hole = (x: number, d: number): RFeature => ({ id: "h1", type: "hole", plane: { ...XY, origin: [0, 0, 10] }, points: [[x, 20]], holeType: "simple", diameter: d, depth: 0, through: true, cbDiameter: 0, cbDepth: 0, csDiameter: 0, csAngle: 90, flip: false });
const faceWith = (b: BodyMesh, pred: (f: BodyMesh["faces"][number]) => boolean) => b.faces.findIndex(pred);

beforeAll(async () => {
  const OC = await (opencascade as unknown as () => Promise<unknown>)();
  setOC(OC as never);
}, 60000);

describe("markup anchors", () => {
  it("a pin on a face follows an upstream edit; lost anchors are flagged", async () => {
    const e = new GeometryEngine();
    const r1 = await e.rebuild([plate(60, 10), hole(30, 10)]);
    const right = faceWith(r1.bodies[0], (f) => f.normal[0] > 0.99);
    const ref = captureRef(r1.bodies, { body: 0, kind: "face", index: right })!;
    const base = ref.kind === "face" ? ref.ref.center : [0, 0, 0];
    const items: MarkupItem[] = [];
    items.push(createMarkup(items, { kind: "pin", anchor: { type: "ref", ref, offset: [0, 5, 0], point: [base[0], base[1] + 5, base[2]] }, view, author: "A", text: "端面" }));
    const wall = faceWith(r1.bodies[0], (f) => f.type === "CYLINDRE");
    items.push(createMarkup(items, { kind: "pin", anchor: { type: "ref", ref: captureRef(r1.bodies, { body: 0, kind: "face", index: wall })!, offset: [0, 0, 0], point: [30, 20, 5] }, view, author: "A", text: "穴" }));
    const saved = loadMarkup(JSON.parse(JSON.stringify(serializeMarkup(items))));
    // plate 60 -> 80 wide: the right face pin moves with the face
    const r2 = await e.rebuild([plate(80, 10), hole(30, 10)]);
    expect(resolveAnchors(saved, r2.bodies)).toBe(true);
    const a = saved[0].anchor;
    expect(a.type === "ref" && a.point[0]).toBeCloseTo(80, 6);
    expect(a.type === "ref" && a.point[1]).toBeCloseTo(25, 6);
    expect(saved.every((x) => !x.broken)).toBe(true);
    // the hole is removed: its pin is flagged broken, the other stays attached
    const r3 = await e.rebuild([plate(80, 10)]);
    resolveAnchors(saved, r3.bodies);
    expect(saved[0].broken).toBeUndefined();
    expect(saved[1].broken).toBe(true);
  }, 60000);
});
