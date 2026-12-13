/**
 * The shared path frame.
 *
 * The simulation runs in lane space: track distance `d`, lateral offset `x`, height `y`. Nothing in
 * the rules, the generator or the collision tests knows the route ever turns. The *picture* is drawn
 * in the runner's frame (runner at the origin, heading −Z), and everything that is placed by track
 * distance goes through this one transform:
 *
 *     lane space (x, d)  →  world (the fixed island)  →  runner frame (what the camera sees)
 *
 * The world is where the authored landscape lives: terrain, the aqueduct, the glasshouse are rigid
 * meshes at fixed world positions, and the whole world group gets the inverse of the runner's pose
 * each frame. Tiles, hazards, pickups, effects and debug boxes are instanced through `Batch`, which
 * samples the same curve per instance — so rails, props, shadows and collision outlines can never
 * drift apart: there is only one path.
 *
 * Heading θ is 0 along −Z and positive toward +X (a right-hand turn). The route is a curvature
 * profile of smooth trapezoids integrated once into a table at boot; outside the table it is straight.
 * The two turns of the Sunwater Crossing cancel, so the endless course beyond the authored section
 * runs on the original heading (and keeps its lighting), 53 m to the right of the garden axis.
 */

interface Turn {
  /** Start and end of the turn (m) and its peak curvature (1/m, + = right). Eased in and out over `ramp`. */
  d0: number;
  d1: number;
  k: number;
  ramp: number;
}

const R1 = 150;
const TURN_IN: Turn = { d0: 104, d1: 192, k: 1 / R1, ramp: 20 };
const SWEEP = TURN_IN.k * (TURN_IN.d1 - TURN_IN.d0 - TURN_IN.ramp);
const TURN_OUT: Turn = { d0: 214, d1: 326, k: -SWEEP / (326 - 214 - 20), ramp: 20 };
export const TURNS: readonly Turn[] = [TURN_IN, TURN_OUT];

const STEP = 0.5;
const D_MIN = -120;
const D_MAX = 420;
const N = Math.round((D_MAX - D_MIN) / STEP) + 1;
const TX = new Float64Array(N);
const TZ = new Float64Array(N);
const TH = new Float64Array(N);

/** Curvature at track distance d (1/m). */
export function curvatureAt(d: number): number {
  let k = 0;
  for (const t of TURNS) {
    if (d <= t.d0 || d >= t.d1) continue;
    const a = Math.min(1, (d - t.d0) / t.ramp, (t.d1 - d) / t.ramp);
    k += t.k * a;
  }
  return k;
}

(function integrate(): void {
  // Heading by the trapezoid rule, position by the midpoint heading: exact enough at 0.5 m steps.
  const i0 = Math.round(-D_MIN / STEP);
  TX[i0] = 0;
  TZ[i0] = 0;
  TH[i0] = 0;
  for (let i = i0 + 1; i < N; i++) {
    const d = D_MIN + i * STEP;
    TH[i] = TH[i - 1] + (curvatureAt(d - STEP) + curvatureAt(d)) * 0.5 * STEP;
    const m = (TH[i - 1] + TH[i]) * 0.5;
    TX[i] = TX[i - 1] + Math.sin(m) * STEP;
    TZ[i] = TZ[i - 1] - Math.cos(m) * STEP;
  }
  for (let i = i0 - 1; i >= 0; i--) {
    TH[i] = 0;
    TX[i] = 0;
    TZ[i] = TZ[i + 1] + STEP;
  }
})();

export interface PathPoint {
  /** World position of the centre line and heading (rad). */
  x: number;
  z: number;
  th: number;
}

/** Centre line of the route at track distance d. */
export function pathAt(d: number, out: PathPoint): PathPoint {
  const f = (d - D_MIN) / STEP;
  if (f <= 0) {
    out.th = TH[0];
    out.x = TX[0] + Math.sin(TH[0]) * (d - D_MIN);
    out.z = TZ[0] - Math.cos(TH[0]) * (d - D_MIN);
    return out;
  }
  if (f >= N - 1) {
    const th = TH[N - 1];
    out.th = th;
    out.x = TX[N - 1] + Math.sin(th) * (d - D_MAX);
    out.z = TZ[N - 1] - Math.cos(th) * (d - D_MAX);
    return out;
  }
  const i = Math.floor(f);
  const t = f - i;
  out.x = TX[i] + (TX[i + 1] - TX[i]) * t;
  out.z = TZ[i] + (TZ[i + 1] - TZ[i]) * t;
  out.th = TH[i] + (TH[i + 1] - TH[i]) * t;
  return out;
}

const _p: PathPoint = { x: 0, z: 0, th: 0 };

export interface WorldPoint {
  x: number;
  z: number;
  /** Yaw (three.js rotation.y) that turns a piece authored facing −Z to face down the track here. */
  ry: number;
}

/** Lane space → world: a point `x` to the right of the centre line at track distance `d`. */
export function trackToWorld(x: number, d: number, out: WorldPoint): WorldPoint {
  pathAt(d, _p);
  out.x = _p.x + Math.cos(_p.th) * x;
  out.z = _p.z + Math.sin(_p.th) * x;
  out.ry = -_p.th;
  return out;
}

/**
 * World → lane space near the route: the track distance of the closest centre-line point and the
 * signed lateral offset from it. Used to shape terrain around the path (never by gameplay).
 */
export function worldToTrack(wx: number, wz: number, out: { d: number; x: number }, hint = -wz): { d: number; x: number } {
  // The route only ever heads within ±27° of −Z, so −z is a good first guess; refine by projection.
  let d = hint;
  for (let i = 0; i < 6; i++) {
    pathAt(d, _p);
    const along = (wx - _p.x) * Math.sin(_p.th) - (wz - _p.z) * Math.cos(_p.th);
    d += along;
    if (Math.abs(along) < 0.01) break;
  }
  pathAt(d, _p);
  out.d = d;
  out.x = (wx - _p.x) * Math.cos(_p.th) + (wz - _p.z) * Math.sin(_p.th);
  return out;
}

/** Where the route straightens for good, and the world offset of everything beyond it. */
export const PATH_END = TURN_OUT.d1;
const _end = pathAt(PATH_END, { x: 0, z: 0, th: 0 });
/** Beyond PATH_END: world x = AXIS_X + lateral, world z = −(d − AXIS_SLIP). */
export const AXIS_X = _end.x;
export const AXIS_SLIP = PATH_END + _end.z;

// ---------------------------------------------------------------------------------------------
// The runner's frame, set once per rendered frame.

export const Frame = {
  /** Track distance of the runner. */
  D: 0,
  /** World position and heading of the runner. */
  x: 0,
  z: 0,
  th: 0,
  cos: 1,
  sin: 0,
  /** True when nothing drawn this frame is on a curved stretch: lane space is already the picture. */
  straight: true,
};

/** How far behind / ahead of the runner anything placed by track distance can be. */
const BEHIND = 140;
const AHEAD = 760;

export function setFrame(D: number): void {
  pathAt(D, _p);
  Frame.D = D;
  Frame.x = _p.x;
  Frame.z = _p.z;
  Frame.th = _p.th;
  Frame.cos = Math.cos(_p.th);
  Frame.sin = Math.sin(_p.th);
  Frame.straight = D - BEHIND > PATH_END || D + AHEAD < TURN_IN.d0;
}

export interface FramePoint {
  x: number;
  z: number;
  /** Extra yaw for a piece that should follow the track. */
  ry: number;
}

/**
 * Lane space → runner frame. `zRel` is the usual `D − d` (negative ahead). The fast path for the
 * straight stretches returns the input unchanged.
 */
export function laneToFrame(x: number, zRel: number, out: FramePoint): FramePoint {
  if (Frame.straight) {
    out.x = x;
    out.z = zRel;
    out.ry = 0;
    return out;
  }
  pathAt(Frame.D - zRel, _p);
  const wx = _p.x + Math.cos(_p.th) * x - Frame.x;
  const wz = _p.z + Math.sin(_p.th) * x - Frame.z;
  out.x = wx * Frame.cos + wz * Frame.sin;
  out.z = -wx * Frame.sin + wz * Frame.cos;
  out.ry = Frame.th - _p.th;
  return out;
}

/** A world direction (x, z) rotated into the runner frame. */
export function worldDirToFrame(dx: number, dz: number, out: { x: number; z: number }): void {
  out.x = dx * Frame.cos + dz * Frame.sin;
  out.z = -dx * Frame.sin + dz * Frame.cos;
}
