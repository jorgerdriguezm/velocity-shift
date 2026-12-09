import { Tuning } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import { Rng } from '../core/MathUtil';
import type { FrameTime, System } from '../core/System';
import { isSolid, ObstacleField, type Contact, type Obstacle } from './Obstacles';
import { ObstacleViews, type ObstacleView } from './ObstacleViews';
import { PatternGenerator, type Chunk } from './PatternGenerator';

/** Generation budget per rendered frame (ms). */
const GEN_BUDGET_MS = 2.5;

/**
 * Runtime side of Phase 2: pulls validated chunks from the PatternGenerator, keeps the live
 * ObstacleField (collision + walkable roofs), spawns/recycles pooled visuals, and resolves the
 * runner's contacts every simulation step. Stumble/death *rules* live in RunRules; this system only
 * applies the physical response (mantle, bounce-back, knock-over) and reports `hit`.
 */
export class ObstacleSystem implements System {
  readonly name = 'obstacles';
  readonly field = new ObstacleField();
  readonly generator: PatternGenerator;
  readonly views: ObstacleViews;
  /** Index of the first chunk not yet fully spawned. */
  private chunkCursor = 0;
  private readonly contact = {} as Contact;
  lastContact: { kind: string; at: number } | null = null;

  constructor(ctx: GameContext) {
    this.generator = new PatternGenerator(new Rng((ctx.rng.next() * 2 ** 32) >>> 0));
    this.views = new ObstacleViews(ctx);
    ctx.surfaces.add(this.field);
    ctx.bus.on('shockwave', ({ d, source }) => this.clearAhead(ctx, d, source === 'aegis' ? ctx.gear.shockRange : Tuning.overdrive.clearAhead));
  }

  /**
   * Shockwave (Aegis / Overdrive absorb): blast every solid obstacle from just behind the runner to
   * `clearAhead` metres out — except whatever the runner is standing on.
   */
  clearAhead(ctx: GameContext, D: number, range: number = Tuning.overdrive.clearAhead): number {
    const p = ctx.player;
    const reach = D + range;
    let n = 0;
    for (const o of this.field.list) {
      if (o.hit || !isSolid(o.kind)) continue;
      if (o.d > reach || o.d + o.len < D - 1) continue;
      const supports = p.grounded && p.y >= o.top - 0.3 && Math.abs(p.x - o.x) < o.halfW + 0.3 && D >= o.d - 0.5 && D <= o.d + o.len + 0.5;
      if (supports) continue;
      this.knock(o);
      n++;
    }
    return n;
  }

  /**
   * Sentinel EMP: every shock barrier still ahead fizzles — live ones are blasted off the track,
   * ones not yet dropped in are removed from their chunks. Returns how many were cleared.
   */
  clearShock(D: number): number {
    let n = 0;
    for (const o of this.field.list) {
      if (!o.shock || o.hit || o.d + o.len < D - 1) continue;
      this.knock(o);
      n++;
    }
    for (const c of this.generator.chunks) {
      if (c.endD < D) continue;
      const before = c.obstacles.length;
      c.obstacles = c.obstacles.filter((o) => !o.shock || o.spawned);
      n += before - c.obstacles.length;
    }
    return n;
  }

  reset(ctx: GameContext): void {
    this.views.releaseAll();
    this.field.clear();
    this.generator.resetAt(ctx.run.distance);
    this.chunkCursor = 0;
    this.lastContact = null;
    this.spawn(ctx.run.distance);
    this.field.settle(ctx.run.distance);
  }

  get chunks(): readonly Chunk[] {
    return this.generator.chunks;
  }

  /** Bring obstacles inside the spawn horizon into the live field (with visuals). */
  private spawn(runnerD: number): void {
    const horizon = runnerD + Tuning.obstacles.spawnAhead;
    const chunks = this.generator.chunks;
    while (this.chunkCursor < chunks.length) {
      const c = chunks[this.chunkCursor];
      if (c.startD > horizon) break;
      let pending = false;
      for (const o of c.obstacles) {
        if (o.spawned) continue;
        if (o.d0 > horizon) {
          pending = true;
          continue;
        }
        o.spawned = true;
        o.view = this.views.acquire(o);
        o.d = o.prevD = o.d0;
        this.field.add(o);
      }
      if (pending) break;
      this.chunkCursor++;
    }
  }

  private despawn(runnerD: number): void {
    const L = this.field.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const o = L[i];
      if (o.d + o.len < runnerD - Tuning.obstacles.despawnBehind) {
        if (o.view) this.views.release(o.view as ObstacleView);
        o.view = null;
        L[i] = L[L.length - 1];
        L.pop();
      }
    }
  }

  fixedUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    if (run.phase !== 'running' && run.phase !== 'dead') return;
    const p = ctx.player;
    const D = run.distance;
    const prevD = D - run.speed * t.dt;
    this.field.update(D);
    if (p.dead || run.simTime < run.ghostUntil) return;
    const hit = this.field.collide(
      { prevD, d: D, prevX: p.prevX, x: p.x, prevY: p.prevY, y: p.y, h: p.height },
      Tuning.obstacles.runtimeInflate,
      this.contact,
    );
    if (!hit) return;
    const o = hit.obstacle;
    this.lastContact = { kind: hit.kind, at: t.simTime };
    if (run.overdrive > 0 && (o.kind === 'hurdle' || o.kind === 'overhead') && hit.kind !== 'mantle') {
      // OVERDRIVE: barriers and low hazards just get smashed out of the way.
      this.knock(o);
      ctx.cameraRig.addTrauma(0.25);
      ctx.hitstop(0.025, 0.1);
      ctx.bus.emit('smash', { obstacle: o.kind, x: o.x, y: o.kind === 'overhead' ? o.bottom + 0.3 : o.top * 0.6, d: o.d });
      return;
    }
    switch (hit.kind) {
      case 'mantle':
        p.mantle(o.top, t.simTime);
        ctx.bus.emit('mantle');
        return;
      case 'graze':
        p.bounceBack(Tuning.stumble.laneLock);
        break;
      case 'clip':
        this.knock(o);
        break;
      case 'crash':
        break;
    }
    ctx.bus.emit('hit', { kind: hit.kind, obstacle: o.kind, overlap: hit.overlapX, face: o.d });
  }

  private knock(o: Obstacle): void {
    o.hit = true;
    const v = o.view as ObstacleView | null;
    if (v) v.hitT = 0;
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const D = ctx.run.distance;
    if (ctx.run.phase === 'running' || ctx.run.phase === 'dead' || ctx.run.phase === 'ready') {
      this.generator.pump(D, GEN_BUDGET_MS);
      this.spawn(D);
      this.despawn(D);
      // Pruned chunks are long behind the runner (fully spawned) — keep the cursor aligned.
      this.chunkCursor = Math.max(0, this.chunkCursor - this.generator.prune(D));
    }
    const L = this.field.list;
    for (let i = 0; i < L.length; i++) {
      const o = L[i];
      if (o.view) this.views.place(o.view as ObstacleView, o, D, t.dt);
    }
  }
}
