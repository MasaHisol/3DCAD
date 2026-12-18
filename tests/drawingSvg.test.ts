import { describe, expect, it } from "vitest";
import { renderSheet } from "../src/drawing/render";
import type { DrawingDoc, Sheet } from "../src/drawing/types";

describe("drawing SVG", () => {
  it("never writes an attribute twice on one element (valid XML)", () => {
    const sheet: Sheet = { id: "s1", name: "1", size: "A3", landscape: true, views: [], annos: [] };
    const doc: DrawingDoc = {
      sheets: [sheet],
      nextLetter: 0,
      title: { title: "T", number: "N", material: "M", designer: "", checker: "", approver: "", date: "", company: "", revision: "", generalTol: "" },
    };
    const svg = renderSheet({ doc, sheet, geom: new Map(), bom: [], itemOfTag: () => undefined, sheetIndex: 0 }, { forExport: true });
    for (const tag of svg.match(/<[a-z][^>]*>/g) ?? []) {
      const names = [...tag.matchAll(/\s([a-zA-Z:-]+)="/g)].map((m) => m[1]);
      expect(new Set(names).size, tag).toBe(names.length);
    }
  });
});
