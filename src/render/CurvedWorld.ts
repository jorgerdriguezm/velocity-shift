import type { IUniform, Material, WebGLProgramParametersWithUniforms } from 'three';
import { Color } from 'three';

/**
 * Curved-world deformation shared by every world material.
 *
 * The player sits at z = 0 and runs toward −Z, so `d = max(0, −worldZ)` is the distance ahead.
 * Vertices are pushed down by `bend·d²` and sideways by `swayX·d²`, which makes the track fall
 * away over a horizon and gently snake left/right without any CPU-side geometry work.
 * Uniform objects are shared, so tweening them (biome transitions, Overdrive) costs nothing.
 */
export const CurveUniforms = {
  uCurveBend: { value: 0.001 },
  uCurveSwayX: { value: 0 },
  /** Rim colour for characters (cel rim light). */
  uRimColor: { value: new Color(0xffc9a8) },
  uRimStrength: { value: 0.9 },
};

const CURVE_PARS = /* glsl */ `
uniform float uCurveBend;
uniform float uCurveSwayX;
`;

const CURVE_PROJECT = /* glsl */ `
vec4 cwPos = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  cwPos = batchingMatrix * cwPos;
#endif
#ifdef USE_INSTANCING
  cwPos = instanceMatrix * cwPos;
#endif
cwPos = modelMatrix * cwPos;
float cwD = max( 0.0, -cwPos.z );
float cwD2 = cwD * cwD;
cwPos.y -= uCurveBend * cwD2;
cwPos.x += uCurveSwayX * cwD2;
vec4 mvPosition = viewMatrix * cwPos;
gl_Position = projectionMatrix * mvPosition;
`;

const RIM_PARS = /* glsl */ `
uniform vec3 uRimColor;
uniform float uRimStrength;
`;

/**
 * Fresnel rim light — applied after lighting, before output. A soft fresnel term plus a tighter
 * stylised band, biased to upward-facing edges so silhouettes catch the sky.
 */
const RIM_APPLY = /* glsl */ `
{
  vec3 rimView = normalize( vViewPosition );
  float ndv = clamp( dot( normal, rimView ), 0.0, 1.0 );
  float fres = pow( 1.0 - ndv, 3.0 );
  float band = smoothstep( 0.62, 0.8, 1.0 - ndv );
  float up = 0.55 + 0.45 * clamp( normal.y * 0.5 + 0.5, 0.0, 1.0 );
  outgoingLight += uRimColor * ( fres * 0.6 + band * 0.55 ) * uRimStrength * up;
}
#include <opaque_fragment>
`;

export interface CurveOptions {
  rim?: boolean;
  /** Private rim uniforms instead of the shared district rim (hero characters). */
  rimUniforms?: { uRimColor: IUniform<Color>; uRimStrength: IUniform<number> };
  /** Extra shader surgery applied after the curve patch (world atlas, skinned palettes…). */
  patch?: (shader: WebGLProgramParametersWithUniforms) => void;
  /** Program-cache suffix; required with `patch` so differently patched materials never share a program. */
  key?: string;
}

/** Patch a built-in material (Toon / Basic / Lambert…) to use the curved-world projection. */
export function applyCurvedWorld<M extends Material>(mat: M, opts: CurveOptions = {}): M {
  const rim = !!opts.rim;
  mat.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uCurveBend = CurveUniforms.uCurveBend;
    shader.uniforms.uCurveSwayX = CurveUniforms.uCurveSwayX;
    shader.vertexShader = CURVE_PARS + shader.vertexShader.replace('#include <project_vertex>', CURVE_PROJECT);
    if (rim) {
      shader.uniforms.uRimColor = opts.rimUniforms?.uRimColor ?? CurveUniforms.uRimColor;
      shader.uniforms.uRimStrength = opts.rimUniforms?.uRimStrength ?? CurveUniforms.uRimStrength;
      shader.fragmentShader = RIM_PARS + shader.fragmentShader.replace('#include <opaque_fragment>', RIM_APPLY);
    }
    opts.patch?.(shader);
  };
  const key = (rim ? 'curved-rim-v2' : 'curved-v2') + (opts.key ? `-${opts.key}` : '');
  mat.customProgramCacheKey = () => key;
  return mat;
}
