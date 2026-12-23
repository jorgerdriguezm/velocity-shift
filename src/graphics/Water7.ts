import { Color, MeshStandardMaterial } from 'three';
import { Leaves, patch, WorldUniforms, type PatchOptions } from '../render/CurvedWorld';

/**
 * Phase 7: the island's running water. A deep teal body that clears to aquamarine where it is shallow, long streaks and a
 * broken lace of foam carried along the current, and a thin bright line where it meets its bank. Both moving layers are
 * two drawn pictures (`textures/p7/water`, `foam`), so it costs four look-ups where the old one worked out noise.
 *
 * It flows along uv.v (metres) and uv.u is metres across, unless `iso` lays it out in world metres (open pools).
 */
export interface Water7 {
  speed: number;
  /** Deep and shallow colour (sRGB). */
  deep?: number;
  shallow?: number;
  /** How white it runs, 0…1. */
  foam?: number;
  slope?: number;
  opacity?: number;
  iso?: boolean;
  /** GLSL giving `wEdge` (metres to the bank), `wDepth` (0 shallow … 1 deep) and `wWhite` (extra foam); may discard. */
  body?: string;
  pars?: string;
  uniforms?: Record<string, { value: unknown }>;
  vertex?: [string, string];
  tag?: string;
  env?: number;
  glow?: number;
}

export function water7(o: Water7): MeshStandardMaterial {
  const opts: PatchOptions = { tag: `w7${o.tag ?? ''}${o.iso ? 'i' : ''}` };
  const m = patch(new MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.11, metalness: 0, envMapIntensity: o.env ?? 0.62, transparent: (o.opacity ?? 1) < 1, opacity: o.opacity ?? 1 }), opts) as MeshStandardMaterial;
  const prev = m.onBeforeCompile;
  const deep = { value: new Color(o.deep ?? 0x16a29b) };
  const shallow = { value: new Color(o.shallow ?? 0x82efdd) };
  const k = { value: [o.speed, o.foam ?? 0.5, o.slope ?? 1, o.glow ?? 0.15] };
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    Object.assign(shader.uniforms, { uWDeep: deep, uWShal: shallow, uWK: k, uWN: Leaves.water, uWF: Leaves.foam, uWT: WorldUniforms.uTime, ...o.uniforms });
    if (o.vertex) shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${o.vertex[0]}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vertex[1]}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uWDeep; uniform vec3 uWShal; uniform vec4 uWK; uniform sampler2D uWN; uniform sampler2D uWF; uniform float uWT;
        vec2 wSlope = vec2( 0.0 );
        ${o.pars ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec2 wP = ${o.iso ? 'vCwT.xz' : 'vCwUv'};
          float wRun = wP.y - uWT * uWK.x;
          vec3 wA = texture2D( uWN, vec2( wP.x * 0.40, wRun * 0.27 ) ).rgb;
          vec3 wB = texture2D( uWN, vec2( wP.x * 0.71 + 0.37, ( wP.y - uWT * uWK.x * 1.3 ) * 0.17 + 0.11 ) ).rgb;
          vec3 wF = texture2D( uWF, vec2( wP.x * 0.33 + 0.2, ( wP.y - uWT * uWK.x * 1.12 ) * 0.075 ) ).rgb;
          float wNear = 1.0 - 0.7 * smoothstep( 20.0, 120.0, -vViewPosition.z );
          wSlope = ( wA.xy + wB.xy - 1.0 ) * uWK.z * wNear;
          float wStreak = wF.g;
          float wFade = 1.0, wEdge = 1.0, wDepth = 0.75, wWhite = 0.0, wComb = 1.0, wNet = 1.0, wBank = 0.16;
          ${o.body ?? ''}
          float wLace = max( wA.z, 0.75 * wB.z );
          float wFoam = uWK.y * ( smoothstep( 0.12, 0.8, wLace ) * ( 0.5 + 0.7 * wStreak ) * wNet + 0.6 * wComb * smoothstep( 0.25, 0.95, wStreak ) );
          // (Extra foam breaks up along the same lace: white water, not white paint.)
          wFoam += wWhite * ( 0.35 + 0.9 * wLace + 0.5 * wF.b );
          // Along a bank the current breaks: a bright margin, ragged on its inner side, never a ruled line.
          float wLine = 1.0 - smoothstep( 0.02, 0.07 + wBank * ( 0.25 + 0.9 * wF.b + 0.5 * wLace ), wEdge );
          wFoam = clamp( max( wFoam, wLine * ( 0.62 + 0.3 * wF.b ) ), 0.0, 0.96 );
          // (Open pools lie still: their colour is depth, not a pattern.)
          float wClear = clamp( 1.08 - wDepth + ${o.iso ? '0.12' : '0.35'} * ( wStreak - 0.4 ) + ${o.iso ? '0.2' : '0.5'} * ( wA.x - 0.5 ), 0.0, 1.0 );
          vec3 wCol = mix( uWDeep, uWShal, wClear * wClear * ( 3.0 - 2.0 * wClear ) );
          diffuseColor.rgb *= mix( wCol, vec3( 0.93, 1.0, 0.985 ), wFoam );
          diffuseColor.a = mix( diffuseColor.a, 1.0, wFoam ) * wFade;
          // (White water scatters what light there is: in the shade it stays pale blue-green, never grey.)
          totalEmissiveRadiance += mix( wCol * uWK.w, vec3( 0.25, 0.40, 0.39 ), wFoam );
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize( normal - ( viewMatrix * vec4( wSlope.x, 0.0, -wSlope.y, 0.0 ) ).xyz * 0.55 );`);
  };
  return m;
}
