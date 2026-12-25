// Document model. Everything here is plain JSON so documents can be saved,
// diffed and restored by undo/redo snapshots.

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

/** A coordinate frame for sketches and work planes. */
export interface PlaneDef {
  origin: Vec3;
  xDir: Vec3;
  normal: Vec3;
}

export type ParamUnit = "mm" | "deg" | "ul";

export interface Parameter {
  name: string;
  expr: string;
  unit: ParamUnit;
  comment?: string;
  /** "model" parameters are created by dimensions/features, "user" ones by hand. */
  kind: "model" | "user";
  /** Feature that owns a model parameter (deleted together with it). */
  owner?: string;
  /** Last evaluated value (cache, recomputed on every regen). */
  value?: number;
  error?: string;
}

// ---------------------------------------------------------------- sketch ---

export interface SkPoint {
  id: string;
  type: "point";
  x: number;
  y: number;
  /** Projected origin / reference geometry that cannot move. */
  fixed?: boolean;
  ref?: boolean;
  construction?: boolean;
}
export interface SkLine {
  id: string;
  type: "line";
  p1: string;
  p2: string;
  construction?: boolean;
  ref?: boolean;
}
export interface SkCircle {
  id: string;
  type: "circle";
  c: string;
  r: number;
  construction?: boolean;
  ref?: boolean;
}
/** Arc running counter-clockwise from p1 to p2 around centre c. */
export interface SkArc {
  id: string;
  type: "arc";
  c: string;
  p1: string;
  p2: string;
  construction?: boolean;
  ref?: boolean;
}
/** Interpolating spline through its points (uniform Catmull-Rom = chain of cubic Béziers). */
export interface SkSpline {
  id: string;
  type: "spline";
  /** Through points (point entity ids), at least 2. */
  pts: string[];
  construction?: boolean;
  ref?: boolean;
}
export type SkEntity = SkPoint | SkLine | SkCircle | SkArc | SkSpline;

export type ConstraintType =
  | "coincident"
  | "pointOnCurve"
  | "horizontal"
  | "vertical"
  | "parallel"
  | "perpendicular"
  | "collinear"
  | "equal"
  | "tangent"
  | "concentric"
  | "midpoint"
  | "fix"
  | "symmetric";

export interface SkConstraint {
  id: string;
  type: ConstraintType;
  refs: string[];
}

export type DimensionType = "distance" | "hdistance" | "vdistance" | "length" | "radius" | "diameter" | "angle";

export interface SkDimension {
  id: string;
  type: DimensionType;
  refs: string[];
  /** Parameter that drives this dimension. */
  param: string;
  /** Label position in sketch coordinates. */
  pos: Vec2;
  /** Driven (reference) dimensions only display the measured value. */
  driven?: boolean;
}

// -------------------------------------------------------------- features ---

export type BoolOp = "new" | "join" | "cut" | "intersect";

/** Persistent reference to model topology, resolved geometrically at regen. */
export interface EdgeRef {
  mid: Vec3;
  a?: Vec3;
  b?: Vec3;
  /** Mid point normalised to the owning body's bounding box (0..1). */
  n?: Vec3;
  type?: string;
  /** Persistent topology name (see core/naming.ts); absent in documents saved before stage 1.5. */
  name?: string;
}
export interface FaceRef {
  center: Vec3;
  normal: Vec3;
  n?: Vec3;
  type?: string;
  /** Persistent topology name (see core/naming.ts). */
  name?: string;
}

export interface FeatureBase {
  id: string;
  name: string;
  suppressed?: boolean;
}

export interface SketchFeature extends FeatureBase {
  type: "sketch";
  plane: PlaneDef;
  /** Name of the plane / face it was created on, for display. */
  planeLabel: string;
  /** Work plane feature the sketch lives on (plane follows it). */
  planeRef?: string;
  /** Model face the sketch was placed on: the plane follows that face after upstream edits. */
  faceRef?: FaceRef;
  entities: SkEntity[];
  constraints: SkConstraint[];
  dimensions: SkDimension[];
  visible?: boolean;
  /** Sketch blocks: groups of entities moved / inserted as one rigid unit. */
  blocks?: SketchBlock[];
  /** DXF underlay: reference lines to trace (not sketch geometry, no profiles). */
  underlay?: SketchUnderlay;
}

export interface SketchBlock {
  id: string;
  name: string;
  /** Entity ids of the block (curves and points). */
  entities: string[];
  /** Block definition this instance was inserted from. */
  source?: string;
}

export interface SketchUnderlay {
  name: string;
  /** Line segments [x1, y1, x2, y2] in sketch coordinates. */
  segs: [number, number, number, number][];
  visible?: boolean;
}

export interface ExtrudeFeature extends FeatureBase {
  type: "extrude";
  sketch: string;
  /** Selected profile regions (indices into the sketch's region list). */
  profiles: number[];
  /** Interior sample point of each selected region: keeps the selection stable when the sketch changes. */
  profilePts?: Vec2[];
  op: BoolOp;
  extent: "distance" | "symmetric" | "through";
  distance: string;
  flip: boolean;
}

export interface RevolveFeature extends FeatureBase {
  type: "revolve";
  sketch: string;
  profiles: number[];
  profilePts?: Vec2[];
  /** Sketch line id used as axis, or "X"/"Y" sketch axis. */
  axis: string;
  op: BoolOp;
  extent: "angle" | "full";
  angle: string;
  flip: boolean;
}

export interface LoftFeature extends FeatureBase {
  type: "loft";
  /** Section sketches in order (outer loop of their first region). */
  sketches: string[];
  op: BoolOp;
  ruled: boolean;
}

export interface SweepFeature extends FeatureBase {
  type: "sweep";
  sketch: string;
  profiles: number[];
  profilePts?: Vec2[];
  /** Sketch holding the path (open or closed chain of lines / arcs), or "3d" for points3d. */
  path: string;
  /** 3D path (3D スケッチ): one "x, y, z" point per line (numbers or expressions). */
  points3d?: string;
  /** Bend radius at the 3D path corners (0 = sharp). */
  bend?: string;
  op: BoolOp;
}

/** Direct edit: offset a planar face along its normal (Press/Pull). */
export interface PushPullFeature extends FeatureBase {
  type: "pushpull";
  face: FaceRef | null;
  distance: string;
}

export interface FilletFeature extends FeatureBase {
  type: "fillet";
  edges: EdgeRef[];
  radius: string;
}

export interface ChamferFeature extends FeatureBase {
  type: "chamfer";
  edges: EdgeRef[];
  distance: string;
}

export interface ShellFeature extends FeatureBase {
  type: "shell";
  faces: FaceRef[];
  thickness: string;
  /** Grow the wall outward instead of hollowing inward. */
  outside?: boolean;
}

export interface HoleFeature extends FeatureBase {
  type: "hole";
  sketch: string;
  /** Sketch point ids that locate the holes (empty = all non-construction points). */
  points: string[];
  holeType: "simple" | "counterbore" | "countersink";
  diameter: string;
  depth: string;
  through: boolean;
  cbDiameter: string;
  cbDepth: string;
  csDiameter: string;
  csAngle: string;
  flip: boolean;
  /** Standard hole: free diameter, bolt clearance (ISO 273) or tapped (threaded). */
  standard?: "custom" | "clearance" | "tapped";
  /** Thread / fastener designation ("M6", "M10×1.25", "1/4-20 UNC"). */
  size?: string;
  fit?: "close" | "normal" | "loose";
  threadLength?: string;
  threadFull?: boolean;
}

/** Sheet metal base face: a closed profile thickened by the sheet thickness. */
export interface SheetFaceFeature extends FeatureBase {
  type: "sheetFace";
  sketch: string;
  profiles: number[];
  profilePts?: Vec2[];
  op: BoolOp;
  /** Thicken to the other side of the sketch plane. */
  flip: boolean;
}

/** Bent flange(s) on straight outer edges of a sheet metal face. */
export interface FlangeFeature extends FeatureBase {
  type: "flange";
  /** The sheet metal face feature the flange is attached to. */
  base: string;
  /** Edge references: points on the edges, in the base sketch's coordinates. */
  edges: Vec2[];
  /** Outside height, measured perpendicular to the face. */
  height: string;
  angle: string;
  /** Bend towards the sketch plane side instead of away from it. */
  down: boolean;
}

/** Draft (taper) on faces, measured from a neutral planar face (Inventor 勾配). */
export interface DraftFeature extends FeatureBase {
  type: "draft";
  faces: FaceRef[];
  /** Planar face whose plane stays fixed; its normal is the pull direction. */
  neutral: FaceRef | null;
  angle: string;
  flip: boolean;
}

/** Split bodies with a plane and keep one or both sides (Inventor 分割). */
export interface SplitFeature extends FeatureBase {
  type: "split";
  /** Origin plane ("XY" | "YZ" | "XZ"), work plane feature id, or a planar face. */
  tool: { kind: "origin"; key: "XY" | "YZ" | "XZ" } | { kind: "workplane"; id: string } | { kind: "face"; face: FaceRef };
  keep: "positive" | "negative" | "both";
}

/** Rib (web) from open sketch lines, filled up to the existing material (Inventor リブ). */
export interface RibFeature extends FeatureBase {
  type: "rib";
  sketch: string;
  /** Line entity ids (empty = all non-construction lines). */
  lines: string[];
  thickness: string;
  /** Fill to the other side of the lines. */
  flip: boolean;
}

/** Coil (Inventor コイル): profile swept along a helix around a sketch axis. */
export interface CoilFeature extends FeatureBase {
  type: "coil";
  sketch: string;
  profiles: number[];
  /** Sketch line id or "X" / "Y". */
  axis: string;
  pitch: string;
  turns: string;
  leftHand: boolean;
  op: BoolOp;
}

/** Text emboss / engrave (Inventor エンボス + テキスト) on a sketch plane. */
export interface EmbossFeature extends FeatureBase {
  type: "emboss";
  /** Sketch giving the plane (place it on the face to mark). */
  sketch: string;
  text: string;
  x: string;
  y: string;
  size: string;
  depth: string;
  angle: string;
  op: "join" | "cut";
}

/** Frame generator (Inventor フレーム ジェネレータ): steel sections along sketch lines. */
export interface FrameFeature extends FeatureBase {
  type: "frame";
  /** Sketches whose (non-construction) lines become members. */
  sketches: string[];
  section: import("../library/steel").SectionKind;
  /** Size name from the steel table (e.g. "□50×50×2.3"). */
  size: string;
  /** Miter the ends where two members meet. */
  miter: boolean;
  /** Butt joints when not mitered (one member runs through, the other stops at its face). */
  butt?: boolean;
  /** End cap plate thickness on free ends (expression, "0" = none). */
  endCap?: string;
  /** Gusset leg length at corners (expression, "0" = none). */
  gusset?: string;
  /** Rotate the section about the member axis (deg). */
  rotate: string;
}

/** Direct edit of faces (段階 6 ダイレクト編集), recorded so it rebuilds; also on imported bodies. */
export interface DirectEditFeature extends FeatureBase {
  type: "directEdit";
  mode: "deleteFace" | "deleteHole" | "deleteFillet" | "offsetFace" | "moveFace";
  faces: FaceRef[];
  /** offsetFace: distance along the outward normal (expression). */
  distance: string;
  /** moveFace: translation (expressions, mm). */
  dx: string;
  dy: string;
  dz: string;
  /** moveFace: rotation (deg) about a world axis through the centre of the faces. */
  angle: string;
  axis: AxisRef;
}

/** Plastic part features (段階 6 樹脂部品): screw boss, snap hook, lip / groove. */
export interface PlasticFeature extends FeatureBase {
  type: "plastic";
  kind: "boss" | "snap" | "lip" | "groove";
  /** boss / snap: sketch giving the plane; the feature sits at (x, y). */
  sketch: string;
  x: string;
  y: string;
  /** lip / groove: planar rim (parting) face. */
  faces: FaceRef[];
  /** boss: outer Ø, hole Ø, height, hole depth / snap: length, thickness, width, hook depth / lip: width, height. */
  a: string;
  b: string;
  c: string;
  d: string;
  /** snap: hook length (lead-in); unused otherwise. */
  e: string;
  /** snap: hook direction in the sketch plane (deg). */
  angle: string;
}

/** Fillet weld bead along edges (Inventor 溶接ビード, 隅肉). */
export interface WeldFeature extends FeatureBase {
  type: "weld";
  edges: EdgeRef[];
  /** Leg length (脚長). */
  size: string;
}

/** Thicken planar faces into a plate (Inventor 厚み付け / オフセット). */
export interface ThickenFeature extends FeatureBase {
  type: "thicken";
  faces: FaceRef[];
  /** Surface feature to thicken into a solid (surface modelling); `faces` is then unused. */
  surface?: string;
  distance: string;
  flip: boolean;
  op: BoolOp;
}

/** Cosmetic thread on a cylindrical face (Inventor "Thread"). */
export interface ThreadFeature extends FeatureBase {
  type: "thread";
  face: FaceRef | null;
  /** Designation; empty = automatic from the cylinder diameter. */
  size: string;
  length: string;
  full: boolean;
  offset: string;
  flip: boolean;
}

export type AxisRef = "X" | "Y" | "Z";

export interface PatternFeature extends FeatureBase {
  type: "rectPattern" | "circPattern";
  features: string[];
  axis: AxisRef;
  count: string;
  /** Spacing (rect) or total angle (circular). */
  spacing: string;
  axis2?: AxisRef | "";
  count2: string;
  spacing2: string;
  flip: boolean;
}

export interface MirrorFeature extends FeatureBase {
  type: "mirror";
  features: string[];
  plane: "XY" | "YZ" | "XZ";
  offset: string;
}

export interface PrimitiveFeature extends FeatureBase {
  type: "box" | "cylinder" | "sphere" | "torus";
  plane: PlaneDef;
  center: Vec2;
  a: string;
  b: string;
  c: string;
  op: BoolOp;
}

export interface WorkPlaneFeature extends FeatureBase {
  type: "workplane";
  base: PlaneDef;
  baseLabel: string;
  offset: string;
  visible?: boolean;
  /** Resolved plane (cache). */
  plane?: PlaneDef;
}

/** Work axis (作業軸): origin axis, or a line / circle axis picked on the model (fixed where picked). */
export interface WorkAxisFeature extends FeatureBase {
  type: "workaxis";
  origin: Vec3;
  dir: Vec3;
  label: string;
  visible?: boolean;
}

/** Work point (作業点): parametric coordinates. */
export interface WorkPointFeature extends FeatureBase {
  type: "workpoint";
  x: string;
  y: string;
  z: string;
  visible?: boolean;
  /** Resolved position (cache). */
  pos?: Vec3;
}

export interface ImportFeature extends FeatureBase {
  type: "import";
  format: "step" | "stl" | "iges";
  fileName: string;
  /** File contents (STEP text, or base64 for binary STL). */
  data: string;
}

export interface MoveFeature extends FeatureBase {
  type: "move";
  dx: string;
  dy: string;
  dz: string;
  rx: string;
  ry: string;
  rz: string;
  /** Surface bodies to move (feature id, or "<pattern id>#<n>" for pattern copies). */
  surfaces?: string[];
  /** Move the solid bodies too (default true). */
  solids?: boolean;
}

// ------------------------------------------------------ surface modelling ---
// Surface features create open shells ("surface bodies") kept apart from the
// solids. Other surface features reference them by feature id.

/** 押し出しサーフェス: sketch curves (open or closed) extruded into a surface. */
export interface SurfExtrudeFeature extends FeatureBase {
  type: "surfExtrude";
  sketch: string;
  extent: "distance" | "symmetric";
  distance: string;
  flip: boolean;
}

/** 回転サーフェス. */
export interface SurfRevolveFeature extends FeatureBase {
  type: "surfRevolve";
  sketch: string;
  /** Sketch line id, "X" / "Y", or "wa:<work axis id>". */
  axis: string;
  extent: "angle" | "full";
  angle: string;
  flip: boolean;
}

/** ロフトサーフェス through 2+ section sketches (first curve chain of each). */
export interface SurfLoftFeature extends FeatureBase {
  type: "surfLoft";
  sketches: string[];
  ruled: boolean;
}

/** 境界パッチ: fills a closed loop of model edges, or a closed sketch chain. */
export interface SurfPatchFeature extends FeatureBase {
  type: "surfPatch";
  /** Sketch giving the loop (used when set), otherwise `edges`. */
  sketch?: string;
  edges: EdgeRef[];
}

export type SurfTrimTool =
  | { kind: "origin"; key: "XY" | "YZ" | "XZ" }
  | { kind: "workplane"; id: string }
  | { kind: "sketch"; sketch: string }
  | { kind: "surface"; id: string };

/** トリム: cut a surface with a plane, a sketch profile (projected along its normal) or another surface. */
export interface SurfTrimFeature extends FeatureBase {
  type: "surfTrim";
  surface: string;
  tool: SurfTrimTool;
  /** Keep the other side (plane / surface: negative side; sketch: outside of the profile). */
  flip: boolean;
}

/** ステッチ (縫合): sews surfaces together; makes a solid when they close. */
export interface SurfStitchFeature extends FeatureBase {
  type: "surfStitch";
  surfaces: string[];
  tolerance: string;
  /** Make a solid when the sewn shell is closed. */
  solid: boolean;
  op: BoolOp;
}

/** オフセットサーフェス. */
export interface SurfOffsetFeature extends FeatureBase {
  type: "surfOffset";
  surface: string;
  distance: string;
  flip: boolean;
}

export type SurfaceFeature = SurfExtrudeFeature | SurfRevolveFeature | SurfLoftFeature | SurfPatchFeature | SurfTrimFeature | SurfStitchFeature | SurfOffsetFeature;

export type Feature =
  | SurfaceFeature
  | SketchFeature
  | ExtrudeFeature
  | RevolveFeature
  | LoftFeature
  | SweepFeature
  | PushPullFeature
  | FilletFeature
  | ChamferFeature
  | ShellFeature
  | HoleFeature
  | ThreadFeature
  | DraftFeature
  | SplitFeature
  | RibFeature
  | ThickenFeature
  | SheetFaceFeature
  | FlangeFeature
  | PatternFeature
  | MirrorFeature
  | PrimitiveFeature
  | WorkPlaneFeature
  | ImportFeature
  | MoveFeature
  | FrameFeature
  | CoilFeature
  | WorkAxisFeature
  | WorkPointFeature
  | EmbossFeature
  | WeldFeature
  | DirectEditFeature
  | PlasticFeature;

export type FeatureType = Feature["type"];

export interface Material {
  name: string;
  density: number; // g/cm^3
  color: string;
}

export interface FamilyTable {
  /** Parameter names (table columns). */
  columns: string[];
  rows: { name: string; values: string[]; /** Configurations (stage 6): feature ids suppressed in this row. */ suppress?: string[]; /** iProperties of this row (パーツ番号 …). */ iprops?: Record<string, string> }[];
  /** Row applied last. */
  active: number;
}

export interface PartDocument {
  format: "3dcad-part";
  version: 1;
  name: string;
  units: "mm";
  params: Parameter[];
  features: Feature[];
  /** Index of the End-of-Part marker (features at >= index are rolled back). */
  endOfPart: number;
  material: Material;
  iprops: Record<string, string>;
  /** iLogic-style rules. */
  rules?: import("../rules/engine").Rule[];
  /** Family table (iPart / design table): parameter values per configuration. */
  family?: FamilyTable;
  /** Sheet metal style (parameter names), present on sheet metal parts. */
  sheetMetal?: { thickness: string; radius: string; kFactor: string };
  /** 2D drawing sheets documenting this part. */
  drawing?: import("../drawing/types").DrawingDoc;
  /** Recorded revisions (oldest first). */
  revisions?: import("./revisions").Revision[];
  /** MBD: 3D annotations (PMI) attached to model faces / edges. */
  pmi?: import("../mbd/pmi").PmiAnno[];
  /** Measurements saved as annotations (stage 2, src/measure). */
  measureNotes?: import("../measure/types").MeasureNote[];
  /** Review markup (src/markup), serialized by serializeMarkup(). */
  markup?: import("../markup/types").MarkupFile;
  /** Saved display states (表示状態) of the bodies; absent in older files. */
  views?: import("./viewState").PartView[];
  /** Topology-name re-attachments chosen by the user (broken name -> chosen name), reused automatically. */
  refMemory?: Record<string, string>;
}
