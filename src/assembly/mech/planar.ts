// Planar mechanism kinematics (機構シミュレーション / 機構シミュレータ):
// a small Newton constraint solver for points joined by links and sliders,
// plus closed-form slider-crank / four-bar results used to check it. Units:
// mm, rad, s; forces N, torques N·mm unless noted. Pure, unit tested.

export type P2 = [number, number];

export type PlanarCon =
  /** |p_i − p_j| = len */
  | { kind: "dist"; i: number; j: number; len: number }
  /** p_i fixed at (x, y) */
  | { kind: "fix"; i: number; x: number; y: number }
  /** p_i on the line y = c (horizontal slider) */
  | { kind: "liney"; i: number; c: number }
  /** p_i = centre + r (cos θ, sin θ): the driving crank */
  | { kind: "crank"; i: number; cx: number; cy: number; r: number; theta: number };

function residuals(x: number[], cons: PlanarCon[]): number[] {
  const P = (i: number): P2 => [x[2 * i], x[2 * i + 1]];
  const r: number[] = [];
  for (const c of cons) {
    if (c.kind === "dist") {
      const a = P(c.i), b = P(c.j);
      r.push((Math.hypot(b[0] - a[0], b[1] - a[1]) - c.len) / Math.max(1, c.len));
    } else if (c.kind === "fix") r.push(x[2 * c.i] - c.x, x[2 * c.i + 1] - c.y);
    else if (c.kind === "liney") r.push(x[2 * c.i + 1] - c.c);
    else r.push(x[2 * c.i] - c.cx - c.r * Math.cos(c.theta), x[2 * c.i + 1] - c.cy - c.r * Math.sin(c.theta));
  }
  return r;
}

/** Least-squares Gauss-Newton solve (normal equations), starting from `x0`. */
export function solvePlanar(x0: number[], cons: PlanarCon[], iters = 50): { x: number[]; ok: boolean; err: number } {
  const x = [...x0];
  const n = x.length;
  let err = Infinity;
  for (let it = 0; it < iters; it++) {
    const r = residuals(x, cons);
    err = Math.hypot(...r);
    if (err < 1e-12) break;
    const J: number[][] = [];
    const h = 1e-7;
    for (let k = 0; k < n; k++) {
      const xp = [...x];
      xp[k] += h;
      const rp = residuals(xp, cons);
      J.push(rp.map((v, i) => (v - r[i]) / h));
    }
    // (JᵀJ + μI) dx = −Jᵀ r ; J stored column-wise
    const A = J.map((ci) => J.map((cj) => ci.reduce((s, v, k) => s + v * cj[k], 0)));
    const g = J.map((ci) => -ci.reduce((s, v, k) => s + v * r[k], 0));
    for (let i = 0; i < n; i++) A[i][i] += 1e-12;
    const dx = gauss(A, g);
    if (!dx) break;
    for (let i = 0; i < n; i++) x[i] += dx[i];
  }
  return { x, ok: err < 1e-6, err };
}

function gauss(A0: number[][], b0: number[]): number[] | null {
  const n = b0.length;
  const A = A0.map((r) => [...r]), b = [...b0];
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-18) return null;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return x;
}

// ------------------------------------------------------------ closed forms

/** Slider-crank (crank r, rod l, offset e): slider x and dx/dθ, d²x/dθ². */
export function sliderCrank(r: number, l: number, theta: number, e = 0): { x: number; dx: number; ddx: number; phi: number } {
  const s = r * Math.sin(theta) - e;
  const c = Math.sqrt(Math.max(0, l * l - s * s));
  const x = r * Math.cos(theta) + c;
  const ds = r * Math.cos(theta);
  const dx = -r * Math.sin(theta) - (s * ds) / c;
  const dds = -r * Math.sin(theta);
  const ddx = -r * Math.cos(theta) - (ds * ds + s * dds) / c - (s * s * ds * ds) / (c * c * c);
  return { x, dx, ddx, phi: Math.asin(s / l) };
}

/** Slider velocity / acceleration for crank speed ω, acceleration α. */
export function sliderCrankMotion(r: number, l: number, theta: number, omega: number, alpha = 0, e = 0) {
  const k = sliderCrank(r, l, theta, e);
  return { x: k.x, v: k.dx * omega, a: k.ddx * omega * omega + k.dx * alpha, phi: k.phi };
}

/**
 * Slider-crank statics + slider inertia (massless crank and rod): crank
 * torque (N·mm) to drive a slider of mass m (kg) against force F (N, along
 * −x positive resists outward motion), rod force and wall normal force (N).
 */
export function sliderCrankForces(r: number, l: number, theta: number, omega: number, alpha: number, m: number, F: number, e = 0) {
  const k = sliderCrankMotion(r, l, theta, omega, alpha, e);
  // slider equation along x (m/s² = mm/s² / 1000): P_x = m·a + F, the rod pushes the slider with P
  const Px = (m * k.a) / 1000 + F;
  const rod = Px / Math.cos(k.phi);
  const normal = rod * Math.sin(k.phi);
  const torque = Px * sliderCrank(r, l, theta, e).dx;
  return { torque, rod, normal, x: k.x, v: k.v, a: k.a };
}

/** Four-bar (ground d, crank a, coupler b, rocker c): rocker angle ψ for crank θ (open branch). */
export function fourBarAngles(a: number, b: number, c: number, d: number, theta: number, open = true): { psi: number; phi: number } | null {
  // crank pin A = a(cos θ, sin θ); rocker pivot D = (d, 0); B is |AB| = b, |DB| = c
  const Ax = a * Math.cos(theta), Ay = a * Math.sin(theta);
  const dx = d - Ax, dy = -Ay, L = Math.hypot(dx, dy);
  if (L > b + c || L < Math.abs(b - c) || L < 1e-12) return null;
  const k = (b * b - c * c + L * L) / (2 * L);
  const hgt = Math.sqrt(Math.max(0, b * b - k * k));
  const ux = dx / L, uy = dy / L;
  const s = open ? 1 : -1;
  const Bx = Ax + k * ux - s * hgt * uy, By = Ay + k * uy + s * hgt * ux;
  return { psi: Math.atan2(By, Bx - d), phi: Math.atan2(By - Ay, Bx - Ax) };
}

/** Gear train output speed for driver speed n1 and stages [z_driver, z_driven][]. */
export function gearTrain(n1: number, stages: [number, number][]): number {
  return stages.reduce((n, [za, zb]) => (-n * za) / zb, n1);
}

/** Simple pendulum (point mass m kg at L mm, plus I_cg kg·mm²): holding torque N·mm at θ from hanging, α rad/s². */
export function pendulumTorque(m: number, L: number, theta: number, alpha: number, g = 9.81, Icg = 0): number {
  return m * g * L * Math.sin(theta) + ((m * L * L + Icg) * alpha) / 1000;
}
