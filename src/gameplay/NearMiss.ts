import { Tuning } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { isSolid, type Obstacle } from './Obstacles';
import type { ObstacleSystem } from './ObstacleSystem';

interface Candidate {
  o: Obstacle;
  /** Side the danger was on relative to where the runner ended up (−1 / +1, 0 = above/below). */
  dir: number;
  t0: number;
}

const MAX_PENDING = 4;

/**
 * CLOSE CALL detector. Timing-based, not distance-based, so it means the same thing at any speed:
 *
 * When the runner changes lane, jumps or rolls, we ask "in the body you had a moment ago, what were
 * you about to hit, and how soon?". If some obstacle was within `nearMiss.ttc` seconds of contact,
 * it becomes a candidate. The award only lands once the runner's front has cleanly passed that
 * obstacle's face with no collision in between — a dodge that still clips something is not a
 * close call, it's a stumble.
 */
export class NearMiss implements System {
  readonly name = 'nearMiss';
  private readonly pending: Candidate[] = [];
  /** Sim time of the last contact of any kind (cancels candidates registered before it). */
  private lastHit = -Infinity;

  constructor(
    private readonly ctx: GameContext,
    private readonly obstacles: ObstacleSystem,
  ) {
    const bus = ctx.bus;
    const P = Tuning.player;
    bus.on('laneChange', ({ from, to }) => {
      const p = ctx.player;
      // Pre-action body: still standing in the old lane (the spring has barely moved yet).
      this.scan(p.x, p.y, p.height, Math.sign(from - to));
    });
    bus.on('jump', () => {
      const p = ctx.player;
      this.scan(p.x, p.y, P.height, 0);
    });
    bus.on('roll', ({ fromSlam }) => {
      if (fromSlam) return;
      const p = ctx.player;
      this.scan(p.x, p.y, P.height, 0);
    });
    bus.on('hit', () => (this.lastHit = ctx.run.simTime));
    bus.on('mantle', () => (this.lastHit = ctx.run.simTime));
  }

  reset(): void {
    this.pending.length = 0;
    this.lastHit = -Infinity;
  }

  /** Find the obstacle the pre-action body was about to hit, if it was close enough in time. */
  private scan(x: number, y: number, h: number, dir: number): void {
    const run = this.ctx.run;
    if (run.phase !== 'running' || this.ctx.player.dead) return;
    const N = Tuning.nearMiss;
    const P = Tuning.player;
    const hw = P.width / 2;
    const front = run.distance + P.halfDepth;
    let best: Obstacle | null = null;
    let bestT: number = N.ttc;
    const L = this.obstacles.field.list;
    for (let i = 0; i < L.length; i++) {
      const o = L[i];
      if (o.hit || o.nearMissed || !isSolid(o.kind) || o.kind === 'ramp') continue;
      if (Math.abs(o.x - x) >= o.halfW + hw - 0.05) continue;
      if (o.bottom >= y + h || o.top <= y + 0.05) continue;
      const gap = o.d - front;
      if (gap < -0.15) continue; // already alongside / past it
      const moving = o.closeRatio > 0 && run.distance >= o.activateD;
      const v = Math.max(1, run.speed * (1 + (moving ? o.closeRatio : 0)));
      const ttc = Math.max(0, gap) / v;
      if (ttc <= bestT) {
        bestT = ttc;
        best = o;
      }
    }
    if (!best) return;
    for (const c of this.pending) if (c.o === best) return;
    if (this.pending.length >= MAX_PENDING) this.pending.shift();
    this.pending.push({ o: best, dir, t0: run.simTime });
  }

  fixedUpdate(ctx: GameContext, _t: FrameTime): void {
    const run = ctx.run;
    if (this.pending.length === 0) return;
    if (run.phase !== 'running') {
      this.pending.length = 0;
      return;
    }
    const N = Tuning.nearMiss;
    const front = run.distance + Tuning.player.halfDepth;
    const now = run.simTime;
    const p = ctx.player;
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const c = this.pending[i];
      const o = c.o;
      const dead = o.hit || this.lastHit >= c.t0 || now - c.t0 > N.expire;
      if (!dead && front <= o.d + 0.2) continue;
      this.pending.splice(i, 1);
      if (dead || o.nearMissed) continue;
      o.nearMissed = true;
      run.closeCalls++;
      // Spark origin: the obstacle edge nearest the runner.
      const side = c.dir !== 0 ? c.dir : 0;
      const sx = side !== 0 ? o.x - side * o.halfW : p.x;
      const sy = side !== 0 ? p.y + 1.0 : c.dir === 0 && o.top < p.y + 0.6 ? o.top : Math.max(o.bottom, p.y + 0.4);
      ctx.hitstop(N.hitstop, 0.12);
      ctx.bus.emit('closeCall', { dir: side, obstacle: o.kind, x: sx, y: sy });
    }
  }
}
