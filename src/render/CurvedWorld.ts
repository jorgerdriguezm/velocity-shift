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
};

/** Advance the wave phases to track distance `d` (call once per frame). */
export function setCurvePhase(d: number): void {
  const a = (d * CURVE.fx) % TAU;
  const b = (d * CURVE.gx + 1.7) % TAU;
  const h = (d * CURVE.fy + 0.6) % TAU;
  WorldUniforms.uCwA.value.set(Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b));
  const H = WorldUniforms.uCwH.value;
  H.x = Math.sin(h);
  H.y = Math.cos(h);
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
${CURVE_GLSL}
`;

const vertProject = (bend: boolean): string => /* glsl */ `
vec4 cwPos = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  cwPos = instanceMatrix * cwPos;
#endif
cwPos = modelMatrix * cwPos;
vCwY = cwPos.y;
vGlow = glow;
${bend ? 'cwPos.xyz = cwBend( cwPos.xyz );' : ''}
vec4 mvPosition = viewMatrix * cwPos;
gl_Position = projectionMatrix * mvPosition;
`;

const FRAG_PARS = /* glsl */ `
varying float vGlow;
varying float vCwY;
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
  mat.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    const u = shader.uniforms;
    u.uCwA = WorldUniforms.uCwA;
    u.uCwH = WorldUniforms.uCwH;
    u.uMist = WorldUniforms.uMist;
    u.uMistRange = WorldUniforms.uMistRange;
    u.uHazeColor = WorldUniforms.uHazeColor;
    u.uHaze = haze;
    u.uTime = WorldUniforms.uTime;
    shader.vertexShader = VERT_PARS + shader.vertexShader.replace('#include <project_vertex>', vertProject(!o.still));
    let f = FRAG_PARS + shader.fragmentShader.replace('#include <fog_fragment>', FRAG_ATMOS);
    if (lit) f = f.replace('#include <color_fragment>', '#include <color_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vGlow;');
    if (o.water) f = f.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 0.78 + 0.3 * smoothstep( 0.35, 0.9, fract( vCwY * 0.11 + uTime * 0.9 + vGlow * 7.0 ) );');
    shader.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => `canopy-${lit ? 'lit' : 'unlit'}-${o.still ? 'still' : 'bend'}-${o.water ? 'water' : 'dry'}`;
  return mat;
}
