// Messages exchanged between the UI thread and the geometry worker.
// Features arrive fully resolved: expressions are numbers, sketches are loops.

import type { BoolOp, EdgeRef, FaceRef, PlaneDef, Vec2, Vec3 } from "../core/types";
import type { LoopSeg } from "../sketch/profiles";
import type { SurfaceRFeature } from "./surface";
import type { BrokenRef } from "../core/naming";

/** Sketch placed on a model face: the kernel re-resolves the face and moves the plane with it. */
export interface PlaneFaceRef {
  sketch: string;
  face: FaceRef;
}

export interface RRegion {
  outer: LoopSeg[];
  holes: LoopSeg[][];
}

export type DirectEditMode = "deleteFace" | "deleteHole" | "deleteFillet" | "offsetFace" | "moveFace";

export type RFeature =
  | {
      id: string;
      type: "extrude";
      plane: PlaneDef;
      regions: RRegion[];
      op: BoolOp;
      /** Start / end offsets along the plane normal. */
      from: number;
      to: number;
      through: boolean;
      flip: boolean;
    }
  | {
      id: string;
      type: "revolve";
      plane: PlaneDef;
      regions: RRegion[];
      axisOrigin: Vec2;
      axisDir: Vec2;
      angle: number;
      op: BoolOp;
    }
  | { id: string; type: "loft"; sections: { plane: PlaneDef; outer: LoopSeg[] }[]; ruled: boolean; op: BoolOp }
  | { id: string; type: "sweep"; plane: PlaneDef; regions: RRegion[]; path: PathSeg[]; op: BoolOp }
  | { id: string; type: "pushpull"; face: FaceRef; distance: number }
  | { id: string; type: "fillet"; edges: EdgeRef[]; radius: number }
  | { id: string; type: "chamfer"; edges: EdgeRef[]; distance: number }
  | { id: string; type: "shell"; faces: FaceRef[]; thickness: number; outside?: boolean }
  | {
      id: string;
      type: "hole";
      plane: PlaneDef;
      points: Vec2[];
      holeType: "simple" | "counterbore" | "countersink";
      diameter: number;
      depth: number;
      through: boolean;
      cbDiameter: number;
      cbDepth: number;
      csDiameter: number;
      csAngle: number;
      flip: boolean;
      /** Tapped hole: cosmetic thread on the drilled wall. */
      thread?: ThreadSpec;
    }
  | {
      id: string;
      type: "flange";
      /** Per edge: frame of the bend cross-section and the extrusion along the edge. */
      specs: { origin: Vec3; out: Vec3; up: Vec3; along: Vec3; width: number }[];
      thickness: number;
      radius: number;
      angle: number;
      leg: number;
    }
  | { id: string; type: "draft"; faces: FaceRef[]; neutral: FaceRef; angle: number; flip: boolean }
  | { id: string; type: "split"; plane?: PlaneDef; face?: FaceRef; keep: "positive" | "negative" | "both" }
  | {
      id: string;
      type: "frame";
      members: { a: Vec3; b: Vec3; up: Vec3 }[];
      outer: SecLoop;
      holes: SecLoop[];
      miter: boolean;
      rotate: number;
      butt?: boolean;
      cap?: number;
      gusset?: number;
    }
  | {
      id: string;
      type: "coil";
      plane: PlaneDef;
      regions: RRegion[];
      axisOrigin: Vec2;
      axisDir: Vec2;
      pitch: number;
      turns: number;
      leftHand: boolean;
      op: BoolOp;
    }
  | { id: string; type: "emboss"; plane: PlaneDef; text: string; pos: Vec2; size: number; depth: number; angle: number; op: "join" | "cut" }
  | { id: string; type: "weld"; edges: EdgeRef[]; size: number }
  | { id: string; type: "directEdit"; mode: DirectEditMode; faces: FaceRef[]; distance: number; translate: Vec3; angle: number; axis: Vec3 }
  | { id: string; type: "plastic"; kind: "boss" | "snap" | "lip" | "groove"; plane?: PlaneDef; pos: Vec2; faces: FaceRef[]; a: number; b: number; c: number; d: number; e: number; angle: number }
  | { id: string; type: "rib"; plane: PlaneDef; segs: [Vec2, Vec2][]; thickness: number; flip: boolean }
  | { id: string; type: "thicken"; faces: FaceRef[]; distance: number; flip: boolean; op: BoolOp }
  | { id: string; type: "thread"; face: FaceRef; thread: ThreadSpec; offset: number; flip: boolean }
  | {
      id: string;
      type: "pattern";
      sources: string[];
      transforms: Transform[];
    }
  | { id: string; type: "primitive"; shape: "box" | "cylinder" | "sphere" | "torus"; plane: PlaneDef; center: Vec2; a: number; b: number; c: number; op: BoolOp }
  | { id: string; type: "import"; format: "step" | "stl" | "iges"; data: string; /** Repair the geometry (default on). */ heal?: boolean }
  | { id: string; type: "move"; transform: Transform; surfaces?: string[]; solids?: boolean }
  | SurfaceRFeature;

export type SecLoop = { pts: Vec2[] } | { r: number };

export type PathSeg = { t: "line"; a: Vec3; b: Vec3 } | { t: "arc"; a: Vec3; m: Vec3; b: Vec3 };

/** Cosmetic thread definition (size from the standard table, or auto from the face). */
export interface ThreadSpec {
  /** Designation ("M6", "M10×1.25"); empty = choose from the cylinder diameter. */
  name: string;
  d: number;
  pitch: number;
  /** Thread length; ignored when full. */
  length: number;
  full: boolean;
}

/** A resolved cosmetic thread (3D display, drawings, hole notes). */
export interface ThreadInfo {
  feature: string;
  /** Start of the thread on the axis, and the direction it runs into the material. */
  origin: Vec3;
  dir: Vec3;
  major: number;
  minor: number;
  pitch: number;
  length: number;
  internal: boolean;
  /** Runs through the whole part (hole notes omit the depth). */
  through?: boolean;
  name: string;
}

/** Rigid transform: optional mirror, rotation (deg about axis through origin) then translation. */
export interface Transform {
  mirror?: { origin: Vec3; normal: Vec3 };
  rotate?: { angle: number; origin: Vec3; axis: Vec3 };
  translate?: Vec3;
}

export interface AxisInfo {
  origin: Vec3;
  dir: Vec3;
  radius: number;
}

export interface FaceInfo {
  center: Vec3;
  normal: Vec3;
  type: string;
  /** Cylindrical faces: their axis. */
  axis?: AxisInfo;
  /** For planar faces: a frame to sketch on. */
  plane?: PlaneDef;
}

export interface EdgeInfo {
  mid: Vec3;
  a: Vec3;
  b: Vec3;
  type: string;
  length: number;
  /** Circular edges: centre, plane normal and radius. */
  axis?: AxisInfo;
}

export interface BodyMesh {
  name: string;
  bbox: [Vec3, Vec3];
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  /** Pairs (start, count) into `indices` for each face. */
  faceRanges: Int32Array;
  faces: FaceInfo[];
  edgePositions: Float32Array;
  /** Pairs (start, count) of vertices into `edgePositions` for each edge. */
  edgeRanges: Int32Array;
  edges: EdgeInfo[];
  /** Surface body (open shell): id of the feature that made it. */
  surface?: string;
  /** Colour read from the file (STEP / IGES). */
  color?: string;
  /** STEP assembly path of the instance the body came from (root … instance). */
  path?: string[];
  /** Persistent topology names, index-aligned with `faces` / `edges` (core/naming.ts). */
  faceNames?: string[];
  edgeNames?: string[];
  /** Tessellation it was made with (level, chordal / angular deflection, cache version). */
  tess?: { quality: "coarse" | "normal" | "fine"; tolerance: number; linear: number; angular: number; version: string };
}

export interface RebuildResult {
  /** True when the meshes are a coarse first display: ask for `remesh("normal")` in the background. */
  refine?: boolean;
  bodies: BodyMesh[];
  /** Surface bodies (displayed after the solids, double sided). */
  surfaces?: BodyMesh[];
  /** Bodies just before the feature named in `captureBefore` (for picking while editing it). */
  before?: BodyMesh[];
  errors: Record<string, string>;
  /** Messages for the user per feature (e.g. what an import repaired). */
  notices?: Record<string, string>;
  /** References re-resolved during the rebuild (keeps them tracking edits). */
  updatedRefs: Record<string, { edges?: EdgeRef[]; faces?: FaceRef[]; plane?: PlaneDef }>;
  /** References that could not be resolved, per feature, with candidates to repair from. */
  brokenRefs?: Record<string, BrokenRef[]>;
  timeMs: number;
  threads: ThreadInfo[];
  /** Incremental rebuild: features reused from the cache / evaluated (engine #3). */
  stats?: { features: number; reused: number; recomputed: number; first: number; cache: { entries: number; pinned: number; evicted: number; freed: number; liveShapes: number } };
}

export interface MassProps {
  volume: number;
  area: number;
  centerOfMass: Vec3;
  bbox: [Vec3, Vec3];
  bodies: number;
}

export type PickRef = { body: number; kind: "face" | "edge" | "vertex"; index: number; point?: Vec3 };

export interface MeasureResult {
  distance?: number;
  length?: number;
  area?: number;
  angle?: number;
  radius?: number;
}

/** 2D drawing geometry in view coordinates (mm at 1:1, y up). `tag` = source body/placement. */
export type Seg2 =
  | { t: "line"; a: [number, number]; b: [number, number]; tag: number }
  | { t: "circle"; c: [number, number]; r: number; tag: number }
  | { t: "arc"; c: [number, number]; r: number; a0: number; a1: number; tag: number }
  | { t: "poly"; pts: [number, number][]; tag: number };

export interface ViewSpec {
  dir: Vec3;
  xAxis: Vec3;
  /** Section: keep the material behind the plane (opposite `normal`), hatch the cut faces. */
  section?: {
    origin: Vec3;
    normal: Vec3;
    /** Stepped (offset) section: cutting-line direction and plane offsets from `at` (mm along it) onwards. */
    along?: Vec3;
    steps?: { at: number; offset: number }[];
  };
  hidden?: boolean;
  /** Breakout (部分断面): polygon in the view plane (3D points), removed to `depth` from the front of the model. */
  breakout?: { pts: Vec3[]; depth: number };
}

export interface ViewGeometry {
  visible: Seg2[];
  hidden: Seg2[];
  /** Cut faces of a section view: rings (outer + holes) per face. */
  hatch: [number, number][][][];
  /** Thin lines: thread roots / crests (JIS B 0002 simplified representation). */
  thin: Seg2[];
  /** Thread end views: centre, radius of the drilled / minor circle and callout. */
  threads: { c: [number, number]; r: number; name: string; depth: number | null; internal: boolean }[];
  bounds: [number, number, number, number];
}

export interface ProjectionView {
  name: string;
  visible: string[];
  hidden: string[];
  /** 2D bounding box in projection coordinates [minx, miny, maxx, maxy]. */
  bounds: [number, number, number, number];
}

/** A placed instance of a part (column-major 4x4 rigid transform). */
export interface Placement {
  key: string;
  matrix: number[];
  name: string;
  /** Part (product) name and colour for structured STEP export. */
  part?: string;
  color?: string;
}

export interface Interference {
  a: number;
  b: number;
  volume: number;
}

/** `key` selects a geometry engine: "main" for the edited part, otherwise an assembly part id. */
export type WorkerRequest =
  | { kind: "init" }
  | { kind: "rebuild"; features: RFeature[]; captureBefore?: string; key?: string; quality?: "coarse" | "normal" | "fine"; progressive?: boolean }
  /** Display meshes of the current model at another tessellation level (progressive / view-dependent refinement). */
  | { kind: "remesh"; quality: "coarse" | "normal" | "fine"; key?: string }
  | { kind: "export"; format: "step" | "stl" | "brep" | "iges"; name: string; key?: string; color?: string }
  | { kind: "stepAssembly"; text: string }
  | { kind: "massProps"; key?: string }
  | { kind: "measure"; a: PickRef; b?: PickRef; key?: string }
  /** Exact measurements of stage 2 (src/measure/kernel.ts). */
  | { kind: "measureX"; op: import("../measure/types").MeasureOp; key?: string }
  | { kind: "projection"; views: { name: string; dir: Vec3; xAxis: Vec3 }[]; key?: string; placements?: Placement[] }
  | { kind: "exportAssembly"; format: "step" | "stl" | "iges"; placements: Placement[]; withRoutes?: boolean; name?: string; /** Sub-assembly tree (leaves = placement index), STEP only. */ tree?: import("../assembly/nested/nested").ExportNode[] }
  | { kind: "interference"; placements: Placement[] }
  | { kind: "dropEngine"; key: string }
  | { kind: "drawViews"; key?: string; placements?: Placement[]; views: ViewSpec[] }
  | { kind: "routeBuild"; routes: import("./route").RouteSolidSpec[] }
  | { kind: "routeInterference"; placements: Placement[] }
  /** Pairwise interference with touch detection and overlap meshes (assembly viewer). */
  | { kind: "interferenceEx"; placements: Placement[]; opts: import("./interferenceK").InterferenceExOptions }
  /** Exact hidden-line removal per view (drawing engine input). */
  | { kind: "hlr"; views: import("./hlr").HlrView[]; key?: string; placements?: Placement[] }
  /** State of the extended kernel; `load` loads it now. */
  | { kind: "extKernel"; load?: boolean }
  /** Exact planar sections of the model (or placed components) with each plane (断面の DXF 出力). */
  | { kind: "section"; planes: import("../core/types").PlaneDef[]; key?: string; placements?: Placement[]; deflection?: number };

/** Extended OpenCascade kernel state (IGES / XCAF / ShapeFix, src/kernel/ext.ts). */
export interface ExtKernelInfo {
  available: boolean;
  loaded: boolean;
  error?: string;
}

export type WorkerResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };
