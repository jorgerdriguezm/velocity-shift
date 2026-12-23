import { LANE, Tuning } from '../config/Tuning';
import { HANDLES } from '../meta/Expedition';
import { BRIDGE, FULL_X, LANE_HALF, SHARED, SPAN_IRON, SPAN_STONE, SPILLWAY, WIND, type Course } from './Course';
import { BRIDGE_LINE, FORK, currentX, currentY } from './Fork';
import { Ob } from './Obstacles';
import { PLAN } from './Plan';
import { BRICK, DOOR_UP, DRY, HOOP, ROOTS, SPILL, canopyX, canopyY, surfaceAt, type SurfacePoint } from './Spillway';

/**
 * The authored route of every run — about fifty seconds, laid out by hand:
 *
 *   −46 … 96 m   The garden: a paved walk under the uneven canopy of a monumental tree, rills behind
 *                railings either side, out through the exit pylons into the sun.
 *    96 … 330 m  The viaduct: the plateau ends at a cliff and the path swings out across the gorge
 *                in an S-bend — under the aqueduct beside its lift wheel at 175 m, then round toward
 *                the glasshouse on the headland.
 *   330 … 342 m  The broken end: the last bay has fallen. Bounce-Mushrooms on the lip throw the
 *                runner across the spillway (hold jump to glide).
 *   342 … 484 m  The terrace and grounds: a relic on the landing sends a pulse down the brass pipes
 *                and opens the flowers on the portico.
 *   484 … 746 m  Inside the glasshouse: the gallery under its ribs, past the great wheel; the
 *                rotunda and its hanging tree; out across the open cistern. From 598 m a mushroom in
 *                the centre lane lifts the runner to an iron walkway (a relic under the tree, then a
 *                boost ring and a glide over the water); the paving below is always a safe way through.
 *   746 … 780 m  The causeway out over the canyon, where the endless course takes over.
 *
 * Everything here is fixed (no randomness), so the section plays — and photographs — the same every time.
 */
export const ROUTE = {
  gardenEnd: PLAN.gardenEnd,
  lip: PLAN.lip,
  landing: PLAN.landing,
  /** End of open-air paving on the headland: the receiving gate. */
  terraceEnd: PLAN.gate,
  hallEnd: PLAN.courtEnd,
  end: PLAN.end,
  valleyY: PLAN.valleyY,
} as const;

/** Half-width of a cistern causeway: lane-wide stone with open water between the lanes. */
export const CAUSEWAY_HALF = 0.85;

export type Region = 'garden' | 'bridge' | 'gap' | 'terrace' | 'hall' | 'wild';

export function regionAt(d: number): Region {
  if (d < ROUTE.gardenEnd) return 'garden';
  if (d < ROUTE.lip) return 'bridge';
  if (d < ROUTE.landing) return 'gap';
  if (d < ROUTE.terraceEnd) return 'terrace';
  if (d < ROUTE.hallEnd) return 'hall';
  return 'wild';
}

/**
 * Lay the authored section into the course. Returns where the procedural generator continues.
 *
 * `handles` (an Expedition whose waterwheel is still stalled) hangs the valve handle in the right
 * lane beside the lift wheel, in place of the coin there, and a second one on the terrace.
 *
 * `expedition` (Phase 5) gives the bridge its own line between the fork and the landing (a small jump, a fan of
 * coins after the 234 m roll, a brass drone and two lines of coins where both routes meet) and marks those metres as the bridge's. With neither, this is the
 * original route, coin for coin: Endless.
 */
export function layRoute(c: Course, handles = false, expedition = false, gate = false): number {
  const P = Tuning.player;
  // The same walk in three pieces that join on the paving's own seams (4 m flags from −46).
  if (expedition) {
    const a = c.addSpan(-46, FORK.split, -FULL_X, FULL_X, 0, SPAN_STONE);
    const b = c.addSpan(FORK.split, FORK.deck, -FULL_X, FULL_X, 0, SPAN_STONE, BRIDGE);
    const e = c.addSpan(FORK.deck, ROUTE.lip, -FULL_X, FULL_X, 0, SPAN_STONE);
    if (a && b && e) a.into = b.from = b.into = e.from = true;
  } else c.addSpan(-46, ROUTE.lip, -FULL_X, FULL_X, 0, SPAN_STONE);
  c.addSpan(ROUTE.landing, PLAN.cistern0, -FULL_X, FULL_X, 0, SPAN_STONE);

  const line = (lane: number, d0: number, n: number, step = 2.3, y = 0.9, route = SHARED): void => {
    for (let i = 0; i < n; i++) c.addPick(d0 + i * step, lane * LANE, y, false, false, route);
  };
  const arc = (lane: number, d: number, v: number): void => {
    for (let i = -2; i <= 2; i++) c.addPick(d + i * v * 0.11, lane * LANE, 0.95 + 1.35 * (1 - (i * i) / 5.5));
  };

  // --- Garden: a calm start, then the first fallen columns to hop.
  line(0, 9, 8);
  c.addOb(Ob.Hurdle, 60, 0);
  arc(0, 60, 14);
  line(-1, 66, 4);
  c.addOb(Ob.Hurdle, 80, -1);
  c.addOb(Ob.Hurdle, 80, 1);
  line(0, 76, 5);

  // --- Viaduct.
  for (let l = -1; l <= 1; l++) c.addOb(Ob.Hurdle, 122, l);
  arc(0, 122, 14.5);
  if (handles) {
    // The same line of coins leads to the handle and on past it.
    for (let i = 0; i < 9; i++) if (Math.abs(136 + i * 2.4 - HANDLES.bridge.d) > 0.1) c.addPick(136 + i * 2.4, LANE, 0.9);
    c.addPick(HANDLES.bridge.d, HANDLES.bridge.lane * LANE, 1.05, false, true);
  } else line(1, 136, 9, 2.4);
  c.addOb(Ob.Arch, 182, 0);
  c.addOb(Ob.Hurdle, 182, -1);
  line(1, 172, 5);
  c.addOb(Ob.Hurdle, 208, 1);
  c.addOb(Ob.Hurdle, 208, -1);
  line(0, 200, 5);
  const own = expedition ? BRIDGE : SHARED;
  for (let l = -1; l <= 1; l++) c.addOb(Ob.Arch, 234, l, 0, own);
  line(0, 228, 3, 2.2, 0.5, own);
  if (expedition) {
    // Roll, hop, fan: close enough to chain at the running speed, with the left lane open all the way.
    const B = BRIDGE_LINE;
    c.addOb(Ob.Hurdle, B.hop, 0, 0, BRIDGE);
    c.addOb(Ob.Hurdle, B.hop, 1, 0, BRIDGE);
    for (let i = 0; i < B.rows; i++) {
      const x = Math.min(1, i / 2) * LANE;
      const d = B.fan + i * B.step;
      if (i !== 1) c.addPick(d, 0, 0.9, false, false, BRIDGE);
      if (i > 0) for (const s of [-1, 1]) c.addPick(d, s * x, 0.9, false, false, BRIDGE);
    }
    // Where the two routes are one again: down the middle, past the landing; and on the left, coins behind the drone.
    line(0, 272, 4, 2.4);
    c.addOb(Ob.Drone, B.drone, -1, 0, BRIDGE);
    line(-1, 278.2, 3, 2.1);
  } else line(-1, 248, 8, 2.4);
  c.addOb(Ob.Hurdle, 290, 0);
  c.addOb(Ob.Arch, 290, 1);
  line(-1, 284, 4);

  // --- The broken end: a Bounce-Mushroom in every lane on the lip, coins tracing the throw.
  const md = ROUTE.lip - 1.6;
  const v = 15.6;
  for (let l = -1; l <= 1; l++) {
    c.addOb(Ob.Mushroom, md, l);
    for (let i = 1; i <= 6; i++) {
      const t = i * 0.13;
      c.addPick(md - 1 + v * t, l * LANE, 0.9 + P.bounceV * t - 0.5 * P.gravity * t * t);
    }
  }
  line(0, 306, 6, 2.6);

  // --- Terrace: the relic on the landing, then a gentle run up to the portico.
  c.addPick(PLAN.relic, 0, 1.15, true);
  line(-1, 366, 5);
  line(1, 366, 5);
  // The second chance: three clear lanes here, the next stone 14 m on.
  if (handles) c.addPick(HANDLES.terrace.d, HANDLES.terrace.lane * LANE, 1.05, false, true);
  c.addOb(Ob.Hurdle, 392, 0);
  arc(0, 392, 16);
  c.addOb(Ob.Arch, 418, -1);
  c.addOb(Ob.Hurdle, 418, 1);
  line(0, 412, 5);
  c.addOb(Ob.Hurdle, 446, -1);
  c.addOb(Ob.Hurdle, 446, 0);
  line(1, 440, 6);
  // Under the flowers and through the gate: nothing to dodge, coins down the middle.
  line(0, 462, 12, 2.4);
  // Phase 6: the brass flower that winds the water gate, for whoever comes without the relic.
  if (gate) {
    const h = c.addPick(SPILL.handle.d, SPILL.handle.lane * LANE, 1.05, false, true);
    if (h) h.gate = true;
  }

  if (expedition) layGallery(c, line, arc);
  else {
    // --- The gallery.
    c.addOb(Ob.Hurdle, 512, -1);
    c.addOb(Ob.Hurdle, 512, 0);
    line(1, 504, 7);
    c.addOb(Ob.Arch, 540, 1);
    c.addOb(Ob.Hurdle, 540, -1);
    line(0, 532, 7);
    for (let l = -1; l <= 1; l++) c.addOb(Ob.Hurdle, 568, l);
    arc(0, 568, 17);
    line(1, 576, 6, 2.4);
  }
  // --- The high route: a mushroom in the centre lane, an iron walkway through the rotunda.
  const HIGH = Tuning.course.highY;
  const up = 598;
  const walkEnd = 676;
  const vg = 17.2;
  c.addOb(Ob.Mushroom, up, 0);
  c.addSpan(up + 3, walkEnd, -LANE_HALF, LANE_HALF, HIGH, SPAN_IRON);
  for (let i = 1; i <= 4; i++) {
    const t = i * 0.085;
    c.addPick(up - 1 + vg * t, 0, 0.9 + P.bounceV * t - 0.5 * P.gravity * t * t);
  }
  for (let d = up - 1 + vg * 0.82; d < walkEnd - 4; d += 2.4) if (Math.abs(d - PLAN.rotunda) > 2) c.addPick(d, 0, HIGH + 0.9);
  // The reward hangs under the cradled tree, at the very centre of the dome.
  c.addPick(PLAN.rotunda, 0, HIGH + 1.15, true);
  // Jumping off the end meets a boost ring that carries a glide right across the cistern.
  c.addOb(Ob.Ring, walkEnd + vg * 0.28, 0, HIGH + 2.0);
  for (let i = 1; i <= 8; i++) c.addPick(walkEnd + vg * (0.28 + i * 0.17), 0, HIGH + 2.6 - i * 0.28);

  // --- The low route: always a safe way through, with something to do.
  if (expedition) {
    // (Clear from the second valve to here: that is where the tree opens over her.)
    // And the pair of stones is far enough on for whoever comes down out of the canopy just before them.
    c.addOb(Ob.Hurdle, 646, -1);
    c.addOb(Ob.Hurdle, 646, 1);
    arc(-1, 646, 17);
    line(-1, 626, 4, 2.4);
  } else {
    c.addOb(Ob.Hurdle, 622, -1);
    c.addOb(Ob.Hurdle, 622, 1);
    line(-1, 606, 5);
    line(1, 606, 5);
    line(-1, 632, 7, 2.4);
  }
  c.addOb(Ob.Hurdle, 658, 1);
  c.addOb(Ob.Hurdle, 658, 0);
  line(-1, 652, 6);

  // --- The cistern: three stone causeways side by side over the open water, then the court.
  for (let l = -1; l <= 1; l++) c.addSpan(PLAN.cistern0, PLAN.cistern1, l * LANE - CAUSEWAY_HALF, l * LANE + CAUSEWAY_HALF, 0, SPAN_STONE);
  line(-1, 686, 12, 2.6);
  line(1, 686, 12, 2.6);
  c.addSpan(PLAN.cistern1, PLAN.end, -FULL_X, FULL_X, 0, SPAN_STONE);
  c.addOb(Ob.Hurdle, 736, 0);
  arc(0, 736, 17.5);
  line(1, 752, 8, 2.6);
  line(-1, 752, 8, 2.6);
  return PLAN.end;
}

type Line = (lane: number, d0: number, n: number, step?: number, y?: number, route?: number) => void;
type Arc = (lane: number, d: number, v: number) => void;

/**
 * The gallery of an Expedition (Phase 6), 490 … 676 m. The stone path is whole in every state of the island: three lanes,
 * the same stones to hop and roll as before, moved only where the spillway's lip, its pool and the roots now stand. What
 * lies on the stone beside the ride belongs to the bridge's owner (whoever is on her feet), so the water never runs into it.
 */
function layGallery(c: Course, line: Line, arc: Arc): void {
  // The sluice over the left lane: low, hinged, and the way in when the water runs.
  const sluice = c.addOb(Ob.Arch, SPILL.arch, SPILL.lane);
  if (sluice) sluice.soft = sluice.own = true;
  c.addOb(Ob.Hurdle, 512, 0, 0, BRIDGE);
  line(1, 504, 7, 2.3, 0.9, BRIDGE);
  for (const a of DRY) c.addOb(Ob.Arch, a.d, a.lane, 0, BRIDGE);
  c.addOb(Ob.Hurdle, 540, -1, 0, BRIDGE);
  line(0, 532, 7, 2.3, 0.9, BRIDGE);
  c.addOb(Ob.Hurdle, 568, 1, 0, BRIDGE);
  arc(1, 568, 17);
  line(1, 576, 6, 2.4);
  // The short way from the pool to the first valve is bricked up: dash off the landing and through, or go round behind it.
  // It stands in a doorway: whoever is still in the air when she dashes meets the lintel (a stumble, no more).
  c.addOb(Ob.Cracked, BRICK.d, BRICK.lane);
  const door = c.addOb(Ob.Arch, BRICK.d, BRICK.lane, DOOR_UP);
  if (door) {
    door.soft = door.own = true;
    door.roll = 2;
  }
  for (const x of [-0.55, 0.55]) for (let i = 0; i < 3; i++) c.addPick(577 + i * 1.8, x, 0.9);

  // --- The roots: a valve, a root to roll under, a valve; and a compact fan for whoever comes out of the roll.
  const root = c.addOb(Ob.Arch, ROOTS.arch, -1);
  if (root) root.own = true;
  for (let i = 0; i < 6; i++) {
    c.addPick(608.5 + i * 2, -LANE, 0.9);
    if (i > 1 && i < 5) for (const s of [-1, 1]) c.addPick(608.5 + i * 2, -LANE + s * Math.min(1.5, 0.6 + i * 0.45), 0.9);
  }
}

/** The counter-line: how far up the wall it lies, every 1.2 m from just behind the last mark. */
const SWEEP = [2.6, 1.75, 0.95, 0.3, -0.35, -0.85, -1.15, -1.35, -1.4];

/**
 * The water's own things, laid when the spillway runs on this approach (Phase 6): the ribbon high on the wall, the low
 * line along the kerb with its hoop, the counter-line across, and what hangs in the air over the crest. The ribbon is what a
 * held turn gives; the counter-line is the cut's: from the top of the wall an ordinary turn comes down past it.
 */
export function openSpill(c: Course): void {
  const s: SurfacePoint = { x: 0, y: 0, tilt: 0 };
  const on = (d: number, u: number): void => {
    surfaceAt(d, u, s);
    c.addPick(d, s.x + 0.85 * Math.sin(s.tilt), s.y + 0.85 * Math.cos(s.tilt), false, false, SPILLWAY);
  };
  // Hands off: a few along the line the water itself takes.
  for (let i = 0; i < 4; i++) on(508.5 + i * 2.4, 0.15 + i * 0.12);
  // High: up the wall and along it to the crest.
  for (let i = 0; i < 9; i++) on(521 + i * 2.2, 2.5 + 0.9 * Math.min(1, i / 3));
  for (let i = 0; i < 4; i++) on(545 + i * 2.2, 3.3 - i * 0.12);
  // Low: along the kerb, the hoop, and then the counter-line: a sweep of coins from the last mark straight across the wall to
  // the kerb, there to be read from the bank. An ordinary turn off the top comes down well behind it; only a cut follows it.
  for (let i = 0; i < 4; i++) on(521 + i * 2.2, -0.75);
  surfaceAt(HOOP.d, 0, s);
  const hoop = c.addOb(Ob.Arch, HOOP.d, 0, s.y, SPILLWAY);
  if (hoop) {
    hoop.x = s.x + HOOP.dx;
    hoop.soft = hoop.own = true;
  }
  for (let i = 0; i < 9; i++) on(543.4 + i * 1.2, SWEEP[i]);
  for (let i = 2; i < 7; i++) on(543.4 + i * 1.2, SWEEP[i] - 0.7);
  // The air: the throw off the crest, then out to the crown and home to the walkway.
  const air = (d: number, u: number): void => {
    c.addPick(d, canopyX(d) + u, canopyY(d, u) + 0.75, false, false, SPILLWAY);
  };
  // A ribbon of leaves on the left keeps her there as long as she dares; then the long way over to the crown, and home.
  for (let i = 0; i < 7; i++) air(577 + i * 2.4, -0.5 - 1.1 * Math.min(1, i / 3));
  for (let i = 0; i < 4; i++) air(594.4 + i * 2.5, [0.5, 1.9, 3.2, 4.2][i]);
  for (let i = 0; i < 4; i++) air(607 + i * 2.6, [4.3, 3.2, 1.9, 0.8][i]);
}

/**
 * The wind route's own pickups, hung in the air when the fork opens (Phase 5): an easy weave down the middle of the
 * current, then a second line that leaves it for the outside of the bend, the stamp, and the way back down.
 */
export function openFork(c: Course): void {
  const at = (d: number, u: number): void => {
    c.addPick(d, currentX(d) + u, currentY(d, u) + 0.75, false, false, WIND);
  };
  // Hands off takes the middle ones; a little steering takes them all.
  const weave = [0, -0.9, -1.5, -0.9, 0, 0.9, 1.5];
  weave.forEach((u, i) => at(224 + i * 2.5, u));
  // Out to the stamp: the line to fly, for whoever goes.
  for (const [d, u] of [[242.5, 2.7], [245, 3.7], [247.5, 4.5]] as const) at(d, u);
  const s = c.addPick(FORK.stampD, currentX(FORK.stampD) + FORK.stampU, currentY(FORK.stampD, FORK.stampU) + 0.7, false, false, WIND);
  if (s) s.stamp = true;
  // The easy way home, for whoever does not.
  for (const d of [247, 250, 253]) at(d, 0);
}
