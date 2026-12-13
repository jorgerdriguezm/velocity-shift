import { Vector3, Vector4, type Material, type WebGLProgramParametersWithUniforms } from 'three';
import { TAU } from '../core/MathUtil';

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
  /** Distance run: turns the moving world positions back into fixed track space for surface detail. */
  uTrack: { value: 0 },
  /** Direction to the sun (world) and its colour, for foliage translucency. */
  uSunDir: { value: new Vector3(0, 1, 0) },
  uSunCol: { value: new Vector3(1, 0.9, 0.7) },
};

/**
 * How strongly the path winds, by distance. The authored opening (garden, viaduct, terrace) is laid
 * out for real and runs straight; past it the winding island fades in.
 */
export function curveStrengthAt(d: number): number {
  const t = Math.min(1, Math.max(0, (d - 470) / 220));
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
  WorldUniforms.uTrack.value = d;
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
uniform float uTrack;
${CURVE_GLSL}
`;

const vertProject = (bend: boolean): string => /* glsl */ `
vec4 cwPos = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  cwPos = instanceMatrix * cwPos;
#endif
cwPos = modelMatrix * cwPos;
vCwY = cwPos.y;
vCwT = vec3( cwPos.x, cwPos.y, cwPos.z - uTrack );
#ifdef CW_NORMAL
  vec4 cwN = vec4( objectNormal, 0.0 );
  #ifdef USE_INSTANCING
    cwN = instanceMatrix * cwN;
  #endif
  vCwN = normalize( ( modelMatrix * cwN ).xyz );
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
uniform float uDetail;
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
uniform float uHaze;
uniform float uTime;
`;

const FRAG_ATMOS = /* glsl */ `
gl_FragColor.rgb = mix( gl_FragColor.rgb, uMist, ( 1.0 - smoothstep( uMistRange.y, uMistRange.x, vCwY ) ) * uMistRange.z );
gl_FragColor.rgb = mix( gl_FragColor.rgb, uHazeColor, uHaze );
#include <fog_fragment>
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
  /** Lit materials add `colour × glow` as emission; unlit ones are already self-lit. */
  lit?: boolean;
  /** Sky-anchored scenery (the Conservatory, clouds) does not sway with the path. */
  still?: boolean;
  /** Falling water: bright streaks slide down the surface (world height + time, no texture). */
  water?: boolean;
}

/** Patch a built-in material (Lambert / Toon / Basic) with the curve, height fog, haze and glow. */
export function patch<M extends Material>(mat: M, o: PatchOptions = {}): M {
  const lit = o.lit !== false;
  const haze = { value: o.haze ?? 0 };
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
    u.uTime = WorldUniforms.uTime;
    u.uTrack = WorldUniforms.uTrack;
    u.uDetail = detail;
    u.uDetailScale = detailScale;
    u.uSunDir = WorldUniforms.uSunDir;
    u.uSunCol = WorldUniforms.uSunCol;
    const defs = (o.foliage || o.courses) && lit ? '#define CW_NORMAL\n' : '';
    u.uCourse = { value: o.courses ?? 0.6 };
    shader.vertexShader = defs + VERT_PARS + shader.vertexShader.replace('#include <project_vertex>', vertProject(!o.still));
    let f = FRAG_PARS + shader.fragmentShader.replace('#include <fog_fragment>', FRAG_ATMOS);
    if (lit) f = f.replace('#include <color_fragment>', '#include <color_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vGlow;');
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
          vec3 an = abs( normalize( vCwN ) );
          float ch = uCourse;
          float yy = vCwT.y / ch;
          float row = floor( yy );
          float h = an.x > an.z ? vCwT.z : vCwT.x;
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
          gl_FragColor.a = clamp( mix( opacity, 0.92, pow( cwF, 3.0 ) ), 0.0, 1.0 );
        }
        #include <fog_fragment>`,
      );
    if (o.water) f = f.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 0.78 + 0.3 * smoothstep( 0.35, 0.9, fract( vCwY * 0.11 + uTime * 0.9 + vGlow * 7.0 ) );');
    shader.fragmentShader = f;
  };
  mat.customProgramCacheKey = () =>
    `canopy-${lit ? 'lit' : 'unlit'}-${o.still ? 'still' : 'bend'}-${o.water ? 'water' : 'dry'}-${o.detail ? 'd' : ''}${o.foliage ? 'f' : ''}${o.glass ? 'g' : ''}${o.courses ? 'c' : ''}`;
  return mat;
}
