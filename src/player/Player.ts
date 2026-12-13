import { LANE, Tuning } from '../config/Tuning';
import { CriticalSpring } from '../core/Spring';
import type { FrameTime, GameContext, System } from '../core/Types';
import { InputBuffer, type Action, type BufferedAction } from '../input/InputBuffer';
import { SPAN_CRUMBLE } from '../world/Course';

const T = Tuning.player;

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

    p.xs.target = p.lane * LANE;
    p.xs.step(dt);
    p.x = p.xs.value;

    const course = ctx.course;
    const D = run.distance;
    if (p.grounded) {
      const floor = course.floorAt(p.x, D, p.y);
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
      if (p.vy <= 0) {
        const floor = course.floorAt(p.x, D, p.y);
        if (floor >= p.y) this.land(ctx, floor);
      }
    }
  }

  private land(ctx: GameContext, floor: number): void {
    const p = ctx.player;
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
      const floor = ctx.course.floorAt(p.x, ctx.run.distance, p.y);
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
          blocked = ctx.course.floorAt(nx, D + 0.4, p.y + 0.4) === -Infinity && ctx.course.floorAt(nx, D + ctx.run.speed * 0.16, p.y + 0.4) === -Infinity;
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
        if (p.dashCd > 0) return false;
        p.dashT = T.dashTime;
        p.dashCd = T.dashCooldown;
        p.rollT = 0;
        bus.emit('dash');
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
