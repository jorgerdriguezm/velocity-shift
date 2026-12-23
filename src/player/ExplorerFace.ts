import { Matrix4, MeshStandardMaterial, Quaternion, Vector2, Vector3, Vector4, type Object3D } from 'three';
import { clamp, damp, Rng, smoothstep } from '../core/MathUtil';
import { patchHero } from '../render/CurvedWorld';

/** One eye as exported (art/scripts/p3/attach_head.py); directions and lengths in the model's rest space. */
interface EyeData {
  centre: number[];
  lid_axis: number[];
  gaze: number[];
  iris_sin: number;
  highlight: number[];
  highlight_sin: number;
  /** Picture rectangle of the iris: u0, v0, u1, v1 with v counted up. */
  iris_rect: number[];
  iris_span: number;
  radius: number;
}

export interface FaceData {
  eyes: EyeData[];
}

export function parseFace(raw: unknown): FaceData | null {
  if (typeof raw !== 'string') return null;
  try {
    const d = JSON.parse(raw) as FaceData;
    return Array.isArray(d.eyes) && d.eyes.length === 2 ? d : null;
  } catch {
    return null;
  }
}

/** Expression channels, each 0 (the face as sculpted) to 1; `raise` and `wide` may go negative. */
export interface Expression {
  /** Both lids of both eyes: 1 is shut. */
  blink: number;
  /** Lower lids up (and the upper ones a little down): effort, sun, a real smile. */
  squint: number;
  smile: number;
  /** Inner brows down and together. */
  furrow: number;
  raise: number;
}

export interface FaceCue extends Expression {
  /** World point both eyes aim at. */
  focus: Vector3;
  /** How much of the turn toward the focus the head takes (0: eyes only). */
  headShare: number;
}

/** Modelling program (z up) to three.js (y up). */
const yUp = (v: number[]): Vector3 => new Vector3(v[0], v[2], -v[1]);

// The iris slides over the eye's own surface round a centre that lies deeper than a real eyeball's, so
// it travels by less than the angle she looks through; the limits keep it inside the painted white.
const GAIN = 0.62;
const YAW_MAX = 0.3;
const PITCH_UP = 0.14;
const PITCH_DOWN = 0.2;
/** How far the head itself turns toward what she looks at. */
const HEAD_YAW = 0.5;
const HEAD_PITCH = 0.32;

const VERT_PARS = /* glsl */ `
attribute vec3 _face;
attribute vec3 _smile;
uniform vec3 uEyeC[ 2 ];
uniform vec3 uLidAxis[ 2 ];
uniform vec4 uLids;
uniform vec2 uBrows;
uniform float uSmile;
vec3 fcTurn( vec3 v, vec3 k, float a ) {
  float c = cos( a );
  float s = sin( a );
  return v * c + cross( k, v ) * s + k * dot( k, v ) * ( 1.0 - c );
}
`;

// _face.x: how far (rad) this point of a lid turns about the eye when it shuts, negative on the upper lid;
// _face.y: the change of distance from the eye that keeps it lying on the eye; _face.z: share of a brow move.
const VERT_NORMAL = /* glsl */ `
int fcEye = position.x > 0.0 ? 0 : 1;
vec2 fcLid = fcEye == 0 ? uLids.xz : uLids.yw;
float fcShut = _face.x < 0.0 ? fcLid.x : fcLid.y;
float fcAngle = abs( _face.x ) > 4.0e-4 ? _face.x * fcShut : 0.0;
if ( fcAngle != 0.0 ) objectNormal = fcTurn( objectNormal, uLidAxis[ fcEye ], fcAngle );
`;

const VERT_POSITION = /* glsl */ `
if ( fcAngle != 0.0 ) {
  vec3 fcP = fcTurn( transformed - uEyeC[ fcEye ], uLidAxis[ fcEye ], fcAngle );
  float fcR = length( fcP );
  // Half way down, a lid arches over the eye instead of cutting the corner.
  float fcArch = 0.0009 * sin( 3.14159 * clamp( fcShut, 0.0, 1.0 ) ) * min( 1.0, abs( _face.x ) * 5.0 );
  transformed = uEyeC[ fcEye ] + fcP * ( ( fcR + _face.y * fcShut + fcArch ) / fcR );
}
{
  float fcInner = 1.0 - smoothstep( 0.012, 0.052, abs( position.x ) );
  transformed.y += _face.z * ( uBrows.x * 0.0072 - uBrows.y * ( 0.0016 + 0.0062 * fcInner ) );
  transformed.x -= _face.z * uBrows.y * fcInner * 0.0026 * sign( position.x );
  transformed += vec3( _smile.x, _smile.z, -_smile.y ) * ( uSmile * 1.45 );
}
`;

const EYE_VERT_PARS = /* glsl */ `
uniform vec3 uEyeC[ 2 ];
uniform vec4 uLids;
varying vec3 vEyeP;
varying float vEyeK;
`;

const EYE_FRAG_PARS = /* glsl */ `
uniform vec3 uGaze[ 2 ];
uniform vec3 uHi[ 2 ];
uniform vec2 uIrisSin;
uniform vec2 uHiSin;
uniform vec4 uIrisRect[ 2 ];
uniform float uIrisSpan;
varying vec3 vEyeP;
varying float vEyeK;
float eyeIris = 0.0;
`;

// The iris and pupil are looked up by the direction from the eye's centre, so turning the gaze slides them
// over the white; the white's own picture has no iris in it.
const EYE_MAP = /* glsl */ `
vec3 eyeD = normalize( vEyeP );
{
  int eyeK = vEyeK > 0.5 ? 1 : 0;
  vec3 eyeG = uGaze[ eyeK ];
  vec3 eyeR = normalize( cross( vec3( 0.0, 1.0, 0.0 ), eyeG ) );
  vec3 eyeU = cross( eyeG, eyeR );
  vec2 eyeQ = vec2( dot( eyeD, eyeR ), dot( eyeD, eyeU ) ) / ( eyeK == 1 ? uIrisSin.y : uIrisSin.x );
  float eyeRr = length( eyeQ );
  vec4 eyeRect = uIrisRect[ eyeK ];
  vec2 eyeT = clamp( eyeQ / uIrisSpan, -0.97, 0.97 ) * 0.5 + 0.5;
  vec2 eyeUv = vec2( mix( eyeRect.x, eyeRect.z, eyeT.x ), 1.0 - mix( eyeRect.y, eyeRect.w, eyeT.y ) );
  vec4 eyeWhite = texture2D( map, vMapUv );
  vec4 eyeCol = texture2D( map, eyeUv );
  float eyeAa = fwidth( eyeRr ) + 0.03;
  eyeIris = dot( eyeD, eyeG ) > 0.0 ? 1.0 - smoothstep( 1.0 - eyeAa, 1.0 + eyeAa, eyeRr ) : 0.0;
  diffuseColor *= mix( eyeWhite, eyeCol, eyeIris );
}
`;

/** One catchlight an eye, where the master had it painted; it belongs to the light, so it stays as the eye turns. */
const EYE_LIGHT = /* glsl */ `
{
  int eyeK = vEyeK > 0.5 ? 1 : 0;
  float eyeH = length( eyeD - uHi[ eyeK ] ) / ( eyeK == 1 ? uHiSin.y : uHiSin.x );
  float eyeS = 1.0 - smoothstep( 0.62, 1.0, eyeH );
  float eyeSun = 1.0;
  #if NUM_DIR_LIGHTS > 0
    eyeSun = min( 1.0, max( directionalLights[ 0 ].color.r, directionalLights[ 0 ].color.g ) );
  #endif
  totalEmissiveRadiance += vec3( 1.0, 0.97, 0.92 ) * ( eyeS * 1.25 * ( 0.35 + 0.65 * eyeSun ) );
}
`;

const _m = new Matrix4();
const _f = new Vector3();
const _d = new Vector3();
const _q = new Quaternion();
const _qy = new Quaternion();
const Y = new Vector3(0, 1, 0);
const X = new Vector3(1, 0, 0);

/**
 * Her face: two eyes that aim at one shared point, lids, brows and mouth corners.
 *
 * The eyes are the master's own painted surfaces with the iris taken out of the paint and drawn where
 * she looks. Lids, brows and smile move in the vertex shader from per-vertex data in the model; there
 * are no morph targets and no extra draw calls. Nothing here feeds back into the simulation.
 */
export class ExplorerFace {
  private readonly eyes: { centre: Vector3; gaze: Vector3; hi: Vector3; at: Vector3 }[];
  private readonly u;
  private readonly yaw = [0, 0];
  private readonly pitch = [0, 0];
  private headYaw = 0;
  private headPitch = 0;
  private readonly now: Expression = { blink: 0, squint: 0, smile: 0, furrow: 0, raise: 0 };
  private readonly rng = new Rng(0x51ed);
  private nextBlink = 1.6;
  private blinkT = 1;
  private dart = new Vector2();
  private nextDart = 0.8;
  /** Review and captures: fixed values for any channel, plus `yaw` / `pitch` of the gaze (rad). */
  force: Partial<Expression & { yaw: number; pitch: number }> = {};

  constructor(
    data: FaceData,
    private readonly head: Object3D,
    private readonly headInverse: Matrix4,
  ) {
    const E = data.eyes;
    this.eyes = E.map((e) => {
      const centre = yUp(e.centre);
      const gaze = yUp(e.gaze).normalize();
      return { centre, gaze, hi: yUp(e.highlight).normalize(), at: centre.clone().addScaledVector(gaze, e.radius) };
    });
    this.u = {
      uEyeC: { value: this.eyes.map((e) => e.centre) },
      uLidAxis: { value: E.map((e) => yUp(e.lid_axis).normalize()) },
      uLids: { value: new Vector4() },
      uBrows: { value: new Vector2() },
      uSmile: { value: 0 },
      uGaze: { value: this.eyes.map((e) => e.gaze.clone()) },
      uHi: { value: this.eyes.map((e) => e.hi.clone()) },
      uIrisSin: { value: new Vector2(E[0].iris_sin, E[1].iris_sin) },
      uHiSin: { value: new Vector2(E[0].highlight_sin, E[1].highlight_sin) },
      uIrisRect: { value: E.map((e) => new Vector4(...(e.iris_rect as [number, number, number, number]))) },
      uIrisSpan: { value: E[0].iris_span },
    };
  }

  /** Let the head's material move with the face. */
  wearHead(m: MeshStandardMaterial): void {
    const world = m.onBeforeCompile;
    m.onBeforeCompile = (shader, renderer) => {
      world.call(m, shader, renderer);
      const { uEyeC, uLidAxis, uLids, uBrows, uSmile } = this.u;
      Object.assign(shader.uniforms, { uEyeC, uLidAxis, uLids, uBrows, uSmile });
      shader.vertexShader =
        VERT_PARS +
        shader.vertexShader
          .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${VERT_NORMAL}`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_POSITION}`);
    };
  }

  eyeMaterial(src: MeshStandardMaterial): MeshStandardMaterial {
    if (src.map) src.map.anisotropy = 8;
    const m = patchHero(new MeshStandardMaterial({ vertexColors: true, map: src.map, roughness: 0.46, metalness: 0, envMapIntensity: 0.55 }), { tag: 'eye-p3' });
    const world = m.onBeforeCompile;
    m.onBeforeCompile = (shader, renderer) => {
      world.call(m, shader, renderer);
      const { uEyeC, uLids, uGaze, uHi, uIrisSin, uHiSin, uIrisRect, uIrisSpan } = this.u;
      Object.assign(shader.uniforms, { uEyeC, uLids, uGaze, uHi, uIrisSin, uHiSin, uIrisRect, uIrisSpan });
      shader.vertexShader =
        EYE_VERT_PARS +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          // As a lid shuts the eye draws back a little behind it, so nothing of it can show through the closed lid.
          '#include <begin_vertex>\nvEyeK = position.x > 0.0 ? 0.0 : 1.0;\nvEyeP = position - ( position.x > 0.0 ? uEyeC[ 0 ] : uEyeC[ 1 ] );\ntransformed -= vEyeP * ( 0.1 * smoothstep( 0.35, 0.95, uLids.x ) );',
        );
      shader.fragmentShader =
        EYE_FRAG_PARS +
        shader.fragmentShader
          .replace('#include <map_fragment>', EYE_MAP)
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.36, eyeIris );')
          .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>\n${EYE_LIGHT}`);
    };
    m.name = 'explorer-eyep3';
    return m;
  }

  reset(): void {
    this.yaw.fill(0);
    this.pitch.fill(0);
    this.headYaw = this.headPitch = 0;
    this.blinkT = 1;
    this.nextBlink = 1.6;
    this.dart.set(0, 0);
    Object.assign(this.now, { blink: 0, squint: 0, smile: 0, furrow: 0, raise: 0 });
  }

  /** Start a blink now (a hard landing, a bump). */
  flinch(): void {
    if (this.blinkT >= 1) this.blinkT = 0;
  }

  /**
   * Aim and move the face for this frame. Call after the clip has posed the head bone and its world
   * matrix is current; the head's share of the turn is added to the bone, then the eyes make up the rest.
   */
  update(cue: FaceCue, dt: number): void {
    const n = this.now;
    const f = this.force;
    const held = f.yaw !== undefined || f.pitch !== undefined;

    // ---- What the head takes of the turn ------------------------------------------------------
    this.toRest(cue.focus, _f);
    _d.copy(_f).sub(this.eyes[0].at).add(_f).sub(this.eyes[1].at).multiplyScalar(0.5);
    const ahead = _d.z < 0;
    const wantYaw = ahead && !held ? clamp(Math.atan2(_d.x, -_d.z) * cue.headShare, -HEAD_YAW, HEAD_YAW) : 0;
    const wantPitch = ahead && !held ? clamp(Math.atan2(_d.y, Math.hypot(_d.x, _d.z)) * cue.headShare, -HEAD_PITCH, HEAD_PITCH) : 0;
    this.headYaw = damp(this.headYaw, wantYaw, 0.14, dt);
    this.headPitch = damp(this.headPitch, wantPitch, 0.14, dt);
    if (Math.abs(this.headYaw) + Math.abs(this.headPitch) > 1e-4) {
      // The head bone's axes are the model's to within its small rest tilt.
      _q.setFromAxisAngle(X, this.headPitch).premultiply(_qy.setFromAxisAngle(Y, -this.headYaw));
      this.head.quaternion.multiply(_q);
      this.head.updateWorldMatrix(false, true);
      this.toRest(cue.focus, _f);
    }

    // ---- Eyes: each aims at the shared point from where it is ---------------------------------
    this.nextDart -= dt;
    if (this.nextDart <= 0) {
      // Small involuntary shifts, the same for both eyes; a held stare is what looks dead.
      this.nextDart = this.rng.range(0.5, 1.9);
      this.dart.set(this.rng.range(-0.022, 0.022), this.rng.range(-0.012, 0.012));
    }
    let down = 0;
    for (let k = 0; k < 2; k++) {
      const e = this.eyes[k];
      _d.copy(_f).sub(e.at);
      const front = _d.z < -0.02;
      const y = f.yaw ?? (front ? Math.atan2(_d.x, -_d.z) * GAIN + this.dart.x : 0);
      const p = f.pitch ?? (front ? Math.atan2(_d.y, Math.hypot(_d.x, _d.z)) * GAIN + this.dart.y : 0);
      this.yaw[k] = held ? y : damp(this.yaw[k], clamp(y, -YAW_MAX, YAW_MAX), 0.028, dt);
      this.pitch[k] = held ? p : damp(this.pitch[k], clamp(p, -PITCH_DOWN, PITCH_UP), 0.028, dt);
      _q.setFromAxisAngle(X, this.pitch[k]).premultiply(_qy.setFromAxisAngle(Y, -this.yaw[k]));
      this.u.uGaze.value[k].copy(e.gaze).applyQuaternion(_q);
      // The reflection follows the cornea a little, never as far as the iris goes.
      this.u.uHi.value[k].copy(e.hi).applyQuaternion(_qy.identity().slerp(_q, 0.45));
      down += this.pitch[k] * 0.5;
    }

    // ---- Lids, brows, mouth -------------------------------------------------------------------
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) {
      this.nextBlink = this.rng.range(2.1, 5.2);
      this.flinch();
    }
    this.blinkT = Math.min(1, this.blinkT + dt / 0.2);
    // Shut in a third of the time it takes to open.
    const auto = this.blinkT >= 1 ? 0 : this.blinkT < 0.3 ? smoothstep(0, 0.3, this.blinkT) : 1 - smoothstep(0.36, 1, this.blinkT);
    n.blink = f.blink ?? Math.max(auto, cue.blink);
    n.squint = f.squint ?? damp(n.squint, cue.squint, 0.07, dt);
    n.smile = f.smile ?? damp(n.smile, cue.smile, 0.12, dt);
    n.furrow = f.furrow ?? damp(n.furrow, cue.furrow, 0.06, dt);
    n.raise = f.raise ?? damp(n.raise, cue.raise, 0.06, dt);
    // The upper lid rides on the eye: down when she looks down, up a touch when she looks up.
    const ride = clamp(-down * 1.5, -0.12, 0.3);
    const upper = clamp(Math.max(n.blink, 0) + (1 - n.blink) * (ride + n.squint * 0.16 - Math.max(0, n.raise) * 0.1), -0.16, 1);
    const lower = clamp(Math.max(n.blink, n.squint * 0.75 + n.smile * 0.28), 0, 1);
    this.u.uLids.value.set(upper, upper, lower, lower);
    this.u.uBrows.value.set(n.raise - n.blink * 0.12, n.furrow);
    this.u.uSmile.value = n.smile;
  }

  /** A world point in the space the head was modelled in. */
  private toRest(p: Vector3, out: Vector3): Vector3 {
    _m.multiplyMatrices(this.head.matrixWorld, this.headInverse).invert();
    return out.copy(p).applyMatrix4(_m);
  }

  inspect(): Record<string, unknown> {
    return { ...this.now, yaw: [...this.yaw], pitch: [...this.pitch], head: [this.headYaw, this.headPitch], lids: this.u.uLids.value.toArray() };
  }
}
