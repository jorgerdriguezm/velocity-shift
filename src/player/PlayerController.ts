import { Tuning, dividerBlocks, laneX, type TuningT } from '../config/Tuning';
import type { EventBus, Lane } from '../core/EventBus';
import { clamp, damp } from '../core/MathUtil';
import { CriticalSpring } from '../core/Spring';
import type { Action } from '../input/InputBuffer';
import type { SurfaceQuery } from '../world/SurfaceQuery';

export type AirState = 'grounded' | 'jump' | 'fall' | 'slam' | 'wall';

/** Everything needed to rewind the controller (used by the path validator's search). */
export interface ControllerSnapshot {
  lane: number;
  prevLane: number;
  x: number;
  xv: number;
  xt: number;
  y: number;
  vy: number;
  air: AirState;
  groundY: number;
  rolling: boolean;
  rollTimer: number;
  rollDuration: number;
  lastGroundedTime: number;
  jumpedSinceGrounded: boolean;
  bank: number;
  laneLock: number;
  stateTime: number;
  jumpV0: number;
  wallSide: number;
  onRail: boolean;
  jumpBoost: number;
}

/** Inputs older than this are reported as "buffered" in events (≈2 frames). */
const BUFFERED_AGE_MS = 34;
/** How far below the feet a descending surface may be and still be followed without going airborne. */
const SNAP_DOWN = 0.3;
/** How far above the feet a surface may be and still be stepped onto (ramps). */
const STEP_UP = 0.5;

/**
 * The runner's movement model. Pure logic (no Three.js): fully deterministic given inputs + dt,
 * so it can be stepped headlessly for tests and replays.
 */
export class PlayerController {
  private readonly T: TuningT = Tuning;
  lane = 1;
  /** Lane before the most recent lane change (where a side-graze bounces you back to). */
  prevLane = 1;
  /** Hit-box at the start of the current step (for swept collision classification). */
  prevX = 0;
  prevY = 0;
  prevH: number = Tuning.player.height;
  /** Set by a fatal collision; the controller stops accepting input. */
  dead = false;
  /** −1 / +1 while wall-running on that side, else 0. */
  wallSide = 0;
  /** Grounded on a mag-rail (grinding). */
  onRail = false;
  /** Jump-height multiplier (Jump Thrusters rig). */
  jumpBoost = 1;
  /** Track distance as of the last step (for wall queries from input). */
  private distance = 0;
  readonly xSpring: CriticalSpring;
  y = 0;
  vy = 0;
  air: AirState = 'grounded';
  /** Ground height under the player as of the last step (for shadows / camera). */
  groundY = 0;
  rolling = false;
  rollTimer = 0;
  rollDuration: number = Tuning.roll.duration;
  /** Sim time when the player last stood on ground (for coyote). */
  lastGroundedTime = 0;
  /** True once a jump was used since the last landing (blocks coyote re-use). */
  jumpedSinceGrounded = false;
  /** Lean around Z (radians), already signed for `rotation.z`. */
  bank = 0;
  /** While > 0, lane changes are refused (and therefore buffered). Used by stumbles in Phase 2. */
  laneLock = 0;
  /** Time spent in the current air state / on the ground. */
  stateTime = 0;
  /** Vertical speed at last touchdown (for squash). */
  lastImpact = 0;
  /** Current jump launch speed (for normalised arc phase in animation). */
  jumpV0 = 1;
  lastAction: { action: Action; ageMs: number; buffered: boolean } | null = null;

  constructor(
    private readonly bus: EventBus,
    private readonly surfaces: SurfaceQuery,
  ) {
    this.xSpring = new CriticalSpring(laneX(1), CriticalSpring.omegaForSettle(Tuning.lanes.snapTime, 0.95));
  }

  get x(): number {
    return this.xSpring.value;
  }
  get grounded(): boolean {
    return this.air === 'grounded';
  }
  get height(): number {
    return this.rolling ? this.T.player.rollHeight : this.T.player.height;
  }
  get rollProgress(): number {
    return this.rolling ? 1 - this.rollTimer / this.rollDuration : 0;
  }

  reset(): void {
    this.lane = 1;
    this.prevLane = 1;
    this.prevX = laneX(1);
    this.prevY = 0;
    this.prevH = this.T.player.height;
    this.dead = false;
    this.wallSide = 0;
    this.onRail = false;
    this.jumpBoost = 1;
    this.distance = 0;
    this.xSpring.snap(laneX(1));
    this.y = 0;
    this.vy = 0;
    this.air = 'grounded';
    this.groundY = 0;
    this.rolling = false;
    this.rollTimer = 0;
    this.lastGroundedTime = 0;
    this.jumpedSinceGrounded = false;
    this.bank = 0;
    this.laneLock = 0;
    this.stateTime = 0;
    this.lastAction = null;
  }

  snapshot(out?: ControllerSnapshot): ControllerSnapshot {
    const o = out ?? ({} as ControllerSnapshot);
    o.lane = this.lane;
    o.prevLane = this.prevLane;
    o.x = this.xSpring.value;
    o.xv = this.xSpring.velocity;
    o.xt = this.xSpring.target;
    o.y = this.y;
    o.vy = this.vy;
    o.air = this.air;
    o.groundY = this.groundY;
    o.rolling = this.rolling;
    o.rollTimer = this.rollTimer;
    o.rollDuration = this.rollDuration;
    o.lastGroundedTime = this.lastGroundedTime;
    o.jumpedSinceGrounded = this.jumpedSinceGrounded;
    o.bank = this.bank;
    o.laneLock = this.laneLock;
    o.stateTime = this.stateTime;
    o.jumpV0 = this.jumpV0;
    o.wallSide = this.wallSide;
    o.onRail = this.onRail;
    o.jumpBoost = this.jumpBoost;
    return o;
  }

  restore(s: ControllerSnapshot): void {
    this.lane = s.lane;
    this.prevLane = s.prevLane;
    this.xSpring.value = s.x;
    this.xSpring.velocity = s.xv;
    this.xSpring.target = s.xt;
    this.y = s.y;
    this.vy = s.vy;
    this.air = s.air;
    this.groundY = s.groundY;
    this.rolling = s.rolling;
    this.rollTimer = s.rollTimer;
    this.rollDuration = s.rollDuration;
    this.lastGroundedTime = s.lastGroundedTime;
    this.jumpedSinceGrounded = s.jumpedSinceGrounded;
    this.bank = s.bank;
    this.laneLock = s.laneLock;
    this.stateTime = s.stateTime;
    this.jumpV0 = s.jumpV0;
    this.wallSide = s.wallSide;
    this.onRail = s.onRail;
    this.jumpBoost = s.jumpBoost;
  }

  /** Track distance the controller last stepped at. */
  setDistance(d: number): void {
    this.distance = d;
  }

  /** Side-graze response: return to the previous lane with a little extra kick. */
  bounceBack(lockSeconds: number): void {
    const back = this.prevLane;
    if (back !== this.lane) {
      this.lane = back;
      this.xSpring.target = laneX(back);
      this.xSpring.velocity *= -0.35;
    }
    this.laneLock = Math.max(this.laneLock, lockSeconds);
  }

  /** Forgiving ledge-grab: put the runner on top of a surface they just barely failed to clear. */
  mantle(top: number, simTime: number): void {
    this.y = top;
    this.groundY = top;
    this.vy = 0;
    if (this.air !== 'grounded') {
      this.air = 'grounded';
      this.stateTime = 0;
      this.jumpedSinceGrounded = false;
      this.lastImpact = 0;
    }
    this.lastGroundedTime = simTime;
  }

  /** Fatal hit: freeze input and drop out of any roll / slam. */
  kill(): void {
    this.dead = true;
    this.rolling = false;
    this.xSpring.target = this.xSpring.value;
    this.xSpring.velocity = 0;
    if (this.air === 'slam' || this.air === 'wall') this.air = 'fall';
    this.wallSide = 0;
    this.onRail = false;
  }

  /** Latch onto a wall-run panel on `side`. */
  private latchWall(side: number): void {
    this.air = 'wall';
    this.wallSide = side;
    this.xSpring.target = side * this.T.wallRun.x;
    this.vy = 0;
    this.rolling = false;
    this.stateTime = 0;
    this.jumpedSinceGrounded = false;
    this.setRail(false);
    this.bus.emit('wallRun', { side });
  }

  /** Drop off the wall back toward the outer lane with an upward hop of `vy`. */
  private leaveWall(simTime: number, vy: number): void {
    if (this.air !== 'wall') return;
    this.air = 'fall';
    this.wallSide = 0;
    this.xSpring.target = laneX(this.lane);
    this.vy = vy;
    this.stateTime = 0;
    this.lastGroundedTime = simTime;
    this.jumpedSinceGrounded = false;
    this.bus.emit('wallEnd');
  }

  private setRail(on: boolean): void {
    if (on === this.onRail) return;
    this.onRail = on;
    this.bus.emit(on ? 'grindStart' : 'grindEnd');
  }

  /** Jump physics for the current speed: shorter, snappier arcs as the run speeds up. */
  private jumpParams(speed: number): { g: number; v0: number } {
    const j = this.T.jump;
    const s = Math.max(speed, this.T.speed.base);
    const boost = this.jumpBoost;
    const apex = j.apexTime * Math.pow(this.T.speed.base / s, j.speedExponent) * (1 + (boost - 1) * 0.25);
    const g = (2 * j.height * boost) / (apex * apex);
    return { g, v0: g * apex };
  }

  canJump(simTime: number): boolean {
    if (this.air === 'grounded' || this.air === 'wall') return true;
    return this.air === 'fall' && !this.jumpedSinceGrounded && simTime - this.lastGroundedTime <= this.T.jump.coyoteTime;
  }

  /** Attempt an action right now. Returns false if it can't happen yet (caller keeps it buffered). */
  tryAction(a: Action, ageMs: number, simTime: number, speed: number): boolean {
    if (this.dead) return true; // swallow input
    const buffered = ageMs > BUFFERED_AGE_MS;
    let ok = false;
    switch (a) {
      case 'left':
      case 'right': {
        if (this.laneLock > 0) return false;
        const dir = a === 'left' ? -1 : 1;
        const to = this.lane + dir;
        if (this.air === 'wall') {
          // Toward the wall: already there. Away: push off back over the outer lane.
          if (dir !== this.wallSide) this.leaveWall(simTime, this.T.wallRun.hop);
        } else if (to < 0 || to > 2) {
          if (this.air !== 'slam' && this.surfaces.wallAt(dir, this.distance)) this.latchWall(dir);
          else this.bus.emit('laneBlocked', { dir });
        } else if (dividerBlocks(this.lane, to, this.distance)) {
          // Flux Vault divider: the right lane is sealed off from the Express lanes.
          this.bus.emit('laneBlocked', { dir });
        } else {
          const from = (this.lane - 1) as Lane;
          this.prevLane = this.lane;
          this.lane = to;
          this.xSpring.target = laneX(to);
          this.bus.emit('laneChange', { from, to: (to - 1) as Lane, buffered });
        }
        ok = true;
        break;
      }
      case 'jump': {
        if (!this.canJump(simTime)) return false;
        const fromWall = this.air === 'wall';
        if (fromWall) this.leaveWall(simTime, 0);
        const coyote = this.air !== 'grounded' && !fromWall;
        const { v0 } = this.jumpParams(speed);
        this.setRail(false);
        this.vy = v0;
        this.jumpV0 = v0;
        this.air = 'jump';
        this.stateTime = 0;
        this.jumpedSinceGrounded = true;
        this.rolling = false;
        this.bus.emit('jump', { coyote, buffered });
        ok = true;
        break;
      }
      case 'down': {
        if (this.air === 'wall') this.leaveWall(simTime, 0);
        if (this.air === 'grounded') {
          this.startRoll(this.T.roll.duration, false);
        } else if (this.air !== 'slam') {
          this.air = 'slam';
          this.stateTime = 0;
          this.vy = Math.min(this.vy, -this.T.slam.speed);
          this.bus.emit('slamStart');
        }
        ok = true;
        break;
      }
      case 'ability':
        this.bus.emit('ability');
        ok = true;
        break;
    }
    if (ok) this.lastAction = { action: a, ageMs, buffered };
    return ok;
  }

  private startRoll(duration: number, fromSlam: boolean): void {
    this.rolling = true;
    this.rollDuration = duration;
    this.rollTimer = duration;
    this.bus.emit('roll', { fromSlam });
  }

  /** Advance one simulation step. `distance` = track distance at the player's position. */
  step(dt: number, simTime: number, distance: number, speed: number): void {
    const P = this.T.player;
    const hw = P.width / 2;
    this.prevX = this.xSpring.value;
    this.prevY = this.y;
    this.prevH = this.height;
    this.distance = distance;
    this.stateTime += dt;
    if (this.laneLock > 0) this.laneLock = Math.max(0, this.laneLock - dt);

    // Lateral: exact critically damped spring toward lane centre.
    this.xSpring.step(dt);
    const x = this.xSpring.value;

    if (this.air === 'wall') {
      if (!this.surfaces.wallAt(this.wallSide, distance)) {
        // Panel ended: hop off over the outer lane (coyote window opens).
        this.leaveWall(simTime, this.T.wallRun.hop * 0.6);
      } else {
        this.y += (this.T.wallRun.y - this.y) * (1 - Math.exp(-dt * 14));
        this.vy = 0;
        this.groundY = this.surfaces.groundAt(x, distance, hw, this.y);
        this.lastGroundedTime = simTime;
      }
    }

    if (this.air === 'grounded') {
      const ground = this.surfaces.groundAt(x, distance, hw, this.y + STEP_UP);
      const rail = this.surfaces.lastTag === 'rail';
      if (ground < this.y - SNAP_DOWN) {
        // Ran off an edge: start falling, coyote window opens now.
        this.air = 'fall';
        this.stateTime = 0;
        this.vy = 0;
        this.lastGroundedTime = simTime;
        this.rolling = false;
        this.setRail(false);
      } else {
        this.y = ground;
        this.groundY = ground;
        this.lastGroundedTime = simTime;
        this.setRail(rail);
      }
      if (this.rolling) {
        this.rollTimer -= dt;
        if (this.rollTimer <= 0) this.rolling = false;
      }
    }

    if (this.air !== 'grounded' && this.air !== 'wall') {
      const { g } = this.jumpParams(speed);
      let grav = g;
      if (this.air === 'slam') grav *= this.T.slam.gravityMul;
      else if (this.vy < 0) grav *= this.T.jump.fallGravityMul;
      const prevY = this.y;
      this.vy -= grav * dt;
      const maxFall = this.air === 'slam' ? this.T.jump.maxFallSpeed * 1.4 : this.T.jump.maxFallSpeed;
      if (this.vy < -maxFall) this.vy = -maxFall;
      this.y += this.vy * dt;
      if (this.air === 'jump' && this.vy < 0) this.air = 'fall';

      // Land on any surface we were above at the start of the step.
      const ground = this.surfaces.groundAt(x, distance, hw, prevY + 0.02);
      const rail = this.surfaces.lastTag === 'rail';
      this.groundY = ground;
      if (this.vy <= 0 && this.y <= ground) {
        const impact = -this.vy;
        const wasSlam = this.air === 'slam';
        this.y = ground;
        this.vy = 0;
        this.air = 'grounded';
        this.stateTime = 0;
        this.jumpedSinceGrounded = false;
        this.lastGroundedTime = simTime;
        this.lastImpact = impact;
        this.setRail(rail);
        if (wasSlam) {
          this.bus.emit('slam', { impact });
          this.startRoll(this.T.roll.slamRollDuration, true);
        } else {
          this.bus.emit('land', { impact });
        }
      }
    }

    // Procedural lean from lateral velocity.
    const target =
      this.air === 'wall'
        ? this.wallSide * this.T.wallRun.tilt
        : clamp(-this.xSpring.velocity * P.bankPerVel, -P.maxBank, P.maxBank);
    this.bank = damp(this.bank, target, this.air === 'wall' ? 0.06 : 0.045, dt);
  }
}
