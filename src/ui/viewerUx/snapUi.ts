// Snapped point measurement and the snap hint (段階 3 閲覧 UX): while measuring, the vertex /
// edge midpoint / circle centre / face centre nearest to the cursor is marked with its kind;
// the 点間の距離 tool measures between two snapped points.
import * as THREE from "three";
import type { App } from "../../app";
import type { Vec3 } from "../../core/types";
import type { BodyMesh } from "../../kernel/protocol";
import { SNAP_LABELS, nearestSnap, snapCandidates, type SnapCandidate } from "../../viewer/ux/snap";
import { formatNumber } from "../../core/expr";
import { h, toast } from "../dom";
import { ensureStyle } from "./common";

const cache = new WeakMap<BodyMesh, SnapCandidate[]>();
function candidatesOf(b: BodyMesh): SnapCandidate[] {
  let c = cache.get(b);
  if (!c) cache.set(b, (c = snapCandidates(b.edges, b.faces.map((f) => f.center))));
  return c;
}

/** The snap point under the cursor (null: none within 14 px). */
export function snapAt(app: App, e: { clientX: number; clientY: number }): (SnapCandidate & { distPx: number }) | null {
  const vp = app.vp;
  const p = vp.pick(e, new Set(["face", "edge"]));
  if (!p || p.body < 0) return null;
  const b = vp.bodies[p.body];
  if (!b) return null;
  const m = b.matrix;
  const world = (q: Vec3): Vec3 => (m ? (new THREE.Vector3(...q).applyMatrix4(m).toArray() as Vec3) : q);
  const cands = candidatesOf(b.data).map((c) => ({ kind: c.kind, p: world(c.p) }));
  return nearestSnap(cands, { x: e.clientX, y: e.clientY }, (q) => vp.worldToScreen(q));
}

let marker: HTMLElement | null = null;
export function showSnap(s: { kind: SnapCandidate["kind"]; p: Vec3 } | null, app: App) {
  if (!s) return void marker?.remove();
  ensureStyle();
  if (!marker) marker = h("div", { class: "vw-snap" }, h("i"), h("span"));
  if (!marker.isConnected) document.body.appendChild(marker);
  const at = app.vp.worldToScreen(s.p);
  marker.dataset.kind = s.kind;
  marker.style.left = `${at.x}px`;
  marker.style.top = `${at.y}px`;
  marker.querySelector("span")!.textContent = SNAP_LABELS[s.kind];
}

/** Snap hint on top of the measure command (pointer moves are throttled to one per frame). */
export function installSnapHint(app: App, enabled: () => boolean) {
  let queued: PointerEvent | null = null;
  app.vp.el.addEventListener("pointermove", (e) => {
    if (!enabled() || app.command?.id !== "measure" || app.vp.drag) return void showSnap(null, app);
    if (!queued)
      requestAnimationFrame(() => {
        const ev = queued!;
        queued = null;
        showSnap(snapAt(app, ev), app);
      });
    queued = e;
  });
  app.vp.el.addEventListener("pointerleave", () => showSnap(null, app));
}

// ------------------------------------------------------------ point-to-point measurement ---

interface PtState {
  pts: Vec3[];
  line: THREE.Line;
  hud: HTMLElement;
  off: () => void;
}
let pt: PtState | null = null;
export const pointMeasureActive = () => !!pt;

export function stopPointMeasure(app: App) {
  if (!pt) return;
  pt.off();
  app.vp.overlay.remove(pt.line);
  pt.line.geometry.dispose();
  pt.hud.remove();
  pt = null;
  showSnap(null, app);
  app.vp.invalidate();
}

export function togglePointMeasure(app: App) {
  if (pt) return stopPointMeasure(app);
  if (app.command) app.finishCommand(app.command, false);
  ensureStyle();
  const vp = app.vp;
  const line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xe8590c, depthTest: false }));
  line.renderOrder = 10;
  vp.overlay.add(line);
  const hud = h("div", { class: "vw-walk-hud" }, "頂点・中点・円の中心・面の中心をクリックします (Esc で終了)");
  vp.el.appendChild(hud);
  const fmt = (v: number) => formatNumber(v, 3);
  const move = (e: PointerEvent) => {
    if (!vp.drag) showSnap(snapAt(app, e), app);
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || e.altKey) return;
    const s = snapAt(app, e);
    if (!s || !pt) return;
    e.stopPropagation();
    pt.pts = pt.pts.length >= 2 ? [s.p] : [...pt.pts, s.p];
    line.geometry.setFromPoints(pt.pts.map((q) => new THREE.Vector3(...q)));
    vp.invalidate();
    if (pt.pts.length === 2) {
      const [a, b] = pt.pts;
      const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      hud.textContent = `距離 ${fmt(Math.hypot(...d))} mm   ΔX ${fmt(d[0])}  ΔY ${fmt(d[1])}  ΔZ ${fmt(d[2])}`;
      hud.dataset.distance = String(Math.hypot(...d));
    } else hud.textContent = `点 1: (${a3(s.p, fmt)}) — 2 点目をクリックします`;
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") (e.stopPropagation(), stopPointMeasure(app));
  };
  vp.el.addEventListener("pointermove", move);
  vp.el.addEventListener("pointerdown", down, true);
  window.addEventListener("keydown", key, true);
  pt = {
    pts: [],
    line,
    hud,
    off: () => {
      vp.el.removeEventListener("pointermove", move);
      vp.el.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    },
  };
  toast("点間の距離: スナップした 2 点をクリックします", "info", 2000);
}
const a3 = (p: Vec3, f: (v: number) => string) => p.map(f).join(", ");
