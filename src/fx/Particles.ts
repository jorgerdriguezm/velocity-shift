import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  type Color,
  DynamicDrawUsage,
  NormalBlending,
  Points,
  ShaderMaterial,
  type Texture,
  Vector2,
} from 'three';
import type { GameContext } from '../core/GameContext';
import { CurveUniforms } from '../render/CurvedWorld';

const VERT = /* glsl */ `
uniform float uTime;
uniform float uDist;
uniform float uScale;
uniform float uCurveBend;
uniform float uCurveSwayX;
uniform float uSoft;
attribute vec3 aOrigin;  // x, y, track distance at birth
attribute vec3 aVel;     // runner-space velocity (+z = back toward the camera)
attribute vec4 aLife;    // birth, life, size0, size1
attribute vec2 aPhys;    // drag, gravity
attribute vec3 aColor;
varying vec4 vCol;
void main() {
  float age = uTime - aLife.x;
  float k = age / aLife.y;
  if (age < 0.0 || k >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vCol = vec4(0.0);
    return;
  }
  float dr = aPhys.x;
  float g = aPhys.y;
  // Closed-form motion with linear drag: no per-particle CPU work after spawn.
  float e = dr > 0.001 ? (1.0 - exp(-dr * age)) / dr : age;
  vec3 p;
  p.x = aOrigin.x + aVel.x * e;
  p.y = aOrigin.y + (dr > 0.001 ? (aVel.y + g / dr) * e - g * age / dr : aVel.y * age - 0.5 * g * age * age);
  p.y = max(p.y, 0.02);
  p.z = -(aOrigin.z - uDist) + aVel.z * e;
  vec4 w = modelMatrix * vec4(p, 1.0);
  float d = max(0.0, -w.z);
  w.y -= uCurveBend * d * d;
  w.x += uCurveSwayX * d * d;
  vec4 mv = viewMatrix * w;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = mix(aLife.z, aLife.w, k) * uScale / max(0.1, -mv.z);
  // Additive: quadratic fade. Soft (smoke/dust): quick fade-in, linear fade-out.
  float fade = uSoft > 0.5 ? smoothstep(0.0, 0.08, k) * (1.0 - k) : (1.0 - k) * (1.0 - k);
  vCol = vec4(aColor, fade);
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uSoft;
varying vec4 vCol;
void main() {
  vec4 t = texture2D(uMap, gl_PointCoord);
  float a = t.a * vCol.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vCol.rgb * t.rgb, uSoft > 0.5 ? a * 0.8 : a);
}
`;

export interface EmitSpec {
  /** Runner-space spawn x / y and track distance d. */
  x: number;
  y: number;
  d: number;
  vx?: number;
  vy?: number;
  vz?: number;
  /** ± random velocity per axis. */
  spread?: number;
  /** ± random spawn offset. */
  jitter?: number;
  color: Color;
  life?: number;
  size0?: number;
  size1?: number;
  drag?: number;
  gravity?: number;
}

/**
 * GPU particle pool. All motion is evaluated in the vertex shader from spawn data (origin in track
 * distance, velocity, birth time, drag, gravity), so a live particle costs nothing on the CPU and
 * scrolls with the world for free; the curved-world bend is applied in the same shader.
 * Spawning writes one slot of a ring buffer and uploads only the touched range.
 * Two instances run: additive (glows, embers, sparkles) and soft alpha-blended (dust, smoke, spray).
 */
export class Particles {
  readonly points: Points;
  private readonly geo = new BufferGeometry();
  private readonly mat: ShaderMaterial;
  private readonly origin: Float32Array;
  private readonly vel: Float32Array;
  private readonly lifeA: Float32Array;
  private readonly phys: Float32Array;
  private readonly col: Float32Array;
  private readonly attrs: BufferAttribute[];
  private next = 0;
  private dirtyLo = Infinity;
  private dirtyHi = -1;
  private readonly size = new Vector2();

  constructor(
    private readonly ctx: GameContext,
    private readonly count: number,
    additive: boolean,
    map: Texture,
  ) {
    this.origin = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.lifeA = new Float32Array(count * 4);
    this.phys = new Float32Array(count * 2);
    this.col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) this.lifeA[i * 4 + 1] = -1; // dead
    const mk = (a: Float32Array, n: number): BufferAttribute => new BufferAttribute(a, n).setUsage(DynamicDrawUsage);
    this.attrs = [mk(this.origin, 3), mk(this.vel, 3), mk(this.lifeA, 4), mk(this.phys, 2), mk(this.col, 3)];
    // `position` is required by three for draw range / bounds; the shader ignores it.
    this.geo.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
    ['aOrigin', 'aVel', 'aLife', 'aPhys', 'aColor'].forEach((n, i) => this.geo.setAttribute(n, this.attrs[i]));
    this.mat = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uTime: { value: 0 },
        uDist: { value: 0 },
        uScale: { value: 400 },
        uSoft: { value: additive ? 0 : 1 },
        uMap: { value: map },
        uCurveBend: CurveUniforms.uCurveBend,
        uCurveSwayX: CurveUniforms.uCurveSwayX,
      },
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
    });
    this.points = new Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 4;
    ctx.rc.scene.add(this.points);
  }

  get time(): number {
    return this.mat.uniforms.uTime.value as number;
  }

  emit(n: number, s: EmitSpec): void {
    const rng = this.ctx.rng;
    const t = this.time;
    const sp = s.spread ?? 0;
    const j = s.jitter ?? 0;
    const life = s.life ?? 0.6;
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next++;
      if (this.next >= this.count) this.next = 0;
      if (i < this.dirtyLo) this.dirtyLo = i;
      if (i > this.dirtyHi) this.dirtyHi = i;
      const o3 = i * 3;
      this.origin[o3] = s.x + rng.range(-j, j);
      this.origin[o3 + 1] = s.y + rng.range(-j, j) * 0.5;
      this.origin[o3 + 2] = s.d + rng.range(-j, j);
      this.vel[o3] = (s.vx ?? 0) + rng.range(-sp, sp);
      this.vel[o3 + 1] = (s.vy ?? 0) + rng.range(-sp, sp) * 0.7;
      this.vel[o3 + 2] = (s.vz ?? 0) + rng.range(-sp, sp);
      const o4 = i * 4;
      this.lifeA[o4] = t;
      this.lifeA[o4 + 1] = life * rng.range(0.7, 1.15);
      this.lifeA[o4 + 2] = s.size0 ?? 0.2;
      this.lifeA[o4 + 3] = s.size1 ?? s.size0 ?? 0.2;
      this.phys[i * 2] = s.drag ?? 2;
      this.phys[i * 2 + 1] = s.gravity ?? 0;
      const shade = rng.range(0.75, 1);
      this.col[o3] = s.color.r * shade;
      this.col[o3 + 1] = s.color.g * shade;
      this.col[o3 + 2] = s.color.b * shade;
    }
  }

  /** Kill everything (run reset — sim time restarts at 0). */
  clear(): void {
    for (let i = 0; i < this.count; i++) this.lifeA[i * 4 + 1] = -1;
    this.dirtyLo = 0;
    this.dirtyHi = this.count - 1;
  }

  update(simTime: number, distance: number): void {
    const u = this.mat.uniforms;
    u.uTime.value = simTime;
    u.uDist.value = distance;
    this.ctx.rc.renderer.getDrawingBufferSize(this.size);
    u.uScale.value = this.size.y * 0.5;
    if (this.dirtyHi < 0) return;
    // Min/max of touched slots (a wrap inside one frame simply widens it to the whole buffer).
    const lo = this.dirtyLo;
    const hi = this.dirtyHi;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(lo * a.itemSize, (hi - lo + 1) * a.itemSize);
      a.needsUpdate = true;
    }
    this.dirtyLo = Infinity;
    this.dirtyHi = -1;
  }
}
