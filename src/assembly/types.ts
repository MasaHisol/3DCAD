import type { EdgeRef, FaceRef, Parameter, PartDocument, Vec3 } from "../core/types";

/** A part definition embedded in an assembly (native part or imported STEP). */
export interface AsmPart {
  id: string;
  name: string;
  kind: "part" | "step";
  doc?: PartDocument;
  /** STEP text for imported parts. */
  step?: string;
  /** Colour read from the STEP file. */
  color?: string;
  fileName?: string;
  /** Part designed in the assembly context: its sketch follows geometry of another component. */
  context?: import("./nested/inContext").InContextLink;
}

export interface AsmComponent {
  id: string;
  name: string;
  partId: string;
  /** Column-major rigid 4x4 transform (part -> assembly). */
  matrix: number[];
  grounded: boolean;
  visible?: boolean;
  /** Sub-assemblies the component sits in (STEP product structure, top first); absent = top level. */
  path?: string[];
  /** Instance of a component pattern (placed from the pattern's source). */
  patternOf?: { pattern: string; index: number };
}

export type AsmGeom = "plane" | "axis";

/** Geometry picked on a component, stored in part-local coordinates. */
export interface GeoRef {
  comp: string;
  geom: AsmGeom;
  point: Vec3;
  dir: Vec3;
  /** Topology reference used to re-resolve the geometry after part edits. */
  face?: FaceRef;
  edge?: EdgeRef;
  label: string;
}

export type AsmConstraintType = "mate" | "flush" | "insert" | "axis" | "angle" | "rigid" | "ball";

export interface AsmConstraint {
  id: string;
  name: string;
  type: AsmConstraintType;
  a: GeoRef;
  b: GeoRef;
  /** Offset (mm) or angle (deg) expression. */
  offset: string;
  /** Insert: aligned instead of opposed. Axis: opposed direction. */
  flip?: boolean;
  suppressed?: boolean;
  /** Rigid joint: relative transform inv(Ma)·Mb captured when created (column-major). */
  rel?: number[];
}

export interface AssemblyDocument {
  format: "3dcad-assembly";
  version: 1;
  name: string;
  parts: AsmPart[];
  components: AsmComponent[];
  constraints: AsmConstraint[];
  /** Component patterns. */
  patterns?: import("./pattern").AsmPattern[];
  params: Parameter[];
  iprops: Record<string, string>;
  drawing?: import("../drawing/types").DrawingDoc;
  /** Wire / cable, hose and pipe routes (配線・配管); absent in older files. */
  routes?: import("../routing/types").AsmRoute[];
  /** Measurements saved as annotations (stage 2, src/measure). */
  measureNotes?: import("../measure/types").MeasureNote[];
  /** Review markup (src/markup), serialized by serializeMarkup(). */
  markup?: import("../markup/types").MarkupFile;
  /** Saved display states (表示状態 / ビュー); absent in older files. */
  views?: import("./views").SavedView[];
  /** Assembly steps (組立手順アニメーション). */
  steps?: import("./steps/model").AsmStep[];
  /** Sub-assembly levels (nested assemblies, src/assembly/nested); absent in flat / older files. */
  subassemblies?: import("./nested/nested").AsmSub[];
  /** Interference pairs to ignore (press fits…), as pairKey(a, b). */
  interferenceIgnore?: string[];
}

export function newAssembly(name = "アセンブリ1"): AssemblyDocument {
  return {
    format: "3dcad-assembly",
    version: 1,
    name,
    parts: [],
    components: [],
    constraints: [],
    params: [],
    iprops: { パーツ番号: name, 説明: "", 設計者: "", 作成日: new Date().toISOString().slice(0, 10) },
  };
}

export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
