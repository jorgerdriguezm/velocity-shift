import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Points, PointsMaterial } from 'three';
import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { applyCurvedWorld } from '../render/CurvedWorld';

const COUNT = 260;
const X = 11;
const Z_NEAR = 8;
const Z_FAR = -70;

/**
 * Floating dust motes + occasional neon sparks drifting past the camera. They move with the world
 * (plus a little float), so their streaming rate sells speed. Pre-allocated, no per-frame allocation.
 */
export class SpeedParticles implements System {
  readonly name = 'speedParticles';
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly geo: BufferGeometry;
  private t = 0;

  constructor(ctx: GameContext) {
    this.pos = new Float32Array(COUNT * 3);
    this.vel = new Float32Array(COUNT);
    const col = new Float32Array(COUNT * 3);
    const dust = new Color(0xffd9b0);
    const cyan = new Color(0x3ff7ff).multiplyScalar(2.2);
    const pink = new Color(0xff3fa4).multiplyScalar(2.2);
    for (let i = 0; i < COUNT; i++) {
      this.respawn(i, ctx, Z_FAR + Math.random() * (Z_NEAR - Z_FAR));
      const r = Math.random();
      const c = r < 0.08 ? cyan : r < 0.14 ? pink : dust;
      const k = c === dust ? 0.35 + Math.random() * 0.35 : 1;
      col.set([c.r * k, c.g * k, c.b * k], i * 3);
    }
    this.geo = new BufferGeometry();
    const pa = new BufferAttribute(this.pos, 3);
    pa.setUsage(DynamicDrawUsage);
    this.geo.setAttribute('position', pa);
    this.geo.setAttribute('color', new BufferAttribute(col, 3));
    const mat = applyCurvedWorld(
      new PointsMaterial({
        size: 0.09,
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
    ctx.rc.scene.add(pts);
  }

  private respawn(i: number, ctx: GameContext, z: number): void {
    const rng = ctx.rng;
    this.pos[i * 3] = rng.range(-X, X);
    this.pos[i * 3 + 1] = rng.range(0.1, 6);
    this.pos[i * 3 + 2] = z;
    this.vel[i] = rng.range(-0.3, 0.6);
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const dt = t.dt;
    if (dt <= 0) return;
    this.t += dt;
    const move = (ctx.run.speed + 1.5) * dt;
    for (let i = 0; i < COUNT; i++) {
      const o = i * 3;
      this.pos[o + 2] += move;
      this.pos[o + 1] += this.vel[i] * dt;
      this.pos[o] += Math.sin(this.t * 0.7 + i) * 0.15 * dt;
      if (this.pos[o + 2] > Z_NEAR || this.pos[o + 1] > 7 || this.pos[o + 1] < 0) this.respawn(i, ctx, Z_FAR);
    }
    (this.geo.attributes.position as BufferAttribute).needsUpdate = true;
  }
}
