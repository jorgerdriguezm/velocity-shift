import { Color } from 'three';
import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { trailOf } from '../meta/Cosmetics';
import { Particles } from './Particles';

/** Per-district footfall: soft dust / spray, or (Maglev beams) additive glow motes. */
const FOOT: { color: Color; glow: boolean }[] = [
  { color: new Color(0xc9a27e), glow: false }, // Metro Yard — ballast dust
  { color: new Color(0x9fb8e0), glow: false }, // Skyline — rain spray off the deck
  { color: new Color(0xe6c48e), glow: false }, // Aqueduct — sandstone grit
  { color: new Color(0x5ff4ff).multiplyScalar(1.6), glow: true }, // Maglev — ion motes
];

const GOLD = new Color(0xffc23a).multiplyScalar(2.4);
const CYAN = new Color(0x3ff7ff).multiplyScalar(2.2);
const CYAN_SOFT = new Color(0x3ff7ff).multiplyScalar(1.1);
const PINK = new Color(0xff3fa4).multiplyScalar(2.2);
const VIOLET = new Color(0x9d7bff).multiplyScalar(2);
const SMOKE = new Color(0x2e2836);
const SMOKE_L = new Color(0x6c6478);
const WHITE = new Color(0xffffff).multiplyScalar(2);

/**
 * Pooled GPU particle effects layered on top of the CPU spark bursts:
 * footfall dust / spray per district, jump puffs, landing and slam rings, lane-change kicks,
 * coin glints, shock-barrier impacts, crash smoke, Overdrive embers and Pulse Magnet motes.
 */
export class Effects implements System {
  readonly name = 'effects';
  readonly glow: Particles;
  readonly soft: Particles;
  private footAcc = 0;
  private emberAcc = 0;
  private trailAcc = 0;
  /** Equipped trail colours (HDR), refreshed when the loadout changes. */
  private readonly trailA = new Color();
  private readonly trailB = new Color();

  constructor(private readonly ctx: GameContext) {
    const map = ctx.gfx.textures.dust;
    this.soft = new Particles(ctx, 1536, false, map);
    this.glow = new Particles(ctx, 2048, true, map);
    const restyle = (): void => {
      const t = trailOf(ctx.save);
      this.trailA.set(t.a).multiplyScalar(1.7);
      this.trailB.set(t.b).multiplyScalar(1.7);
    };
    restyle();
    ctx.bus.on('cosmetic', restyle);
    this.wire();
  }

  get objects(): import('three').Object3D[] {
    return [this.soft.points, this.glow.points];
  }

  private get foot(): { color: Color; glow: boolean } {
    return FOOT[this.ctx.run.biome] ?? FOOT[0];
  }

  /** Dust (or glow motes on Maglev) at the runner's feet. */
  private puff(n: number, vx: number, vy: number, spread: number, size: number, life: number): void {
    const p = this.ctx.player;
    const f = this.foot;
    const D = this.ctx.run.distance;
    if (f.glow) this.glow.emit(n, { x: p.x, y: p.y + 0.05, d: D, vx, vy: vy * 0.8, vz: 1, spread, jitter: 0.25, color: f.color, life: life * 0.7, size0: size * 0.35, size1: 0.02, drag: 3, gravity: -0.5 });
    else this.soft.emit(n, { x: p.x, y: p.y + 0.06, d: D, vx, vy, vz: 1.2, spread, jitter: 0.25, color: f.color, life, size0: size * 0.5, size1: size * 1.6, drag: 3, gravity: 1.2 });
  }

  private wire(): void {
    const bus = this.ctx.bus;
    const D = (): number => this.ctx.run.distance;
    bus.on('jump', () => this.puff(8, 0, 0.6, 1.4, 0.7, 0.45));
    bus.on('land', ({ impact }) => {
      if (impact < 7) return;
      const n = Math.min(18, Math.floor(impact * 0.8));
      this.ring(n, 3.2, 0.8);
    });
    bus.on('slam', () => {
      this.ring(26, 6, 1.4);
      const p = this.ctx.player;
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        this.glow.emit(1, { x: p.x + Math.cos(a) * 0.5, y: p.y + 0.1, d: D() - Math.sin(a) * 0.5, vx: Math.cos(a) * 8, vy: 0.4, vz: Math.sin(a) * 8, color: CYAN_SOFT, life: 0.32, size0: 0.2, size1: 0.03, drag: 4 });
      }
    });
    bus.on('laneChange', ({ from, to }) => this.puff(5, (from - to) * 2.5, 0.4, 0.8, 0.5, 0.35));
    bus.on('coin', ({ x, y, kind }) => this.glow.emit(kind ? 9 : 6, { x, y, d: D() + 0.3, vy: 2.2, vz: 0.5, spread: kind ? 2.2 : 1.6, color: kind ? PINK : GOLD, life: 0.4, size0: 0.32, size1: 0.02, drag: 3 }));
    bus.on('shard', ({ x, y }) => {
      this.glow.emit(22, { x, y, d: D() + 0.3, vy: 2.6, vz: 0.5, spread: 3.4, color: GOLD, life: 0.55, size0: 0.4, size1: 0.02, drag: 2.5 });
      this.glow.emit(12, { x, y, d: D() + 0.3, vy: 1.6, spread: 2.2, color: PINK, life: 0.45, size0: 0.3, size1: 0.02, drag: 2 });
    });
    bus.on('splitGate', ({ route }) => {
      const p = this.ctx.player;
      this.glow.emit(26, { x: p.x, y: p.y + 1.2, d: D(), vy: 1.5, vz: 4, spread: 3, jitter: 0.6, color: route === 'vault' ? PINK : CYAN, life: 0.5, size0: 0.3, size1: 0.03, drag: 2 });
    });
    bus.on('shockDrop', ({ x, d, y }) => {
      this.soft.emit(14, { x, y: y + 0.1, d, vy: 1.2, spread: 2.2, jitter: 0.6, color: SMOKE_L, life: 0.7, size0: 0.5, size1: 1.6, drag: 3, gravity: 0.6 });
      this.glow.emit(12, { x, y: y + 0.3, d, vy: 2, spread: 3, jitter: 0.8, color: CYAN, life: 0.3, size0: 0.25, size1: 0.02, drag: 2, gravity: 6 });
    });
    bus.on('smash', ({ x, y, d }) => this.soft.emit(12, { x, y, d, vy: 2, vz: -2, spread: 3, color: SMOKE_L, life: 0.6, size0: 0.4, size1: 1.4, drag: 2.5, gravity: 2 }));
    bus.on('stumble', () => this.ring(10, 2.5, 0.7));
    bus.on('death', () => {
      const p = this.ctx.player;
      this.soft.emit(30, { x: p.x, y: p.y + 0.8, d: D() + 0.5, vy: 1.6, spread: 1.6, jitter: 0.6, color: SMOKE, life: 1.6, size0: 0.8, size1: 3.2, drag: 1.4, gravity: -0.4 });
    });
    bus.on('shockwave', ({ source }) => this.ring(34, 10, 1.8, source === 'aegis' ? CYAN : PINK));
    bus.on('sentinel', ({ state }) => {
      if (state !== 'down') return;
      this.soft.emit(36, { x: 0, y: 6, d: D() + 14, vy: 1, spread: 3, jitter: 1.4, color: SMOKE, life: 2, size0: 1.2, size1: 4.2, drag: 1.2, gravity: -0.3 });
      this.glow.emit(40, { x: 0, y: 6.2, d: D() + 14, spread: 9, color: WHITE, life: 0.5, size0: 0.5, size1: 0.05, drag: 2.5, gravity: 5 });
    });
    bus.on('rigActivate', ({ rig }) => {
      if (rig !== 'aegis') return;
      const p = this.ctx.player;
      for (let k = 0; k < 20; k++) {
        const a = (k / 20) * Math.PI * 2;
        this.glow.emit(1, { x: p.x + Math.cos(a) * 0.8, y: p.y + 1 + Math.sin(a) * 0.8, d: D(), vy: 0.4, color: CYAN, life: 0.5, size0: 0.35, size1: 0.05, drag: 1 });
      }
    });
  }

  /** Ground ring of dust (plus a matching glow ring when coloured). */
  private ring(n: number, speed: number, size: number, glow?: Color): void {
    const p = this.ctx.player;
    const D = this.ctx.run.distance;
    const f = this.foot;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const vx = Math.cos(a) * speed;
      const vz = Math.sin(a) * speed + 1;
      if (f.glow && !glow) this.glow.emit(1, { x: p.x, y: p.y + 0.08, d: D, vx, vy: 0.3, vz, color: f.color, life: 0.4, size0: size * 0.3, size1: 0.03, drag: 4 });
      else this.soft.emit(1, { x: p.x, y: p.y + 0.08, d: D, vx, vy: 0.5, vz, spread: 0.4, color: f.color, life: 0.6, size0: size * 0.5, size1: size * 1.8, drag: 4, gravity: 0.5 });
      if (glow) this.glow.emit(1, { x: p.x, y: p.y + 0.3, d: D, vx: vx * 1.6, vy: 0.6, vz: vz * 1.6, color: glow, life: 0.5, size0: 0.4, size1: 0.05, drag: 2 });
    }
  }

  reset(): void {
    this.soft.clear();
    this.glow.clear();
    this.footAcc = this.emberAcc = this.trailAcc = 0;
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const p = ctx.player;
    if (run.phase === 'running' && t.dt > 0) {
      // Footfall: only on the ground proper (not train roofs / rails / walls).
      const onGround = p.grounded && p.y < 0.4 && !p.onRail;
      if (onGround) {
        this.footAcc += t.dt * (p.rolling ? 34 : 9 + run.speed * 0.35);
        const n = Math.floor(this.footAcc);
        if (n > 0) {
          this.footAcc -= n;
          this.puff(n, 0, p.rolling ? 0.5 : 0.9, 0.7, p.rolling ? 0.6 : 0.42, 0.45);
        }
      }
      // Equipped trail: a thin stream of sparkles in the scarf's colours (denser with speed).
      this.trailAcc += t.dt * (6 + run.speed * 0.55);
      const tn = Math.floor(this.trailAcc);
      if (tn > 0) {
        this.trailAcc -= tn;
        this.glow.emit(tn, { x: p.x, y: p.y + 1.25, d: run.distance - 0.5, vy: 0.3, vz: 2.2, spread: 0.5, jitter: 0.18, color: ctx.rng.chance(0.5) ? this.trailA : this.trailB, life: 0.42, size0: 0.13, size1: 0.01, drag: 1.2, gravity: -0.3 });
      }
      // Overdrive embers stream off the runner; Pulse Magnet shows a halo of motes.
      const od = run.overdrive > 0;
      const mag = run.magnet > 0;
      if (od || mag) {
        this.emberAcc += t.dt * (od ? 46 : 22);
        const n = Math.floor(this.emberAcc);
        if (n > 0) {
          this.emberAcc -= n;
          const D = run.distance;
          if (od) this.glow.emit(n, { x: p.x, y: p.y + 1, d: D - 0.2, vy: 0.8, vz: 3, spread: 1.2, jitter: 0.35, color: ctx.rng.chance(0.5) ? PINK : VIOLET, life: 0.5, size0: 0.22, size1: 0.02, drag: 1.5, gravity: -1 });
          else {
            const a = ctx.rng.range(0, Math.PI * 2);
            this.glow.emit(n, { x: p.x + Math.cos(a) * 1.3, y: p.y + 1 + Math.sin(a) * 0.9, d: D, vx: -Math.cos(a) * 2.2, vy: -Math.sin(a) * 1.4, color: GOLD, life: 0.4, size0: 0.16, size1: 0.02, drag: 0.5 });
          }
        }
      }
    }
    this.soft.update(t.simTime, run.distance);
    this.glow.update(t.simTime, run.distance);
  }
}
