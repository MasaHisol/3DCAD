// Shared helpers of the viewer UX tools (段階 3 閲覧 UX): selected bodies, world boxes,
// component information and the injected stylesheet.
import * as THREE from "three";
import type { App } from "../../app";
import type { BodyView } from "../../viewer/viewport";
import { meshVolume } from "../../viewer/ux/search";
import css from "./viewerUx.css?raw";

let styled = false;
export function ensureStyle() {
  if (styled) return;
  styled = true;
  const s = document.createElement("style");
  s.dataset.viewerUx = "";
  s.textContent = css;
  document.head.appendChild(s);
}

/** Indices (into vp.bodies) of the selected bodies / components. */
export function selectedBodyIndices(app: App): number[] {
  if (app.env === "assembly") {
    const out: number[] = [];
    app.asm.bodyMap.forEach((m, i) => app.asm.selected.has(m.comp) && out.push(i));
    return out;
  }
  return [...new Set(app.vp.selection.filter((p) => p.body >= 0).map((p) => p.body))];
}

export function bodyBox(b: BodyView, box = new THREE.Box3()): THREE.Box3 {
  const [lo, hi] = b.data.bbox;
  const bb = new THREE.Box3(new THREE.Vector3(...lo), new THREE.Vector3(...hi));
  if (b.matrix) bb.applyMatrix4(b.matrix);
  return box.union(bb);
}

/** Animates the camera so the box fills the view (keeps the orientation). */
export function fitBox(app: App, box: THREE.Box3, animate = true) {
  if (box.isEmpty()) return;
  const vp = app.vp;
  const inv = vp.view.quat.clone().invert();
  const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = lo.clone().negate();
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyQuaternion(inv);
    lo.min(p);
    hi.max(p);
  }
  const target = lo.clone().add(hi).multiplyScalar(0.5).applyQuaternion(vp.view.quat);
  const height = Math.max(1, Math.max(hi.y - lo.y, (hi.x - lo.x) / vp.aspect) * 1.3);
  const to = { target, quat: vp.view.quat.clone(), height };
  if (animate) vp.animateTo(to);
  else {
    vp.view = to;
    vp.updateCamera();
  }
}

export interface ComponentInfo {
  title: string;
  rows: [string, string][];
}

const volumes = new WeakMap<object, number>();
function volumeOf(b: BodyView): number {
  let v = volumes.get(b.data);
  if (v === undefined) volumes.set(b.data, (v = meshVolume(b.data.positions, b.data.indices)));
  return v;
}

/** Name, part number, material and mass of a displayed body (assembly: of its component). */
export function componentInfo(app: App, bodyIndex: number): ComponentInfo | null {
  const b = app.vp.bodies[bodyIndex];
  if (!b) return null;
  const mass = (density: number) => `${((volumeOf(b) / 1000) * density).toFixed(1)} g`;
  if (app.env === "assembly") {
    const m = app.asm.bodyMap[bodyIndex];
    const c = m && app.asm.doc.components.find((x) => x.id === m.comp);
    if (!c) return null;
    const part = app.asm.doc.parts.find((p) => p.id === c.partId);
    const doc = part?.doc;
    const rows: [string, string][] = [["部品", part?.name ?? "-"]];
    if (doc?.iprops?.["パーツ番号"]) rows.push(["パーツ番号", doc.iprops["パーツ番号"]]);
    if (doc?.iprops?.["説明"]) rows.push(["説明", doc.iprops["説明"]]);
    if (doc?.material) rows.push(["材質", doc.material.name], ["質量 (概算)", mass(doc.material.density)]);
    return { title: c.name, rows };
  }
  const doc = app.store.doc;
  const rows: [string, string][] = [];
  if (doc.iprops?.["パーツ番号"]) rows.push(["パーツ番号", doc.iprops["パーツ番号"]]);
  if (doc.material) rows.push(["材質", doc.material.name], ["質量 (概算)", mass(doc.material.density)]);
  return { title: b.data.name || doc.name, rows };
}
