import { DataTexture, DoubleSide, MeshBasicMaterial, MeshLambertMaterial, MeshToonMaterial, NearestFilter, RedFormat, type Material } from 'three';
import { patch } from './CurvedWorld';

/** Three-step toon ramp (a 4-texel data texture — the only texture in the game). */
function ramp(): DataTexture {
  const t = new DataTexture(new Uint8Array([96, 168, 226, 255]), 4, 1, RedFormat);
  t.minFilter = t.magFilter = NearestFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * The whole game draws with a handful of programs: flat-shaded, vertex-coloured Lambert for the
 * world (no textures, so nothing shimmers, filters or z-fights at distance), a toon ramp for the
 * explorer, and unlit vertex colour for things that are their own light (scarf, sky props).
 */
export const Mats = {
  /** Stone, iron, foliage, obstacles, collectibles. */
  world: patch(new MeshLambertMaterial({ vertexColors: true, flatShading: true })),
  /** Far scenery beyond the fog range: fog off, constant haze toward the horizon colour instead. */
  far: patch(new MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false }), { haze: 0.42 }),
  landmark: patch(new MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false }), { haze: 0.34, still: true }),
  cloud: patch(new MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false }), { haze: 0.1, still: true }),
  /** Waterfalls: unlit, with streaks sliding down (the `glow` attribute offsets each strand). */
  water: patch(new MeshBasicMaterial({ vertexColors: true, side: DoubleSide }), { lit: false, water: true }),
  toon: patch(new MeshToonMaterial({ vertexColors: true, gradientMap: ramp() })),
  toonDouble: patch(new MeshToonMaterial({ vertexColors: true, gradientMap: ramp(), side: DoubleSide })),
  unlit: patch(new MeshBasicMaterial({ vertexColors: true, side: DoubleSide }), { lit: false }),
  /** Soft contact shadow: black with per-vertex alpha. */
  blob: patch(new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, color: 0x000000, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { lit: false }),
} satisfies Record<string, Material>;
