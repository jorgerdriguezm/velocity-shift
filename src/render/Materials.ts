import {
  AdditiveBlending,
  Color,
  DoubleSide,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type ColorRepresentation,
  type Material,
} from 'three';
import type { DrawKey } from '../world/GeometryKit';
import { applyCurvedWorld } from './CurvedWorld';
import type { WorldAtlas } from './WorldAtlas';

export function makeAdditiveMaterial(): MeshBasicMaterial {
  return applyCurvedWorld(
    new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
      // Additive + no depth write is order-independent: one pass, not three's back-then-front two.
      forceSinglePass: true,
      fog: true,
    }),
  );
}

/** What each draw key of a built mesh renders with (see GeometryKit.DrawKey). */
export type WorldMaterials = Record<DrawKey, Material> & {
  /** Stand-in for a group that should be skipped this frame (three ignores invisible materials). */
  hidden: Material;
};

export function createWorldMaterials(atlas: WorldAtlas): WorldMaterials {
  const hidden = new MeshBasicMaterial();
  hidden.visible = false;
  return {
    world: atlas.material,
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
        // Flat panes: a single pass looks the same and halves the draw calls of every glass group.
        forceSinglePass: true,
      }),
    ),
    additive: makeAdditiveMaterial(),
    hidden,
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
