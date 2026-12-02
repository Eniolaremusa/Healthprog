export type Spring = { x: number; v: number; target: number; k: number; zeta: number };

/** A damped spring. Stiffness/damping set here are defaults; `step` can override them live. */
export function spring(x: number, stiffness = 300, dampingRatio = 1): Spring {
  return { x, v: 0, target: x, k: stiffness, zeta: dampingRatio };
}

/**
 * Advance a spring by `dt` seconds. Pass stiffness and damping ratio to read tuning live
 * (so changes apply mid-motion); otherwise the spring's own values are used.
 */
export function step(s: Spring, dt: number, stiffness = s.k, dampingRatio = s.zeta) {
  const c = 2 * dampingRatio * Math.sqrt(stiffness);
  // Fixed sub-steps keep stiff springs stable on slow frames.
  const n = Math.max(1, Math.ceil(dt / (1 / 240)));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    const a = -stiffness * (s.x - s.target) - c * s.v;
    s.v += a * h;
    s.x += s.v * h;
  }
}

export function atRest(s: Spring) {
  return Math.abs(s.x - s.target) < 0.05 && Math.abs(s.v) < 0.5;
}

export function snap(s: Spring) {
  s.x = s.target;
  s.v = 0;
}
