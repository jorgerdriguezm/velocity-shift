import { LANE, Tuning } from '../config/Tuning';
import { CriticalSpring } from '../core/Spring';
import type { FrameTime, GameContext, System } from '../core/Types';
import { InputBuffer, type Action, type BufferedAction } from '../input/InputBuffer';
import { BRIDGE, SPAN_CRUMBLE, SPILLWAY, WIND } from '../world/Course';
import { FORK } from '../world/Fork';
import { SPILL, spillY } from '../world/Spillway';
import { CANOPY_AIR, Flight } from './Flight';
import { Ride } from './Ride';

const T = Tuning.player;
const G = Tuning.gear;
const R = Tuning.ride;

/** The explorer's simulation state. Feet are at (x, y); the run itself supplies the track distance. */
export class Player {
  lane = 0;
  prevLane = 0;
  readonly xs = new CriticalSpring(0, CriticalSpring.omegaForSettle(Tuning.lane.settle));
  x = 0;
  y = 0;
  vy = 0;
  grounded = true;
  /** Height of the last floor stood on (camera, Guardian and shadow follow this, not the jump arc). */
  supportY = 0;
  coyote = 0;
  rollT = 0;
  slamming = false;
  gliding = false;
  glideLeft: number = T.glideMax;
  /** Seconds of glide in the current airtime. */
  glideT = 0;
  dashT = 0;
  dashCd = 0;
  /** Window after a slam lands in which it still shatters what it touches. */
  shatterT = 0;
  /** Boost-ring speed-up remaining. */
  boostT = 0;
  airT = 0;
  bounceChain = 0;
  /** Seconds since the last lane change / landing / take-off (animation and near-miss timing). */
  laneT = 9;
  landT = 9;
  jumpT = 9;
  landImpact = 0;
  stumbleT = 0;
  bumpT = 0;
  bumpDir = 0;
  alive = true;
  /** Whose floors, stones and pickups she meets (`world/Course.ts`): the bridge's, or the wind's while it carries her. */
  route: number = BRIDGE;
  /** The wind route (Phase 5). */
  readonly flight = new Flight();
  /** The spillway (Phase 6): the water that carries her, a hop off it that comes down on it again, and the plunge pool's one rebound. */
  readonly ride = new Ride();
  hopY = 0;
  hopV = 0;
  poolUsed = false;
  /** Came down over the rail instead of over the deck: the rules make it a stumble. */
  rough = false;
  /** Seconds left in which her first steps off the wind are forgiven: whatever stands there trips her, and no worse. */
  settleT = 0;
  /** Canal boots: a dash waiting for the ground (s left), how long before the landing it was tapped, and the flash after it. */
  heelT = 0;
  heelAge = 0;
  heelFlash = 0;
  /** Vine cuffs: seconds left of the sweep, and whether a dash begun in it is carrying it on. */
  sweepT = 0;
  sweepDash = false;

  get height(): number {
    return this.rollT > 0 ? T.rollHeight : this.gliding ? T.glideHeight : T.height;
  }

  reset(): void {
    this.lane = this.prevLane = 0;
    this.xs.snap(0);
    this.x = this.y = this.vy = 0;
    this.grounded = true;
    this.supportY = 0;
    this.coyote = this.rollT = this.dashT = this.dashCd = this.shatterT = this.boostT = this.airT = 0;
    this.slamming = this.gliding = false;
    this.glideLeft = T.glideMax;
    this.glideT = 0;
    this.bounceChain = 0;
    this.laneT = this.landT = this.jumpT = 9;
    this.landImpact = this.stumbleT = this.bumpT = 0;
    this.alive = true;
    this.route = BRIDGE;
    this.flight.reset();
    this.ride.reset();
    this.hopY = this.hopV = 0;
    this.poolUsed = false;
    this.rough = this.sweepDash = false;
    this.settleT = this.heelT = this.heelAge = this.heelFlash = this.sweepT = 0;
  }

  /** Thrown into the air by a mushroom, a ring or a hop: airborne, glider refreshed. */
  launch(vy: number): void {
    this.vy = vy;
    this.grounded = false;
    this.coyote = 0;
    this.slamming = false;
    this.gliding = false;
    this.glideLeft = T.glideMax;
    this.glideT = 0;
    this.rollT = 0;
    this.airT = 0.13;
    this.jumpT = 0;
    // Thrown up again instead of landing: a dash that was waiting for the ground is gone, not saved.
    this.heelT = 0;
  }
}

/**
 * Input → movement, at the fixed 120 Hz step.
 *
 * Feel rules: every action is buffered for 150 ms (a jump pressed just before landing fires on
 * touchdown), a jump still works 90 ms after running off an edge, Down in the air is an instant
 * fast-fall slam, and holding Jump while falling opens the glider for up to 1.8 s per airtime.
 */
export class PlayerSystem implements System {
  readonly name = 'player';
  private readonly buf = new InputBuffer();
  private ctx!: GameContext;
  private readonly push = (a: BufferedAction): void => this.buf.push(a.action, a.t);
  private readonly exec = (a: Action): boolean => this.perform(a);

  reset(ctx: GameContext): void {
    this.ctx = ctx;
    this.buf.clear();
    ctx.player.reset();
    ctx.input.steerMode(false);
  }

  fixedUpdate(ctx: GameContext, t: FrameTime): void {
    this.ctx = ctx;
    const p = ctx.player;
    const run = ctx.run;
    const dt = t.dt;
    if (run.phase === 'dead') {
      this.tumble(ctx, dt);
      return;
    }
    if (run.phase !== 'running') return;

    ctx.input.drain(this.push);
    this.buf.process(t.nowMs, this.exec);

    p.laneT += dt;
    p.landT += dt;
    p.jumpT += dt;
    if (p.rollT > 0) p.rollT = Math.max(0, p.rollT - dt);
    if (p.dashT > 0) p.dashT = Math.max(0, p.dashT - dt);
    if (p.dashCd > 0) p.dashCd = Math.max(0, p.dashCd - dt);
    if (p.shatterT > 0) p.shatterT = Math.max(0, p.shatterT - dt);
    if (p.boostT > 0) p.boostT = Math.max(0, p.boostT - dt);
    if (p.stumbleT > 0) p.stumbleT = Math.max(0, p.stumbleT - dt);
    if (p.bumpT > 0) p.bumpT = Math.max(0, p.bumpT - dt);
    if (p.settleT > 0) p.settleT = Math.max(0, p.settleT - dt);
    if (p.heelFlash > 0) p.heelFlash = Math.max(0, p.heelFlash - dt);
    if (p.heelT > 0) {
      p.heelAge += dt;
      p.heelT = Math.max(0, p.heelT - dt);
    }
    if (p.sweepT > 0) {
      p.sweepT -= dt;
      // A dash begun inside the sweep carries it to the dash's end; so does one the boots are keeping for the ground.
      if (p.sweepT <= 0) p.sweepT = (p.sweepDash && p.dashT > 0) || p.heelT > 0 ? 1e-3 : 0;
    }
    if (p.dashT <= 0) p.sweepDash = false;

    if (!p.ride.active && p.ride.surge !== 0) p.ride.fade(dt, R.airTau);
    if (p.flight.active) {
      this.fly(ctx, dt);
      return;
    }
    if (p.ride.active) {
      this.skim(ctx, dt);
      return;
    }
    if (run.spill && this.lip(ctx)) return;

    p.xs.target = p.lane * LANE;
    p.xs.step(dt);
    p.x = p.xs.value;

    const course = ctx.course;
    const D = run.distance;
    if (p.grounded) {
      const floor = course.floorAt(p.x, D, p.y, p.route);
      if (floor < p.y - 0.06) {
        // Ran off an edge (or the floor fell away).
        p.grounded = false;
        p.coyote = T.coyote;
        p.airT = 0;
        p.glideT = 0;
      } else {
        p.y = floor;
        p.supportY = floor;
        const s = course.spanUnder(p.x, D, p.y);
        if (s && s.kind === SPAN_CRUMBLE && s.touchT < 0) s.touchT = run.simTime;
      }
    }
    if (!p.grounded) {
      p.coyote -= dt;
      p.airT += dt;
      const glide = ctx.input.jumpHeld && !p.slamming && p.vy < 0 && p.glideLeft > 0 && p.airT > 0.14;
      if (glide !== p.gliding) {
        p.gliding = glide;
        ctx.bus.emit('glide', GLIDE[glide ? 1 : 0]);
      }
      if (p.slamming) p.vy = Math.min(p.vy, T.slamV);
      else p.vy -= T.gravity * dt;
      if (p.gliding) {
        p.glideLeft -= dt;
        p.glideT += dt;
        if (p.vy < -T.glideFall) p.vy += (-T.glideFall - p.vy) * Math.min(1, T.glideEase * dt);
      }
      // An air-dash holds its height.
      if (p.dashT > 0 && p.vy < 0 && !p.slamming) p.vy = 0;
      p.y += p.vy * dt;
      if (p.slamming && run.spill && D >= SPILL.end && D < SPILL.pool1 && p.x < SPILL.lane * LANE - POOL_IN) {
        // A slam straight off the spout, still out over its side: the dive goes in over the pool, never down past it.
        p.xs.snap(p.x + (SPILL.lane * LANE - p.x) * Math.min(1, POOL_PULL * dt));
        p.x = p.xs.value;
        p.y = Math.max(p.y, 0.25);
      }
      if (p.vy <= 0) {
        const floor = course.floorAt(p.x, D, p.y, p.route);
        if (floor >= p.y) this.land(ctx, floor);
      }
    }
  }

  /** Off the leaf and into the current: from here the wind's floors, stones and pickups are hers, and nothing of the bridge. */
  private takeOff(ctx: GameContext): void {
    const p = ctx.player;
    const D = ctx.run.distance;
    p.flight.begin(p.x, p.y, D, p.xs.velocity);
    p.route = WIND;
    p.grounded = p.slamming = p.gliding = false;
    p.coyote = p.rollT = p.airT = p.glideT = p.jumpT = p.heelT = 0;
    p.prevLane = p.lane;
    p.laneT = 9;
    ctx.input.steerMode(true);
    FORK_EV.x = p.x;
    FORK_EV.y = p.y;
    FORK_EV.d = D;
    ctx.bus.emit('takeoff', FORK_EV);
  }

  private fly(ctx: GameContext, dt: number): void {
    const p = ctx.player;
    const f = p.flight;
    const D = ctx.run.distance;
    f.step(ctx.input.steer, D, ctx.run.speed, ctx.gear, dt);
    p.x = f.x;
    p.y = f.y;
    p.vy = f.vy;
    p.airT += dt;
    // The lane spring waits where she is, so the landing takes over from exactly there.
    p.xs.snap(f.x);
    p.xs.velocity = f.vx;
    const open = f.t > Tuning.wind.open;
    if (open !== p.gliding) {
      p.gliding = open;
      ctx.bus.emit('glide', GLIDE[open ? 1 : 0]);
    }
    if (p.gliding) p.glideT += dt;
    if (f.air === CANOPY_AIR) {
      // Over the walkway she comes down on it; beside it, on the paving below.
      if (f.vy < 0) {
        const floor = ctx.course.floorAt(p.x, D, p.y, BRIDGE);
        if (floor >= p.y) this.touchDown(ctx, floor);
      }
    } else if (f.y <= 0 && f.vy < 0 && D >= FORK.deck) this.touchDown(ctx, 0);
  }

  // --- The spillway (Phase 6) ----------------------------------------------------------------------------------------

  /**
   * Under the sluice in a roll, in its own lane, with the water running: it has her. A runner in any other lane, or on her
   * feet, stays on the stone. Asked once, as she passes the lip; there is nothing to time but the roll itself.
   */
  private lip(ctx: GameContext): boolean {
    const p = ctx.player;
    const D = ctx.run.distance;
    if (D < SPILL.catch || D > SPILL.catch + 1.2 || p.lane !== SPILL.lane || !p.grounded || p.rollT <= 0 || Math.abs(p.x - SPILL.lane * LANE) > 0.95) return false;
    p.ride.begin(p.x, D, p.xs.velocity);
    p.route = SPILLWAY;
    p.hopY = p.hopV = 0;
    p.prevLane = p.lane;
    p.laneT = 9;
    ctx.input.steerMode(true, true);
    SPOT.x = p.x;
    SPOT.y = p.y;
    SPOT.d = D;
    ctx.bus.emit('caught', SPOT);
    this.skim(ctx, 0);
    return true;
  }

  private skim(ctx: GameContext, dt: number): void {
    const p = ctx.player;
    const r = p.ride;
    const D = ctx.run.distance;
    if (dt > 0 && r.step(ctx.input.steer, D, ctx.gear, dt)) {
      CUT.dir = -Math.sign(r.w);
      CUT.x = r.x;
      CUT.y = r.y;
      CUT.d = D;
      ctx.bus.emit('cutback', CUT);
    }
    if (p.hopV !== 0 || p.hopY > 0) {
      p.hopV -= T.gravity * dt;
      p.hopY += p.hopV * dt;
      p.airT += dt;
      if (p.hopY <= 0) {
        p.hopY = p.hopV = 0;
        p.grounded = true;
        p.landT = 0;
        p.landImpact = 0.25;
        LAND.impact = 0.25;
        LAND.high = false;
        ctx.bus.emit('land', LAND);
      }
    }
    p.x = r.x;
    p.y = r.y + p.hopY;
    p.vy = r.vy + p.hopV;
    p.supportY = spillY(D);
    p.xs.snap(r.x);
    p.xs.velocity = r.vx;
    if (D >= SPILL.end) this.spout(ctx);
  }

  /** The water lets go of her: off the end of the spout, or off a jump that came after the crest. */
  private leave(ctx: GameContext): void {
    const p = ctx.player;
    p.ride.active = false;
    p.hopY = p.hopV = 0;
    p.route = BRIDGE;
    p.lane = p.prevLane = SPILL.lane;
    p.laneT = 9;
    p.xs.velocity = Math.max(-6, Math.min(6, p.ride.vx));
    p.grounded = false;
    p.airT = p.glideT = 0;
    p.settleT = Tuning.wind.settle;
    ctx.input.steerMode(false);
    SPOT.x = p.x;
    SPOT.y = p.y;
    SPOT.d = ctx.run.distance;
  }

  private spout(ctx: GameContext): void {
    const p = ctx.player;
    this.leave(ctx);
    p.vy = 0;
    p.coyote = T.coyote;
    ctx.bus.emit('spout', SPOT);
  }

  /** Off the crest: the wall's own slope and a gathered bank throw her up and away from it, into the canopy air. */
  private crest(ctx: GameContext): void {
    const p = ctx.player;
    const r = p.ride;
    const h = Math.max(0, r.u) / 4;
    const D = ctx.run.distance;
    r.active = false;
    ctx.input.steerMode(true);
    p.hopY = p.hopV = 0;
    // How high the canopy holds her is how high up the wall she took off, and how long she had gathered it.
    const throwK = R.throwWall * Math.max(0, Math.min(1, (r.u - R.throwFrom) / R.throwSpan)) + (1 - R.throwWall) * r.charge;
    p.flight.rise(p.x, p.y, D, R.liftV + R.liftWall * h + R.liftCharge * r.charge, R.carry * h + R.carryCharge * r.charge, R.sink * (1 - throwK));
    p.grounded = p.slamming = p.gliding = false;
    p.coyote = p.rollT = p.airT = p.glideT = p.jumpT = p.heelT = 0;
    LIFT.x = p.x;
    LIFT.y = p.y;
    LIFT.d = D;
    LIFT.charge = r.charge;
    LIFT.rebound = false;
    ctx.bus.emit('crest', LIFT);
  }

  /** Kingfisher pin: a slam into the plunge pool throws her back up into the canopy air. Once on each way through. */
  private rebound(ctx: GameContext): boolean {
    const p = ctx.player;
    const D = ctx.run.distance;
    if (!ctx.gear.pin || !ctx.run.spill || p.poolUsed || D < SPILL.pool0 || D > SPILL.pool1 || Math.abs(p.x - SPILL.lane * LANE) > 1.25) return false;
    p.poolUsed = true;
    p.slamming = p.gliding = p.grounded = false;
    p.y = 0;
    p.flight.rise(p.x, 0, D, G.pinV, 0);
    p.route = SPILLWAY;
    p.coyote = p.rollT = p.airT = p.glideT = p.jumpT = p.heelT = 0;
    p.prevLane = p.lane;
    p.laneT = 9;
    ctx.input.steerMode(true);
    LIFT.x = p.x;
    LIFT.y = 0;
    LIFT.d = D;
    LIFT.charge = 0;
    LIFT.rebound = true;
    ctx.bus.emit('crest', LIFT);
    return true;
  }

  /** Back on the deck, in the lane she came down nearest to, with everything that was held or dragged let go. */
  private touchDown(ctx: GameContext, floor: number): void {
    const p = ctx.player;
    const f = p.flight;
    const canopy = f.air === CANOPY_AIR;
    const rough = !canopy && Flight.wide(f.x);
    f.active = false;
    p.route = BRIDGE;
    p.rough = rough;
    const x = Math.max(-FULL, Math.min(FULL, f.x));
    p.lane = p.prevLane = floor > 2 ? 0 : Math.max(-1, Math.min(1, Math.round(x / LANE)));
    p.xs.snap(x);
    p.xs.velocity = Math.max(-6, Math.min(6, f.vx));
    p.x = x;
    ctx.input.steerMode(false);
    this.buf.clear();
    if (rough) p.heelT = 0;
    p.settleT = Tuning.wind.settle;
    DOWN.x = x;
    DOWN.d = ctx.run.distance;
    DOWN.lane = p.lane;
    DOWN.rough = rough;
    DOWN.t = f.t;
    this.land(ctx, floor);
    if (canopy) ctx.bus.emit('perch', DOWN);
    else ctx.bus.emit('touchdown', DOWN);
  }

  /**
   * Canal boots: a dash tapped in the last moment before a safe landing is kept for the ground. Returns whether it was.
   * It is only ever the dash she would have had anyway: if it has not recharged by the landing, nothing happens.
   */
  private heel(ctx: GameContext): boolean {
    const p = ctx.player;
    if (!ctx.gear.boots || p.grounded || p.slamming) return false;
    if (p.heelT > 0) return true;
    const D = ctx.run.distance;
    let left: number;
    if (p.flight.active && p.flight.air === CANOPY_AIR) {
      const floor = ctx.course.floorAt(p.x, D + ctx.run.speed * G.heelWindow, p.y, BRIDGE);
      left = p.vy < 0 && floor !== -Infinity ? (p.y - floor) / Math.max(0.1, -p.vy) : 9;
    } else if (p.flight.active) left = p.vy < 0 && D + ctx.run.speed * G.heelWindow >= FORK.deck ? Math.max(p.y / -p.vy, (FORK.deck - D) / ctx.run.speed) : 9;
    else {
      // Time until the feet meet the floor they are falling to, at the fall she is in.
      const floor = ctx.course.floorAt(p.x, D + ctx.run.speed * G.heelWindow, p.y, p.route);
      const h = p.y - floor;
      left = floor === -Infinity ? 9 : p.gliding ? h / Math.max(0.1, -p.vy) : (p.vy + Math.sqrt(Math.max(0, p.vy * p.vy + 2 * T.gravity * h))) / T.gravity;
    }
    if (left > G.heelWindow) return false;
    p.heelT = G.heelWindow + 0.03;
    p.heelAge = 0;
    return true;
  }

  private land(ctx: GameContext, floor: number): void {
    const p = ctx.player;
    if (p.slamming && floor === 0 && this.rebound(ctx)) return;
    const impact = -p.vy;
    p.y = floor;
    p.supportY = floor;
    p.vy = 0;
    p.grounded = true;
    p.landT = 0;
    p.landImpact = Math.min(1, impact / 26);
    if (p.gliding) {
      p.gliding = false;
      ctx.bus.emit('glide', GLIDE[0]);
    }
    p.glideLeft = T.glideMax;
    p.glideT = 0;
    p.bounceChain = 0;
    if (p.slamming) {
      p.slamming = false;
      p.shatterT = 0.2;
      p.rollT = 0.26;
      SLAM.x = p.x;
      SLAM.y = floor;
      ctx.bus.emit('slam', SLAM);
    }
    LAND.impact = p.landImpact;
    LAND.high = floor > 2;
    ctx.bus.emit('land', LAND);
    if (p.heelT > 0) {
      p.heelT = 0;
      if (p.dashCd <= 0) {
        this.dash(ctx);
        p.heelFlash = 0.4;
        HEEL.ms = p.heelAge * 1000;
        ctx.bus.emit('heel', HEEL);
      }
    }
  }

  private dash(ctx: GameContext): void {
    const p = ctx.player;
    p.dashT = T.dashTime;
    p.dashCd = T.dashCooldown;
    p.rollT = 0;
    if (p.sweepT > 0) p.sweepDash = true;
    ctx.bus.emit('dash');
  }

  /** What a tap means while the water has her. Sideways is a held turn and is read as one. */
  private onWater(a: Action): boolean {
    const ctx = this.ctx;
    const p = ctx.player;
    const D = ctx.run.distance;
    switch (a) {
      case 'jump':
        if (Ride.lifts(D)) this.crest(ctx);
        else if (D > SPILL.lift1) {
          // After the crest: an ordinary jump, down to the stone.
          this.leave(ctx);
          p.vy = T.jumpV;
          p.coyote = p.rollT = p.jumpT = 0;
          ctx.bus.emit('jump');
        } else {
          // Before it: she skips off the water and comes down on it again. One tapped just ahead of the zone waits for it.
          if (!p.grounded || D + ctx.run.speed * 0.14 >= SPILL.lift0) return false;
          p.hopV = R.hop;
          p.grounded = false;
          p.rollT = p.airT = p.jumpT = 0;
          ctx.bus.emit('jump');
        }
        return true;
      case 'down':
        // At the very end it is meant for the drop off the spout, and waits for it.
        if (!p.grounded || D + ctx.run.speed * 0.15 >= SPILL.end) return false;
        p.rollT = T.rollTime;
        ctx.bus.emit('roll');
        return true;
      case 'ability':
        if (p.dashCd > 0) return false;
        this.dash(ctx);
        return true;
      default:
        return true;
    }
  }

  /** After the run ends the body keeps falling (and, unless it fell off the island, comes to rest). */
  private tumble(ctx: GameContext, dt: number): void {
    const p = ctx.player;
    p.xs.step(dt);
    p.x = p.xs.value;
    if (ctx.run.deathCause === 'caught') {
      // Lifted off the path in the Guardian's beam.
      p.vy += (2.2 - p.vy) * Math.min(1, 5 * dt);
      p.y += p.vy * dt;
      return;
    }
    p.vy -= T.gravity * dt;
    p.y += p.vy * dt;
    if (ctx.run.deathCause !== 'fall') {
      const floor = ctx.course.floorAt(p.x, ctx.run.distance, p.y, p.route);
      if (floor >= p.y) {
        p.y = floor;
        p.vy = 0;
      }
    }
  }

  private perform(a: Action): boolean {
    const ctx = this.ctx;
    const p = ctx.player;
    const bus = ctx.bus;
    if (p.flight.active) {
      // In the current only the turn counts, and that is read as a hold. No slam, no lane change, no dash: a tap meant
      // for the ground is kept by the boots if she has them on, and spent on nothing otherwise.
      if (a === 'ability') this.heel(ctx);
      return true;
    }
    if (p.ride.active) return this.onWater(a);
    switch (a) {
      case 'left':
      case 'right': {
        const dir = a === 'left' ? -1 : 1;
        const nl = p.lane + dir;
        let blocked = nl < -1 || nl > 1;
        if (!blocked && p.grounded) {
          // Never step off the path by accident: a grounded runner cannot change into open air.
          const nx = nl * LANE;
          const D = ctx.run.distance;
          blocked = ctx.course.floorAt(nx, D + 0.4, p.y + 0.4, p.route) === -Infinity && ctx.course.floorAt(nx, D + ctx.run.speed * 0.16, p.y + 0.4, p.route) === -Infinity;
        }
        if (blocked) {
          p.bumpT = 0.22;
          p.bumpDir = dir;
          BLOCK.dir = dir;
          bus.emit('laneBlocked', BLOCK);
          return true;
        }
        p.prevLane = p.lane;
        p.lane = nl;
        p.laneT = 0;
        LANE_EV.dir = dir;
        bus.emit('laneChange', LANE_EV);
        return true;
      }
      case 'jump':
        if (!p.grounded && p.coyote <= 0) return false;
        if (ctx.run.fork && p.lane === FORK.lane && ctx.run.distance >= FORK.from && ctx.run.distance <= FORK.to && p.x > LANE - 1.3) {
          this.takeOff(ctx);
          return true;
        }
        p.vy = T.jumpV;
        p.grounded = false;
        p.coyote = 0;
        p.rollT = 0;
        p.airT = 0;
        p.glideT = 0;
        p.jumpT = 0;
        bus.emit('jump');
        return true;
      case 'down':
        if (p.grounded) {
          p.rollT = T.rollTime;
          bus.emit('roll');
        } else if (!p.slamming) {
          p.slamming = true;
          if (p.gliding) {
            p.gliding = false;
            bus.emit('glide', GLIDE[0]);
          }
          p.vy = Math.min(p.vy, T.slamV);
          bus.emit('slamStart');
        }
        return true;
      case 'ability':
        if (this.heel(ctx)) return true;
        if (p.dashCd > 0) return false;
        this.dash(ctx);
        return true;
    }
  }
}

// Reused event payloads: gameplay events fire often, and none of them should cost an allocation.
const GLIDE = [{ on: false }, { on: true }] as const;
const SLAM = { x: 0, y: 0 };
const LAND = { impact: 0, high: false };
const BLOCK = { dir: 0 };
const LANE_EV = { dir: 0 };
const FORK_EV = { x: 0, y: 0, d: 0 };
const DOWN = { x: 0, d: 0, lane: 0, rough: false, t: 0 };
const HEEL = { ms: 0 };
const SPOT = { x: 0, y: 0, d: 0 };
const CUT = { x: 0, y: 0, d: 0, dir: 0 };
const LIFT = { x: 0, y: 0, d: 0, charge: 0, rebound: false };
/** Furthest from the middle her feet can come down on the deck. */
const FULL = LANE + 1.2;
/** How far off the pool's middle a dive off the spout still drifts in by itself (m), and how fast (1/s). */
const POOL_IN = 0.7;
const POOL_PULL = 18;
