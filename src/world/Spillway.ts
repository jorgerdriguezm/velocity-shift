import { clamp, smoothstep } from '../core/MathUtil';
import { LANE } from '../config/Tuning';

/**
 * The spillway (Phase 6): the glazed channel on the left of the glasshouse gallery that the water gate fills, and the air
 * above its crest. Lane space throughout, like `Fork.ts`: the simulation that rides it, the stone and water that show it
 * and the coins that hang over it all read these lines, so none of them can drift from the others.
 *
 * In order: the brass flower handle on the terrace, the water gate beside the glasshouse door, the sluice over the left lane
 * (roll under it and the water has her), the long wall out over the planting, the crest with its lift zone, and then
 * either the air (the crown of leaves, the iron walkway) or the spout (the plunge pool, the root valves).
 */
export const SPILL = {
  /** The brass flower that winds the gate by hand, for whoever did not bring the relic. */
  handle: { d: 462, lane: -1 },
  /** With the relic in hand the gate starts to turn here, on the approach. */
  carry: 440,
  /** The gate itself, beside the path. */
  gate: 478,
  lane: -1,
  /** The sluice arch over the left lane, and where the lip has her once she is under it. */
  arch: 502,
  catch: 503.2,
  /** The lift zone: a jump between these is a take-off into the canopy. */
  lift0: 547,
  lift1: 562,
  /** The channel ends in a spout over the left lane. */
  end: 566,
  /** The plunge pool under it. */
  pool0: 566.4,
  pool1: 578,
} as const;

/** Radius of the outer wall and of the low inner kerb (m). */
export const WALL_R = 3.0;
export const KERB_R = 2.2;
/** Height of the channel bed at the crest. */
const CREST = 1.4;
/** How far out it swings from the left lane, and how much of that it comes back: it ends beside the deck, never over it. */
const OUT = 5.0;
const BACK = 2.35;

/** Where the bed of the channel runs: middle, and height. */
export function spillX(d: number): number {
  return -LANE - OUT * smoothstep(505, 527, d) + BACK * smoothstep(543, 566, d);
}
export function spillY(d: number): number {
  return CREST * smoothstep(508, 546, d);
}
/** How far up the outer wall the channel is built here (arc length from the bed, m), and how far up the kerb. */
export function wallTop(d: number): number {
  return 0.95 + 3.25 * smoothstep(504, 520, d) - 3.05 * smoothstep(559, 565.5, d);
}
/** (Flush with the paving until the channel has left the deck: whoever runs on in the left lane runs over it.) */
export function kerbTop(d: number): number {
  return 0.3 + smoothstep(516, 526, d);
}

/** How far up the wall the water stands at rest (m of arc): it climbs the outer wall where the channel bends. */
export function waterTop(d: number): number {
  return Math.min(wallTop(d) - 0.2, 0.7 + 3.5 * smoothstep(507, 523, d) - 1.4 * smoothstep(554, 564, d));
}

/** Where the roots of the hanging tree drink: water has to come this far before it opens. */
export const TREE_D = 628;

/** The water's front in the spillway: metres along the route it has reached. Dry: far negative; always running: huge. */
export const SpillWater = { front: -1e9 };

export interface SurfacePoint {
  x: number;
  y: number;
  /** Tilt of the surface (rad): + on the outer wall, where it leans her to the right. */
  tilt: number;
}
/** The point of the channel's surface `u` metres up from the bed (+ = up the outer, left wall). */
export function surfaceAt(d: number, u: number, out: SurfacePoint): SurfacePoint {
  const r = u >= 0 ? WALL_R : KERB_R;
  const a = u / r;
  out.x = spillX(d) - r * Math.sin(a);
  out.y = spillY(d) + r * (1 - Math.cos(a));
  out.tilt = a;
  return out;
}

/** A low hoop over the kerb side of the channel: rolled under on the low line, passed well clear of hands off or on the wall. */
export const HOOP = { d: 537, dx: 1.35 } as const;

/** The three marks of the wake (Phase 6): brass reeds up the wall, on the line of a full, patient bank. Metres, and how far up. */
export const MARKS = [
  { d: 521, u: 1.9 },
  { d: 531, u: 3.1 },
  { d: 541, u: 3.3 },
] as const;
export const MARK_R = 0.95;
/** The two low arches on the stone beside it. */
export const DRY = [
  { d: 526, lane: 0 },
  { d: 540, lane: 1 },
] as const;

/**
 * How hard the water presses her up the outer wall (m/s²). Two shapes were built and flown from the same approach
 * (docs/velocity/Phase_06_Expedition.md): one long wall, and two short swells with a slack between them.
 */
export type SwellShape = 'long' | 'double';
export const Swell: { shape: SwellShape } = { shape: 'long' };
export function swell(d: number): number {
  if (Swell.shape === 'double') {
    const one = smoothstep(508, 515, d) * (1 - smoothstep(521, 528, d));
    const two = smoothstep(534, 541, d) * (1 - smoothstep(549, 556, d));
    return 15 * (one + two);
  }
  return 9 * smoothstep(511, 524, d) * (1 - smoothstep(545, 562, d));
}

// --- The air over the crest ------------------------------------------------------------------------------------------

/** The crown of leaves: its middle (metres along, right of the centre line, height of her feet's line through it), and how far off still counts. */
export const CROWN = { d: 604, x: 4.6, y: 7.6, r: 1.35, up: 1.9 } as const;
/** The iron walkway: where the canopy landing begins. */
export const WALK = { from: 601, y: 4.6 } as const;
/** Below the walkway's height and past this, she comes down to the paving instead. */
export const AIR_END = 636;

/** The easy line of the canopy air: from the crest to the walkway, hands off. */
export function canopyX(d: number): number {
  return -5.2 * (1 - smoothstep(552, 594, d));
}
export function canopyY(d: number, u: number): number {
  const lift = 7.3 + 0.12 * clamp(u, 0, 4);
  return lift * (1 - smoothstep(605, 628.5, d)) - 3 * smoothstep(616, 634.5, d);
}
export function canopyLo(d: number): number {
  return -4.4 + 1.5 * smoothstep(604, 620, d);
}
export function canopyHi(d: number): number {
  return 6.3 - 3.4 * smoothstep(606, 623, d);
}
export function canopyWall(d: number): number {
  return 2.4 + 2.2 * smoothstep(604, 618, d);
}

// --- The water's way there and on ---------------------------------------------------------------------------------------

/** The stone ring the gate stands in, beside the path; and the trough from it, through the door, to the sluice. */
export const RING = { d: 480.5, x: -5.7, y: 1.72 } as const;
export function feederX(d: number): number {
  return -5.35 + 0.75 * smoothstep(482, 487, d) + 2.6 * smoothstep(492.5, 501.5, d);
}
/** From the plunge pool the water runs on in the paving, through both valves, to the feet of the tree. */
export function rillX(d: number): number {
  return -LANE + LANE * smoothstep(576.5, 583, d) - LANE * smoothstep(585.5, 594, d);
}
export const RILL_END = 621;
/** The glazed rill down the middle of the iron walkway. */
export const HIGH_RILL = { d0: 601.4, d1: 675, y: 4.6 } as const;
/** Where the tree's own roots come down to the paving, either side of the path. */
export const FEET = { d: 625, x: 3.15 } as const;

// --- The roots -------------------------------------------------------------------------------------------------------

/** The low line, a serpentine the rill draws on the paving: a valve in the middle lane, a root to roll under on the left, a valve behind it. */
export const ROOTS = { valve1: { d: 584, lane: 0 }, arch: 595.5, valve2: { d: 605.5, lane: -1 } } as const;
/** A wall of cracked brick on the short way to the first valve: a dash off the landing goes through it, everyone else goes round. */
export const BRICK = { d: 575, lane: 0 } as const;
/** The brick fills a doorway: its lintel hangs this much higher than the low arches do (m), over a runner's head and under a jumper's. */
export const DOOR_UP = 0.78;
