import { LANE, Tuning } from '../config/Tuning';
import { clamp, smoothstep } from '../core/MathUtil';
import { FORK, currentHi, currentLo, currentSlope, currentX, currentY, wallOmega } from '../world/Fork';
import { canopyHi, canopyLo, canopyWall, canopyX, canopyY } from '../world/Spillway';

const W = Tuning.wind;
const G = Tuning.gear;

/** What the two wearables of the air change, as the flight reads them. */
export interface FlightGear {
  brooch: boolean;
  clasp: boolean;
}

/** One stretch of moving air: its easy line, the height it holds her at, its walls, and where every flight has joined the line. */
export interface Air {
  x(d: number): number;
  y(d: number, u: number): number;
  lo(d: number): number;
  hi(d: number): number;
  wall(d: number): number;
  join: number;
}
/** The wind over the gorge (Phase 5) and the air over the spillway's crest (Phase 6). */
export const WIND_AIR: Air = { x: currentX, y: currentY, lo: currentLo, hi: currentHi, wall: wallOmega, join: FORK.join };
export const CANOPY_AIR: Air = { x: canopyX, y: canopyY, lo: canopyLo, hi: canopyHi, wall: canopyWall, join: 594 };

/**
 * Flying the wind route, one fixed step at a time (Phase 5). Phase 6 flies the same model in a second air.
 *
 * The current carries her: along the route at the running speed, sideways along its easy line and at its height, all by
 * itself. What the player adds is `w`, her speed across the current. Holding a turn pushes it up to a steady slip;
 * letting go leaves her drifting until the air has taken it up. The walls of the current turn her back, softly over the
 * gorge and firmly as they close in on the bridge, so there is no steering that misses the deck. Hands off is a good landing.
 *
 * Only numbers in, only numbers out (no scene, no random, no clock): the same inputs give the same flight, which is
 * what the comparison of the wearables rests on.
 */
export class Flight {
  active = false;
  /** Seconds since the take-off, and the metre it was made at. */
  t = 0;
  d0 = 0;
  /** Right of the easy line (m), and the speed across the current (m/s, + = right). */
  u = 0;
  w = 0;
  x = 0;
  /** Sideways speed over the deck (m/s). */
  vx = 0;
  y = 0;
  vy = 0;
  /** −1 … 1: what is being held right now. */
  steer = 0;
  /** How far she leans into it: ±1 an ordinary turn, up to ±`bankGain` in a deep bank. */
  bank = 0;
  /** Seconds the present turn has been held. */
  hold = 0;
  /** Where the present (or last) turn to the right began, for the record of late turns. */
  turnD = 0;
  /** Furthest right of the easy line so far. */
  reach = 0;
  /** The air she is in, and how far under its line a weak throw leaves her (m): the canopy only holds her as high as she came. */
  air: Air = WIND_AIR;
  sink = 0;
  private o0 = 0;
  private dir = 0;

  reset(): void {
    this.active = false;
    this.t = this.d0 = this.u = this.w = this.x = this.vx = this.y = this.vy = 0;
    this.steer = this.bank = this.hold = this.turnD = this.reach = this.sink = this.o0 = this.dir = 0;
  }

  begin(x: number, y: number, d: number, vx: number): void {
    this.reset();
    this.active = true;
    this.air = WIND_AIR;
    this.d0 = d;
    this.x = x;
    this.y = y;
    this.vy = W.rampV;
    this.o0 = x - currentX(d);
    // A lane change still settling goes with her; nothing faster than an ordinary turn does.
    this.w = clamp(vx, -3, 3);
  }

  /** Into the canopy air (Phase 6): thrown up at `vy`, carried across at `w` by whatever threw her, to `sink` under its line. */
  rise(x: number, y: number, d: number, vy: number, w: number, sink = 0): void {
    this.reset();
    this.active = true;
    this.air = CANOPY_AIR;
    this.d0 = d;
    this.x = x;
    this.y = y;
    this.vy = vy;
    this.o0 = x - CANOPY_AIR.x(d);
    this.w = w;
    this.sink = sink;
  }

  /** The middle of her own current: it leads from wherever she took off into the one easy line. */
  line(d: number): number {
    return this.air.x(d) + this.o0 * (1 - smoothstep(this.d0, this.air.join, d));
  }

  /** Advance by `dt` to track distance `d` at forward speed `v`, steering `s` (−1 left … 1 right). */
  step(s: number, d: number, v: number, gear: FlightGear, dt: number): void {
    this.t += dt;
    this.steer = s;
    const dir = Math.sign(s);
    if (dir !== this.dir) {
      this.dir = dir;
      this.hold = 0;
      if (dir > 0) this.turnD = d;
    }
    if (dir !== 0) this.hold += dt * Math.abs(s);

    // --- Across the current.
    const deep = gear.brooch ? 1 + (G.bankGain - 1) * smoothstep(G.bankFrom, G.bankTo, this.hold) : 1;
    const held = s * this.w < 0 ? W.turnTau : W.holdTau;
    const free = gear.clasp ? G.claspTau : W.driftTau;
    const tau = free + (held - free) * Math.abs(s);
    let a = W.push * deep * s - this.w / tau;
    if (s === 0) a -= W.centre * this.u;
    const hi = this.air.hi(d);
    const lo = this.air.lo(d);
    const over = this.u > hi ? this.u - hi : this.u < lo ? this.u - lo : 0;
    if (over !== 0) {
      const om = this.air.wall(d);
      a -= om * om * over + 2 * om * this.w * (this.w * over > 0 ? 1 : 0.6);
    }
    this.w += a * dt;
    this.u += this.w * dt;
    if (this.u > this.reach) this.reach = this.u;
    const x0 = this.x;
    this.x = this.line(d) + this.u;
    this.vx = dt > 0 ? (this.x - x0) / dt : 0;
    this.bank += (deep * s - this.bank) * Math.min(1, dt * 9);

    // --- Up and down: thrown by the leaf, held by the air.
    const om = W.liftOmega;
    this.vy += (om * om * (this.air.y(d, this.u) - this.sink - this.y) - 2 * om * this.vy) * dt;
    this.y += this.vy * dt;
    void v;
  }

  /** Over the side rather than over the deck: what makes a landing a rough one. */
  static wide(x: number): boolean {
    return Math.abs(x) > LANE + 1.5;
  }
}

/** How fast the easy line itself is carrying her sideways (m/s): for the picture, not for the flight. */
export const carry = (d: number, v: number): number => currentSlope(d) * v;
