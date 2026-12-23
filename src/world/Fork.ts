import { clamp, smoothstep } from '../core/MathUtil';
import { LANE } from '../config/Tuning';

/**
 * The fork on the viaduct (Phase 5): where the bridge and the wind route part and meet again, and the shape of the
 * current between them. Lane space throughout, so the simulation that flies it and the leaves that show it read the
 * same line.
 *
 * In order: the 208 m thorns, the leaf ramp beside the right lane with its long take-off window, the 234 m arch (the
 * bridge's, passed by well clear of it), the bend with the stamp on its outside, and the deck again from 266 m, 20 m
 * and more before the 290 m row.
 */
export const FORK = {
  /** The spillway and its paddle, on the right-hand rail. */
  gate: 206,
  /** A jump from the right lane between these is a take-off. Not jumping is staying on the bridge. */
  from: 210,
  to: 231,
  lane: 1,
  /** Every flight has joined the easy line by here, wherever it began. */
  join: 244,
  /** The stamp: on the outside of the bend, this far right of the easy line. */
  stampD: 251,
  stampU: 5.2,
  /** The deck can be touched again from here; by `end` both routes are one. */
  deck: 266,
  end: 277,
  /** What the bridge route owns runs up to here. */
  split: 210,
} as const;

/** Right end of the bend, and where the current has brought her back over the right lane. */
const OUT = 7.4;
const HOME = LANE;

/** The middle of the current: the easy line, hands off. */
export function currentX(d: number): number {
  const out = smoothstep(FORK.from, 240, d);
  const back = smoothstep(245, 269, d);
  return HOME + (OUT - HOME) * (out - back);
}

/** How fast the easy line moves sideways per metre run. */
export function currentSlope(d: number): number {
  return (currentX(d + 0.25) - currentX(d - 0.25)) * 2;
}

/** Height of the easy line above the deck. */
const HIGH = 4.2;
/** The outside of the bend rises: going for the stamp is a wider and a higher arc, and a later landing. */
const OUTER_LIFT = 0.26;

/** Height the air holds her at, `u` metres right of the easy line. Below the deck past the landing, so she always comes down. */
export function currentY(d: number, u: number): number {
  const lift = HIGH + OUTER_LIFT * clamp(u, 0, 6) - 0.12 * Math.max(0, -u - 3);
  // The stamp's height is held a little longer out there than in the middle.
  const late = 0.45 * clamp(u, 0, 5);
  return lift * (1 - smoothstep(248 + late, 267 + late, d)) - 2.6 * smoothstep(258 + late, 274 + late, d);
}

/**
 * The walls of the current, as offsets from the easy line. Wide over the gorge; toward the landing they close in on the
 * bridge (the easy line is the right lane by then, so −4 is the left one).
 */
export function currentLo(d: number): number {
  return -7 + 2.7 * smoothstep(246, 264, d);
}
export function currentHi(d: number): number {
  return 6.2 - 5.9 * smoothstep(250, 264, d);
}
/** How firmly a wall turns her back (rad/s). */
export function wallOmega(d: number): number {
  return 2.2 + 3.1 * smoothstep(248, 262, d);
}

/** Where the bridge's own coins and stones lie between the fork and the landing (Expedition). */
export const BRIDGE_LINE = {
  /**
   * The small jump after the 234 m roll: centre and right, the left lane stays open. It stands where a vine-cuff sweep
   * from that roll is running out as she lands, so what is left of the fan belongs to whoever leaves the landing at a dash.
   */
  hop: 252,
  /** First row of the coin fan. */
  fan: 255.2,
  step: 2,
  rows: 8,
  /** A brass drone over the left lane where both routes are one: a dash off the landing goes through it. */
  drone: 275.8,
} as const;

/**
 * The wind's eddies (Phase 5, glider round): three rings of turning air on the line a good pilot flies, left of the
 * easy line, across it, and out toward the bend, each one a link in the Flow chain. Hands off misses them all; the coin
 * weave brushes the first two; the third sits on the way out to the brass leaf, so the best line takes all three and
 * the leaf. The sail clasp and the wind brooch make them easier to thread; nothing worn is needed for any of them.
 */
export const EDDIES: readonly { readonly d: number; readonly u: number }[] = [
  { d: 227, u: -1.2 },
  { d: 237.5, u: 1.6 },
  { d: 245.5, u: 3.6 },
];
/** How far from an eddy's middle (m, across and up) still counts as through it. */
export const EDDY_R = 1.05;
export const EDDY_UP = 1.4;
export const eddyX = (i: number): number => currentX(EDDIES[i].d) + EDDIES[i].u;
export const eddyY = (i: number): number => currentY(EDDIES[i].d, EDDIES[i].u);

/** The bridge's own links in the chain (Phase 5, glider round): the roll under its arch, and the hop over its stones. */
export const BRIDGE_ARCH = 234;

/** How much of the wind route is in the air to be seen (0 … 1): its coins and its stamp come with the leaves (`ForkView`). */
export const ForkLook = { air: 0 };
