/** Lane spacing (m). Lanes sit at x = −LANE, 0, +LANE. */
export const LANE = 2.0;

export const Tuning = {
  sim: { step: 1 / 120, maxFrameDt: 0.05 },
  input: { bufferWindowMs: 150, swipeDeadzonePx: 25, swipeMaxMs: 400, doubleTapMs: 280, doubleTapSlopPx: 44 },
  lane: { settle: 0.12 },
  player: {
    gravity: 46,
    jumpV: 14.2,
    /** Seconds after running off an edge in which a jump still counts. */
    coyote: 0.09,
    slamV: -34,
    rollTime: 0.6,
    /** Canopy Glide: seconds of glider per airtime, and its sink rate (m/s). */
    glideMax: 1.8,
    glideFall: 1.9,
    glideEase: 9,
    dashTime: 0.3,
    dashCooldown: 0.7,
    dashBoost: 1.4,
    halfW: 0.32,
    halfL: 0.3,
    height: 1.5,
    rollHeight: 0.72,
    glideHeight: 1.0,
    /** Bounce-Mushroom launch (reaches the High Canopy walkways) and the lower "chain" bounce. */
    bounceV: 22.8,
    chainBounceV: 15,
    /** Landing on top of a ruin block from above: a free hop instead of a crash. */
    hopV: 8.5,
    /** Boost ring: lift (m/s), speed multiplier and its duration (s). */
    ringV: 12,
    ringBoost: 1.22,
    ringTime: 1.0,
  },
  speed: { start: 13, max: 25, ramp: 3000 },
  course: { highY: 4.6, ahead: 180, behind: 28 },
  zone: { length: 600, blend: 90 },
  stumble: { chase: 5.5, invuln: 0.9, slow: 0.62, recover: 1.6 },
  flow: { window: 4.5, tiers: [0, 2, 5, 9] as readonly number[] },
  camera: { distance: 5.6, height: 2.95, lookAhead: 10, lookHeight: 1.6, fov: 60, fovSpeed: 9, followX: 0.62 },
} as const;

/** Cruise speed (m/s) at track distance `d`: a pure function of distance, so the generator can plan with it. */
export function speedAt(d: number): number {
  const s = Tuning.speed;
  const u = Math.min(1, Math.max(0, d) / s.ramp);
  return s.start + (s.max - s.start) * (1 - (1 - u) * (1 - u));
}
