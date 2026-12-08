import {
  AdditiveBlending,
  Color,
  DoubleSide,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type ColorRepresentation,
  type Material,
} from 'three';
import type { TextureLibrary, TexSet } from '../graphics/ProceduralTextures';
import type { MatKey } from '../world/GeometryKit';
import { applyCurvedWorld } from './CurvedWorld';

interface StdOpts {
  bumpScale?: number;
  metalness?: number;
  roughness?: number;
  envMapIntensity?: number;
  emissiveIntensity?: number;
  rim?: boolean;
  alphaTest?: number;
  side?: Material['side'];
}

/** PBR-lite world surface: texture × vertex tint, bump + roughness maps, curved-world projection. */
export function texturedMaterial(t: TexSet, o: StdOpts = {}): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    map: t.map,
    vertexColors: true,
    roughness: o.roughness ?? 1,
    roughnessMap: t.rough ?? null,
    bumpMap: t.bump ?? null,
    bumpScale: o.bumpScale ?? 1,
    metalness: o.metalness ?? 0,
    envMapIntensity: o.envMapIntensity ?? 0.55,
    emissive: t.emissive ? new Color(0xffffff) : new Color(0x000000),
    emissiveMap: t.emissive ?? null,
    emissiveIntensity: o.emissiveIntensity ?? 1,
    alphaTest: o.alphaTest ?? 0,
  });
  if (o.side !== undefined) m.side = o.side;
  return applyCurvedWorld(m, { rim: o.rim });
}

/** Unlit glow: HDR vertex colours (>1) so only these cross the bloom threshold. */
export function makeGlowVertexMaterial(): MeshBasicMaterial {
  return applyCurvedWorld(new MeshBasicMaterial({ vertexColors: true }));
}

export function makeAdditiveMaterial(): MeshBasicMaterial {
  return applyCurvedWorld(
    new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
      fog: true,
    }),
  );
}

export type WorldMaterials = Record<MatKey, Material>;

export function createWorldMaterials(tex: TextureLibrary): WorldMaterials {
  const signs = applyCurvedWorld(new MeshBasicMaterial({ map: tex.signs.map, color: new Color(2.2, 2.2, 2.2) }));
  return {
    gravel: texturedMaterial(tex.gravel, { bumpScale: 2.2 }),
    trackbed: texturedMaterial(tex.trackbed, { bumpScale: 2 }),
    wood: texturedMaterial(tex.wood, { bumpScale: 1.6 }),
    steel: texturedMaterial(tex.steel, { metalness: 0.75, roughness: 0.9, bumpScale: 0.5, envMapIntensity: 1.1 }),
    concrete: texturedMaterial(tex.concrete, { bumpScale: 1.2 }),
    tiles: texturedMaterial(tex.tiles, { bumpScale: 1.5 }),
    stripes: texturedMaterial(tex.stripes, { bumpScale: 0.8 }),
    brick: texturedMaterial(tex.brick, { bumpScale: 2 }),
    facadeA: texturedMaterial(tex.facadeA, { bumpScale: 1, emissiveIntensity: 1.6 }),
    facadeB: texturedMaterial(tex.facadeB, { bumpScale: 0.8, emissiveIntensity: 1.6 }),
    roof: texturedMaterial(tex.roof, { bumpScale: 1.2 }),
    metal: texturedMaterial(tex.metal, { metalness: 0.35, roughness: 0.9, bumpScale: 0.6, envMapIntensity: 0.9 }),
    paint: texturedMaterial(tex.metal, { metalness: 0.1, roughness: 0.85, bumpScale: 0.4, envMapIntensity: 0.7 }),
    foliage: texturedMaterial(tex.foliage, { bumpScale: 2.5, envMapIntensity: 0.35 }),
    bark: texturedMaterial(tex.wood, { bumpScale: 2 }),
    graffiti: texturedMaterial(tex.graffiti, { alphaTest: 0.5, bumpScale: 0, roughness: 0.75, side: DoubleSide }),
    water: texturedMaterial(tex.water, { roughness: 0.08, metalness: 0.15, bumpScale: 0.5, envMapIntensity: 1.9 }),
    signs,
    glass: applyCurvedWorld(
      new MeshStandardMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.32,
        roughness: 0.05,
        metalness: 0.4,
        envMapIntensity: 2.2,
        depthWrite: false,
        side: DoubleSide,
      }),
    ),
    glow: makeGlowVertexMaterial(),
    additive: makeAdditiveMaterial(),
  };
}

// ---------------------------------------------------------------- characters

const charCache = new Map<string, MeshStandardMaterial>();

/** Character / hero-prop material: smooth stylised PBR + Fresnel rim. Cached. */
export function characterMaterial(
  color: ColorRepresentation,
  o: { roughness?: number; metalness?: number; emissive?: ColorRepresentation; emissiveIntensity?: number } = {},
): MeshStandardMaterial {
  const key = `${new Color(color).getHexString()}|${o.roughness ?? 0.55}|${o.metalness ?? 0}|${o.emissive ?? ''}|${o.emissiveIntensity ?? 0}`;
  let m = charCache.get(key);
  if (!m) {
    m = applyCurvedWorld(
      new MeshStandardMaterial({
        color,
        roughness: o.roughness ?? 0.55,
        metalness: o.metalness ?? 0,
        emissive: o.emissive ?? 0x000000,
        emissiveIntensity: o.emissiveIntensity ?? 1,
        envMapIntensity: 0.9,
      }),
      { rim: true },
    );
    charCache.set(key, m);
  }
  return m;
}

const glowCache = new Map<string, MeshBasicMaterial>();

/** Unlit HDR glow for small emissive parts (visor, heel lights, headlights). */
export function glowMaterial(color: ColorRepresentation, intensity = 2.5): MeshBasicMaterial {
  const key = `${new Color(color).getHexString()}|${intensity}`;
  let m = glowCache.get(key);
  if (!m) {
    m = applyCurvedWorld(new MeshBasicMaterial({ color: new Color(color).multiplyScalar(intensity) }));
    glowCache.set(key, m);
  }
  return m;
}
