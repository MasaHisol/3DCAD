import * as THREE from "three";
import { FEATURE_LABELS, ORIGIN_PLANES } from "../core/document";
import { formatNumber } from "../core/expr";
import { planeToWorld } from "../core/resolve";
import type { EdgeRef, FaceRef, Feature, PlaneDef, Vec3, WorkPlaneFeature } from "../core/types";
import { toast } from "../ui/dom";
import { Viewport, type Pick, type VisualStyle } from "../viewer/viewport";
import { SectionPanel } from "../ui/sectionPanel";
import type { App } from "../app";

// Picks and topology references: hover / selection text, edge and face references, view helpers.

export function normInBox(p: Vec3, [lo, hi]: [Vec3, Vec3]): Vec3 {
  const f = (i: number) => (hi[i] - lo[i] > 1e-9 ? (p[i] - lo[i]) / (hi[i] - lo[i]) : 0.5);
  return [f(0), f(1), f(2)];
}
export function describeHover(app: App, p: Pick | null) {
  if (!p) {
    app.statusSel.textContent = app.selectionText();
    return;
  }
  const b = app.pickBodies[p.body];
  if (p.kind === "face" && b) {
    const f = b.faces[p.index];
    const t: Record<string, string> = { PLANE: "平面", CYLINDRE: "円筒面", CYLINDER: "円筒面", CONE: "円錐面", SPHERE: "球面", TORUS: "トーラス面", BSPLINE: "自由曲面" };
    app.statusSel.textContent = `面: ${t[f.type] ?? f.type}`;
  } else if (p.kind === "edge" && b) {
    const e = b.edges[p.index];
    app.statusSel.textContent = `エッジ: ${e.type === "LINE" ? "直線" : e.type === "CIRCLE" ? "円弧" : e.type}  長さ ${formatNumber(e.length, 3)} mm`;
  } else if (p.key) app.statusSel.textContent = p.key;
}

export function selectionText(app: App): string {
  const s = app.vp?.selection ?? [];
  if (!s.length) return "";
  const f = s.filter((x) => x.kind === "face").length, e = s.filter((x) => x.kind === "edge").length;
  return [f ? `面 ${f}` : "", e ? `エッジ ${e}` : ""].filter(Boolean).join(", ") + " 選択";
}

export function edgeRef(app: App, p: Pick): EdgeRef | null {
  const b = app.pickBodies[p.body];
  const e = b?.edges[p.index];
  if (!e) return null;
  const name = b.edgeNames?.[p.index];
  return { mid: e.mid, a: e.a, b: e.b, n: normInBox(e.mid, b.bbox), type: e.type, ...(name ? { name } : {}) };
}

export function faceRef(app: App, p: Pick): FaceRef | null {
  const b = app.pickBodies[p.body];
  const f = b?.faces[p.index];
  if (!f) return null;
  const name = b.faceNames?.[p.index];
  return { center: f.center, normal: f.normal, n: normInBox(f.center, b.bbox), type: f.type, ...(name ? { name } : {}) };
}

/** Plane definition for a picked plane / planar face. */
export function planeOf(app: App, p: Pick): { plane: PlaneDef; label: string; ref?: string; face?: FaceRef } | null {
  if (p.kind === "plane" && p.key) {
    if (p.key in ORIGIN_PLANES) return { plane: ORIGIN_PLANES[p.key as "XY"], label: `${p.key} 平面` };
    const wp = app.store.feature<WorkPlaneFeature>(p.key);
    if (wp?.plane) return { plane: wp.plane, label: wp.name, ref: wp.id };
  }
  if (p.kind === "face") {
    const f = app.pickBodies[p.body]?.faces[p.index];
    if (f?.plane) return { plane: f.plane, label: "面", face: app.faceRef(p) ?? undefined };
  }
  return null;
}

export function modelEdgeInfo(app: App, body: number, index: number) {
  const b = app.pickBodies[body];
  const e = b?.edges[index];
  if (!e) return null;
  const s = b.edgeRanges[index * 2], n = b.edgeRanges[index * 2 + 1];
  const points: Vec3[] = [];
  for (let k = 0; k < n; k++) points.push([b.edgePositions[(s + k) * 3], b.edgePositions[(s + k) * 3 + 1], b.edgePositions[(s + k) * 3 + 2]]);
  return { type: e.type, a: e.a, b: e.b, mid: e.mid, points };
}

export function lookAtSelection(app: App) {
  if (app.mode === "sketch" && app.sketchEditor) {
    app.vp.lookAtPlane(app.sketchEditor.sk.plane);
    return;
  }
  const p = app.vp.selection[0];
  if (!p) {
    toast("注視する面または平面を選択してください", "info");
    return;
  }
  const pl = app.planeOf(p);
  if (pl) app.vp.lookAtPlane(pl.plane);
  else if (p.kind === "face") {
    const f = app.pickBodies[p.body].faces[p.index];
    const q = Viewport.quatFor(f.normal);
    app.vp.animateTo({ target: new THREE.Vector3(...f.center), quat: q, height: app.vp.view.height });
  }
}

export function homeView(app: App) {
  app.vp.setStandardView([1, 1, 1]);
}

/** Screen position of a point in the active sketch (used by automation / tests). */
export function sketchToScreen(app: App, u: number, v: number): { x: number; y: number } | null {
  const sk = app.sketchEditor?.sk;
  if (!sk) return null;
  return app.vp.toScreen(new THREE.Vector3(...planeToWorld(sk.plane, [u, v])));
}

/** Screen position of a world point. */
export function worldToScreen(app: App, x: number, y: number, z: number): { x: number; y: number } {
  return app.vp.toScreen(new THREE.Vector3(x, y, z));
}

export function featureLabel(app: App, f: Feature): string {
  return FEATURE_LABELS[f.type];
}

export function toggleSlice(app: App) {
  app.sliceGraphics = !app.sliceGraphics;
  app.applySlice();
}

export function applySlice(app: App) {
  if (app.mode === "sketch" && app.sliceGraphics && app.sketchEditor) {
    const p = app.sketchEditor.sk.plane;
    const n = new THREE.Vector3(...p.normal);
    app.vp.setSection(new THREE.Plane(n.clone().negate(), n.dot(new THREE.Vector3(...p.origin)) + 1e-3));
  } else if (!app.sectionPanel) app.vp.setSection(null);
}

export function toggleSectionView(app: App) {
  if (app.sectionView) {
    app.sectionView.dispose();
    app.sectionView = null;
    app.sectionPanel = null;
    app.applySlice();
    app.ribbon.refresh();
    return;
  }
  // three planes X / Y / Z with caps, hatching, sweep and DXF output (ui/sectionPanel.ts)
  app.sectionView = new SectionPanel(app);
  app.sectionPanel = app.sectionView.el;
  app.vp.el.appendChild(app.sectionPanel);
  app.ribbon.refresh();
}

export function setStyle(app: App, s: VisualStyle) {
  app.vp.setStyle(s);
  app.ribbon.refresh();
}

/** Studio rendering on/off (metal look for metallic materials). */
export function toggleRealistic(app: App) {
  const metals = ["鋼", "ステンレス鋼", "アルミニウム 6061", "黄銅", "銅", "チタン"];
  const metal = app.env === "assembly" || metals.includes(app.store.doc.material.name);
  app.vp.setRealistic(!app.vp.realistic, metal);
  if (app.vp.realistic && app.vp.style !== "shaded") app.setStyle("shaded");
  else if (!app.vp.realistic) app.setStyle("shadedEdges");
  app.ribbon.refresh();
}
