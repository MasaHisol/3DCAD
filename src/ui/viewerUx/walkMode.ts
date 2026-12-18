// Walk / fly-through mode (段階 3 閲覧 UX) for large equipment: perspective camera driven by
// W A S D (Q / E down / up, Shift faster), left-drag to look around, wheel to move. Esc ends it.
import * as THREE from "three";
import type { App } from "../../app";
import type { Vec3 } from "../../core/types";
import { NO_KEYS, walkDir, walkFrom, walkLook, walkSpeed, walkStep, type WalkKeys, type WalkState } from "../../viewer/ux/walk";
import { noteInteraction } from "../../viewer/viewport/interaction";
import { h } from "../dom";
import { ensureStyle } from "./common";

interface Walk {
  s: WalkState;
  keys: WalkKeys;
  speed: number;
  wasPersp: boolean;
  hud: HTMLElement;
  off: () => void;
}
let walk: Walk | null = null;
export const walking = () => !!walk;
/** Current walk state (tests). */
export const walkState = () => walk?.s ?? null;

const KEYMAP: Record<string, keyof WalkKeys> = { w: "forward", arrowup: "forward", s: "back", arrowdown: "back", a: "left", arrowleft: "left", d: "right", arrowright: "right", e: "up", q: "down" };

function apply(app: App, s: WalkState) {
  const vp = app.vp;
  const d = walkDir(s);
  const dist = vp.view.height / 2 / Math.tan(THREE.MathUtils.degToRad(vp.persp.fov / 2));
  const back: Vec3 = [-d[0], -d[1], -d[2]];
  vp.view.quat.copy(Viewport_quatFor(back));
  vp.view.target.set(s.eye[0] + d[0] * dist, s.eye[1] + d[1] * dist, s.eye[2] + d[2] * dist);
  vp.updateCamera();
  noteInteraction(vp);
}
// local copy of camera.quatFor with a fixed up vector (Y)
function Viewport_quatFor(dir: Vec3): THREE.Quaternion {
  const z = new THREE.Vector3(...dir).normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const x = new THREE.Vector3().crossVectors(up, z);
  if (x.lengthSq() < 1e-12) x.set(1, 0, 0);
  x.normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

export function stopWalk(app: App) {
  if (!walk) return;
  walk.off();
  walk.hud.remove();
  if (!walk.wasPersp) app.vp.setPerspective(false);
  walk = null;
  app.vp.invalidate();
}

export function toggleWalk(app: App) {
  if (walk) return stopWalk(app);
  ensureStyle();
  const vp = app.vp;
  const wasPersp = vp.perspective;
  vp.anim = null;
  vp.setPerspective(true);
  const box = vp.modelBounds();
  const size = box.isEmpty() ? 1000 : box.getSize(new THREE.Vector3()).length();
  // start where the camera is, looking at the target
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(vp.view.quat);
  const eye = vp.camera.getWorldPosition(new THREE.Vector3());
  const s0 = walkFrom(eye.toArray() as Vec3, eye.clone().add(dir).toArray() as Vec3);
  const hud = h("div", { class: "vw-walk-hud" }, "ウォーク: W A S D で移動・Q / E で下降 / 上昇・ドラッグで見回す・Shift で速く・Esc で終了");
  vp.el.appendChild(hud);
  let last = performance.now();
  let drag: { x: number; y: number } | null = null;
  const tick = (t: number) => {
    if (!walk) return;
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    const k = walk.keys;
    if (k.forward || k.back || k.left || k.right || k.up || k.down) apply(app, (walk.s = walkStep(walk.s, k, dt, walk.speed)));
    requestAnimationFrame(tick);
  };
  const key = (e: KeyboardEvent) => {
    if (!walk || (e.target as HTMLElement)?.closest?.("input,textarea,select")) return;
    if (e.key === "Escape" && e.type === "keydown") return void (e.stopPropagation(), stopWalk(app));
    walk.keys.fast = e.shiftKey;
    const f = KEYMAP[e.key.toLowerCase()];
    if (!f || e.ctrlKey || e.metaKey || e.altKey) return;
    e.stopPropagation();
    e.preventDefault();
    walk.keys = { ...walk.keys, [f]: e.type === "keydown" };
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    drag = { x: e.clientX, y: e.clientY };
  };
  const move = (e: PointerEvent) => {
    if (!drag || !walk) return;
    e.stopPropagation();
    walk.s = walkLook(walk.s, e.clientX - drag.x, e.clientY - drag.y);
    drag = { x: e.clientX, y: e.clientY };
    apply(app, walk.s);
  };
  const up = () => (drag = null);
  const wheel = (e: WheelEvent) => {
    if (!walk) return;
    e.preventDefault();
    e.stopPropagation();
    walk.s = walkStep(walk.s, { ...NO_KEYS, forward: e.deltaY < 0, back: e.deltaY > 0 }, 0.12, walk.speed);
    apply(app, walk.s);
  };
  const blur = () => walk && (walk.keys = { ...NO_KEYS });
  window.addEventListener("keydown", key, true);
  window.addEventListener("keyup", key, true);
  window.addEventListener("blur", blur);
  vp.el.addEventListener("pointerdown", down, true);
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  vp.el.addEventListener("wheel", wheel, { capture: true, passive: false });
  walk = {
    s: s0,
    keys: { ...NO_KEYS },
    speed: walkSpeed(size),
    wasPersp,
    hud,
    off: () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
      window.removeEventListener("blur", blur);
      vp.el.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      vp.el.removeEventListener("wheel", wheel, true);
    },
  };
  apply(app, s0);
  requestAnimationFrame(tick);
}
