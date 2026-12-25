import * as THREE from "three";
import type { App } from "../../app";
import { featureSketchRefs } from "../../core/document";
import { worldToPlane } from "../../core/resolve";
import type { Feature, FaceRef, PlaneDef, SketchFeature, Vec2, Vec3 } from "../../core/types";
import { pointInRegion, type Region } from "../../sketch/profiles";
import type { Pick } from "../../viewer/viewport";
import type { Command } from "../command";

// Shared helpers of the feature commands: command registry types, code-split commands, profile picking.

export interface CommandInfo {
  id: string;
  label: string;
  icon: string;
}

export interface CommandRegistry {
  run(id: string): void;
  edit(f: Feature): void;
  get(id: string): CommandInfo | undefined;
}

// ------------------------------------------------------- code-split commands ---
type LazyCtor = new (app: App) => Command;

export const LAZY_COMMANDS: Record<string, () => Promise<LazyCtor>> = {
  stress: () => import("../../analysis/ui").then((m) => m.StressCommand),
  cam: () => import("../../cam/camUi").then((m) => m.CamCommand),
  cam3d: () => import("../../cam/mill/ui").then((m) => m.Mill3dCommand),
};

const lazyLoaded: Record<string, LazyCtor> = {};

/** Load a code-split command module (cached). */
export async function loadLazyCommand(id: string): Promise<LazyCtor> {
  return (lazyLoaded[id] ??= await LAZY_COMMANDS[id]());
}

/** The command if its module is loaded, otherwise null. */
export function lazyCommand(id: string, app: App): Command | null {
  const C = lazyLoaded[id];
  return C ? new C(app) : null;
}

/** Fetch the code-split commands in the background once the app is idle. */
export function preloadLazyCommands() {
  for (const id of Object.keys(LAZY_COMMANDS)) void loadLazyCommand(id).catch(() => undefined);
}

export const OPS = [
  { value: "join", icon: "join", title: "接合" },
  { value: "cut", icon: "cut", title: "切り取り" },
  { value: "intersect", icon: "intersect", title: "交差" },
  { value: "new", icon: "newSolid", title: "新しいソリッド" },
];

// ------------------------------------------------------------- helpers ---

/** An interior sample point of a region (centroid of its largest triangle). */
export function regionSample(r: Region): Vec2 {
  const contour = r.outerPoly.map(([x, y]) => new THREE.Vector2(x, y));
  const holes = r.holePolys.map((hp) => hp.map(([x, y]) => new THREE.Vector2(x, y)));
  const all = [...contour, ...holes.flat()];
  const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
  let best: Vec2 = r.outerPoly[0], ba = -1;
  for (const [a, b, c] of tris) {
    const A = all[a], B = all[b], C = all[c];
    const area = Math.abs((B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y));
    if (area > ba) (ba = area), (best = [(A.x + B.x + C.x) / 3, (A.y + B.y + C.y) / 3]);
  }
  return best;
}

/** Sketches whose profiles can be used (visible / unconsumed first). */
export function profileSketches(app: App, current?: string): SketchFeature[] {
  const doc = app.store.doc;
  const consumed = new Set(doc.features.flatMap(featureSketchRefs));
  return doc.features.filter(
    (f, i): f is SketchFeature =>
      f.type === "sketch" && i < doc.endOfPart && (f.id === current || !consumed.has(f.id)) && (app.sketchState(f.id)?.regions.length ?? 0) > 0,
  );
}

/** Region picking over one or more sketches (used by extrude / revolve). */
export class ProfilePicker {
  hover: { sketch: string; index: number } | null = null;
  active = true;
  constructor(
    private app: App,
    private getSketch: () => string,
    private candidates: () => SketchFeature[],
    private onToggle: (sketch: string, index: number, sample: Vec2) => void,
  ) {}

  hit(e: { clientX: number; clientY: number }): { sketch: string; index: number; uv: Vec2 } | null {
    const cur = this.getSketch();
    const list = cur ? this.candidates().filter((s) => s.id === cur) : this.candidates();
    let best: { sketch: string; index: number; uv: Vec2; area: number } | null = null;
    for (const sk of list) {
      const w = this.app.vp.rayPlane(e, sk.plane);
      if (!w) continue;
      const uv = worldToPlane(sk.plane, w.toArray() as Vec3);
      const st = this.app.sketchState(sk.id);
      st?.regions.forEach((r, i) => {
        if (pointInRegion(uv, r) && (!best || Math.abs(r.area) < best.area)) best = { sketch: sk.id, index: i, uv, area: Math.abs(r.area) };
      });
    }
    return best;
  }

  move(e: PointerEvent) {
    if (!this.active) return;
    const h0 = this.hit(e);
    const nh = h0 ? { sketch: h0.sketch, index: h0.index } : null;
    if (JSON.stringify(nh) !== JSON.stringify(this.hover)) {
      this.hover = nh;
      this.draw();
    }
  }

  click(e: PointerEvent): boolean {
    if (!this.active) return false;
    const h0 = this.hit(e);
    if (!h0) return false;
    const st = this.app.sketchState(h0.sketch)!;
    this.onToggle(h0.sketch, h0.index, regionSample(st.regions[h0.index]));
    return true;
  }

  draw(selected: number[] = this.selected) {
    const sk = this.getSketch() || this.hover?.sketch;
    if (!sk) {
      // show all candidate sketches so the user sees what can be picked
      this.app.renderSketches();
      return;
    }
    this.app.renderSketches({
      sketchId: sk,
      selected: new Set(selected),
      hover: this.hover && this.hover.sketch === sk ? this.hover.index : null,
    });
  }
  selected: number[] = [];
}

// ------------------------------------------------------------ extrude ---

export function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

// ---------------------------------------------------------------- loft ---

export function dist3(a: Vec3, b: Vec3) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Face list helpers shared by the face-picking commands below. */
export function toggleFace(list: FaceRef[], r: FaceRef) {
  const k = list.findIndex((x) => dist3(x.center, r.center) < 1e-6);
  if (k >= 0) list.splice(k, 1);
  else list.push(r);
}

export function facePicks(app: App, refs: FaceRef[]): Pick[] {
  const out: Pick[] = [];
  app.pickBodies.forEach((b, bi) =>
    b.faces.forEach((f, fi) => {
      if (refs.some((r) => dist3(r.center, f.center) < 1e-4)) out.push({ kind: "face", body: bi, index: fi, point: f.center });
    }),
  );
  return out;
}

export function worldToPlaneDist(p: PlaneDef, w: Vec3): number {
  return (w[0] - p.origin[0]) * p.normal[0] + (w[1] - p.origin[1]) * p.normal[1] + (w[2] - p.origin[2]) * p.normal[2];
}
