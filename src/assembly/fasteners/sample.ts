// Sample for the fastener command (tests, e2e): two plates with a 4-hole pattern
// (ISO 273 clearance holes for M8) stacked on each other, and optionally a block
// with tapped M8 holes under a single plate.
import { newDocument } from "../../core/document";
import type { PartDocument } from "../../core/types";
import type { AssemblyDocument } from "../types";

const I = (z = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, z, 1];
export const PLATE_HOLES: [number, number][] = [[-30, -20], [30, -20], [30, 20], [-30, 20]];

/** Plate w × d × t (z from 0 to t) with a hole pattern drilled from the top face. */
export function holedPlate(name: string, t: number, hole: { dia: number; size: string; tapped?: boolean; depth?: number }): PartDocument {
  const doc = newDocument(name);
  const top = { origin: [0, 0, t] as [number, number, number], xDir: [1, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number] };
  doc.params.push({ name: "t", expr: String(t), unit: "mm", kind: "user", comment: "板厚" });
  doc.features.push(
    { id: "bx", type: "box", name: "板", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, center: [0, 0], a: "80", b: "60", c: "t", op: "new" },
    { id: "sk", type: "sketch", name: "穴位置", plane: top, planeLabel: "上面", entities: PLATE_HOLES.map(([x, y], i) => ({ id: `p${i}`, type: "point" as const, x, y })), constraints: [], dimensions: [] },
    {
      id: "ho", type: "hole", name: "穴1", sketch: "sk", points: [], holeType: "simple", diameter: String(hole.dia), depth: String(hole.depth ?? t), through: !hole.depth,
      cbDiameter: "0", cbDepth: "0", csDiameter: "0", csAngle: "90", flip: false, standard: hole.tapped ? "tapped" : "clearance", size: hole.size, ...(hole.tapped ? { threadFull: true } : {}),
    },
  );
  doc.endOfPart = doc.features.length;
  return doc;
}

export function sampleBoltedPlates(tapped = false): AssemblyDocument {
  const a = holedPlate("板A", 10, { dia: 9, size: "M8" });
  const b = tapped ? holedPlate("ブロック", 20, { dia: 6.8, size: "M8", tapped: true, depth: 16 }) : holedPlate("板B", 10, { dia: 9, size: "M8" });
  // the lower part sits at z < 0, the upper plate on top of it
  return {
    format: "3dcad-assembly",
    version: 1,
    name: "ボルト締結サンプル",
    parts: [
      { id: "p-a", name: a.name, kind: "part", doc: a },
      { id: "p-b", name: b.name, kind: "part", doc: b },
    ],
    components: [
      { id: "cb", name: `${b.name}:1`, partId: "p-b", matrix: I(-(tapped ? 20 : 10)), grounded: true },
      { id: "ca", name: `${a.name}:1`, partId: "p-a", matrix: I(0), grounded: false },
    ],
    constraints: [],
    params: [],
    iprops: {},
  };
}
