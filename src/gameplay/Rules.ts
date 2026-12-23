import { Tuning, speedAt } from '../config/Tuning';
import type { DeathCause, FrameTime, GameContext, System } from '../core/Types';
import type { Goals } from '../meta/Goals';
import { SHARED, type Obstacle } from '../world/Course';
import type { Generator } from '../world/Generator';
import { OB_BOXES, OB_BREAKS, OB_SOLID, Ob } from '../world/Obstacles';

const T = Tuning.player;
const S = Tuning.stumble;
const G = Tuning.gear;

// Reused event payloads.
const COIN = { x: 0, y: 0, total: 0 };
const RELIC = { x: 0, y: 0, total: 0 };
const HANDLE = { x: 0, y: 0, d: 0, gate: false };
const BOUNCE = { x: 0, y: 0, chain: 0 };
const SHATTER = { kind: 0, x: 0, y: 0, d: 0 };
const RING = { x: 0, y: 0 };
const NEAR = { dir: 0 };
const FLOW = { flow: 1, chain: 0, up: false, action: '' };
const STUMBLE: { kind: 'clip' | 'graze' } = { kind: 'clip' };
const DEATH: { cause: DeathCause } = { cause: 'crash' };
const ROLLED = { x: 0, d: 0, sweep: false };
const STAMP = { x: 0, y: 0, d: 0 };
const SPLIT: { route: 'safe' | 'wilds' } = { route: 'safe' };

/**
 * The rules of a run: speed, score, collisions, pickups, the Flow chain, stumbles and death.
 *
 * Collision is exact box-against-box in track space. An obstacle's boxes are its pooled (x, y, d)
 * plus the constant extents in `OB_BOXES` — the very numbers its instance matrix and mesh are
 * built from — so there is no separate "hitbox" that could drift from what is drawn.
 */
export class Rules implements System {
  readonly name = 'rules';
  private scoreF = 0;
  private cullT = 0;
  private glideCounted = false;

  constructor(
    private readonly gen: Generator,
    private readonly goals: Goals,
  ) {}

  reset(): void {
    this.scoreF = 0;
    this.cullT = 0;
    this.glideCounted = false;
  }

  fixedUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const p = ctx.player;
    const c = ctx.course;
    const dt = t.dt;
    if (run.phase === 'dead') {
      // Momentum carries the camera a little way past the end.
      run.speed *= 1 - Math.min(1, 5 * dt);
      run.distance += run.speed * dt;
      c.step(dt, run.simTime, run.distance);
      run.threat += (1 - run.threat) * Math.min(1, 3 * dt) * (run.deathCause === 'caught' ? 1 : 0);
      return;
    }
    if (run.phase !== 'running') return;

    // Speed: the cruise curve, slowed after a stumble, pushed by a dash or a boost ring.
    if (run.speedMul < 1) run.speedMul = Math.min(1, run.speedMul + (dt * (1 - S.slow)) / S.recover);
    const cruise = speedAt(run.distance);
    run.speedNorm = (cruise - Tuning.speed.start) / (Tuning.speed.max - Tuning.speed.start);
    let v = cruise * run.speedMul;
    if (p.dashT > 0) v *= T.dashBoost;
    if (p.boostT > 0) v *= 1 + (T.ringBoost - 1) * Math.min(1, p.boostT * 3);
    run.speed = v;
    run.distance += v * dt;
    this.scoreF += v * dt * run.flow * run.rank;

    this.gen.fill(c, run.distance);
    c.step(dt, run.simTime, run.distance);
    this.cullT -= dt;
    if (this.cullT <= 0) {
      this.cullT = 0.4;
      c.cull(run.distance);
    }

    // The Guardian closes in after a stumble and drifts away again if the runner stays clean.
    if (run.threatLeft > 0) run.threatLeft -= dt;
    const want = run.threatLeft > 0 ? 1 : 0;
    run.threat += (want - run.threat) * Math.min(1, (want ? 4.5 : 1.3) * dt);

    // The Flow chain runs out if nothing feeds it.
    if (run.chain > 0) {
      run.chainLeft -= dt;
      if (run.chainLeft <= 0) this.dropFlow(ctx);
    }
    // A glide that actually goes somewhere is a chain move (once per airtime).
    if (p.grounded) this.glideCounted = false;
    else if (p.gliding && p.glideT > 0.4 && !this.glideCounted) {
      this.glideCounted = true;
      this.feed(ctx, 1, 'glide');
    }

    // Phase 5: down over the rail instead of over the deck.
    if (p.rough) {
      p.rough = false;
      run.deathOb = -1;
      this.stumble(ctx, 'clip');
    }
    this.collide(ctx);
    if (run.phase === 'running') this.collect(ctx);

    // Which way did they go at the fork?
    const F = c.forks.items;
    for (let i = 0; i < c.forks.n; i++) {
      const f = F[i];
      if (f.done || run.distance < f.d) continue;
      f.done = true;
      SPLIT.route = Math.abs(p.x - f.wildX) < 1.1 ? 'wilds' : 'safe';
      ctx.bus.emit('split', SPLIT);
    }

    if (run.phase === 'running' && p.y < -6) this.die(ctx, 'fall');
    run.score = Math.floor(this.scoreF);
    if (!run.practice) this.goals.update(run, dt, p.gliding);
  }

  // ---------------------------------------------------------------------------------------------

  private collide(ctx: GameContext): void {
    const run = ctx.run;
    const p = ctx.player;
    const c = ctx.course;
    const O = c.obs.items;
    const D = run.distance;
    const py0 = p.y;
    const py1 = p.y + p.height;
    const breaker = p.dashT > 0 || p.shatterT > 0 || p.slamming;

    for (let i = c.obs.n - 1; i >= 0; i--) {
      const o = O[i];
      // The other route's stones: not hit, not narrowly missed, not there.
      if (o.route !== SHARED && o.route !== p.route) continue;
      const rel = o.d - D;
      if (rel > 5) continue;
      if (rel < -2.4) {
        if (!o.passed) this.passed(ctx, o);
        continue;
      }
      const boxes = OB_BOXES[o.kind];
      let hit = false;
      let front = 0;
      let top = 0;
      let side = 0;
      for (let k = 0; k < boxes.length; k++) {
        const b = boxes[k];
        const gz = Math.abs(rel + b[2]) - (b[5] + T.halfL);
        if (gz >= 0) continue;
        const gx = Math.abs(o.x + b[0] - p.x) - (b[3] + T.halfW);
        const by1 = o.y + b[1] + b[4];
        const by0 = o.y + b[1] - b[4];
        const gy = Math.max(by0 - py1, py0 - by1);
        const sep = Math.max(gx, gy);
        if (sep < o.gap) o.gap = sep;
        if (o.kind === Ob.Arch && gx < 0 && p.grounded && p.rollT > 0 && o.roll === 0) o.roll = 1;
        if (sep < 0 && !hit) {
          hit = true;
          front = T.halfL - (rel + b[2] - b[5]);
          top = by1 - py0;
          side = -gx;
        }
      }
      if (!hit) {
        if (o.roll === 1 && rel < -(T.halfL + 0.5)) this.rolled(ctx, o);
        continue;
      }

      if (o.kind === Ob.Mushroom) {
        if (o.hit && o.t < 0.3) continue;
        o.hit = true;
        o.t = 0;
        p.bounceChain++;
        run.bounces++;
        p.launch(o.chain ? T.chainBounceV : T.bounceV);
        BOUNCE.x = o.x;
        BOUNCE.y = o.y + 0.9;
        BOUNCE.chain = p.bounceChain;
        ctx.bus.emit('bounce', BOUNCE);
        this.feed(ctx, 1, 'bounce');
        continue;
      }
      if (o.kind === Ob.Ring) {
        if (o.hit) continue;
        o.hit = true;
        o.t = 0;
        p.launch(Math.max(p.vy, T.ringV));
        p.boostT = T.ringTime;
        RING.x = o.x;
        RING.y = o.y;
        ctx.bus.emit('ring', RING);
        this.feed(ctx, 1, 'ring');
        continue;
      }
      if (o.hit) continue;

      // Dash, slam, or a stomp on a drone: break it.
      const stomp = o.kind === Ob.Drone && p.vy < 0 && top < 0.5;
      if (OB_BREAKS[o.kind] && (breaker || stomp)) {
        SHATTER.kind = o.kind;
        SHATTER.x = o.x;
        SHATTER.y = o.y + OB_BOXES[o.kind][0][1];
        SHATTER.d = o.d;
        c.obs.remove(i);
        run.shatters++;
        if (stomp && !breaker) {
          p.launch(T.hopV);
        }
        ctx.bus.emit('shatter', SHATTER);
        this.feed(ctx, 1, 'shatter');
        continue;
      }
      if (o.kind === Ob.Pool) {
        // Only standing in the mist is fatal; brushing its rim is not.
        if (Math.abs(rel) < OB_BOXES[Ob.Pool][0][5] - 0.25 && Math.abs(o.x - p.x) < 0.8) this.die(ctx, 'poison');
        if (run.phase !== 'running') return;
        continue;
      }
      // Came down on top of a ruin block: hop off it.
      if (!p.grounded && p.vy <= 0 && top < 0.42 && o.kind !== Ob.Bramble) {
        o.hit = true;
        p.launch(T.hopV);
        ctx.bus.emit('hop');
        continue;
      }
      // Swerved into its flank: knocked back into the lane the runner came from.
      if (front > 0.62 && p.laneT < 0.32 && p.lane !== p.prevLane) {
        o.hit = true;
        p.lane = p.prevLane;
        run.deathOb = o.kind;
        this.stumble(ctx, 'clip');
        if (run.phase !== 'running') return;
        continue;
      }
      // Barely touched it, only just down from the wind, or the thing is hinged: a stumble, not a crash.
      if (side < 0.17 || top < 0.16 || p.settleT > 0 || o.soft) {
        o.hit = true;
        run.deathOb = o.kind;
        this.stumble(ctx, 'graze');
        if (run.phase !== 'running') return;
        continue;
      }
      run.deathOb = o.kind;
      this.die(ctx, 'crash');
      return;
    }
  }

  /** Out from under an arch she rolled beneath without touching: a vine-cuff sweep starts here. */
  private rolled(ctx: GameContext, o: Obstacle): void {
    o.roll = 2;
    if (o.hit || !ctx.player.alive) return;
    if (ctx.gear.cuffs) {
      ctx.player.sweepT = G.sweepTime;
      // A dash already going is inside the new sweep too.
      if (ctx.player.dashT > 0) ctx.player.sweepDash = true;
    }
    ROLLED.x = o.x;
    ROLLED.d = o.d;
    ROLLED.sweep = ctx.gear.cuffs;
    ctx.bus.emit('rolled', ROLLED);
  }

  private passed(ctx: GameContext, o: Obstacle): void {
    o.passed = true;
    if (!OB_SOLID[o.kind] || o.hit || o.gap < 0 || o.gap > 0.5) return;
    ctx.run.nearMisses++;
    NEAR.dir = Math.sign(o.x - ctx.player.x);
    ctx.bus.emit('nearMiss', NEAR);
    this.feed(ctx, 1, 'near-miss');
  }

  private collect(ctx: GameContext): void {
    const run = ctx.run;
    const p = ctx.player;
    const c = ctx.course;
    const K = c.picks.items;
    const D = run.distance;
    const y0 = p.y - 0.35;
    const y1 = p.y + p.height + 0.35;
    const sweeping = p.sweepT > 0;
    const pull = 1 - Math.exp(-G.sweepPull * Tuning.sim.step);
    for (let i = c.picks.n - 1; i >= 0; i--) {
      const k = K[i];
      if (k.route !== SHARED && k.route !== p.route) continue;
      const rel = k.d - D;
      if (k.handle) {
        // A valve handle is a lane choice, nothing finer: through its lane at any height takes it.
        if (rel > 1.2 || rel < -1.2 || Math.abs(k.x - p.x) > 1.0) continue;
        HANDLE.x = k.x;
        HANDLE.y = k.y;
        HANDLE.d = k.d;
        // One handle mends the valve: any other still hanging on the route goes with it.
        const gate = (HANDLE.gate = k.gate);
        for (let j = c.picks.n - 1; j >= 0; j--) if (K[j].handle && K[j].gate === gate) c.picks.remove(j);
        ctx.bus.emit('handle', HANDLE);
        i = Math.min(i, c.picks.n);
        continue;
      }
      // A sweep takes plain coins of her own route, and what it has caught keeps coming.
      if (sweeping && !k.pull && !k.relic && !k.handle && !k.stamp && rel > -1 && rel < G.sweepAhead && Math.abs(k.x - p.x) < G.sweepSide && Math.abs(k.y - p.y - 0.8) < G.sweepUp) {
        k.pull = true;
        k.far = Math.abs(k.x - p.x) > 0.85;
      }
      if (k.pull) {
        k.x += (p.x - k.x) * pull;
        k.y += (p.y + 0.75 - k.y) * pull;
        // Along the track in her own frame: one behind her is carried at her speed while it closes in. (It used to be
        // pulled toward a point she had already left, and settled 1.7 m back for good: never taken, hanging between
        // her and the camera for the rest of the run.)
        if (rel < 0) k.d += run.speed * Tuning.sim.step + (D - k.d) * pull;
      }
      if (rel > 1.1 || rel < -1.1) continue;
      if (k.stamp) {
        // A little more generous than a coin: it is the size of her, and it is flown at.
        if (Math.abs(k.x - p.x) > 1.0 || k.y < y0 - 0.35 || k.y > y1 + 0.35) continue;
        run.stamp = true;
        STAMP.x = k.x;
        STAMP.y = k.y;
        STAMP.d = k.d;
        c.picks.remove(i);
        ctx.bus.emit('stamp', STAMP);
        continue;
      }
      if (Math.abs(k.x - p.x) > 0.85 || k.y < y0 || k.y > y1) continue;
      if (k.relic) {
        run.relics++;
        this.scoreF += 300 * run.flow * run.rank;
        RELIC.x = k.x;
        RELIC.y = k.y;
        RELIC.total = run.relics;
        c.picks.remove(i);
        ctx.bus.emit('relic', RELIC);
        // An Ancient Relic is worth a whole rung of the Flow ladder.
        this.feed(ctx, 3, 'relic');
      } else {
        run.coins++;
        if (k.far) run.swept++;
        this.scoreF += 5 * run.flow * run.rank;
        COIN.x = k.x;
        COIN.y = k.y;
        COIN.total = run.coins;
        c.picks.remove(i);
        ctx.bus.emit('coin', COIN);
      }
    }
  }

  /**
   * A move the crossing judges (Phase 5, glider round): an eddy threaded, the wind line, a bridge link. It feeds the chain
   * `n` links and is worth `points` at the Flow it reaches. Expedition only (the crossing never calls it in Endless).
   */
  reward(ctx: GameContext, n: number, points: number, action: string): void {
    this.feed(ctx, n, action);
    this.scoreF += points * ctx.run.flow * ctx.run.rank;
    ctx.run.score = Math.floor(this.scoreF);
  }

  /** A chain move landed: extend the chain, maybe step the multiplier up, and punch a micro-hitstop. */
  private feed(ctx: GameContext, n: number, action: string): void {
    const run = ctx.run;
    const tiers = Tuning.flow.tiers;
    run.chain += n;
    run.chainLeft = Tuning.flow.window;
    const flow = run.chain >= tiers[3] ? 8 : run.chain >= tiers[2] ? 4 : run.chain >= tiers[1] ? 2 : 1;
    FLOW.up = flow > run.flow;
    run.flow = flow;
    if (flow > run.peakFlow) run.peakFlow = flow;
    FLOW.flow = flow;
    FLOW.chain = run.chain;
    FLOW.action = action;
    ctx.bus.emit('flow', FLOW);
    ctx.hitstop(0.025, 0);
  }

  private dropFlow(ctx: GameContext): void {
    const run = ctx.run;
    const had = run.flow > 1;
    run.chain = 0;
    run.chainLeft = 0;
    run.flow = 1;
    if (had) ctx.bus.emit('flowLost');
  }

  private stumble(ctx: GameContext, kind: 'clip' | 'graze'): void {
    const run = ctx.run;
    if (run.simTime < run.invulnUntil) return;
    run.hits++;
    // A second mistake while the Guardian is already over the shoulder ends the run.
    if (run.threat > 0.55) {
      this.die(ctx, 'caught');
      return;
    }
    run.speedMul = S.slow;
    run.threatLeft = S.chase;
    run.invulnUntil = run.simTime + S.invuln;
    ctx.player.stumbleT = 0.55;
    this.dropFlow(ctx);
    STUMBLE.kind = kind;
    ctx.bus.emit('stumble', STUMBLE);
  }

  private die(ctx: GameContext, cause: DeathCause): void {
    const run = ctx.run;
    const p = ctx.player;
    if (run.phase !== 'running') return;
    run.deathCause = cause;
    // Only a stone can be blamed for a crash or a catch.
    if (cause === 'fall' || cause === 'poison') run.deathOb = -1;
    p.alive = false;
    p.gliding = false;
    p.slamming = false;
    p.grounded = false;
    if (cause === 'crash' || cause === 'poison') p.vy = 6.5;
    if (cause === 'crash') run.speed *= 0.25;
    run.score = Math.floor(this.scoreF);
    DEATH.cause = cause;
    ctx.bus.emit('death', DEATH);
  }
}
