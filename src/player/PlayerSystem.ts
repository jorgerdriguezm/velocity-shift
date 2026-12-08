import { inWarpTunnel, speedForDistance, Tuning } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { InputBuffer } from '../input/InputBuffer';

/**
 * Drives the run clock and the player controller each simulation step:
 * device input → buffer → controller (tried both before and after physics, so an input buffered
 * before touchdown fires on the exact landing step).
 */
export class PlayerSystem implements System {
  readonly name = 'player';
  readonly buffer = new InputBuffer();

  reset(ctx: GameContext): void {
    this.buffer.clear();
    ctx.player.reset();
  }

  fixedUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const p = ctx.player;
    ctx.input.drain((a) => this.buffer.push(a.action, a.t));

    if (run.phase === 'running') {
      // Stumble slow-down recovers linearly back to full pace.
      const St = Tuning.stumble;
      if (run.speedMul < 1) run.speedMul = Math.min(1, run.speedMul + ((1 - St.slow) / St.recover) * t.dt);
      // Overdrive / grinding pace, eased so it surges rather than snaps.
      const boost =
        (run.overdrive > 0 ? Tuning.overdrive.speedMul : 1) *
        (p.onRail && p.grounded ? Tuning.rail.speedMul : 1) *
        (inWarpTunnel(run.distance) ? Tuning.biomes.warpSpeedMul : 1);
      run.boostMul += (boost - run.boostMul) * (1 - Math.exp(-t.dt * 4));
      run.speed = speedForDistance(run.distance) * run.speedMul * run.boostMul;
      run.distance += run.speed * t.dt;
    } else if (run.phase === 'dead') {
      // Skid to a stop (or recover from a crash knock-back, which starts negative).
      if (run.speed < 0) run.speed = Math.min(0, run.speed + 14 * t.dt);
      else run.speed = Math.max(0, run.speed - Math.max(18, run.speed * 4) * t.dt);
      run.distance += run.speed * t.dt;
    } else {
      run.speed = 0;
    }
    const s = Tuning.speed;
    run.speedNorm = (run.speed - s.base) / (s.max - s.base);
    if (run.speedNorm < 0) run.speedNorm = 0;
    else if (run.speedNorm > 1.3) run.speedNorm = 1.3;

    const exec = (a: Parameters<typeof p.tryAction>[0], age: number): boolean => p.tryAction(a, age, t.simTime, run.speed);
    this.buffer.process(t.nowMs, exec);
    p.step(t.dt, t.simTime, run.distance, Math.max(run.speed, Tuning.speed.base));
    this.buffer.process(t.nowMs, exec);
  }
}
