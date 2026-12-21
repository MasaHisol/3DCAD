// A small, self-contained drawing (plate 100×60×10 with two φ10 holes) with
// hand-made view geometry, so the checker and the 検図ドリル work without
// the modelling kernel. `plateDrawing()` is a correct drawing; `seed()`
// injects one mistake per category.

import type { ViewGeometry } from "../../kernel/protocol";
import type { Anno, DrawingDoc, DView, Sheet } from "../types";
import { ORIENTS } from "../types";
import type { CheckCat } from "./rules";

export interface CheckFixture {
  doc: DrawingDoc;
  sheet: Sheet;
  geom: Map<string, ViewGeometry>;
}

type Seg = ViewGeometry["visible"][number];
const L = (a: [number, number], b: [number, number]): Seg => ({ t: "line", a, b, tag: 0 });
const rect = (x0: number, y0: number, x1: number, y1: number): Seg[] => [L([x0, y0], [x1, y0]), L([x1, y0], [x1, y1]), L([x1, y1], [x0, y1]), L([x0, y1], [x0, y0])];
const geo = (visible: Seg[], hidden: Seg[], bounds: [number, number, number, number]): ViewGeometry => ({ visible, hidden, hatch: [], thin: [], threads: [], bounds });

/** Correct drawing of the plate: every check passes. */
export function plateDrawing(): CheckFixture {
  const front: DView = { id: "vF", kind: "base", ...ORIENTS.front, label: ORIENTS.front.label, scale: 1, x: 60, y: 200, hidden: true, centerMarks: true };
  const top: DView = { id: "vT", kind: "projected", parent: "vF", dir: [0, 1, 0], xAxis: [1, 0, 0], label: "", scale: 1, x: 60, y: 105, hidden: true, centerMarks: true };
  const right: DView = { id: "vR", kind: "projected", parent: "vF", dir: [1, 0, 0], xAxis: [0, 0, -1], label: "", scale: 1, x: 205, y: 200, hidden: true, centerMarks: true };
  const geom = new Map<string, ViewGeometry>([
    ["vF", geo([...rect(0, 0, 100, 60), { t: "circle", c: [20, 30], r: 5, tag: 0 }, { t: "circle", c: [80, 30], r: 5, tag: 0 }], [], [0, 0, 100, 60])],
    ["vT", geo(rect(0, -10, 100, 0), [15, 25, 75, 85].map((x) => L([x, -10], [x, 0])), [0, -10, 100, 0])],
    ["vR", geo(rect(-10, 0, 0, 60), [25, 35].map((y) => L([-10, y], [0, y])), [-10, 0, 0, 60])],
  ]);
  const annos: Anno[] = [
    { id: "dW", type: "dim", view: "vF", kind: "horizontal", refs: [{ kind: "point", p: [0, 60] }, { kind: "point", p: [100, 60] }], pos: [50, 72] },
    { id: "dH", type: "dim", view: "vF", kind: "vertical", refs: [{ kind: "point", p: [100, 0] }, { kind: "point", p: [100, 60] }], pos: [114, 30] },
    { id: "dT", type: "dim", view: "vT", kind: "vertical", refs: [{ kind: "point", p: [100, -10] }, { kind: "point", p: [100, 0] }], pos: [114, -5] },
    { id: "dHole", type: "dim", view: "vF", kind: "hole", refs: [{ kind: "circle", p: [80, 30], r: 5 }], pos: [88, 44] },
    { id: "dX1", type: "dim", view: "vF", kind: "horizontal", refs: [{ kind: "point", p: [0, 0] }, { kind: "circle", p: [20, 30], r: 5 }], pos: [10, -10] },
    { id: "dX2", type: "dim", view: "vF", kind: "horizontal", refs: [{ kind: "point", p: [0, 0] }, { kind: "circle", p: [80, 30], r: 5 }], pos: [40, -18] },
    { id: "cl", type: "centerline", view: "vF", a: [20, 30], b: [80, 30] },
  ];
  const sheet: Sheet = { id: "sh1", name: "シート1", size: "A3", landscape: true, views: [front, top, right], annos };
  const doc: DrawingDoc = {
    sheets: [sheet],
    nextLetter: 0,
    title: { title: "取付板", number: "KZ-001", material: "SS400", designer: "山田", checker: "", approver: "", date: "2026-12-01", company: "", revision: "A", generalTol: "JIS B 0405-m" },
  };
  return { doc, sheet, geom };
}

/** Injects one typical mistake of each given category (mutates the fixture). */
export function seed(fx: CheckFixture, cats: CheckCat[]): CheckFixture {
  const { doc, sheet } = fx;
  const find = (id: string) => sheet.annos.find((a) => a.id === id);
  for (const c of cats) {
    switch (c) {
      case "linetype": {
        const cl = find("cl");
        if (cl?.type === "centerline") cl.lineType = "solid";
        break;
      }
      case "duplicate":
        // the width again, in the top view
        sheet.annos.push({ id: "dW2", type: "dim", view: "vT", kind: "horizontal", refs: [{ kind: "point", p: [0, 0] }, { kind: "point", p: [100, 0] }], pos: [50, 10] });
        break;
      case "missing":
        sheet.annos = sheet.annos.filter((a) => a.id !== "dX2");
        break;
      case "tolerance": {
        const d = find("dHole");
        if (d?.type === "dim") d.kind = "diameter";
        break;
      }
      case "title":
        doc.title.material = "";
        break;
      case "overlap":
        sheet.annos.push({ id: "nOver", type: "note", x: 104, y: 130, text: "黒染め" });
        break;
    }
  }
  return fx;
}
