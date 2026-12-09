import { Tuning } from '../config/Tuning';
import type { GameContext, RigId } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { isSolid, obstaclePositionAt } from './Obstacles';
import type { ObstacleSystem } from './ObstacleSystem';
import { computeGear } from '../meta/Gear';
import type { FluxSystem } from './FluxSystem';

export interface RigInfo {
  id: RigId;
  name: string;
  glyph: string;
  blurb: string;
}

export const RIGS: readonly RigInfo[] = [
  { id: 'aegis', name: 'Aegis Board', glyph: '⬡', blurb: 'Arms a shield that eats one fatal hit, blasts the track clear and banks +25% Flux. The safety net.' },
  { id: 'blink', name: 'Phase Blink', glyph: '⟫', blurb: 'Short forward teleport. Phasing through anything solid is a PHASE stunt that feeds your Flow. The combo tool.' },
  { id: 'pulse', name: 'Pulse Magnet', glyph: '◎', blurb: 'Jump thrusters (2× height) and a magnet for 8 s: coins give double Flux, cells and shards come to you. The collector.' },
];


/**
 * The one Active Rig per run. Charge fills with distance (and a little per chained stunt); Space /
 * double-tap (`ability`) spends a full charge:
 * - Aegis Board: arms a shield (RunRules spends it on a fatal hit → shockwave). Doesn't recharge
 *   while armed.
 * - Phase Blink: teleport ~14 m ahead in the current lane, stretched past anything solid that would
 *   overlap the landing spot, with brief ghost frames.
 * - Pulse Magnet + Jump Thrusters: 2× jump height and coin attraction for 8 s.
 */
export class RigSystem implements System {
  readonly name = 'rigs';
  private lastD = 0;

  constructor(
    private readonly ctx: GameContext,
    private readonly obstacles: ObstacleSystem | null,
    private readonly flux: FluxSystem | null = null,
  ) {
    // Aegis' identity: the save also pays out — the shockwave banks a quarter bar of Flux.
    ctx.bus.on('shockwave', ({ source }) => {
      if (source === 'aegis') this.flux?.addFlux(0.25);
    });
    ctx.run.rig = ctx.save.data.rig;
    computeGear(ctx.save, ctx.run.rig, ctx.gear);
    ctx.bus.on('ability', () => this.activate());
    ctx.bus.on('stunt', () => this.charge(Tuning.rigs.chargePerStunt));
  }

  select(id: RigId): void {
    const run = this.ctx.run;
    if (run.phase === 'running' || run.phase === 'dead' || run.phase === 'paused') return;
    run.rig = id;
    this.ctx.save.data.rig = id;
    this.ctx.save.commit();
    computeGear(this.ctx.save, id, this.ctx.gear);
  }

  reset(ctx: GameContext): void {
    const r = ctx.run;
    r.rigCharge = Tuning.rigs.startCharge;
    r.rigActive = 0;
    r.shield = false;
    r.magnet = 0;
    r.ghostUntil = 0;
    ctx.player.jumpBoost = 1;
    this.lastD = r.distance;
    computeGear(ctx.save, r.rig, ctx.gear);
  }

  private charge(a: number): void {
    const run = this.ctx.run;
    if (run.phase !== 'running' || run.shield || run.magnet > 0 || run.rigCharge >= 1) return;
    run.rigCharge = Math.min(1, run.rigCharge + a);
    if (run.rigCharge >= 1) this.ctx.bus.emit('rigReady', { rig: run.rig });
  }

  private activate(): void {
    const ctx = this.ctx;
    const run = ctx.run;
    if (run.phase !== 'running' || ctx.player.dead || run.rigCharge < 1) return;
    if (run.rig === 'aegis' && run.shield) return;
    run.rigCharge = 0;
    const R = Tuning.rigs;
    switch (run.rig) {
      case 'aegis':
        run.shield = true;
        ctx.cameraRig.kickFov(2);
        break;
      case 'blink':
        this.blink();
        break;
      case 'pulse':
        run.magnet = ctx.gear.pulseDuration;
        ctx.player.jumpBoost = R.pulseJumpBoost;
        ctx.cameraRig.kickFov(2);
        break;
    }
    ctx.bus.emit('rigActivate', { rig: run.rig });
  }

  /** Did the last blink pass through something solid? (Set by `blinkTarget`.) */
  private phased = false;

  /** Landing distance for a blink from `D`: past anything solid the current body would overlap. */
  blinkTarget(D: number): number {
    const p = this.ctx.player;
    const P = Tuning.player;
    const hw = P.width / 2;
    let to = D + this.ctx.gear.blinkDistance;
    const L = this.obstacles?.field.list ?? [];
    this.phased = false;
    for (let iter = 0; iter < 8; iter++) {
      let moved = false;
      for (const o of L) {
        if (o.hit || !isSolid(o.kind)) continue;
        if (Math.abs(o.x - p.x) >= o.halfW + hw) continue;
        if (o.bottom >= p.y + p.height || o.top <= p.y + 0.05) continue;
        // Where this obstacle will be once we're at `to` (oncoming trains keep coming).
        const od = obstaclePositionAt(o, to);
        if (to + P.halfDepth > od - 0.6 && to - P.halfDepth < od + o.len + 0.6) {
          to = od + o.len + 1.6;
          moved = true;
        }
        // Anything solid in the lane between here and the landing spot counts as phased through.
        if (od + o.len > D && od < to) this.phased = true;
      }
      if (!moved) break;
    }
    return Math.min(to, D + this.ctx.gear.blinkMax);
  }

  private blink(): void {
    const ctx = this.ctx;
    const run = ctx.run;
    const p = ctx.player;
    const from = run.distance;
    const to = this.blinkTarget(from);
    run.distance = to;
    this.lastD = to;
    run.ghostUntil = run.simTime + Tuning.rigs.blinkInvuln;
    if (ctx.gear.blinkRefund > 0) run.rigCharge = ctx.gear.blinkRefund;
    ctx.cameraRig.kickFov(7);
    ctx.cameraRig.addTrauma(0.2);
    ctx.hitstop(0.04, 0.2);
    ctx.bus.emit('blink', { from, to, x: p.x, y: p.y });
    // Blink's identity: threading it through an obstacle is a stunt (chain + Flux), not just an escape.
    if (this.phased) this.flux?.stunt('PHASE', 200, 0.06);
  }

  fixedUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    if (run.phase !== 'running') {
      this.lastD = run.distance;
      return;
    }
    const dd = run.distance - this.lastD;
    this.lastD = run.distance;
    if (dd > 0) this.charge((dd / Tuning.rigs.chargeMetres[run.rig]) * ctx.gear.chargeMul);
    if (run.magnet > 0) {
      run.magnet -= t.dt;
      if (run.magnet <= 0) {
        run.magnet = 0;
        ctx.player.jumpBoost = 1;
      }
    }
    run.rigActive = run.rig === 'pulse' ? run.magnet / ctx.gear.pulseDuration : run.shield ? 1 : 0;
  }
}
