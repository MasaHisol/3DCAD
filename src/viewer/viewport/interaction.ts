// Interaction LOD (段階 3 閲覧 UX): while the camera moves (drag, wheel, walk, view animation)
// the viewport renders at a reduced pixel ratio and without edges, then restores full quality
// once the camera has been still for `idleMs`. Software / integrated GPUs are fill-rate bound,
// so this keeps orbit / zoom frames short on large models.
import type { Viewport } from "../viewport";

export interface InteractionLodOptions {
  /** Pixel-ratio factor while moving (1: off). */
  scale: number;
  /** Hide edges while moving (not in the wireframe style). */
  hideEdges: boolean;
  /** Full quality is restored after this many milliseconds without camera motion. */
  idleMs: number;
}

export const DEFAULT_INTERACTION_LOD: InteractionLodOptions = { scale: 0.6, hideEdges: true, idleMs: 160 };

interface LodState {
  basePr: number;
  edges: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}
const states = new WeakMap<Viewport, LodState>();

/** Whether the viewport is currently in its reduced "moving" quality. */
export function interacting(app: Viewport): boolean {
  return !!states.get(app);
}

/** Pixel ratio to use while moving (never below 0.5 device pixels per CSS pixel). */
export function movingPixelRatio(base: number, scale: number): number {
  return Math.max(0.5, Math.min(base, base * scale));
}

/** Call on every camera motion caused by the user; does nothing unless `app.interactionLod` is set. */
export function noteInteraction(app: Viewport) {
  const o = app.interactionLod;
  if (!o) return;
  let s = states.get(app);
  if (!s) {
    const r = app.renderer;
    s = { basePr: r.getPixelRatio(), edges: app.edgeMaterial.visible, timer: null };
    states.set(app, s);
    if (o.scale < 1) r.setPixelRatio(movingPixelRatio(s.basePr, o.scale));
    if (o.hideEdges && app.style !== "wireframe") {
      app.edgeMaterial.visible = false;
      app.hiddenMaterial.visible = false;
    }
    app.invalidate();
  }
  if (s.timer) clearTimeout(s.timer);
  s.timer = setTimeout(() => endInteraction(app), o.idleMs);
}

/** Restores full quality (also called when the option is turned off). */
export function endInteraction(app: Viewport) {
  const s = states.get(app);
  if (!s) return;
  // still dragging: keep the reduced quality until the button is released
  if (app.drag?.moved && app.interactionLod) {
    s.timer = setTimeout(() => endInteraction(app), app.interactionLod.idleMs);
    return;
  }
  if (s.timer) clearTimeout(s.timer);
  states.delete(app);
  if (app.renderer.getPixelRatio() !== s.basePr) app.renderer.setPixelRatio(s.basePr);
  app.edgeMaterial.visible = s.edges;
  app.hiddenMaterial.visible = true;
  app.invalidate();
}
