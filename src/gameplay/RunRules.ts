import { Tuning } from '../config/Tuning';
import type { DeathCause, GameContext } from '../core/GameContext';
import type { System } from '../core/System';
import type { FluxSystem } from './FluxSystem';

/**
 * Stumble / game-over rules:
 * - head-on into a train → run over;
 * - graze or clip → stumble (hitstop, slow-down, the Warden gives chase for `window` seconds);
 * - a second stumble inside that window → caught, run over;
 * - a short invulnerability after each stumble prevents one messy contact counting twice.
 * Phase 3 protections (checked before any of the above):
 * - Phase Blink / post-absorb "ghost" frames ignore contacts entirely;
 * - OVERDRIVE: grazes don't stumble, and a fatal hit is absorbed — Overdrive ends in a shockwave;
 * - Aegis armed: a crash or a second stumble is absorbed by the shield (shockwave), once.
 */
export class RunRules implements System {
  readonly name = 'rules';

  constructor(
    private readonly ctx: GameContext,
    private readonly flux: FluxSystem | null = null,
  ) {
    ctx.bus.on('hit', ({ kind, face }) => this.onHit(kind, face));
  }

  reset(ctx: GameContext): void {
    const r = ctx.run;
    r.coins = 0;
    r.lastStumble = -Infinity;
    r.invulnUntil = 0;
    r.speedMul = 1;
    r.deathCause = null;
    r.deathTime = 0;
  }

  /** Seconds left in the "one more stumble and you're caught" window (0 if not chased). */
  static chaseLeft(ctx: GameContext): number {
    return Math.max(0, Tuning.stumble.window - (ctx.run.simTime - ctx.run.lastStumble));
  }

  private onHit(kind: 'crash' | 'graze' | 'clip', face: number): void {
    const ctx = this.ctx;
    const run = ctx.run;
    if (run.phase !== 'running') return;
    const now = run.simTime;
    if (now < run.ghostUntil) return;
    if (kind === 'crash') {
      if (run.overdrive > 0) return this.absorb('overdrive');
      if (run.shield) return this.absorb('aegis');
      // Stop at the face and bounce off it instead of skidding into the train.
      run.distance = Math.min(run.distance, face - Tuning.player.halfDepth - 0.05);
      run.speed = -5.5;
      return this.die('crash');
    }
    if (run.overdrive > 0) return; // Overdrive shrugs off grazes (barriers are smashed upstream)
    if (now < run.invulnUntil) return;
    const second = now - run.lastStumble < Tuning.stumble.window;
    if (second) return run.shield ? this.absorb('aegis') : this.die('caught');
    const S = Tuning.stumble;
    run.lastStumble = now;
    run.invulnUntil = now + S.invuln;
    run.speedMul = Math.min(run.speedMul, S.slow);
    ctx.player.laneLock = Math.max(ctx.player.laneLock, S.laneLock);
    ctx.hitstop(S.hitstop, S.hitstopScale);
    ctx.cameraRig.addTrauma(0.45);
    ctx.cameraRig.kickFov(-3);
    ctx.bus.emit('stumble', { kind, second: false });
  }

  /** A fatal contact was cancelled: spend the protection and blast the track clear. */
  private absorb(source: 'aegis' | 'overdrive'): void {
    const ctx = this.ctx;
    const run = ctx.run;
    const p = ctx.player;
    if (source === 'aegis') run.shield = false;
    else this.flux?.endOverdrive();
    run.ghostUntil = run.simTime + Tuning.overdrive.absorbInvuln;
    run.invulnUntil = Math.max(run.invulnUntil, run.ghostUntil);
    ctx.hitstop(0.09, 0.08);
    ctx.cameraRig.addTrauma(0.65);
    ctx.cameraRig.kickFov(-4);
    ctx.bus.emit('shockwave', { d: run.distance, x: p.x, y: p.y, source });
  }

  private die(cause: DeathCause): void {
    const ctx = this.ctx;
    const run = ctx.run;
    run.deathCause = cause;
    run.deathTime = run.simTime;
    ctx.player.kill();
    ctx.hitstop(cause === 'crash' ? 0.22 : 0.16, 0.08);
    ctx.cameraRig.addTrauma(cause === 'crash' ? 0.9 : 0.6);
    ctx.cameraRig.kickFov(cause === 'crash' ? -6 : -3);
    ctx.bus.emit('death', { cause });
  }
}
