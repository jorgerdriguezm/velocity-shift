import { AdditiveBlending, BufferAttribute, BufferGeometry, CircleGeometry, Color, MeshBasicMaterial } from 'three';
import { hash1 } from '../core/MathUtil';
import type { FrameTime, GameContext, System } from '../core/Types';
import { Batch } from '../render/Batch';
import { patch } from '../render/CurvedWorld';
import type { Renderer } from '../render/Renderer';
import { C, Ob } from '../world/Obstacles';

const MAX = 240;
const MOTES = 26;

/** Soft additive disc: white at the centre fading to nothing at the rim — no texture involved. */
function glowDisc(): BufferGeometry {
  const g = new CircleGeometry(1, 14);
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getY(i));
    const v = (1 - r) * (1 - r);
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v;
  }
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.setAttribute('glow', new BufferAttribute(new Float32Array(pos.count), 1));
  return g;
}

function bit(): BufferGeometry {
  // Phase 7: a cupped petal, seen from both sides, darker toward where it grew. (Coral ones are petals, green ones leaves,
  // gold and stone ones flakes: nothing in this garden breaks into squares.)
  const W = [0, 0.5, 0.66, 0.5, 0.2];
  const Z = [-1, -0.45, 0.15, 0.7, 0.98];
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (const side of [1, -1]) {
    const b = pos.length / 3;
    for (let i = 0; i < W.length; i++)
      for (const x of [-1, 0, 1]) {
        pos.push(x * W[i], 0.34 * x * x * W[i] + 0.3 * Z[i] * Z[i] - 0.15, Z[i]);
        const k = (0.62 + 0.38 * ((i + 1) / W.length)) * (x === 0 ? 0.86 : 1) * (side > 0 ? 1 : 0.84);
        col.push(k, k, k);
      }
    for (let i = 0; i < W.length - 1; i++)
      for (let j = 0; j < 2; j++) {
        const a = b + i * 3 + j;
        const q = [a, a + 3, a + 1, a + 1, a + 3, a + 4];
        idx.push(...(side > 0 ? q : q.reverse()));
      }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const n = pos.length / 3;
  g.setAttribute('glow', new BufferAttribute(new Float32Array(n), 1));
  return g;
}

const lin = (hex: number): readonly [number, number, number] => {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
};
const GOLD = lin(C.gold);
const PALE = lin(C.goldPale);
const CORAL = lin(C.coral);
const STONE = lin(C.limeMid);
const VIOLET = lin(C.violet);
const LEAF = lin(C.moss);
const BRASS = lin(C.brass);
const WHITE = lin(0xffffff);

/**
 * All transient effects in two draw calls: `bits` (tumbling leaf / stone / spark fragments) and
 * `glow` (additive sprites — the only "bloom" in the game, used on collectibles, mushrooms, rings,
 * cracked barriers, the Guardian's eye, and the drifting sun motes). Particles live in flat typed
 * arrays; spawning and updating allocate nothing.
 */
export class Fx implements System {
  readonly name = 'fx';
  readonly bits: Batch;
  readonly glow: Batch;
  private readonly px = new Float32Array(MAX);
  private readonly py = new Float32Array(MAX);
  private readonly pz = new Float32Array(MAX);
  private readonly vx = new Float32Array(MAX);
  private readonly vy = new Float32Array(MAX);
  private readonly vz = new Float32Array(MAX);
  private readonly life = new Float32Array(MAX);
  private readonly span = new Float32Array(MAX);
  private readonly size = new Float32Array(MAX);
  private readonly grav = new Float32Array(MAX);
  private readonly cr = new Float32Array(MAX);
  private readonly cg = new Float32Array(MAX);
  private readonly cb = new Float32Array(MAX);
  /** 1 for a spark that travels with the runner instead of being left behind in the world. */
  private readonly carry = new Float32Array(MAX);
  /** 1 for a drop of water: a soft round of light instead of a tumbling bit (Phase 6). */
  private readonly drop = new Float32Array(MAX);
  /** How much of the loose water and petals of Phase 6 is thrown: all of it, or less where less is asked for or needed. */
  spare = 1;
  private n = 0;
  private seed = 1;
  private time = 0;
  /** Player position, kept for events that do not carry one. */
  private x = 0;
  private y = 0;
  private dashing = 0;

  constructor(rc: Renderer, ctx: GameContext) {
    const bitMat = patch(new MeshBasicMaterial({ vertexColors: true }), { lit: false });
    this.bits = rc.batches.add(new Batch(bit(), bitMat, MAX, { tint: true, receive: false }));
    const glowMat = patch(new MeshBasicMaterial({ vertexColors: true, blending: AdditiveBlending, transparent: true, depthWrite: false, fog: false }), { lit: false });
    this.glow = rc.batches.add(new Batch(glowDisc(), glowMat, 340, { tint: true, receive: false }));
    this.glow.mesh.renderOrder = 5;
    rc.scene.add(this.bits.mesh, this.glow.mesh);

    const bus = ctx.bus;
    bus.on('coin', (e) => this.burst(e.x, e.y, 0, 3, GOLD, 2.6, 0.07, 0.3, 4));
    // Phase 4: the relic's sparks go with her and fountain up and ahead (they used to burst round her chest and be
    // left behind, so for a few frames they sat on her back between her and the camera like a flat gold patch).
    bus.on('relic', (e) => {
      this.burst(e.x, e.y + 0.5, -0.4, 22, GOLD, 6, 0.11, 0.7, 6, true);
      this.burst(e.x, e.y + 0.5, -0.4, 10, PALE, 3.5, 0.08, 0.9, 2, true);
    });
    bus.on('bounce', (e) => this.burst(e.x, e.y, 0, 12, CORAL, 4.5, 0.09, 0.55, 9));
    bus.on('ring', (e) => this.burst(e.x, e.y, 0, 14, CORAL, 5, 0.08, 0.5, 0));
    bus.on('shatter', (e) => {
      const drone = e.kind === Ob.Drone;
      this.burst(e.x, e.y, 0, 18, drone ? BRASS : STONE, 6.5, drone ? 0.1 : 0.16, 0.7, 18);
      this.burst(e.x, e.y, 0, 8, drone ? VIOLET : GOLD, 5, 0.07, 0.45, 6);
    });
    bus.on('land', (e) => {
      if (e.impact > 0.25) this.burst(this.x, this.y, 0, Math.round(4 + e.impact * 6), LEAF, 2.4 + e.impact * 2, 0.07, 0.5, 7);
    });
    bus.on('slam', (e) => this.burst(e.x, e.y, 0, 16, STONE, 5.5, 0.1, 0.5, 14));
    bus.on('stumble', () => this.burst(this.x, this.y + 0.8, 0, 10, VIOLET, 4, 0.09, 0.5, 8));
    bus.on('nearMiss', (e) => this.burst(this.x + e.dir * 0.5, this.y + 0.9, 0, 6, WHITE, 3, 0.05, 0.3, 0));
    bus.on('dash', () => (this.dashing = 0.3));
    bus.on('death', () => this.burst(this.x, this.y + 0.8, 0, 20, VIOLET, 5.5, 0.11, 0.8, 10));
  }

  private rnd(): number {
    return hash1(this.seed++);
  }

  burst(x: number, y: number, z: number, count: number, col: readonly [number, number, number], speed: number, size: number, life: number, gravity: number, ahead = false, drop = false): void {
    if (drop) count = Math.max(1, Math.round(count * this.spare));
    for (let i = 0; i < count && this.n < MAX; i++) {
      const k = this.n++;
      const a = this.rnd() * 6.283;
      const u = this.rnd() * 2 - 1;
      const s = speed * (0.4 + this.rnd() * 0.6);
      const r = Math.sqrt(1 - u * u);
      this.px[k] = x;
      this.py[k] = y;
      this.pz[k] = z;
      this.vx[k] = Math.cos(a) * r * s;
      this.vy[k] = Math.abs(u) * s + 1;
      this.vz[k] = ahead ? -Math.abs(Math.sin(a) * r * s * 0.6) - 1.5 : Math.sin(a) * r * s * 0.6;
      this.carry[k] = ahead ? 1 : 0;
      this.drop[k] = drop ? 1 : 0;
      this.life[k] = this.span[k] = life * (0.6 + this.rnd() * 0.4);
      this.size[k] = size * (0.6 + this.rnd() * 0.8);
      this.grav[k] = gravity;
      this.cr[k] = col[0];
      this.cg[k] = col[1];
      this.cb[k] = col[2];
    }
  }

  reset(): void {
    this.n = 0;
    this.dashing = 0;
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const dt = t.dt;
    const run = ctx.run;
    const p = ctx.player;
    this.time += t.realDt;
    // The same rule as the leaves on the wind: fewer on Performance, with less shake asked for, or on a picture already shedding resolution.
    const s = ctx.save.data.settings;
    this.spare = s.quality === 'performance' || s.shake < 0.75 || ctx.rc.lean ? 0.4 : 1;
    this.x = p.x;
    this.y = p.y;
    const scroll = run.phase === 'running' || run.phase === 'dead' ? run.speed * dt : 0;

    // Dash afterimage: a short streak of pale sparks.
    if (this.dashing > 0) {
      this.dashing -= dt;
      this.burst(p.x, p.y + 0.7, 0.3, 2, PALE, 1.2, 0.07, 0.25, 0);
    }
    if (p.gliding && this.rnd() < 0.35) this.burst(p.x + (this.rnd() - 0.5) * 2, p.y + 1.5, 0.2, 1, WHITE, 0.6, 0.04, 0.4, 0);

    const bits = this.bits;
    for (let i = this.n - 1; i >= 0; i--) {
      const life = this.life[i] - dt;
      if (life <= 0) {
        const k = --this.n;
        this.px[i] = this.px[k];
        this.py[i] = this.py[k];
        this.pz[i] = this.pz[k];
        this.vx[i] = this.vx[k];
        this.vy[i] = this.vy[k];
        this.vz[i] = this.vz[k];
        this.life[i] = this.life[k];
        this.span[i] = this.span[k];
        this.size[i] = this.size[k];
        this.grav[i] = this.grav[k];
        this.cr[i] = this.cr[k];
        this.cg[i] = this.cg[k];
        this.cb[i] = this.cb[k];
        this.carry[i] = this.carry[k];
        this.drop[i] = this.drop[k];
        continue;
      }
      this.life[i] = life;
      this.vy[i] -= this.grav[i] * dt;
      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
      this.pz[i] += this.vz[i] * dt + scroll * (1 - this.carry[i]);
      const u = life / this.span[i];
      // Phase 4: a spark left behind as the runner goes on scrolls back toward the camera; it shrinks away as it
      // passes behind her, so a burst (a relic, a shattered blocker) never covers her from the camera's view.
      const behind = Math.min(1, Math.max(0, (this.pz[i] - 0.2) / 1.2));
      const s = this.size[i] * Math.min(1, u * 2.2) * (1 - behind);
      if (this.drop[i]) {
        this.glow.put(this.px[i], this.py[i], this.pz[i], s, s, s);
        this.glow.tint(this.cr[i], this.cg[i], this.cb[i]);
        continue;
      }
      const spin = (i * 1.7 + this.time * 6) % 6.283;
      bits.putR(this.px[i], this.py[i], this.pz[i], s, s * 0.45, s, spin, spin * 0.7, 0);
      bits.tint(this.cr[i], this.cg[i], this.cb[i]);
    }

    // Sun motes: pollen drifting through the light around the camera, wrapping in a box.
    const glow = this.glow;
    const cam = ctx.rc.camera.position;
    const drift = run.distance * 0.35 + this.time * 0.6;
    for (let i = 0; i < MOTES; i++) {
      const h = hash1(i * 7.3);
      const z = -(((h * 60 + drift * (0.5 + hash1(i * 3.1))) % 60) - 6);
      const x = cam.x + (hash1(i * 1.9) - 0.5) * 22 + Math.sin(this.time * 0.5 + i) * 0.6;
      const y = cam.y - 1.5 + (hash1(i * 5.7) - 0.35) * 7 + Math.sin(this.time * 0.7 + i * 2.1) * 0.4;
      const s = 0.05 + hash1(i * 9.1) * 0.07;
      glow.put(x, y, z, s, s, s);
      glow.tint(1, 0.92, 0.6);
    }
  }
}
