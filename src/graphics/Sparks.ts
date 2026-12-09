import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Points, PointsMaterial } from 'three';
import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { applyCurvedWorld } from '../render/CurvedWorld';

const COUNT = 720;
const GRAVITY = 14;

const C_CYAN = new Color(0x3ff7ff).multiplyScalar(3);
const C_PINK = new Color(0xff3fa4).multiplyScalar(3);
const C_HOT = new Color(0xffd27a).multiplyScalar(3.4);
const C_WHITE = new Color(0xffffff).multiplyScalar(3);
const C_AMBER = new Color(0xff8a2a).multiplyScalar(3);

/**
 * Pooled spark bursts (one draw call, additive, bent by the curved-world shader).
 * Sparks live in runner space and stream past with the world, plus their own velocity and gravity;
 * brightness fades with life (additive → no alpha sorting). Ring buffer: the oldest spark is reused.
 */
export class Sparks implements System {
  readonly name = 'sparks';
  private readonly pos = new Float32Array(COUNT * 3);
  private readonly vel = new Float32Array(COUNT * 3);
  private readonly col = new Float32Array(COUNT * 3);
  private readonly base = new Float32Array(COUNT * 3);
  private readonly life = new Float32Array(COUNT);
  private readonly maxLife = new Float32Array(COUNT);
  private readonly drag = new Float32Array(COUNT);
  private readonly geo = new BufferGeometry();
  private next = 0;
  private alive = 0;
  private trickle = 0;

  constructor(private readonly ctx: GameContext) {
    const pa = new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage);
    const ca = new BufferAttribute(this.col, 3).setUsage(DynamicDrawUsage);
    this.geo.setAttribute('position', pa);
    this.geo.setAttribute('color', ca);
    for (let i = 0; i < COUNT; i++) this.pos[i * 3 + 1] = -100;
    const mat = applyCurvedWorld(
      new PointsMaterial({
        size: 0.15,
        map: ctx.gfx.textures.dust,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        sizeAttenuation: true,
      }),
    );
    const pts = new Points(this.geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 5;
    ctx.rc.scene.add(pts);
    this.wire();
  }

  /** Burst of `n` sparks at runner-space (x, y, z) with mean velocity (vx, vy, vz) ± spread. */
  burst(n: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, spread: number, c: Color, life = 0.5, drag = 2.5): void {
    const rng = this.ctx.rng;
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % COUNT;
      const o = i * 3;
      this.pos[o] = x;
      this.pos[o + 1] = y;
      this.pos[o + 2] = z;
      this.vel[o] = vx + rng.range(-spread, spread);
      this.vel[o + 1] = vy + rng.range(-spread, spread) * 0.8;
      this.vel[o + 2] = vz + rng.range(-spread, spread);
      const shade = rng.range(0.55, 1);
      this.base[o] = c.r * shade;
      this.base[o + 1] = c.g * shade;
      this.base[o + 2] = c.b * shade;
      const l = life * rng.range(0.6, 1.2);
      this.life[i] = l;
      this.maxLife[i] = l;
      this.drag[i] = drag;
    }
    this.alive = COUNT;
  }

  /** Ring of sparks in the ground plane (shockwave). */
  ring(n: number, x: number, y: number, speed: number, c: Color): void {
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      this.burst(1, x, y, 0, Math.cos(a) * speed, 1.5, Math.sin(a) * speed - 4, 1.2, c, 0.55, 1.6);
    }
  }

  private wire(): void {
    const bus = this.ctx.bus;
    bus.on('closeCall', ({ dir, x, y }) => {
      // Sparks spray off the dodged obstacle's edge, away from it and back along the track.
      const away = -dir;
      this.burst(26, x, y, -0.3, away * 5, 2.5, 7, 2.6, C_CYAN, 0.45);
      this.burst(10, x, y, -0.3, away * 3, 1.5, 9, 1.5, C_WHITE, 0.3);
    });
    bus.on('smash', ({ x, y }) => {
      // Barrier smash: debris fans forward and outward to both sides from the point of impact.
      for (const sd of [-1, 1]) {
        this.burst(18, x + sd * 0.4, y, -0.6, sd * 6.5, 3.5, -9, 2.6, C_PINK, 0.55, 1.8);
        this.burst(8, x + sd * 0.3, y, -0.6, sd * 4, 2.5, -6, 2, C_HOT, 0.4, 1.8);
      }
      this.burst(12, x, y + 0.3, -0.6, 0, 6, -5, 2.4, C_WHITE, 0.35, 2);
    });
    bus.on('slam', ({ impact }) => {
      // Slam cancel: two flat sheets of sparks skid out sideways along the ground, plus a kick-back.
      const p = this.ctx.player;
      const v = 7 + Math.min(impact, 40) * 0.12;
      for (const sd of [-1, 1]) this.burst(16, p.x + sd * 0.35, p.y + 0.08, 0, sd * v, 1.1, 2, 1.6, C_CYAN, 0.38, 3.2);
      this.burst(10, p.x, p.y + 0.1, 0.2, 0, 2.2, 8, 2, C_WHITE, 0.3, 3);
    });
    bus.on('shockwave', ({ x, y, source }) => {
      this.ring(64, x, y + 0.6, 16, source === 'aegis' ? C_CYAN : C_PINK);
      this.burst(30, x, y + 1, -1, 0, 5, -8, 6, C_WHITE, 0.5);
    });
    bus.on('blink', ({ from, to, x, y }) => {
      const len = to - from;
      // Everything already in flight jumps back with the world.
      for (let i = 0; i < COUNT; i++) this.pos[i * 3 + 2] += len;
      // A streak along the path we skipped (now behind the runner).
      for (let k = 0; k < 40; k++) {
        const z = (k / 40) * len;
        this.burst(1, x + this.ctx.rng.range(-0.3, 0.3), y + this.ctx.rng.range(0.2, 1.6), z, 0, 0.4, 0, 0.4, k % 3 ? C_CYAN : C_WHITE, 0.4, 3);
      }
    });
    bus.on('stumble', () => {
      const p = this.ctx.player;
      this.burst(16, p.x, p.y + 0.8, -0.4, 0, 2.5, 5, 3, C_AMBER, 0.4);
    });
    bus.on('death', () => {
      const p = this.ctx.player;
      this.burst(40, p.x, p.y + 1, -0.6, 0, 3, 6, 5, C_AMBER, 0.6);
    });
    bus.on('overdrive', ({ on }) => {
      if (!on) return;
      const p = this.ctx.player;
      this.burst(40, p.x, p.y + 1, 0, 0, 3, 2, 6, C_PINK, 0.6, 2);
    });
    bus.on('rigActivate', ({ rig }) => {
      const p = this.ctx.player;
      this.burst(24, p.x, p.y + 0.9, 0, 0, 2, 2, 4, rig === 'aegis' ? C_CYAN : rig === 'pulse' ? C_HOT : C_WHITE, 0.45);
    });
    bus.on('wallRun', ({ side }) => {
      const p = this.ctx.player;
      this.burst(18, p.x + side * 0.4, p.y + 0.2, 0, -side * 2, 2, 7, 2, C_CYAN, 0.4);
    });
    bus.on('grindStart', () => {
      const p = this.ctx.player;
      this.burst(18, p.x, p.y + 0.05, 0, 0, 3, 7, 2.5, C_HOT, 0.4);
    });
  }

  reset(): void {
    this.life.fill(0);
    for (let i = 0; i < COUNT; i++) {
      this.pos[i * 3 + 1] = -100;
      this.col[i * 3] = this.col[i * 3 + 1] = this.col[i * 3 + 2] = 0;
    }
    this.alive = COUNT;
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const dt = t.dt;
    const p = ctx.player;
    const run = ctx.run;
    // Continuous contact sparks: grinding a rail, or a foot skating along a wall panel.
    if (run.phase === 'running' && dt > 0) {
      const grinding = p.onRail && p.grounded;
      const walling = p.air === 'wall';
      if (grinding || walling) {
        this.trickle += dt * (grinding ? 90 : 60);
        const n = Math.floor(this.trickle);
        this.trickle -= n;
        if (n > 0) {
          const sx = walling ? p.x + p.wallSide * 0.42 : p.x;
          this.burst(n, sx, p.y + (walling ? 0.35 : 0.06), 0.15, walling ? -p.wallSide * 2.2 : 0, walling ? 1.2 : 2.6, 6, 1.6, walling && n % 2 ? C_CYAN : C_HOT, 0.32, 3);
        }
      }
    }
    if (this.alive === 0 || dt <= 0) return;
    const move = run.speed * dt;
    let any = 0;
    for (let i = 0; i < COUNT; i++) {
      let l = this.life[i];
      if (l <= 0) continue;
      l -= dt;
      const o = i * 3;
      if (l <= 0) {
        this.life[i] = 0;
        this.col[o] = this.col[o + 1] = this.col[o + 2] = 0;
        this.pos[o + 1] = -100;
        continue;
      }
      any++;
      this.life[i] = l;
      const dr = Math.exp(-this.drag[i] * dt);
      this.vel[o] *= dr;
      this.vel[o + 2] *= dr;
      this.vel[o + 1] = this.vel[o + 1] * dr - GRAVITY * dt;
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] = Math.max(0.02, this.pos[o + 1] + this.vel[o + 1] * dt);
      this.pos[o + 2] += this.vel[o + 2] * dt + move;
      const k = l / this.maxLife[i];
      const f = k * k;
      this.col[o] = this.base[o] * f;
      this.col[o + 1] = this.base[o + 1] * f;
      this.col[o + 2] = this.base[o + 2] * f;
    }
    this.alive = any;
    (this.geo.attributes.position as BufferAttribute).needsUpdate = true;
    (this.geo.attributes.color as BufferAttribute).needsUpdate = true;
  }
}
