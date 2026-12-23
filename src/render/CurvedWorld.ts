import { DataTexture, ShaderChunk, Vector3, Vector4, type Material, type Texture, type WebGLProgramParametersWithUniforms } from 'three';
import { TAU } from '../core/MathUtil';
import { PLAN } from '../world/Plan';
import { HERO_ENV_INTENSITY, HeroLight, WorldLight } from './HeroLight';

/**
 * The winding-island projection, shared by every world material.
 *
 * The runner stands at z = 0 and the course is laid out dead straight toward −Z, which is what the
 * simulation and every hit-box use. On the GPU each vertex at distance `d` ahead is displaced by
 *
 *     A·( sin(φ + f·d) − sin φ − f·d·cos φ )
 *
 * sideways (two such waves of different length) and vertically (one). φ advances with the distance
 * run, so the path ahead visibly sweeps through S-curves and over rolling hills that keep changing —
 * and because the wave's value AND slope are subtracted at d = 0, the ground under the runner is
 * always flat and straight: lanes, jumps and collisions read exactly as simulated.
 *
 * The same patch adds the canyon's height fog (colour blends to the mist below the causeway), an
 * optional constant haze for far scenery, and a per-vertex `glow` (self-lit fraction of the colour).
 */
export const CURVE = { ax: 15, fx: TAU / 460, bx: 6, gx: TAU / 173, ay: 2.3, fy: TAU / 290, reach: 280 };

export const WorldUniforms = {
  /** (sin φa, cos φa, sin φb, cos φb) for the two lateral waves. */
  uCwA: { value: new Vector4(0, 1, 0, 1) },
  /** (sin φh, cos φh, unused, strength). */
  uCwH: { value: new Vector4(0, 1, 0, 1) },
  /** Mist colour (display space) and (top y, bottom y, strength). */
  uMist: { value: new Vector3(1, 0.7, 0.6) },
  uMistRange: { value: new Vector3(-2, -34, 0.94) },
  uHazeColor: { value: new Vector3(0.8, 0.95, 0.9) },
  uTime: { value: 0 },
  /**
   * The runner's pose in the world (cos θ, sin θ, x, z): turns the moving picture back into fixed
   * world space, so surface detail, masonry courses and water stay nailed to the stone on a bend.
   */
  uFrame: { value: new Vector4(1, 0, 0, 0) },
  /** Track distance of the relic's pulse front in the brass pipes (far negative = dark). */
  uPulse: { value: new Vector4(-1e6, 0, 0, 0) },
  /** Direction to the sun (world) and its colour, for foliage translucency. */
  uSunDir: { value: new Vector3(0, 1, 0) },
  uSunCol: { value: new Vector3(1, 0.9, 0.7) },
  /**
   * World colour grade, display space, applied before the mist and haze (Phase 4): (saturation, contrast,
   * shadow warmth, strength). The explorer's materials opt out (`grade: false`), so her approved look is
   * only touched by the light itself.
   */
  uGrade: { value: new Vector4(1, 1, 0, 0) },
  /** Colour the grade lifts the shadows toward (display space). */
  uGradeTint: { value: new Vector3(0.09, 0.05, 0.0) },
  /**
   * Tone curve of world materials: 0 = the renderer's (ACES, as the explorer), 1 = Khronos PBR Neutral, which
   * keeps a sunlit base colour close to its authored sRGB value instead of bleaching warm stone toward grey.
   */
  uTone: { value: 1 },
  /** Phase 7: sun and sky as the world's own surfaces take them (the explorer is lit as she always was). */
  uKeyLight: { value: new Vector3(1.24, 1.13, 1.0) },
  uFillLight: { value: new Vector3(0.84, 0.76, 0.72) },
  /**
   * Phase 4 refinement: a stretch of clearer air, world (x, z, half-width x, half-length z), and the share of the
   * fog density that remains inside it. The glasshouse stands in it, so from the crossing its dome and gilt ribs
   * read against the hills instead of dissolving into the gorge's haze.
   */
  uClear: { value: new Vector4(0, 0, 1, 1) },
  uClearK: { value: 1 },
  /** What the far end of the fog turns toward (a multiplier on the fog colour): cooler air on the distant hills. */
  uFarTint: { value: new Vector3(1, 1, 1) },
};

const flat = (r: number, g: number, b: number): Texture => {
  const t = new DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
};
/** Phase 7: surface sets projected along the world axes, for what was built in code and has no UVs. Filled in by `graphics/Gardens`. */
const tri = (size: number, normal: number) => ({ c: { value: flat(255, 255, 255) }, n: { value: flat(128, 128, 255) }, k: { value: new Vector3(1, 1, 1) }, on: { value: 0 }, size, normal });
export const TRI = { rock: tri(10, 1.25), leafmass: tri(2.6, 1.0), ashlar: tri(3.2, 0.9), honed: tri(2.4, 0.7), meadow: tri(3.4, 0.9) };
export type TriName = keyof typeof TRI;
/** Phase 7: the plant atlas (colour, coverage, and slope with translucency in blue), and the water's two images. */
export const Leaves = { c: { value: flat(90, 140, 60) }, a: { value: flat(255, 255, 255) }, n: { value: flat(128, 128, 128) }, water: { value: flat(128, 128, 0) }, foam: { value: flat(0, 0, 0) } };
/**
 * Phase 7: the shade of leaves overhead, let into the sunlight itself. One picture of a canopy's shadow lies over the
 * world along the sun's own direction, so it falls on floor, wall, planting and runner as one light. `box` = stretches of
 * the world it falls in: (x, z, half width, half length), `amt` how much of the sun it may take there.
 */
export const Shade = {
  map: { value: flat(255, 255, 255) },
  box: { value: [new Vector4(0, 0, 1, 1), new Vector4(0, 0, 1, 1), new Vector4(0, 0, 1, 1), new Vector4(0, 0, 1, 1)] },
  amt: { value: new Vector4(0, 0, 0, 0) },
};

/**
 * Phase 7: openings in the hall's paving, where the water runs *in* the floor. One row of the picture is one place along
 * the route: up to two gaps across the walk there, (left, right) edges in world x. `at` = (metre of the first texel,
 * metres it spans, the axis' slip, on or off): with the spillway away (Endless) the floor is whole.
 */
export const FloorCut = { map: { value: flat(0, 0, 0) as Texture }, at: { value: new Vector4(0, 1, 0, 0) } };

/** Per-material haze tint for materials that never set one. */
const NO_TINT = { value: new Vector3(1, 1, 1) };

/**
 * How strongly the path winds, by distance. The authored route (garden, viaduct, terrace,
 * glasshouse) is laid out for real — its bends are true geometry from `Path` — so this shader sway
 * stays at zero until the causeway beyond it, where the winding island fades in.
 */
export function curveStrengthAt(d: number): number {
  const t = Math.min(1, Math.max(0, (d - PLAN.wild) / 220));
  return t * t * (3 - 2 * t) * 0.6;
}

/** Advance the wave phases to track distance `d` (call once per frame). */
export function setCurvePhase(d: number): void {
  const a = (d * CURVE.fx) % TAU;
  const b = (d * CURVE.gx + 1.7) % TAU;
  const h = (d * CURVE.fy + 0.6) % TAU;
  WorldUniforms.uCwA.value.set(Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b));
  const H = WorldUniforms.uCwH.value;
  H.x = Math.sin(h);
  H.y = Math.cos(h);
  H.w = curveStrengthAt(d);
}

/** CPU mirror of the shader's displacement (camera-facing sprites, tests). */
export function curveOffset(dist: number, out: { x: number; y: number }): void {
  const d = Math.min(CURVE.reach, Math.max(-60, dist));
  const A = WorldUniforms.uCwA.value;
  const H = WorldUniforms.uCwH.value;
  const a = d * CURVE.fx;
  const b = d * CURVE.gx;
  const h = d * CURVE.fy;
  out.x = (CURVE.ax * (A.x * Math.cos(a) + A.y * Math.sin(a) - A.x - a * A.y) + CURVE.bx * (A.z * Math.cos(b) + A.w * Math.sin(b) - A.z - b * A.w)) * H.w;
  out.y = CURVE.ay * (H.x * Math.cos(h) + H.y * Math.sin(h) - H.x - h * H.y) * H.w;
}

export const CURVE_GLSL = /* glsl */ `
uniform vec4 uCwA;
uniform vec4 uCwH;
vec3 cwBend( vec3 p ) {
  float d = clamp( -p.z, -60.0, ${CURVE.reach.toFixed(1)} );
  float a = d * ${CURVE.fx.toFixed(6)};
  float b = d * ${CURVE.gx.toFixed(6)};
  float h = d * ${CURVE.fy.toFixed(6)};
  float sx = ${CURVE.ax.toFixed(2)} * ( uCwA.x * cos( a ) + uCwA.y * sin( a ) - uCwA.x - a * uCwA.y )
           + ${CURVE.bx.toFixed(2)} * ( uCwA.z * cos( b ) + uCwA.w * sin( b ) - uCwA.z - b * uCwA.w );
  float sy = ${CURVE.ay.toFixed(2)} * ( uCwH.x * cos( h ) + uCwH.y * sin( h ) - uCwH.x - h * uCwH.y );
  p.x += sx * uCwH.w;
  p.y += sy * uCwH.w;
  return p;
}
`;

const VERT_PARS = /* glsl */ `
attribute float glow;
varying float vGlow;
varying float vCwY;
varying vec3 vCwT;
varying vec3 vCwN;
varying vec2 vCwUv;
varying float vCwShade;
uniform vec4 uFrame;
uniform vec4 uShadeBox[ 4 ];
uniform vec4 uShadeAmt;
uniform float uTime;
${CURVE_GLSL}
`;

const vertProject = (bend: boolean): string => /* glsl */ `
vec4 cwPos = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  cwPos = instanceMatrix * cwPos;
#endif
cwPos = modelMatrix * cwPos;
vCwY = cwPos.y;
vCwT = vec3( uFrame.x * cwPos.x - uFrame.y * cwPos.z + uFrame.z, cwPos.y, uFrame.y * cwPos.x + uFrame.x * cwPos.z + uFrame.w );
vCwUv = uv;
vCwShade = 0.0;
for ( int i = 0; i < 4; i ++ ) {
  vec2 cwE = abs( vCwT.xz - uShadeBox[ i ].xy ) - uShadeBox[ i ].zw;
  vCwShade = max( vCwShade, uShadeAmt[ i ] * ( 1.0 - smoothstep( -5.0, 0.0, max( cwE.x, cwE.y ) ) ) );
}
#ifdef CW_NORMAL
  vec4 cwN = vec4( objectNormal, 0.0 );
  #ifdef USE_INSTANCING
    cwN = instanceMatrix * cwN;
  #endif
  cwN.xyz = normalize( ( modelMatrix * cwN ).xyz );
  vCwN = vec3( uFrame.x * cwN.x - uFrame.y * cwN.z, cwN.y, uFrame.y * cwN.x + uFrame.x * cwN.z );
#else
  vCwN = vec3( 0.0, 1.0, 0.0 );
#endif
vGlow = glow;
${bend ? 'cwPos.xyz = cwBend( cwPos.xyz );' : ''}
vec4 mvPosition = viewMatrix * cwPos;
gl_Position = projectionMatrix * mvPosition;
`;

const FRAG_PARS = /* glsl */ `
varying float vGlow;
varying float vCwY;
varying vec3 vCwT;
varying vec3 vCwN;
varying vec2 vCwUv;
varying float vCwShade;
uniform sampler2D uShadeMap;
uniform float uDetail;
uniform vec4 uPulse;
uniform vec4 uFlow;
uniform float uDetailScale;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform float uCourse;
float cwHash( vec3 p ) {
  p = fract( p * 0.3183099 + 0.1 );
  p *= 17.0;
  return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float cwNoise( vec3 x ) {
  vec3 i = floor( x );
  vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( cwHash( i ), cwHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( cwHash( i + vec3( 0, 1, 0 ) ), cwHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
              mix( mix( cwHash( i + vec3( 0, 0, 1 ) ), cwHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( cwHash( i + vec3( 0, 1, 1 ) ), cwHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
uniform vec3 uMist;
uniform vec3 uMistRange;
uniform vec3 uHazeColor;
uniform vec3 uHazeTint;
uniform float uHaze;
uniform vec4 uClear;
uniform float uClearK;
uniform vec3 uFarTint;
uniform float uTime;
uniform vec4 uGrade;
uniform vec3 uGradeTint;
uniform float uTone;
uniform vec3 uKeyLight;
uniform vec3 uFillLight;
// Sunlight let through by the leaves overhead: two copies of one canopy, drifting past each other as the wind moves them.
float cwDapple() {
  if ( vCwShade < 0.004 ) return 1.0;
  vec2 q = vCwT.xz - vCwT.y * uSunDir.xz / uSunDir.y;
  vec2 w = vec2( sin( uTime * 0.41 ), cos( uTime * 0.33 ) ) * 0.10 + vec2( sin( uTime * 1.13 + q.y * 0.2 ), 0.0 ) * 0.03;
  float a = texture2D( uShadeMap, ( q + w ) / 14.0 ).r;
  float b = texture2D( uShadeMap, ( vec2( q.y, -q.x ) - w * 1.7 ) / 23.0 + 0.37 ).r;
  return 1.0 - vCwShade * ( 1.0 - min( 1.0, a * ( 0.35 + 0.8 * b ) + 0.25 * b * b ) );
}
`;

const FRAG_ATMOS = /* glsl */ `
#ifndef CW_NOGRADE
{
  vec3 cwG = clamp( gl_FragColor.rgb, 0.0, 1.0 );
  float cwL = dot( cwG, vec3( 0.2126, 0.7152, 0.0722 ) );
  vec3 cwS = mix( vec3( cwL ), cwG, uGrade.x );
  // A soft S-curve about the middle tones, never clipping: shadows deepen a little, highlights stay open.
  vec3 cwC = cwS + ( cwS - cwS * cwS ) * ( cwS - 0.5 ) * 2.0 * ( uGrade.y - 1.0 );
  cwC += uGradeTint * ( 1.0 - smoothstep( 0.0, 0.75, cwL ) ) * uGrade.z;
  gl_FragColor.rgb = mix( gl_FragColor.rgb, clamp( cwC, 0.0, 1.0 ), uGrade.w );
}
#endif
gl_FragColor.rgb = mix( gl_FragColor.rgb, uMist, ( 1.0 - smoothstep( uMistRange.y, uMistRange.x, vCwY ) ) * uMistRange.z );
gl_FragColor.rgb = mix( gl_FragColor.rgb, uHazeColor * uHazeTint, uHaze );
#ifdef USE_FOG
{
  // three's fog, with two local changes (Phase 4 refinement): the glasshouse's clearer air, and far air that
  // turns cooler, so warm stone near and middle distance stands off blue-grey hills.
  vec2 cwCq = ( vCwT.xz - uClear.xy ) / uClear.zw;
  float cwFd = vFogDepth * mix( uClearK, 1.0, smoothstep( 0.7, 1.0, length( cwCq ) ) );
  #ifdef FOG_EXP2
    float cwFog = 1.0 - exp( - fogDensity * fogDensity * cwFd * cwFd );
  #else
    float cwFog = smoothstep( fogNear, fogFar, cwFd );
  #endif
  vec3 cwFc = fogColor * mix( vec3( 1.0 ), uFarTint, smoothstep( 0.5, 0.95, cwFog ) );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, cwFc, cwFog );
}
#endif
`;

export interface PatchOptions {
  /** Track-space albedo variation (0 = none): breaks up flat vertex colour at two scales, never tiles. */
  detail?: number;
  /** Size of the coarse detail blotches (m). */
  detailScale?: number;
  /** Foliage: light glowing through leaves on the side away from the sun. */
  foliage?: boolean;
  /** Glass: alpha rises toward grazing angles (fresnel), so panes read as glass, not as a tint. */
  glass?: boolean;
  /** Ashlar masonry: mortar joints in courses of this height (m) on vertical faces, a tone per block. */
  courses?: number;
  /** Constant blend toward the horizon colour (far scenery that sits beyond the fog range). */
  haze?: number;
  /** Multiplier on the horizon colour for this material's `haze` (Phase 4 refinement: cooler far ranges). */
  hazeTint?: [number, number, number];
  /** Lit materials add `colour × glow` as emission; unlit ones are already self-lit. */
  lit?: boolean;
  /** Sky-anchored scenery (the Conservatory, clouds) does not sway with the path. */
  still?: boolean;
  /** Falling water: bright streaks slide down the surface (world height + time, no texture). */
  water?: boolean;
  /**
   * Running water on a lit surface: two layers of ripples slide along UV.v (m) at this speed (m/s)
   * over a slower, darker bed pattern, with thin bright foam lines. 0 = a still, breathing pool.
   */
  flow?: number;
  /** Ripple height for `flow`. */
  ripple?: number;
  /**
   * With `flow` (Phase 4 refinement): ripples laid out in world metres (this many pattern units per metre) instead
   * of along the mesh's UVs. Wide pools whose UV.u runs 0–1 across tens of metres otherwise stretch the pattern
   * into long horizontal bands.
   */
  iso?: number;
  /** With `flow`: a bright web of light on the surface, drifting with the water (0 = none). Makes shallow water over a tiled bed read as water. */
  caustic?: number;
  /** Free-falling sheet (unlit, alpha): strands slide down UV.v (m) and tear apart as they fall. */
  fall?: boolean;
  /** Self-lit inlay that carries the relic's pulse: brightens as the pulse front passes its place on the route. */
  pulse?: boolean;
  /** Extra tag for the program cache when a caller adds its own chunk. */
  tag?: string;
  /** Take the world colour grade (default true). The explorer opts out. */
  grade?: boolean;
  /** Phase 7: a surface set projected along the world axes over the vertex colour, for geometry without UVs. */
  tri?: TriName;
  /** Phase 7: what lies on its level parts instead (turf on a cliff's ledges, meadow on open ground). */
  triTop?: TriName;
  /** Phase 7: paving that lies open where the water runs in it (`FloorCut`). */
  cut?: boolean;
  /** How far the projected set's own hues replace the plain colour (0 = only its light and dark, 1 = all of it). */
  triHue?: number;
  /** Phase 7: sunlight let through a thin surface from behind (leaf cards, cloth), shadowed like the rest. 0 = none. */
  thru?: number;
  /** Phase 7: leaves cut from the plant atlas: coverage, relief and sunlight let through. The number scales the last. */
  leaf?: number;
}

type EnvMat = Material & { isMeshStandardMaterial?: boolean; envMap: unknown; envMapIntensity: number; envMapRotation: unknown };
/** World materials made before the sky was built; bound when it is (`bindWorldLight`). */
const waiting: EnvMat[] = [];
function bindWorld(m: EnvMat): void {
  if (m.envMap) return;
  m.envMap = WorldLight.env;
  m.envMapRotation = WorldLight.rotation;
  m.envMapIntensity *= WorldLight.k;
}
/** Called once the world's sky fill exists: binds it to every patched world material made so far. */
export function bindWorldLight(): void {
  for (const m of waiting.splice(0)) bindWorld(m);
}

/**
 * three's own light loop with the leaves' shade multiplied into the sun (and only the sun), and, for leaves, the sunlight
 * that comes through from the far side: in the leaf's own colour, warmed, and shadowed like any other sunlight.
 */
function sunThroughLeaves(o: PatchOptions): string {
  const chunk = ShaderChunk.lights_fragment_begin;
  const at = chunk.indexOf('#if ( NUM_DIR_LIGHTS > 0 )');
  const head = chunk.slice(0, at);
  let tail = chunk.slice(at);
  const call = 'RE_Direct( directLight,';
  // The explorer walks through the same light, taken a little softer, so her colours stay the ones she was approved in.
  const dapple = o.grade === false ? 'mix( 1.0, cwDapple(), 0.7 )' : 'cwDapple()';
  const K = o.leaf ?? o.thru;
  const through = K
    ? `{
        float cwBk = saturate( dot( -geometryNormal, directLight.direction ) );
        float cwFw = pow( saturate( dot( -geometryViewDir, directLight.direction ) ), 3.0 );
        reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3( 1.12, 1.18, 0.55 ) * ( cwThin * ${K.toFixed(2)} * ( 0.36 * cwBk + 0.05 ) * ( 1.0 + 1.6 * cwFw ) );
      }`
    : '';
  tail = tail.replace(call, `#if UNROLLED_LOOP_INDEX == 0
          directLight.color *= ${dapple};
          ${through}
        #endif
        ${call}`);
  return head + tail;
}

/** Patch a built-in material (Lambert / Toon / Basic) with the curve, height fog, haze and glow. */
export function patch<M extends Material>(mat: M, o: PatchOptions = {}): M {
  const em = mat as unknown as EnvMat;
  if (em.isMeshStandardMaterial && o.grade !== false) {
    if (WorldLight.env) bindWorld(em);
    else waiting.push(em);
  }
  const lit = o.lit !== false;
  const haze = { value: o.haze ?? 0 };
  const hazeTint = o.hazeTint ? { value: new Vector3(...o.hazeTint) } : NO_TINT;
  const detail = { value: o.detail ?? 0 };
  const detailScale = { value: 1 / (o.detailScale ?? 2.5) };
  mat.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    const u = shader.uniforms;
    u.uCwA = WorldUniforms.uCwA;
    u.uCwH = WorldUniforms.uCwH;
    u.uMist = WorldUniforms.uMist;
    u.uMistRange = WorldUniforms.uMistRange;
    u.uHazeColor = WorldUniforms.uHazeColor;
    u.uHaze = haze;
    u.uHazeTint = hazeTint;
    u.uClear = WorldUniforms.uClear;
    u.uClearK = WorldUniforms.uClearK;
    u.uFarTint = WorldUniforms.uFarTint;
    u.uTime = WorldUniforms.uTime;
    u.uFrame = WorldUniforms.uFrame;
    u.uPulse = WorldUniforms.uPulse;
    u.uFlow = { value: new Vector4(o.flow ?? 0, o.ripple ?? 0.5, 0, 0) };
    u.uDetail = detail;
    u.uDetailScale = detailScale;
    u.uSunDir = WorldUniforms.uSunDir;
    u.uSunCol = WorldUniforms.uSunCol;
    u.uGrade = WorldUniforms.uGrade;
    u.uGradeTint = WorldUniforms.uGradeTint;
    u.uTone = WorldUniforms.uTone;
    u.uKeyLight = WorldUniforms.uKeyLight;
    u.uFillLight = WorldUniforms.uFillLight;
    u.uShadeMap = Shade.map;
    u.uShadeBox = Shade.box;
    u.uShadeAmt = Shade.amt;
    const T = o.tri ? TRI[o.tri] : null;
    if (T) {
      u.uTriC = T.c;
      u.uTriN = T.n;
      u.uTriK = T.k;
      u.uTriOn = T.on;
      if (o.triTop) {
        u.uTopC = TRI[o.triTop].c;
        u.uTopN = TRI[o.triTop].n;
        u.uTopK = TRI[o.triTop].k;
      }
    }
    if (o.leaf) {
      u.uLeafC = Leaves.c;
      u.uLeafA = Leaves.a;
      u.uLeafN = Leaves.n;
    }
    const defs = ((o.foliage || o.courses || o.tri) && lit ? '#define CW_NORMAL\n' : '') + (o.grade === false ? '#define CW_NOGRADE\n' : '');
    if (o.flow !== undefined || o.fall) u.uFlow.value.z = 1;
    u.uCourse = { value: o.courses ?? 0.6 };
    shader.vertexShader = defs + VERT_PARS + shader.vertexShader.replace('#include <project_vertex>', vertProject(!o.still));
    let f = (o.grade === false ? '#define CW_NOGRADE\n' : '') + FRAG_PARS + shader.fragmentShader.replace('#include <fog_fragment>', FRAG_ATMOS);
    if (lit) f = f.replace('#include <color_fragment>', '#include <color_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vGlow;');
    if (lit) f = f.replace('#include <lights_fragment_begin>', sunThroughLeaves(o));
    if (o.cut) {
      u.uCut = FloorCut.map;
      u.uCutAt = FloorCut.at;
      f = f.replace('#include <common>', '#include <common>\nuniform sampler2D uCut; uniform vec4 uCutAt;');
      f = f.replace('#include <map_fragment>', `if ( uCutAt.w > 0.5 ) {
          float cwAt = ( uCutAt.z - vCwT.z - uCutAt.x ) / uCutAt.y;
          if ( cwAt > 0.0 && cwAt < 1.0 ) {
            vec4 cwE = texture2D( uCut, vec2( cwAt, 0.5 ) );
            if ( ( vCwT.x > cwE.x && vCwT.x < cwE.y ) || ( vCwT.x > cwE.z && vCwT.x < cwE.w ) ) discard;
          }
        }
        #include <map_fragment>`);
    }
    if (o.thru) f = f.replace('#include <common>', '#include <common>\nfloat cwThin = 0.7;');
    if (o.leaf) {
      f = f.replace('#include <common>', '#include <common>\nuniform sampler2D uLeafC; uniform sampler2D uLeafA; uniform sampler2D uLeafN;\nfloat cwThin = 0.5;');
      f = f.replace('#include <map_fragment>', `{
          diffuseColor.rgb *= texture2D( uLeafC, vCwUv ).rgb;
          float cwA = texture2D( uLeafA, vCwUv ).r;
          // Far leaves average to a haze of part-covered pixels: sharpen by the size of a pixel, so a crown keeps its body.
          diffuseColor.a = clamp( ( cwA - 0.42 ) / max( fwidth( cwA ), 0.0001 ) + 0.5, 0.0, 1.0 );
          if ( diffuseColor.a < 0.02 ) discard;
        }`);
      f = f.replace('#include <normal_fragment_maps>', `{
          vec3 cwL = texture2D( uLeafN, vCwUv ).xyz;
          cwThin = cwL.z;
          vec2 cwG = ( cwL.xy * 2.0 - 1.0 ) * 0.9;
          vec3 cwQ0 = dFdx( -vViewPosition ), cwQ1 = dFdy( -vViewPosition );
          vec2 cwS0 = dFdx( vCwUv ), cwS1 = dFdy( vCwUv );
          vec3 cwP1 = cross( cwQ1, normal ), cwP0 = cross( normal, cwQ0 );
          vec3 cwTn = cwP1 * cwS0.x + cwP0 * cwS1.x, cwBn = cwP1 * cwS0.y + cwP0 * cwS1.y;
          float cwDt = max( dot( cwTn, cwTn ), dot( cwBn, cwBn ) );
          float cwSc = cwDt == 0.0 ? 0.0 : inversesqrt( cwDt );
          normal = normalize( cwTn * ( cwG.x * cwSc ) + cwBn * ( cwG.y * cwSc ) + normal );
        }`);
    }
    if (o.tri && lit) {
      const K = (1 / TRI[o.tri].size).toFixed(5);
      const top = o.triTop ? TRI[o.triTop] : null;
      const KT = (1 / (top ?? TRI[o.tri]).size).toFixed(5);
      f = f.replace('#include <common>', `#include <common>
        uniform sampler2D uTriC; uniform sampler2D uTriN; uniform vec3 uTriK; uniform float uTriOn; uniform vec4 uFrame; vec3 cwTd = vec3( 0.0 );${top ? ' uniform sampler2D uTopC; uniform sampler2D uTopN; uniform vec3 uTopK;' : ''}`);
      f = f.replace('#include <color_fragment>', `#include <color_fragment>
        if ( uTriOn > 0.5 ) {
          vec3 cwn = normalize( vCwN );
          vec3 w = pow( abs( cwn ), vec3( ${top ? '7.0' : '5.0'} ) );
          w /= w.x + w.y + w.z;
          vec2 ux = vec2( vCwT.z, vCwT.y ) * ${K}, uy = vCwT.xz * ${KT} + 0.31, uz = vec2( vCwT.x, vCwT.y ) * ${K} + 0.17;
          vec3 c = vec3( 0.0 ); vec3 g = vec3( 0.0 );
          if ( w.x > 0.02 ) { c += w.x * texture2D( uTriC, ux ).rgb; vec2 t = texture2D( uTriN, ux ).xy * 2.0 - 1.0; g += w.x * vec3( 0.0, t.y, t.x ); }
          if ( w.y > 0.02 ) { c += w.y * texture2D( ${top ? 'uTopC' : 'uTriC'}, uy ).rgb${top ? ' * uTopK / uTriK' : ''}; vec2 t = texture2D( ${top ? 'uTopN' : 'uTriN'}, uy ).xy * 2.0 - 1.0; g += w.y * vec3( t.x, 0.0, t.y ); }
          if ( w.z > 0.02 ) { c += w.z * texture2D( uTriC, uz ).rgb; vec2 t = texture2D( uTriN, uz ).xy * 2.0 - 1.0; g += w.z * vec3( t.x, t.y, 0.0 ); }
          c *= uTriK;
          float l = dot( c, vec3( 0.3, 0.6, 0.1 ) );
          diffuseColor.rgb *= mix( vec3( l ), c, ${(o.triHue ?? 0.6).toFixed(2)} );
          // (Back from the fixed world into the turning picture.)
          cwTd = vec3( uFrame.x * g.x + uFrame.y * g.z, g.y, -uFrame.y * g.x + uFrame.x * g.z );
        }`);
      f = f.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize( normal + ( viewMatrix * vec4( cwTd, 0.0 ) ).xyz * ${TRI[o.tri].normal.toFixed(2)} );`);
    }
    if (o.grade !== false && lit)
      f = f.replace('#include <aomap_fragment>', '#include <aomap_fragment>\n        reflectedLight.directDiffuse *= uKeyLight;\n        reflectedLight.indirectDiffuse *= uFillLight;');
    if (o.grade !== false)
      f = f.replace(
        '#include <tonemapping_fragment>',
        `#if defined( TONE_MAPPING )
          if ( uTone > 0.5 ) gl_FragColor.rgb = NeutralToneMapping( gl_FragColor.rgb );
          else gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
        #endif`,
      );
    if (o.detail)
      f = f.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float cwA = cwNoise( vCwT * uDetailScale );
          float cwB = cwNoise( vCwT * uDetailScale * 4.7 + 13.1 );
          diffuseColor.rgb *= 1.0 + uDetail * ( ( cwA - 0.5 ) * 1.3 + ( cwB - 0.5 ) * 0.7 );
        }`,
      );
    if (o.foliage && lit)
      f = f.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float cwBack = max( 0.0, -dot( normalize( vCwN ), uSunDir ) );
          float cwUp = max( 0.0, dot( normalize( vCwN ), uSunDir ) );
          totalEmissiveRadiance += diffuseColor.rgb * uSunCol * ( cwBack * 0.22 + 0.06 );
        }`,
      );
    if (o.courses && lit)
      f = f.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 cwn = normalize( vCwN );
          vec3 an = abs( cwn );
          float ch = uCourse;
          float yy = vCwT.y / ch;
          float row = floor( yy );
          // Distance along the wall, whichever way it faces: walls meet the route at every angle now.
          float h = ( cwn.x * vCwT.z - cwn.z * vCwT.x ) / max( 0.2, length( cwn.xz ) );
          float bl = ch * ( 1.7 + cwHash( vec3( row, 3.1, 0.0 ) ) * 0.8 );
          float hu = h / bl + row * 0.5;
          float v = fract( yy );
          float u = fract( hu );
          float fy = fwidth( yy );
          float fu = fwidth( hu );
          float jy = 0.05;
          float ju = 0.05 * ch / bl;
          float jh = 1.0 - smoothstep( jy, jy + fy, min( v, 1.0 - v ) );
          float jv = 1.0 - smoothstep( ju, ju + fu, min( u, 1.0 - u ) );
          float m = max( jh, jv ) * ( 1.0 - smoothstep( 0.08, 0.3, max( fy, fu ) ) ) * smoothstep( 0.85, 0.55, an.y );
          float tone = cwHash( vec3( floor( hu ), row, 7.7 ) );
          diffuseColor.rgb *= mix( 1.0, 0.9 + tone * 0.16, smoothstep( 0.9, 0.6, an.y ) ) * ( 1.0 - m * 0.45 );
        }`,
      );
    if (o.glass)
      f = f.replace(
        '#include <fog_fragment>',
        `{
          float cwF = 1.0 - abs( dot( normalize( vViewPosition ), normal ) );
          // Far off, a glazed roof is mostly reflected sky (Phase 4 refinement): it keeps a silhouette.
          float cwO = mix( opacity, 0.66, smoothstep( 60.0, 300.0, -vViewPosition.z ) );
          gl_FragColor.a = clamp( mix( cwO, 0.92, pow( cwF, 3.0 ) ), 0.0, 1.0 );
        }
        #include <fog_fragment>`,
      );
    if (o.flow !== undefined && lit) {
      // Bed pattern and foam in the albedo; the ripples tilt the shading normal (the surfaces are level).
      f = f.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 cwUvw = ${o.iso ? `vCwT.xz * vec2( ${(o.iso * 0.5).toFixed(3)}, ${o.iso.toFixed(3)} )` : 'vCwUv'};
        vec3 cwW = vec3( cwUvw.x * 1.1, cwUvw.y * 0.55 - uTime * uFlow.x * 0.55, uTime * 0.21 );
        float cwBed = cwNoise( vec3( cwUvw.x * 0.45, cwUvw.y * 0.3 - uTime * uFlow.x * 0.12, 3.7 ) );
        // Phase 4 refinement: ripples and foam lines calm with distance, so far water does not shimmer into bands.
        float cwNear = 1.0 - 0.8 * smoothstep( 22.0, 140.0, -vViewPosition.z );
        float cwR0 = cwNoise( cwW * 1.9 ) + 0.5 * cwNoise( cwW * 4.3 + 7.1 );
        float cwRx = cwNoise( ( cwW + vec3( 0.09, 0.0, 0.0 ) ) * 1.9 ) + 0.5 * cwNoise( ( cwW + vec3( 0.09, 0.0, 0.0 ) ) * 4.3 + 7.1 );
        float cwRy = cwNoise( ( cwW + vec3( 0.0, 0.09, 0.0 ) ) * 1.9 ) + 0.5 * cwNoise( ( cwW + vec3( 0.0, 0.09, 0.0 ) ) * 4.3 + 7.1 );
        diffuseColor.rgb *= 0.74 + cwBed * 0.52;
        float cwFoam = smoothstep( 0.05, 0.0, abs( cwR0 - 0.86 ) ) * ( 0.25 + 0.75 * step( 0.01, uFlow.x ) ) * cwNear;
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.93, 1.0, 0.97 ), cwFoam * 0.5 );`,
      );
      f = f.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        normal = normalize( normal + ( viewMatrix * vec4( cwRx - cwR0, 0.0, cwRy - cwR0, 0.0 ) ).xyz * ( uFlow.y * 6.0 * cwNear ) );`,
      );
      if (o.caustic)
        f = f.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
        {
          vec3 cwQ = vec3( vCwUv.x * 1.35, vCwUv.y * 1.35 - uTime * uFlow.x * 0.5, uTime * 0.27 );
          float cwC0 = cwNoise( cwQ ) * 0.65 + cwNoise( cwQ * 2.3 + 4.1 ) * 0.35;
          float cwC1 = cwNoise( cwQ * 1.7 + vec3( 9.2, 3.1, uTime * 0.19 ) );
          float cwWeb = pow( 1.0 - abs( cwC0 * 2.0 - 1.0 ), 7.0 ) + 0.6 * pow( 1.0 - abs( cwC1 * 2.0 - 1.0 ), 9.0 );
          totalEmissiveRadiance += vec3( 0.7, 1.0, 0.93 ) * cwWeb * ${o.caustic.toFixed(3)};
          diffuseColor.a = min( 1.0, diffuseColor.a + cwWeb * 0.3 );
        }`,
        );
    }
    if (o.fall)
      f = f.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float cwV = vCwUv.y;
          if ( vCwUv.x > 19.5 ) {
            // Mist where a fall lands: a soft, slowly boiling puff.
            vec2 cwQ = vec2( vCwUv.x - 20.0, cwV ) * 2.0 - 1.0;
            float cwN = cwNoise( vec3( cwQ * 1.6 + vCwT.xz * 0.13, uTime * 0.35 ) ) * 0.65 + cwNoise( vec3( cwQ * 3.7 - uTime * 0.2, uTime * 0.5 + 7.0 ) ) * 0.35;
            diffuseColor.rgb = vec3( 0.93, 0.985, 1.0 );
            diffuseColor.a *= smoothstep( 1.0, 0.1, length( cwQ ) ) * smoothstep( 0.15, 0.85, cwN + 0.22 ) * 0.62;
          } else {
          float cwU = ( vCwT.x + vCwT.z ) * 0.7;
          float cwS = cwNoise( vec3( cwU * 2.6, cwV * 0.3 - uTime * 2.4, 1.3 ) ) * 0.62 + cwNoise( vec3( cwU * 7.5 + 4.0, cwV * 0.75 - uTime * 3.9, 5.1 ) ) * 0.38;
          // The sheet is whole at the lip and tears into strands, then mist, as it falls.
          float cwTear = smoothstep( 2.0, 38.0, cwV );
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 1.0 ), smoothstep( 0.42, 0.78, cwS ) * 0.75 );
          diffuseColor.a *= smoothstep( 0.2 + cwTear * 0.32, 0.5 + cwTear * 0.22, cwS + 0.3 ) * ( 1.0 - 0.55 * smoothstep( 20.0, 90.0, cwV ) );
          if ( vCwUv.x > 9.5 ) {
            // Phase 7 sheets: glassy teal at the lip, white water in long threads, a frayed edge.
            float cwE = 1.0 - abs( ( vCwUv.x - 10.0 ) * 2.0 - 1.0 );
            float cwX = vCwUv.x * 7.0 + vCwT.x * 0.3;
            float cwT1 = cwNoise( vec3( cwX * 1.1, cwV * 0.16 - uTime * 1.5, 2.0 ) );
            float cwT2 = cwNoise( vec3( cwX * 3.6, cwV * 0.36 - uTime * 2.9, 9.0 ) );
            float cwF = clamp( cwT1 * 0.75 + cwT2 * 0.6 - 0.28 + 0.35 * smoothstep( 1.2, 0.0, cwV ), 0.0, 1.0 );
            diffuseColor.rgb = mix( vec3( 0.30, 0.66, 0.70 ), vec3( 0.95, 0.995, 1.0 ), smoothstep( 0.1, 0.62, cwF + 0.25 * smoothstep( 4.0, 30.0, cwV ) ) ) * vColor.rgb;
            diffuseColor.a = smoothstep( 0.0, 0.34, cwE + ( cwT2 - 0.55 ) * 0.42 ) * ( 0.72 + 0.28 * cwF ) * ( 1.0 - 0.4 * smoothstep( 0.55, 0.2, cwT1 + cwT2 * 0.5 ) * smoothstep( 6.0, 30.0, cwV ) );
          }
          }
        }`,
      );
    if (o.pulse) {
      const glowLine = `{
          float cwD = uPulse.y - vCwT.z;
          float cwP = uPulse.x - cwD;
          // A hot front with a tail that cools behind it; the pipe keeps a faint ember once lit.
          float cwHot = exp( -cwP * cwP * 0.006 ) * step( 0.0, cwP ) + exp( -cwP * cwP * 0.4 ) * step( cwP, 0.0 );
          float cwLit = smoothstep( 0.0, 6.0, cwP ) * ( 0.55 + 0.25 * sin( uTime * 3.0 + cwD * 0.35 ) );
          cwPulse = 0.12 + cwHot * 3.4 + cwLit * uPulse.z;
        }`;
      f = lit
        ? f.replace('#include <color_fragment>', `#include <color_fragment>
float cwPulse = 0.0;
${glowLine}
totalEmissiveRadiance += diffuseColor.rgb * cwPulse;`)
        : f.replace('#include <color_fragment>', `#include <color_fragment>
float cwPulse = 0.0;
${glowLine}
diffuseColor.rgb *= cwPulse;`);
    }
    if (o.water) f = f.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 0.78 + 0.3 * smoothstep( 0.35, 0.9, fract( vCwY * 0.11 + uTime * 0.9 + vGlow * 7.0 ) );');
    shader.fragmentShader = f;
  };
  mat.customProgramCacheKey = () =>
    `canopy-${lit ? 'lit' : 'unlit'}-${o.still ? 'still' : 'bend'}-${o.water ? 'water' : 'dry'}-${o.detail ? 'd' : ''}${o.foliage ? 'f' : ''}${o.glass ? 'g' : ''}${o.courses ? 'c' : ''}${o.caustic ? 'k' + o.caustic : ''}${o.flow !== undefined ? 'w' : ''}${o.iso ? 'i' + o.iso : ''}${o.fall ? 'F' : ''}${o.pulse ? 'p' : ''}${o.grade === false ? 'G' : ''}${o.tri ? `T${o.tri}${o.triTop ?? ''}${o.triHue ?? ''}` : ''}${o.leaf ? 'L' + o.leaf : ''}${o.thru ? 'H' + o.thru : ''}${o.cut ? 'C' : ''}${o.tag ?? ''}`;
  return mat;
}

/** `patch()` for the explorer's own surfaces: the same curve, mist and fog, but not the world's colour grade. */
export function patchHero<M extends Material>(mat: M, o: PatchOptions = {}): M {
  const m = mat as unknown as EnvMat;
  if (HeroLight.env && m.isMeshStandardMaterial && !m.envMap) {
    m.envMap = HeroLight.env;
    // Shares the world's turning: the Euler is the same object the renderer updates.
    m.envMapRotation = HeroLight.rotation;
    // Exactly the fill she had: three.js applied the scene's single intensity to her before.
    m.envMapIntensity = HERO_ENV_INTENSITY;
  }
  return patch(mat, { ...o, grade: false });
}
