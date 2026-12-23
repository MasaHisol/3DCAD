// Assembly steps (組立手順アニメーション): a sequence of steps; in each step a
// set of components moves in from an offset (along the explode direction or
// a given direction) to its assembled place, while the camera moves to the
// step's key frame and optionally orbits. Pure timeline maths, unit tested.

export type V3 = [number, number, number];
export type Q4 = [number, number, number, number];

export interface CameraKey {
  target: V3;
  /** quaternion x, y, z, w */
  quat: Q4;
  height: number;
}

export interface AsmStep {
  id: string;
  name: string;
  note: string;
  comps: string[];
  /** unit direction the components come from */
  dir: V3;
  /** start distance mm */
  dist: number;
  /** s */
  duration: number;
  /** camera at the end of the step (null: keep the previous one) */
  camera: CameraKey | null;
  /** extra orbit about the world Z axis during the step, deg */
  orbit: number;
}

export const ease = (s: number) => {
  const x = Math.max(0, Math.min(1, s));
  return x * x * (3 - 2 * x);
};

export function totalDuration(steps: AsmStep[]): number {
  return steps.reduce((s, x) => s + Math.max(0, x.duration), 0);
}

/** Step index and local progress 0..1 at time t. */
export function stepAt(steps: AsmStep[], t: number): { index: number; s: number } {
  let t0 = 0;
  for (let i = 0; i < steps.length; i++) {
    const d = Math.max(1e-9, steps[i].duration);
    if (t < t0 + d) return { index: i, s: Math.max(0, (t - t0) / d) };
    t0 += d;
  }
  return { index: steps.length - 1, s: 1 };
}

/** Display offsets of every component that belongs to a step (mm). */
export function offsetsAt(steps: AsmStep[], t: number): Map<string, V3> {
  const out = new Map<string, V3>();
  const { index, s } = stepAt(steps, t);
  steps.forEach((st, i) => {
    const k = i < index ? 0 : i > index ? 1 : 1 - ease(s);
    for (const c of st.comps) out.set(c, [st.dir[0] * st.dist * k, st.dir[1] * st.dist * k, st.dir[2] * st.dist * k]);
  });
  return out;
}

function slerp(a: Q4, b0: Q4, t: number): Q4 {
  let dot = a[0] * b0[0] + a[1] * b0[1] + a[2] * b0[2] + a[3] * b0[3];
  const b = dot < 0 ? (b0.map((v) => -v) as Q4) : b0;
  dot = Math.abs(dot);
  if (dot > 0.9995) {
    const q = a.map((v, i) => v + (b[i] - v) * t);
    const n = Math.hypot(...q);
    return q.map((v) => v / n) as Q4;
  }
  const th = Math.acos(dot), sn = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / sn, wb = Math.sin(t * th) / sn;
  return a.map((v, i) => v * wa + b[i] * wb) as Q4;
}

/** q_z(angle) · q (world-Z orbit applied to the camera orientation). */
function orbitZ(q: Q4, deg: number): Q4 {
  const h = (deg * Math.PI) / 360, s = Math.sin(h), c = Math.cos(h);
  // (0,0,s,c) ⊗ (x,y,z,w)
  return [c * q[0] - s * q[1], c * q[1] + s * q[0], c * q[2] + s * q[3], c * q[3] - s * q[2]];
}

/** Camera at time t (`start`: the camera before the first step). */
export function cameraAt(steps: AsmStep[], t: number, start: CameraKey): CameraKey {
  const { index, s } = stepAt(steps, t);
  let prev = start;
  for (let i = 0; i < index; i++) {
    const c = steps[i].camera ?? prev;
    prev = { ...c, quat: orbitZ(c.quat, steps[i].orbit) };
  }
  const st = steps[index];
  if (!st) return start;
  const to = st.camera ?? prev, e = ease(s);
  const lerp = (a: number, b: number) => a + (b - a) * e;
  const q = slerp(prev.quat, to.quat, e);
  return { target: prev.target.map((v, i) => lerp(v, to.target[i])) as V3, quat: orbitZ(q, st.orbit * s), height: lerp(prev.height, to.height) };
}

/** Frame times for a video export at `fps`. */
export function frameTimes(steps: AsmStep[], fps: number): number[] {
  const T = totalDuration(steps), n = Math.max(1, Math.round(T * fps));
  return Array.from({ length: n + 1 }, (_, i) => (T * i) / n);
}
