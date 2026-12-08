import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  LineBasicMaterial,
  LineSegments,
  Points,
  PointsMaterial,
  type Object3D,
} from 'three';
import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { applyCurvedWorld } from '../render/CurvedWorld';
import type { AtmosLevels } from './biomes';

const RAIN = 900;
const MIST = 160;
const MOTES = 320;
const STREAKS = 280;

/**
 * District weather and the warp-tunnel light streaks. Everything lives in runner space (z = 0 is
 * the runner) and streams past at run speed; each layer fades by level and is hidden at 0, so a
 * district without weather costs nothing. All buffers are pre-allocated.
 */
export class Atmosphere implements System {
  readonly name = 'atmosphere';
  private level: AtmosLevels & { warp: number } = { rain: 0, mist: 0, motes: 0, warp: 0 };
  private t = 0;

  private readonly rain: LineSegments;
  private readonly rainPos = new Float32Array(RAIN * 6);
  private readonly rainMat: LineBasicMaterial;

  private readonly mist: Points;
  private readonly mistPos = new Float32Array(MIST * 3);
  private readonly mistMat: PointsMaterial;

  private readonly motes: Points;
  private readonly motePos = new Float32Array(MOTES * 3);
  private readonly moteMat: PointsMaterial;

  private readonly streaks: LineSegments;
  private readonly streakPos = new Float32Array(STREAKS * 6);
  private readonly streakLen = new Float32Array(STREAKS);
  private readonly streakMat: LineBasicMaterial;

  constructor(ctx: GameContext) {
    const scene = ctx.rc.scene;
    const r = (a: number, b: number): number => a + Math.random() * (b - a);

    // Rain: short slanted segments, bright at the leading (bottom) end.
    const rainCol = new Float32Array(RAIN * 6);
    for (let i = 0; i < RAIN; i++) {
      this.spawnRain(i, r(-40, 6), r(0, 16));
      rainCol.set([0.05, 0.07, 0.1, 0.55, 0.65, 0.85], i * 6);
    }
    this.rainMat = applyCurvedWorld(new LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending }));
    this.rain = this.lines(this.rainPos, rainCol, this.rainMat);

    // Mist: big soft warm puffs drifting low over the water.
    for (let i = 0; i < MIST; i++) this.spawnMist(i, r(-80, 8));
    this.mistMat = applyCurvedWorld(
      new PointsMaterial({ size: 7, map: ctx.gfx.textures.dust, color: new Color(0xffe2c0), transparent: true, depthWrite: false, opacity: 0, sizeAttenuation: true }),
    );
    this.mist = this.points(this.mistPos, null, this.mistMat);

    // Motes: small cyan / magenta data sparks rising out of the void.
    const moteCol = new Float32Array(MOTES * 3);
    const cy = new Color(0x3ff7ff).multiplyScalar(2);
    const mg = new Color(0xff4fb0).multiplyScalar(2);
    for (let i = 0; i < MOTES; i++) {
      this.spawnMote(i, r(-90, 8), r(-12, 14));
      const c = Math.random() < 0.6 ? cy : mg;
      moteCol.set([c.r, c.g, c.b], i * 3);
    }
    this.moteMat = applyCurvedWorld(
      new PointsMaterial({ size: 0.16, map: ctx.gfx.textures.dust, vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0 }),
    );
    this.motes = this.points(this.motePos, moteCol, this.moteMat);

    // Warp streaks: long light lines around the tunnel axis, rushing at the camera.
    const sCol = new Float32Array(STREAKS * 6);
    const c0 = new Color(0x3ff7ff).multiplyScalar(2.4);
    const c1 = new Color(0xff3fa4).multiplyScalar(2.4);
    const c2 = new Color(0xffffff).multiplyScalar(2.4);
    for (let i = 0; i < STREAKS; i++) {
      this.spawnStreak(i, r(-110, 8));
      const c = [c0, c1, c2][i % 3];
      sCol.set([0, 0, 0, c.r, c.g, c.b], i * 6);
    }
    this.streakMat = applyCurvedWorld(new LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending }));
    this.streaks = this.lines(this.streakPos, sCol, this.streakMat);

    for (const o of this.objects) scene.add(o);
  }

  /** Every drawable, for shader/buffer pre-warming. */
  get objects(): Object3D[] {
    return [this.rain, this.mist, this.motes, this.streaks];
  }

  private lines(pos: Float32Array, col: Float32Array, mat: LineBasicMaterial): LineSegments {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage));
    g.setAttribute('color', new BufferAttribute(col, 3));
    const l = new LineSegments(g, mat);
    l.frustumCulled = false;
    l.visible = false;
    l.renderOrder = 12;
    return l;
  }

  private points(pos: Float32Array, col: Float32Array | null, mat: PointsMaterial): Points {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3).setUsage(DynamicDrawUsage));
    if (col) g.setAttribute('color', new BufferAttribute(col, 3));
    const p = new Points(g, mat);
    p.frustumCulled = false;
    p.visible = false;
    p.renderOrder = 11;
    return p;
  }

  private spawnRain(i: number, z: number, y: number): void {
    const o = i * 6;
    const x = (Math.random() * 2 - 1) * 16;
    this.rainPos[o] = this.rainPos[o + 3] = x;
    this.rainPos[o + 1] = y;
    this.rainPos[o + 2] = z;
    this.rainPos[o + 4] = y - 0.7;
    this.rainPos[o + 5] = z;
  }

  private spawnMist(i: number, z: number): void {
    const o = i * 3;
    const s = Math.random() < 0.5 ? -1 : 1;
    this.mistPos[o] = s * (3 + Math.random() * 30);
    this.mistPos[o + 1] = -2 + Math.random() * 6;
    this.mistPos[o + 2] = z;
  }

  private spawnMote(i: number, z: number, y: number): void {
    const o = i * 3;
    this.motePos[o] = (Math.random() * 2 - 1) * 26;
    this.motePos[o + 1] = y;
    this.motePos[o + 2] = z;
  }

  private spawnStreak(i: number, z: number): void {
    const o = i * 6;
    const a = Math.random() * Math.PI * 2;
    const rad = 3.2 + Math.random() * 3.6;
    const x = Math.cos(a) * rad;
    const y = 4.6 + Math.sin(a) * rad * 0.8;
    const len = 3 + Math.random() * 9;
    this.streakLen[i] = len;
    this.streakPos[o] = this.streakPos[o + 3] = x;
    this.streakPos[o + 1] = this.streakPos[o + 4] = y;
    this.streakPos[o + 2] = z - len;
    this.streakPos[o + 5] = z;
  }

  /** Target levels from the BiomeDirector (already cross-faded). */
  setLevels(l: AtmosLevels, warp: number): void {
    this.level.rain = l.rain;
    this.level.mist = l.mist;
    this.level.motes = l.motes;
    this.level.warp = warp;
  }

  frameUpdate(ctx: GameContext, f: FrameTime): void {
    const dt = f.dt;
    this.t += f.realDt;
    const run = ctx.run.speed;
    const L = this.level;

    this.rain.visible = L.rain > 0.01;
    if (this.rain.visible && dt > 0) {
      // Drops fall at 22 m/s while the world streams past: the streak leans toward the camera.
      const fall = 22 * dt;
      const move = run * dt;
      const lean = Math.min(0.9, run * 0.03);
      const P = this.rainPos;
      for (let i = 0; i < RAIN; i++) {
        const o = i * 6;
        P[o + 1] -= fall;
        P[o + 2] += move;
        P[o + 4] = P[o + 1] - 0.75;
        P[o + 5] = P[o + 2] + lean;
        if (P[o + 1] < -0.5 || P[o + 2] > 7) this.spawnRain(i, -40 + Math.random() * 10, 8 + Math.random() * 8);
      }
      (this.rain.geometry.attributes.position as BufferAttribute).needsUpdate = true;
    }
    (this.rainMat as LineBasicMaterial).opacity = L.rain;

    this.mist.visible = L.mist > 0.01;
    if (this.mist.visible && dt > 0) {
      const move = run * dt * 0.9;
      const P = this.mistPos;
      for (let i = 0; i < MIST; i++) {
        const o = i * 3;
        P[o + 2] += move;
        P[o] += Math.sin(this.t * 0.3 + i) * 0.3 * dt;
        if (P[o + 2] > 10) this.spawnMist(i, -90 + Math.random() * 10);
      }
      (this.mist.geometry.attributes.position as BufferAttribute).needsUpdate = true;
    }
    this.mistMat.opacity = 0.16 * L.mist;

    this.motes.visible = L.motes > 0.01;
    if (this.motes.visible && dt > 0) {
      const move = run * dt;
      const P = this.motePos;
      for (let i = 0; i < MOTES; i++) {
        const o = i * 3;
        P[o + 2] += move;
        P[o + 1] += (0.6 + (i % 5) * 0.25) * dt;
        if (P[o + 2] > 8 || P[o + 1] > 16) this.spawnMote(i, -95 + Math.random() * 10, -14 + Math.random() * 4);
      }
      (this.motes.geometry.attributes.position as BufferAttribute).needsUpdate = true;
    }
    this.moteMat.opacity = L.motes;

    this.streaks.visible = L.warp > 0.01;
    if (this.streaks.visible && dt > 0) {
      const move = (run * 2.2 + 30) * dt;
      const P = this.streakPos;
      for (let i = 0; i < STREAKS; i++) {
        const o = i * 6;
        P[o + 2] += move;
        P[o + 5] += move;
        if (P[o + 2] > 6) this.spawnStreak(i, -110 + Math.random() * 15);
      }
      (this.streaks.geometry.attributes.position as BufferAttribute).needsUpdate = true;
    }
    this.streakMat.opacity = L.warp;
  }

  reset(): void {
    this.level.warp = 0;
  }
}
