/**
 * Every gameplay-feel constant lives here. Units: metres, seconds, radians.
 * Keep this file the single source of truth so tuning passes never touch logic.
 */
export const Tuning = {
  lanes: {
    x: [-2.6, 0, 2.6] as const,
    /** 95% of a lane switch completes in this many seconds (critically damped). */
    snapTime: 0.11,
  },

  speed: {
    /** m/s at run start. */
    base: 13,
    /** Hard ceiling — fair human-reaction limit. */
    max: 30,
    /** speed = base + gain * ln(1 + distance / scale) → fast early ramp, long tail. */
    gain: 4.2,
    scale: 120,
  },

  jump: {
    height: 2.1,
    /** Time to apex at base speed. */
    apexTime: 0.34,
    /** Air time shrinks as speed grows: apex = apexTime * (base / speed)^exp — keeps jump *distance* readable. */
    speedExponent: 0.45,
    /** Gravity multiplier once falling — snappier, less floaty descent. */
    fallGravityMul: 1.35,
    coyoteTime: 0.09,
    maxFallSpeed: 42,
  },

  slam: {
    speed: 34,
    gravityMul: 3.0,
  },

  roll: {
    duration: 0.62,
    /** Minimum time a slam-roll lasts after touchdown (keeps the duck window). */
    slamRollDuration: 0.55,
  },

  input: {
    bufferWindowMs: 150,
    swipeDeadzonePx: 22,
    /** Swipe must be resolved within this time or it is treated as a tap/hold. */
    swipeMaxMs: 350,
    doubleTapMs: 280,
    doubleTapSlopPx: 36,
  },

  player: {
    width: 0.8,
    height: 1.75,
    rollHeight: 0.85,
    /** Lean (bank) per m/s of lateral velocity. */
    bankPerVel: 0.022,
    maxBank: 0.42,
    /** Half of the hitbox depth along the track. */
    halfDepth: 0.3,
  },

  obstacles: {
    /** Walkable roof height of a train (matches the procedural car's roof strip). */
    trainTop: 4.2,
    trainHalfW: 1.2,
    /** Ramp: rises from 0 to trainTop over this length, always butted against a train. */
    rampLen: 9,
    rampHalfW: 1.15,
    hurdleTop: 0.95,
    hurdleDepth: 0.35,
    hurdleHalfW: 1.15,
    /** Overhead barrier: solid band between bottom and top — roll under it. */
    overheadBottom: 1.1,
    overheadTop: 3.2,
    overheadDepth: 0.45,
    overheadHalfW: 1.2,
    /** Feet within this of a train roof count as "on top" (no collision). */
    roofTolerance: 0.12,
    /** Lateral overlap (m) at a frontal train contact above which it's a head-on crash, not a graze. */
    headOnOverlap: 0.45,
    /** Hit-box inflation at runtime (negative = forgiving). */
    runtimeInflate: -0.04,
    /** Hit-box inflation used by the fairness validator (positive = conservative). */
    validatorInflate: 0.12,
    /** First chunk starts this far into the run. */
    firstChunkD: 60,
    /** Obstacle visuals are spawned this far ahead of the runner. */
    spawnAhead: 235,
    /** Patterns are generated (and validated) this far ahead. */
    generateAhead: 420,
    /** Visuals are recycled once this far behind the runner. */
    despawnBehind: 16,
  },

  wallRun: {
    /** Runner x while latched (outside the lane grid, clear of every lane obstacle). */
    x: 4.35,
    /** Feet height while wall-running. */
    y: 1.7,
    /** Panel board plane. */
    panelX: 4.95,
    /** Body roll toward the wall (rad). */
    tilt: 0.55,
    /** Hop speed when the panel ends / you push off. */
    hop: 5,
  },

  rail: {
    /** Grind surface height (a step above a train roof). */
    y: 4.45,
    halfW: 0.3,
    /** Rails overlap each roof they link by this much. */
    overlap: 3,
    /** Grind speed boost. */
    speedMul: 1.06,
  },
  nearMiss: {
    /** Time-to-contact (s) the dodged obstacle had to be within when you acted. */
    ttc: 0.3,
    /** Candidates expire if not passed within this long. */
    expire: 1.2,
    hitstop: 0.025,
    flux: 0.15,
    points: 250,
  },
  flux: {
    /** Chain drops if no stunt lands within this window (s). */
    chainWindow: 2.5,
    /** Chain counts at which flow reaches ×2, ×4, ×8. */
    flowSteps: [2, 4, 7],
    grindPerSec: 0.12,
    wallPerSec: 0.08,
    grindPointsPerSec: 60,
    wallPointsPerSec: 45,
    /** Points per metre run (× flow). */
    perMetre: 1,
  },
  overdrive: {
    duration: 6,
    speedMul: 1.25,
    fovBonus: 9,
    smashPoints: 400,
    /** Shockwave clears solid obstacles this far ahead (m). */
    clearAhead: 30,
    /** Invulnerability after an absorbed crash (s). */
    absorbInvuln: 0.8,
  },
  rigs: {
    /** Metres of running for a full charge. */
    chargeMetres: { aegis: 420, blink: 240, pulse: 320 },
    /** Charge per stunt (any chained action). */
    chargePerStunt: 0.04,
    /** Charge at run start. */
    startCharge: 0.5,
    blinkDistance: 14,
    blinkInvuln: 0.45,
    pulseDuration: 8,
    pulseJumpBoost: 2,
    magnetRadius: 9,
  },

  stumble: {
    /** A second stumble within this window ends the run. */
    window: 6,
    /** No further stumbles for this long after one. */
    invuln: 0.7,
    hitstop: 0.12,
    hitstopScale: 0.2,
    laneLock: 0.12,
    /** Speed multiplier right after a stumble, recovering to 1 over `recover` s. */
    slow: 0.82,
    recover: 1.4,
  },

  coins: {
    spacing: 2.4,
    pickupRadius: 1.05,
    /** Coins sit this far above the runner's feet on the solved path. */
    lift: 0.85,
  },

  camera: {
    fov: 64,
    /** Extra FOV at max speed. */
    fovSpeedBonus: 8,
    height: 3.15,
    distance: 6.6,
    lookAhead: 10,
    lookHeight: 1.0,
    /** Fraction of player X the camera follows (rest = parallax). */
    followX: 0.72,
    followXHalfLife: 0.05,
    followYHalfLife: 0.12,
    /** Roll tilt per radian of player bank. */
    rollFromBank: 0.18,
    shakeDecay: 1.8,
    shakeMaxOffset: 0.38,
    shakeMaxRoll: 0.05,
  },

  world: {
    /** Bend: y -= bend * d² (d = distance ahead of player). */
    bend: 0.00105,
    /** Lateral sway amplitude: x += sway * sin(phase) * d². */
    sway: 0.00055,
    /** Sway phase advances per metre run (so it follows the track, not wall-clock). */
    swayPerMetre: 0.0045,
    segmentLength: 40,
    segmentsAhead: 7,
    segmentsBehind: 1,
    fogNear: 45,
    fogFar: 240,
  },

  biomes: {
    /** A new district every this many metres (Metro → Skyline → Aqueduct → Maglev → …). */
    length: 600,
    count: 4,
    /** Obstacle-free warp chunk around each boundary (metres before / after it). */
    warpBefore: 50,
    warpAfter: 45,
    /** The tunnel itself is the segment either side of the boundary. */
    tunnelHalf: 40,
    /** Pace inside the tunnel. */
    warpSpeedMul: 1.18,
  },

  sentinel: {
    /** An encounter starts at every multiple of this (right out of the warp tunnel). */
    every: 1200,
    /** Encounter length, in seconds at the pace where it starts (converted to metres up front). */
    seconds: 15,
    /** Breather after the encounter (m). */
    recover: 45,
    /** Permanent pace bump per encounter cleared (m/s), eased in over `tierRamp` metres. */
    tierStep: 1.1,
    tierRamp: 60,
    /** Absolute ceiling including tier bumps. */
    maxSpeed: 33,
    cellsToWin: 3,
    /** EMP cell pickup radius. */
    cellRadius: 1.25,
    /** Lane-lock warning before the strike (s). Shorter at higher tiers (min `telegraphMin`). */
    telegraphLane: 1.15,
    telegraphSweep: 1.0,
    telegraphMin: 0.85,
    /** Beam is live for this long (s). */
    strike: 0.26,
    /** Seconds between attacks [min, max]. */
    cooldown: [0.8, 1.4] as const,
    /** Plasma wall height (lane lock) — a train roof is above it. */
    wallTop: 3.0,
    /** Low sweep: feet must be above this. High sweep: head must be below `highBottom`. */
    lowTop: 0.75,
    highBottom: 1.05,
    highTop: 2.5,
    defeatPoints: 5000,
    evadePoints: 2500,
    dodgePoints: 150,
    cellPoints: 500,
  },

  sim: {
    maxStep: 1 / 120,
    maxFrameDt: 0.05,
  },
} as const;

export type TuningT = typeof Tuning;

/** Lane index (0..2) → x. */
export const laneX = (lane: number): number => Tuning.lanes.x[lane];

/** Base pace curve: logarithmic in distance (fast early ramp, long tail), capped. */
export function baseSpeedForDistance(d: number): number {
  const s = Tuning.speed;
  return Math.min(s.max, s.base + s.gain * Math.log(1 + Math.max(0, d) / s.scale));
}

// ------------------------------------------------------------------ run schedule
// Everything below is a pure function of track distance, so the generator, the fairness validator
// and the runtime always agree on where districts, warps and Sentinel encounters are.

export type ZoneKind = 'normal' | 'warp' | 'encounter' | 'recover';
export interface Zone {
  kind: ZoneKind;
  start: number;
  end: number;
  /** Boundary / encounter index (k ≥ 1), 0 for normal track. */
  k: number;
}

/** Sentinel encounter k (k ≥ 1): starts as the warp at k·every ends. */
export function encounterRange(k: number): { start: number; end: number } {
  const S = Tuning.sentinel;
  const start = k * S.every + Tuning.biomes.warpAfter;
  return { start, end: start + S.seconds * baseSpeedForDistance(start) };
}

/** Encounters fully behind `d` (each one bumps the pace tier). */
export function speedTierAt(d: number): number {
  let n = 0;
  for (let k = 1; ; k++) {
    if (encounterRange(k).end > d) return n;
    n++;
  }
}

/** Pace bonus from cleared encounters, each eased in over `tierRamp` metres. */
export function tierBonusAt(d: number): number {
  const S = Tuning.sentinel;
  let b = 0;
  for (let k = 1; ; k++) {
    const e = encounterRange(k).end;
    if (e >= d) return b;
    b += S.tierStep * Math.min(1, (d - e) / S.tierRamp);
  }
}

/** Run speed for a distance travelled: log curve + permanent Sentinel tier bumps, capped. */
export function speedForDistance(d: number): number {
  return Math.min(Tuning.sentinel.maxSpeed, baseSpeedForDistance(d) + tierBonusAt(d));
}

/** District index (unbounded) — `% Tuning.biomes.count` for the biome. */
export const districtAt = (d: number): number => Math.max(0, Math.floor(d / Tuning.biomes.length));
export const biomeAt = (d: number): number => districtAt(d) % Tuning.biomes.count;

/** Inside the warp tunnel geometry (±tunnelHalf around a boundary)? */
export function inWarpTunnel(d: number): boolean {
  const B = Tuning.biomes;
  const k = Math.round(d / B.length);
  return k >= 1 && Math.abs(d - k * B.length) < B.tunnelHalf;
}

/** Special zone containing `d`, or a 'normal' zone running up to the next special one. */
export function zoneAt(d: number): Zone {
  const B = Tuning.biomes;
  const S = Tuning.sentinel;
  const k = Math.max(1, Math.round(d / B.length));
  for (let j = Math.max(1, k - 1); j <= k + 1; j++) {
    const b = j * B.length;
    if (d >= b - B.warpBefore && d < b + B.warpAfter) return { kind: 'warp', start: b - B.warpBefore, end: b + B.warpAfter, k: j };
    if (b % S.every === 0) {
      const e = encounterRange(b / S.every);
      if (d >= e.start && d < e.end) return { kind: 'encounter', start: e.start, end: e.end, k: b / S.every };
      if (d >= e.end && d < e.end + S.recover) return { kind: 'recover', start: e.end, end: e.end + S.recover, k: b / S.every };
    }
  }
  // Normal: runs until the next warp begins.
  const next = (Math.floor((d + B.warpBefore) / B.length) + 1) * B.length - B.warpBefore;
  return { kind: 'normal', start: d, end: next, k: 0 };
}
