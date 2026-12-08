import { Tuning } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';

/** Flow multiplier for a chain of `n` stunts. */
export function flowFor(n: number): number {
  const s = Tuning.flux.flowSteps;
  return n >= s[2] ? 8 : n >= s[1] ? 4 : n >= s[0] ? 2 : 1;
}

/** Minimum gap between two counted slam-rolls (stops jump-slam spam farming the chain). */
const SLAM_COOLDOWN = 1.1;
/** Height above which a support counts as a roof. */
const ROOF_Y = 3;

/**
 * Score, Flux and the Flow chain.
 *
 * - Every chainable stunt (close call, slam roll, grind, wall-run, roof hop/drop, mantle, smash)
 *   extends the chain for `chainWindow` seconds. Chain length → flow multiplier ×1/×2/×4/×8.
 *   Grinding and wall-running hold the chain open while they last.
 * - Score = (metres + stunt points) × flow × rank (the permanent mission multiplier, ×1..×30).
 * - Flux fills from close calls (+15%), stunts, grinding and wall-running. Full flux → OVERDRIVE,
 *   which drains it over `overdrive.duration` and blocks gains until it ends.
 * - A stumble breaks the chain.
 */
export class FluxSystem implements System {
  readonly name = 'flux';
  private lastD = 0;
  /** Height of the last surface stood on (roof detection). */
  private support = 0;
  private lastSlamStunt = -Infinity;
  private odActive = false;

  constructor(private readonly ctx: GameContext) {
    const bus = ctx.bus;
    const N = Tuning.nearMiss;
    bus.on('closeCall', () => this.stunt('CLOSE CALL', N.points, N.flux));
    bus.on('grindStart', () => this.stunt('GRIND', 150, 0.05));
    bus.on('wallRun', () => this.stunt('WALL RUN', 150, 0.05));
    bus.on('mantle', () => this.stunt('MANTLE', 60, 0.02));
    bus.on('smash', () => this.stunt('SMASH', Tuning.overdrive.smashPoints, 0));
    bus.on('land', () => this.onLand(false));
    bus.on('slam', () => this.onLand(true));
    bus.on('coin', () => this.addFlux(0.0015));
    bus.on('stumble', () => this.breakChain());
    bus.on('death', () => {
      this.breakChain();
      if (ctx.run.overdrive > 0) this.endOverdrive();
    });
  }

  reset(ctx: GameContext): void {
    const r = ctx.run;
    r.score = 0;
    r.flux = 0;
    r.chain = 0;
    r.chainLeft = 0;
    r.flow = 1;
    r.peakFlow = 1;
    r.closeCalls = 0;
    r.overdrive = 0;
    r.boostMul = 1;
    r.rank = ctx.save.data.rank;
    this.lastD = r.distance;
    this.support = 0;
    this.lastSlamStunt = -Infinity;
    this.odActive = false;
  }

  private onLand(slam: boolean): void {
    const p = this.ctx.player;
    const prev = this.support;
    this.support = p.y;
    if (prev > ROOF_Y && p.y < 1) return this.stunt(slam ? 'ROOF SLAM' : 'ROOF DROP', slam ? 180 : 100, 0.04);
    if (prev < ROOF_Y && p.y > ROOF_Y && !p.onRail) return this.stunt('ROOF HOP', 80, 0.03);
    if (slam && this.ctx.run.simTime - this.lastSlamStunt > SLAM_COOLDOWN) {
      this.lastSlamStunt = this.ctx.run.simTime;
      this.stunt('SLAM ROLL', 100, 0.03);
    }
  }

  /** A chainable action landed. */
  stunt(name: string, points: number, flux: number): void {
    const run = this.ctx.run;
    if (run.phase !== 'running') return;
    run.chain++;
    run.chainLeft = Tuning.flux.chainWindow;
    this.setFlow(flowFor(run.chain));
    const pts = Math.round(points * run.flow * run.rank);
    run.score += pts;
    this.addFlux(flux);
    this.ctx.bus.emit('stunt', { name, points: pts });
  }

  private setFlow(f: number): void {
    const run = this.ctx.run;
    if (f > run.peakFlow) run.peakFlow = f;
    const changed = f !== run.flow;
    run.flow = f;
    if (changed || f > 1) this.ctx.bus.emit('flowChange', { flow: f, chain: run.chain });
  }

  private breakChain(): void {
    const run = this.ctx.run;
    if (run.chain === 0) return;
    run.chain = 0;
    run.chainLeft = 0;
    this.setFlow(1);
  }

  addFlux(a: number): void {
    const run = this.ctx.run;
    if (run.overdrive > 0 || run.phase !== 'running' || a <= 0) return;
    run.flux = Math.min(1, run.flux + a);
    if (run.flux >= 1) this.startOverdrive();
  }

  private startOverdrive(): void {
    const run = this.ctx.run;
    run.overdrive = Tuning.overdrive.duration;
    run.flux = 1;
    this.odActive = true;
    this.ctx.cameraRig.kickFov(5);
    this.ctx.cameraRig.addTrauma(0.3);
    this.ctx.hitstop(0.06, 0.15);
    this.ctx.bus.emit('overdrive', { on: true });
  }

  /** Ends Overdrive (timer ran out, or it was spent absorbing a crash). */
  endOverdrive(): void {
    const run = this.ctx.run;
    if (!this.odActive) return;
    this.odActive = false;
    run.overdrive = 0;
    run.flux = 0;
    this.ctx.bus.emit('overdrive', { on: false });
  }

  fixedUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const p = ctx.player;
    if (run.phase !== 'running') {
      this.lastD = run.distance;
      return;
    }
    const F = Tuning.flux;
    const dt = t.dt;
    const dd = run.distance - this.lastD;
    this.lastD = run.distance;
    if (dd > 0) run.score += dd * F.perMetre * run.flow * run.rank;
    if (p.grounded) this.support = p.y;

    // Sustained stunts: flux + points, and they hold the chain open.
    const grinding = p.onRail && p.grounded;
    const walling = p.air === 'wall';
    if (grinding || walling) {
      this.addFlux((grinding ? F.grindPerSec : F.wallPerSec) * dt);
      run.score += (grinding ? F.grindPointsPerSec : F.wallPointsPerSec) * dt * run.flow * run.rank;
      if (run.chain > 0) run.chainLeft = Math.max(run.chainLeft, F.chainWindow);
    }

    if (run.chain > 0) {
      run.chainLeft -= dt;
      if (run.chainLeft <= 0) this.breakChain();
    }

    if (run.overdrive > 0) {
      run.overdrive -= dt;
      run.flux = Math.max(0, run.overdrive / Tuning.overdrive.duration);
      if (run.overdrive <= 0) this.endOverdrive();
    }
  }
}
