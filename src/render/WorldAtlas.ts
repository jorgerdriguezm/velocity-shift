import {
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  Vector4,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import type { TexSet, TextureLibrary } from '../graphics/ProceduralTextures';
import { MAT_INDEX, MAT_KEYS, type MatKey } from '../world/GeometryKit';
import { applyCurvedWorld, CurveUniforms } from './CurvedWorld';

/**
 * ONE material for every opaque world surface.
 *
 * All procedural textures are packed into two texture arrays (colour + emissive layers, and a
 * "surface" array with bump height in R and roughness in G). Each vertex carries a material slot
 * (`aMat`); the vertex shader looks the slot up in small uniform tables and hands layer, roughness,
 * metalness, bump scale, emissive layer and shading mode to the fragment shader. A whole track
 * segment, train car or obstacle is therefore a single draw call instead of one per material.
 *
 * Shading modes: 0 lit PBR · 1 unlit HDR (neon glow, signs) · 2 lit + alpha-tested (graffiti).
 */

type TexKey = Exclude<keyof TextureLibrary, 'dust'>;

const COLOR_LAYERS: TexKey[] = [
  'gravel',
  'trackbed',
  'wood',
  'steel',
  'concrete',
  'tiles',
  'stripes',
  'brick',
  'facadeA',
  'facadeB',
  'roof',
  'metal',
  'graffiti',
  'foliage',
  'signs',
  'train',
  'water',
];
const L = Object.fromEntries(COLOR_LAYERS.map((k, i) => [k, i])) as Record<TexKey, number>;
const WHITE = COLOR_LAYERS.length;
const EMISSIVE: TexKey[] = ['facadeA', 'facadeB', 'train'];
const E = Object.fromEntries(EMISSIVE.map((k, i) => [k, WHITE + 1 + i])) as Record<string, number>;

interface MatDef {
  layer: number;
  rough?: number;
  metal?: number;
  bump?: number;
  /** Emissive layer (lit modes) and its intensity; for unlit mode `gain` scales the colour. */
  emis?: number;
  gain?: number;
  mode?: 0 | 1 | 2;
  rim?: number;
}

/** Emissive window light is kept under the bloom threshold's knee so facades glow without smearing. */
const DEFS: Record<MatKey, MatDef> = {
  gravel: { layer: L.gravel, bump: 2.2 },
  trackbed: { layer: L.trackbed, bump: 2 },
  wood: { layer: L.wood, bump: 1.6 },
  steel: { layer: L.steel, rough: 0.9, metal: 0.75, bump: 0.5 },
  concrete: { layer: L.concrete, bump: 1.2 },
  tiles: { layer: L.tiles, bump: 1.5 },
  stripes: { layer: L.stripes, bump: 0.8 },
  brick: { layer: L.brick, bump: 2 },
  facadeA: { layer: L.facadeA, bump: 1, emis: E.facadeA, gain: 1.25 },
  facadeB: { layer: L.facadeB, bump: 0.8, emis: E.facadeB, gain: 1.25 },
  roof: { layer: L.roof, bump: 1.2 },
  metal: { layer: L.metal, rough: 0.9, metal: 0.35, bump: 0.6 },
  paint: { layer: L.metal, rough: 0.85, metal: 0.1, bump: 0.4 },
  foliage: { layer: L.foliage, bump: 2.5 },
  bark: { layer: L.wood, bump: 2 },
  graffiti: { layer: L.graffiti, rough: 0.75, mode: 2 },
  water: { layer: L.water, rough: 0.08, metal: 0.15, bump: 0.5 },
  signs: { layer: L.signs, mode: 1, gain: 1.7 },
  glass: { layer: WHITE, rough: 0.05, metal: 0.4 },
  glow: { layer: WHITE, mode: 1, gain: 1 },
  additive: { layer: WHITE, mode: 1, gain: 1 },
  train: { layer: L.train, rough: 0.75, metal: 0.25, bump: 0.6, emis: E.train, gain: 0.8, rim: 0.8 },
  flat: { layer: WHITE, rough: 0.6, metal: 0.35, rim: 0.6 },
  gloss: { layer: WHITE, rough: 0.14, metal: 0.6, rim: 0.6 },
};

function arrayTexture(data: Uint8Array, size: number, depth: number, srgb: boolean, aniso: number): DataArrayTexture {
  const t = new DataArrayTexture(data, size, size, depth);
  t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

export class WorldAtlas {
  readonly material: MeshStandardMaterial;
  readonly color: DataArrayTexture;
  readonly surface: DataArrayTexture;
  private readonly matC: Vector4[];

  constructor(tex: TextureLibrary, aniso: number, lowSpec: boolean) {
    const t0 = performance.now();
    const S = lowSpec ? 256 : 512;
    const scratch = document.createElement('canvas');
    scratch.width = scratch.height = S;
    const ctx = scratch.getContext('2d', { willReadFrequently: true })!;
    /** Resample any canvas to S×S, flipped so canvas top lands at v = 1 (array textures can't flipY). */
    const read = (src: CanvasImageSource | undefined): Uint8ClampedArray | null => {
      if (!src) return null;
      ctx.setTransform(1, 0, 0, -1, 0, S);
      ctx.clearRect(0, 0, S, S);
      ctx.drawImage(src, 0, 0, S, S);
      return ctx.getImageData(0, 0, S, S).data;
    };
    const img = (t: TexSet, k: 'map' | 'bump' | 'rough' | 'emissive'): CanvasImageSource | undefined => t[k]?.image as CanvasImageSource | undefined;

    const px = S * S * 4;
    const colorDepth = WHITE + 1 + EMISSIVE.length;
    const color = new Uint8Array(px * colorDepth).fill(255);
    const surfDepth = WHITE + 1;
    const surf = new Uint8Array(px * surfDepth);
    // Default surface: flat bump (mid-grey R), fully rough (G = 255).
    for (let i = 0; i < surf.length; i += 4) {
      surf[i] = 128;
      surf[i + 1] = 255;
      surf[i + 3] = 255;
    }
    COLOR_LAYERS.forEach((k, i) => {
      const set = tex[k];
      const c = read(img(set, 'map'));
      if (c) color.set(c, px * i);
      const b = read(img(set, 'bump'));
      if (b) for (let j = 0, o = px * i; j < px; j += 4) surf[o + j] = b[j];
      const r = read(img(set, 'rough'));
      if (r) for (let j = 0, o = px * i; j < px; j += 4) surf[o + j + 1] = r[j];
    });
    EMISSIVE.forEach((k) => {
      const e = read(img(tex[k], 'emissive'));
      if (e) color.set(e, px * E[k]);
      else color.fill(0, px * E[k], px * (E[k] + 1));
    });
    this.color = arrayTexture(color, S, colorDepth, true, aniso);
    this.surface = arrayTexture(surf, S, surfDepth, false, Math.min(aniso, 4));

    const n = MAT_KEYS.length;
    const matA: Vector4[] = [];
    const matB: Vector4[] = [];
    this.matC = [];
    for (const k of MAT_KEYS) {
      const d = DEFS[k];
      matA.push(new Vector4(d.layer, d.rough ?? 1, d.metal ?? 0, d.bump ?? 0));
      matB.push(new Vector4(d.mode === 1 ? -1 : (d.emis ?? -1), d.gain ?? 1, d.mode ?? 0, d.rim ?? 0));
      this.matC.push(new Vector4(0, 0, 0, 0));
    }
    const uniforms = {
      uAtlas: { value: this.color },
      uAtlasSurf: { value: this.surface },
      uMatA: { value: matA },
      uMatB: { value: matB },
      uMatC: { value: this.matC },
    };

    const m = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.7 });
    if (!lowSpec) m.defines = { ...m.defines, WM_BUMP: '' };
    const patch = (shader: WebGLProgramParametersWithUniforms): void => {
      Object.assign(shader.uniforms, uniforms);
      shader.uniforms.uRimColor = CurveUniforms.uRimColor;
      shader.uniforms.uRimStrength = CurveUniforms.uRimStrength;
      shader.vertexShader =
        /* glsl */ `
attribute float aMat;
uniform vec4 uMatA[ ${n} ];
uniform vec4 uMatB[ ${n} ];
uniform vec4 uMatC[ ${n} ];
varying vec2 vAUv;
varying vec4 vMatA;
varying vec4 vMatB;
` +
        shader.vertexShader.replace(
          '#include <uv_vertex>',
          /* glsl */ `#include <uv_vertex>
{
  int wmI = int( aMat + 0.5 );
  vMatA = uMatA[ wmI ];
  vMatB = uMatB[ wmI ];
  vAUv = uv + uMatC[ wmI ].xy;
}`,
        );
      shader.fragmentShader =
        /* glsl */ `
uniform sampler2DArray uAtlas;
uniform sampler2DArray uAtlasSurf;
uniform vec3 uRimColor;
uniform float uRimStrength;
varying vec2 vAUv;
varying vec4 vMatA;
varying vec4 vMatB;
vec3 wmPerturb( vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDir ) {
  vec3 vSigmaX = normalize( dFdx( surf_pos.xyz ) );
  vec3 vSigmaY = normalize( dFdy( surf_pos.xyz ) );
  vec3 R1 = cross( vSigmaY, surf_norm );
  vec3 R2 = cross( surf_norm, vSigmaX );
  float fDet = dot( vSigmaX, R1 ) * faceDir;
  vec3 vGrad = sign( fDet ) * ( dHdxy.x * R1 + dHdxy.y * R2 );
  return normalize( abs( fDet ) * surf_norm - vGrad );
}
` +
        shader.fragmentShader
          .replace(
            '#include <map_fragment>',
            /* glsl */ `
vec4 wmTex = texture( uAtlas, vec3( vAUv, vMatA.x ) );
vec4 wmSurf = texture( uAtlasSurf, vec3( vAUv, vMatA.x ) );
vec3 wmEmis = texture( uAtlas, vec3( vAUv, max( vMatB.x, 0.0 ) ) ).rgb * step( 0.0, vMatB.x ) * vMatB.y;
#ifdef WM_BUMP
  vec2 wmBump = vec2(
    texture( uAtlasSurf, vec3( vAUv + dFdx( vAUv ), vMatA.x ) ).r,
    texture( uAtlasSurf, vec3( vAUv + dFdy( vAUv ), vMatA.x ) ).r ) - wmSurf.r;
#endif
diffuseColor *= wmTex;
if ( vMatB.z > 1.5 && wmTex.a < 0.5 ) discard;
`,
          )
          .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * vMatA.y * wmSurf.g;')
          .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMatA.z;')
          .replace(
            '#include <normal_fragment_maps>',
            /* glsl */ `#include <normal_fragment_maps>
#ifdef WM_BUMP
  normal = wmPerturb( - vViewPosition, normal, wmBump * vMatA.w, faceDirection );
#endif`,
          )
          .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += wmEmis;')
          .replace(
            '#include <opaque_fragment>',
            /* glsl */ `
if ( vMatB.z > 0.5 && vMatB.z < 1.5 ) {
  outgoingLight = diffuseColor.rgb * vMatB.y;
} else if ( vMatB.w > 0.0 ) {
  float wmNdv = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
  float wmUp = 0.55 + 0.45 * clamp( normal.y * 0.5 + 0.5, 0.0, 1.0 );
  outgoingLight += uRimColor * ( pow( 1.0 - wmNdv, 3.0 ) * 0.6 + smoothstep( 0.62, 0.8, 1.0 - wmNdv ) * 0.55 ) * uRimStrength * vMatB.w * wmUp;
}
#include <opaque_fragment>`,
          );
    };
    this.material = applyCurvedWorld(m, { patch, key: `atlas-${n}-${lowSpec ? 'lo' : 'hi'}` });
    console.info(`[gfx] world atlas ${S}² × ${colorDepth}+${surfDepth} layers packed in ${(performance.now() - t0).toFixed(0)} ms`);
  }

  /** Scroll one material slot's UVs (flowing water). */
  setUvOffset(key: MatKey, u: number, v: number): void {
    this.matC[MAT_INDEX[key]].set(u, v, 0, 0);
  }
}
