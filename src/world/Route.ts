import { LANE, Tuning } from '../config/Tuning';
import { FULL_X, SPAN_STONE, type Course } from './Course';
import { Ob } from './Obstacles';

/**
 * The authored opening of every run — about thirty seconds, laid out by hand:
 *
 *   −46 … 96 m   Garden entrance: a paved walk between lawns, hedges, cypresses and ruined
 *                masonry, under overhanging oaks and through a broken monumental gate (≈ 40 m).
 *    96 … 330 m  The viaduct: the garden plateau ends at a cliff and the path crosses a deep,
 *                layered valley on a two-tier arched bridge. The Conservatory is in view ahead-right.
 *   330 … 342 m  The broken end: the last bay has fallen. Bounce-Mushrooms on the lip throw the
 *                runner across (hold jump to glide).
 *   342 … 480 m  The Conservatory terrace: a paved plaza on the headland beside the glasshouse.
 *
 * After that the procedural course takes over. Everything here is fixed (no randomness), so the
 * section plays — and photographs — the same every time.
 */
export const ROUTE = {
  gardenEnd: 96,
  lip: 330,
  landing: 342,
  terraceEnd: 480,
  /** Conservatory placement (track distance of the rotunda, lateral offset, floor height). */
  hall: { d: 486, x: 64, y: 4.1, rot: 0, scale: 1.3 },
  valleyY: -74,
} as const;

export type Region = 'garden' | 'bridge' | 'gap' | 'terrace' | 'wild';

export function regionAt(d: number): Region {
  if (d < ROUTE.gardenEnd) return 'garden';
  if (d < ROUTE.lip) return 'bridge';
  if (d < ROUTE.landing) return 'gap';
  if (d < ROUTE.terraceEnd) return 'terrace';
  return 'wild';
}

/** Lay the authored section into the course. Returns where the procedural generator continues. */
export function layRoute(c: Course): number {
  const P = Tuning.player;
  c.addSpan(-46, ROUTE.lip, -FULL_X, FULL_X, 0, SPAN_STONE);
  c.addSpan(ROUTE.landing, ROUTE.terraceEnd, -FULL_X, FULL_X, 0, SPAN_STONE);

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

  // --- Terrace: a relic for the landing, then a gentle run past the Conservatory.
  c.addPick(358, 0, 1.15, true);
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
  return ROUTE.terraceEnd;
}
