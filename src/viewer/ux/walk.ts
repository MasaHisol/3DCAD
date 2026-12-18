// Walk / fly-through camera (段階 3 閲覧 UX): first-person eye position + yaw / pitch, moved by
// WASD (+ Q / E down / up, Shift faster) and turned by the mouse. Y is up (as the view cube's 上).
import type { Vec3 } from "../../core/types";

export interface WalkState {
  eye: Vec3;
  /** Heading around +Y in radians (0 looks along -Z, the front view). */
  yaw: number;
  /** Elevation in radians, clamped to ±85°. */
  pitch: number;
}

export interface WalkKeys {
  forward: boolean;
  back: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  fast: boolean;
}

export const NO_KEYS: WalkKeys = { forward: false, back: false, left: false, right: false, up: false, down: false, fast: false };

const MAX_PITCH = (85 * Math.PI) / 180;

/** Unit view direction of a walk state. */
export function walkDir(s: Pick<WalkState, "yaw" | "pitch">): Vec3 {
  const c = Math.cos(s.pitch);
  return [-Math.sin(s.yaw) * c, Math.sin(s.pitch), -Math.cos(s.yaw) * c];
}

/** Walk state looking from `eye` towards `target`. */
export function walkFrom(eye: Vec3, target: Vec3): WalkState {
  const d = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  const pitch = Math.asin(Math.max(-1, Math.min(1, d[1] / len)));
  const yaw = Math.atan2(-d[0], -d[2]);
  return { eye: [...eye], yaw, pitch: Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch)) };
}

/** Mouse look: pixels → radians (`sens` rad / px). */
export function walkLook(s: WalkState, dx: number, dy: number, sens = 0.004): WalkState {
  return { ...s, yaw: s.yaw - dx * sens, pitch: Math.max(-MAX_PITCH, Math.min(MAX_PITCH, s.pitch - dy * sens)) };
}

/** Moves the eye for `dt` seconds at `speed` model units / s (horizontal moves keep the height). */
export function walkStep(s: WalkState, k: WalkKeys, dt: number, speed: number): WalkState {
  const v = speed * dt * (k.fast ? 3 : 1);
  const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
  const rx = -fz, rz = fx;
  const f = (k.forward ? 1 : 0) - (k.back ? 1 : 0);
  const r = (k.right ? 1 : 0) - (k.left ? 1 : 0);
  const u = (k.up ? 1 : 0) - (k.down ? 1 : 0);
  const n = Math.hypot(f, r) || 1;
  return {
    ...s,
    eye: [s.eye[0] + ((fx * f + rx * r) / n) * v, s.eye[1] + u * v, s.eye[2] + ((fz * f + rz * r) / n) * v],
  };
}

/** Default walking speed for a model of diagonal `size`: crosses it in about 8 seconds. */
export function walkSpeed(size: number): number {
  return Math.max(1, size / 8);
}
