import { LANE, Tuning } from '../config/Tuning';
import { FULL_X, LANE_HALF, SPAN_IRON, SPAN_STONE, type Course } from './Course';
import { Ob } from './Obstacles';
import { PLAN } from './Plan';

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

/** Lay the authored section into the course. Returns where the procedural generator continues. */
export function layRoute(c: Course): number {
  const P = Tuning.player;
  c.addSpan(-46, ROUTE.lip, -FULL_X, FULL_X, 0, SPAN_STONE);
  c.addSpan(ROUTE.landing, PLAN.cistern0, -FULL_X, FULL_X, 0, SPAN_STONE);

  const line = (lane: number, d0: number, n: number, step = 2.3, y = 0.9): void => {
    for (let i = 0; i < n; i++) c.addPick(d0 + i * step, lane * LANE, y);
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
  line(1, 136, 9, 2.4);
  c.addOb(Ob.Arch, 182, 0);
  c.addOb(Ob.Hurdle, 182, -1);
  line(1, 172, 5);
  c.addOb(Ob.Hurdle, 208, 1);
  c.addOb(Ob.Hurdle, 208, -1);
  line(0, 200, 5);
  for (let l = -1; l <= 1; l++) c.addOb(Ob.Arch, 234, l);
  line(0, 228, 3, 2.2, 0.5);
  line(-1, 248, 8, 2.4);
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
  c.addOb(Ob.Hurdle, 622, -1);
  c.addOb(Ob.Hurdle, 622, 1);
  line(-1, 606, 5);
  line(1, 606, 5);
  line(-1, 632, 7, 2.4);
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
