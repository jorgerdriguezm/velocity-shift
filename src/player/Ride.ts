import { Tuning } from '../config/Tuning';
import { clamp } from '../core/MathUtil';
import { KERB_R, SPILL, WALL_R, kerbTop, surfaceAt, swell, wallTop, type SurfacePoint } from '../world/Spillway';

const R = Tuning.ride;
const G = Tuning.gear;

/** The one wearable the water knows. */
export interface RideGear {
  sash: boolean;
}

/**
 * Riding the spillway, one fixed step at a time (Phase 6).
 *
 * She stands on a real curved surface: `u` is how far up it she is (arc length from the bed, + = up the outer wall), `w`
 * how fast she is climbing. Her weight brings her back to the bed, the water swells against the outer wall and lifts
 * her a little way up it by itself, and holding a turn carries her on up, or down across the bed to the kerb. The water
 * takes her along at the running speed whatever she does, so hands off is a safe ride out through the spout.
 *
 * Like `Flight`: only numbers in, only numbers out.
 */
export class Ride {
  active = false;
  t = 0;
  d0 = 0;
  u = 0;
  w = 0;
  x = 0;
  vx = 0;
  y = 0;
  vy = 0;
  /** Tilt of the surface under her (rad), eased: what her body stands square to. */
  tilt = 0;
  steer = 0;
  /** Seconds the present carve has been held, and which way it goes. */
  hold = 0;
  dir = 0;
  /** Highest up the wall so far (m), and how much of the wall's throw she has gathered (0 … 1): a long smooth bank fills it, a cut spills it. */
  reach = 0;
  charge = 0;
  /** Reed sash: 0 = not yet, 1 = armed by the carve that is being held, 2 = spent on this ride. */
  sash = 0;
  /** Seconds left of the cut, where it was made, and how far across it has carried her. */
  cutT = 0;
  cutD = 0;
  cutU = 0;
  armed = 0;
  /**
   * What height does to her pace, as it is felt (a share of it, + = gathering). Climbing spends it, dropping back in returns
   * it, and the water slowly brings either back to its own. It moves the camera and nothing else: metres along the route by
   * the same tick stay the same on every line, so no line is quicker. It outlives the ride: she takes it off the lip.
   */
  surge = 0;
  private readonly s: SurfacePoint = { x: 0, y: 0, tilt: 0 };

  reset(): void {
    this.active = false;
    this.t = this.d0 = this.u = this.w = this.x = this.vx = this.y = this.vy = this.tilt = this.steer = this.hold = this.dir = 0;
    this.reach = this.charge = this.sash = this.cutT = this.cutD = this.cutU = this.armed = this.surge = 0;
  }

  begin(x: number, d: number, vx: number): void {
    this.reset();
    this.surge = R.inlet;
    this.active = true;
    this.d0 = d;
    // Where she stands on the lip is where the ride starts: nothing jumps.
    this.u = clamp(this.uAt(x, d), -kerbTop(d), wallTop(d));
    this.w = clamp(-vx, -2, 2);
    this.place(d, 0);
  }

  private uAt(x: number, d: number): number {
    const s = surfaceAt(d, 0, this.s);
    const o = s.x - x;
    const r = o >= 0 ? WALL_R : KERB_R;
    return Math.asin(clamp(o / r, -1, 1)) * r;
  }

  private place(d: number, dt: number): void {
    const s = surfaceAt(d, this.u, this.s);
    if (dt > 0) {
      this.vx = (s.x - this.x) / dt;
      this.vy = (s.y - this.y) / dt;
      this.tilt += (s.tilt - this.tilt) * Math.min(1, dt * 16);
    } else this.tilt = s.tilt;
    this.x = s.x;
    this.y = s.y;
  }

  /** Advance to track distance `d`, steering `s` (−1 left, up the wall … 1 right). Returns true on the step the sash cuts. */
  step(s: number, d: number, gear: RideGear, dt: number): boolean {
    this.t += dt;
    this.steer = s;
    let cut = false;
    const dir = Math.abs(s) > R.dead ? Math.sign(s) : 0;
    if (dir !== 0 && dir !== this.dir) {
      // A reversal. With the sash armed by the carve before it, the wake snaps round: once.
      if (gear.sash && this.sash === 1 && dir === -this.armed && Math.abs(s) >= G.sashTurn) {
        this.sash = 2;
        this.cutT = G.sashTime;
        this.cutD = d;
        this.cutU = this.u;
        this.w = -dir * G.sashSpeed;
        this.charge = 0;
        cut = true;
      }
      // (A half-hearted reversal, under `sashTurn`, leaves the carve armed: it can still be completed.)
      if (this.sash !== 1 || Math.abs(s) >= G.sashTurn) {
        this.dir = dir;
        this.hold = 0;
      }
    }
    if (dir !== 0 && dir === this.dir) this.hold += dt * Math.min(1, Math.abs(s) * 1.25);
    // Deliberate: held this long, and it has actually taken her somewhere.
    if (gear.sash && this.sash === 0 && this.hold >= G.sashArm && (this.dir < 0 ? this.u > 1.5 : this.u < -0.35)) {
      this.sash = 1;
      this.armed = this.dir;
    }

    const r = this.u >= 0 ? WALL_R : KERB_R;
    const a = this.u / r;
    let acc = -R.weight * Math.sin(a) + swell(d) * Math.cos(a);
    if (this.cutT > 0) {
      // Taut: the cut carries her straight across; neither weight nor the held turn bends it.
      this.cutT = Math.max(0, this.cutT - dt);
      acc = -this.w * G.sashDrag;
    } else {
      acc += -s * R.push;
      acc -= this.w / (Math.abs(s) > 0.05 ? (s * this.w > 0 ? R.turnTau : R.holdTau) : R.driftTau);
    }
    const hi = wallTop(d) - R.rim;
    const lo = -(kerbTop(d) - R.rim * 0.6);
    const over = this.u > hi ? this.u - hi : this.u < lo ? this.u - lo : 0;
    if (over !== 0) {
      acc -= R.wall * R.wall * over + 2 * R.wall * this.w * (this.w * over > 0 ? 1 : 0.7);
      if (this.cutT > 0 && this.w * over > 0) this.cutT = 0;
    }
    this.w += acc * dt;
    this.surge = clamp(this.surge - Math.sin(a) * this.w * R.trade * dt, -R.surge, R.surge);
    this.fade(dt, R.surgeTau);
    this.u = clamp(this.u + this.w * dt, -kerbTop(d) - 0.05, wallTop(d) + 0.05);
    if (this.u > this.reach) this.reach = this.u;
    if (this.u > R.high) this.charge = Math.min(1, this.charge + dt / R.chargeTime);
    else this.charge = Math.max(0, this.charge - dt / (R.chargeTime * 0.7));
    this.place(d, dt);
    return cut;
  }

  /** The surge settles, on the water or (faster) once she has left it. */
  fade(dt: number, tau: number): void {
    this.surge -= this.surge * Math.min(1, dt / tau);
    if (Math.abs(this.surge) < 1e-5) this.surge = 0;
  }

  /** Whether a jump here is a take-off into the canopy. */
  static lifts(d: number): boolean {
    return d >= SPILL.lift0 && d <= SPILL.lift1;
  }
}
