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
    fovBonus: 8,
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
    /** Raised 0.4 m over the launch build: the centre lane stays visible past the runner. */
    height: 3.55,
    distance: 6.6,
    lookAhead: 11,
    lookHeight: 1.15,
    /** Fraction of player X the camera follows (rest = parallax). */
    followX: 0.72,
    followXHalfLife: 0.05,
    followYHalfLife: 0.12,
    /** Roll tilt per radian of player bank. */
    rollFromBank: 0.18,
    shakeDecay: 1.8,
    shakeMaxOffset: 0.38,
    shakeMaxRoll: 0.05,
    /**
     * Lateral train avoidance: a train car alongside the runner (adjacent lane, between the camera
     * and a little ahead) slides the camera `avoidShift` m away from it and opens the FOV.
     */
    avoidShift: 0.9,
    avoidFov: 3,
    avoidBehind: 9,
    avoidAhead: 6,
    avoidHalfLife: 0.16,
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
    /** Victory Breather after the encounter (s at the pace it ends on): clear track + coin ribbon. */
    recoverSeconds: 3.0,
    /** Permanent pace bump per encounter cleared (m/s), smooth-stepped in over `tierRamp` metres. */
    tierStep: 1.1,
    tierRamp: 150,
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
    /** Passive survival: a FLAT bonus (rank only — never multiplied by flow). */
    evadePoints: 2500,
    dodgePoints: 150,
    /** Each EMP cell: × flow. The third cell also pays the Overload and fires Overdrive at once. */
    cellPoints: 2000,
    overloadPoints: 8000,
    /** A cell's beacon is fully lit at least this long before the runner reaches it (s). */
    cellVisible: 2.2,
    /** Golden coin arc leading into each cell (m before it). */
    cellLeadIn: 18,
  },

  /**
   * Split Gates: a fork between warp tunnels. Left / centre = EXPRESS LINE, right = FLUX VAULT —
   * a 120 m gauntlet in the right lane behind a divider, with 3× coins, fast Flux and Vault Shards.
   */
  split: {
    /** District 0 has one gate here; every other non-Sentinel district has two at `offsets`. */
    firstGate: 375,
    offsets: [95, 420] as const,
    /** Clear run-up before the gate; the sign stands `signAhead` m before it. */
    approach: 50,
    signAhead: 45,
    vault: 120,
    /** Clear settle stretch after the vault. */
    exit: 8,
    lane: 2,
    /** The divider runs between the centre and right lanes. */
    dividerX: 1.3,
    coinValue: 3,
    /** Flux per second just for being in the vault, and per vault coin. */
    fluxPerSec: 0.05,
    coinFlux: 0.008,
    shards: 3,
    /** Clearing the whole vault: points (× flow) and a bonus shard. */
    clearPoints: 1500,
    clearShards: 1,
    enterPoints: 200,
  },

  sim: {
    /** Fixed simulation step. Every fixedUpdate advances exactly this much. */
    step: 1 / 120,
    /** Longest frame the accumulator will swallow (a hitch never becomes a physics leap). */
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

export type ZoneKind = 'normal' | 'warp' | 'encounter' | 'recover' | 'split';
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

/**
 * Pace bonus from cleared encounters. Each one smooth-steps in over `tierRamp` metres, starting as
 * the encounter ends — so the Victory Breather is a gentle ramp, not a pace jump.
 */
export function tierBonusAt(d: number): number {
  const S = Tuning.sentinel;
  let b = 0;
  for (let k = 1; ; k++) {
    const e = encounterRange(k).end;
    if (e >= d) return b;
    const u = Math.min(1, (d - e) / S.tierRamp);
    b += S.tierStep * u * u * (3 - 2 * u);
  }
}

/** Length (m) of the Victory Breather after encounter k: 3 s at the pace it ends on. */
export function recoverLength(k: number): number {
  const B = Tuning.biomes;
  const e = encounterRange(k).end;
  const nextWarp = (Math.floor(e / B.length) + 1) * B.length - B.warpBefore;
  return Math.max(0, Math.min(Tuning.sentinel.recoverSeconds * Math.min(Tuning.sentinel.maxSpeed, baseSpeedForDistance(e) + tierBonusAt(e)), nextWarp - e));
}

/** Run speed for a distance travelled: log curve + permanent Sentinel tier bumps, capped. */
export function speedForDistance(d: number): number {
  return Math.min(Tuning.sentinel.maxSpeed, baseSpeedForDistance(d) + tierBonusAt(d));
}

/** District index (unbounded) — `% Tuning.biomes.count` for the biome. */
export const districtAt = (d: number): number => Math.max(0, Math.floor(d / Tuning.biomes.length));
/**
 * Which biome district 0 is. Runs begin in the biome the last one ended in (the home diorama
 * stands there too), so the whole district schedule is rotated by this; pacing is by distance and
 * does not move with it.
 */
let biomeShift = 0;
export const setBiomeShift = (n: number): void => {
  biomeShift = ((Math.floor(n) % Tuning.biomes.count) + Tuning.biomes.count) % Tuning.biomes.count;
};
/** Biome (0..count−1) of district number `k`. */
export const biomeOfDistrict = (k: number): number => (Math.max(0, k) + biomeShift) % Tuning.biomes.count;
export const biomeAt = (d: number): number => biomeOfDistrict(districtAt(d));

/** Inside the warp tunnel geometry (±tunnelHalf around a boundary)? */
export function inWarpTunnel(d: number): boolean {
  const B = Tuning.biomes;
  const k = Math.round(d / B.length);
  return k >= 1 && Math.abs(d - k * B.length) < B.tunnelHalf;
}

// ------------------------------------------------------------------ split gates

/** Split Gate distances in district `n` (written to `out`); returns how many (0–2). */
export function splitGatesIn(n: number, out: number[]): number {
  const B = Tuning.biomes;
  const P = Tuning.split;
  if (n < 0) return 0;
  const b = n * B.length;
  if (n === 0) {
    out[0] = P.firstGate;
    return 1;
  }
  if (b % Tuning.sentinel.every === 0) return 0; // Sentinel district: the boss is the set piece
  out[0] = b + P.offsets[0];
  out[1] = b + P.offsets[1];
  return 2;
}

const _g: number[] = [0, 0];

/** The gate whose zone [G − approach, G + vault + exit) contains `d`, or −1. */
export function splitGateAt(d: number): number {
  const P = Tuning.split;
  const n = splitGatesIn(Math.floor(d / Tuning.biomes.length), _g);
  for (let i = 0; i < n; i++) if (d >= _g[i] - P.approach && d < _g[i] + P.vault + P.exit) return _g[i];
  return -1;
}

/** Gate G if `d` is alongside its divider (G − 2 … G + vault), else −1. */
export function vaultGateAt(d: number): number {
  const g = splitGateAt(d);
  return g >= 0 && d >= g - 2 && d <= g + Tuning.split.vault ? g : -1;
}

/** Would a lane change `from → to` at distance `d` cross a vault divider? */
export function dividerBlocks(from: number, to: number, d: number): boolean {
  const L = Tuning.split.lane;
  return (from === L) !== (to === L) && vaultGateAt(d) >= 0;
}

/** The next gate that is not yet fully behind `d` (searches a few districts ahead), or −1. */
export function upcomingSplitGate(d: number): number {
  const P = Tuning.split;
  const n0 = Math.max(0, Math.floor(d / Tuning.biomes.length));
  for (let n = n0; n < n0 + 4; n++) {
    const c = splitGatesIn(n, _g);
    for (let i = 0; i < c; i++) if (_g[i] + P.vault + P.exit > d) return _g[i];
  }
  return -1;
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
      const rec = recoverLength(b / S.every);
      if (d >= e.end && d < e.end + rec) return { kind: 'recover', start: e.end, end: e.end + rec, k: b / S.every };
    }
  }
  const P = Tuning.split;
  const g = splitGateAt(d);
  if (g >= 0) return { kind: 'split', start: g - P.approach, end: g + P.vault + P.exit, k: 0 };
  // Normal: runs until the next warp (or split gate approach) begins.
  let next = (Math.floor((d + B.warpBefore) / B.length) + 1) * B.length - B.warpBefore;
  const n = splitGatesIn(Math.floor(d / B.length), _g);
  for (let i = 0; i < n; i++) {
    const zs = _g[i] - P.approach;
    if (zs > d && zs < next) next = zs;
  }
  return { kind: 'normal', start: d, end: next, k: 0 };
}
