import { DoubleSide, MeshBasicMaterial, MeshStandardMaterial, type Material } from 'three';
import { patch } from './CurvedWorld';

const std = (roughness: number, metalness = 0, extra: ConstructorParameters<typeof MeshStandardMaterial>[0] = {}): MeshStandardMaterial =>
  new MeshStandardMaterial({ vertexColors: true, roughness, metalness, ...extra });

/**
 * Every surface family gets its own response to light, all driven by vertex colour:
 *
 *  - stone (limestone, paving, masonry): rough, with two scales of track-space albedo variation so
 *    no two slabs share a tone and nothing tiles;
 *  - foliage: soft, with sunlight glowing through the shaded side of a crown;
 *  - bark / earth: rough with finer variation;
 *  - brass: metallic, picking up the sky through the image-based light;
 *  - glass: tinted, reflective, transparent face-on and opaque at grazing angles;
 *  - cloth / skin (the explorer): matte, no surface noise.
 *
 * The image-based light comes from `scene.environment` (a prefiltered copy of the sky), so shaded
 * sides fall toward the cool sky colour while sunlit sides stay warm.
 */
export const Mats = {
  /** Gameplay props: obstacles, collectibles, the Guardian. */
  world: patch(std(0.78)),
  stone: patch(std(0.92, 0, { envMapIntensity: 0.9 }), { detail: 0.2, detailScale: 2.2 }),
  /** Built stone: walls, piers, the viaduct, the gate — ashlar courses on every vertical face. */
  masonry: patch(std(0.9, 0, { envMapIntensity: 0.9 }), { detail: 0.14, detailScale: 3, courses: 0.56 }),
  /** Paving under the runner: finer variation so it reads its own speed. */
  paving: patch(std(0.88, 0, { envMapIntensity: 0.85 }), { detail: 0.16, detailScale: 0.9 }),
  rock: patch(std(0.95, 0, { envMapIntensity: 0.9 }), { detail: 0.24, detailScale: 3.5 }),
  foliage: patch(std(0.88, 0, { envMapIntensity: 0.75 }), { detail: 0.18, detailScale: 1.6, foliage: true }),
  bark: patch(std(0.95), { detail: 0.22, detailScale: 0.5 }),
  brass: patch(std(0.36, 0.85, { envMapIntensity: 1.25 })),
  /** Still water: pools, the river. */
  pool: patch(std(0.12, 0, { envMapIntensity: 1.4 })),
  glass: patch(std(0.06, 0.1, { transparent: true, opacity: 0.2, depthWrite: false, envMapIntensity: 1.8 }), { glass: true }),
  /** Far landforms: fog is replaced by a constant blend toward the horizon colour. */
  far: patch(std(0.95, 0, { fog: false, color: 0x86b6c0 }), { haze: 0.5, hazeTint: [0.9, 0.97, 1.06], detail: 0.12, detailScale: 14 }),
  landmark: patch(std(0.9, 0, { fog: false }), { haze: 0.34, still: true }),
  cloud: patch(new MeshBasicMaterial({ vertexColors: true, fog: false, transparent: true, depthWrite: false }), { lit: false, still: true, haze: 0.08 }),
  /** Phase 4: the far mountain range on the horizon, sky-anchored like the clouds. */
  range: patch(new MeshBasicMaterial({ vertexColors: true, fog: false }), { lit: false, still: true, haze: 0.26, hazeTint: [0.86, 0.95, 1.1] }),
  /** Waterfalls: unlit, with streaks sliding down. */
  water: patch(new MeshBasicMaterial({ vertexColors: true, side: DoubleSide }), { lit: false, water: true }),
  /** The explorer: matte cloth and skin. */
  cloth: patch(std(0.82, 0, { envMapIntensity: 0.8 }), { grade: false }),
  clothDouble: patch(std(0.82, 0, { side: DoubleSide, envMapIntensity: 0.8 }), { grade: false }),
  /** Kept for systems that ask for the old names. */
  toon: patch(std(0.8)),
  toonDouble: patch(std(0.8, 0, { side: DoubleSide })),
  unlit: patch(new MeshBasicMaterial({ vertexColors: true, side: DoubleSide }), { lit: false }),
  /** Soft contact shadow: black with per-vertex alpha. */
  blob: patch(new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, color: 0x000000, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { lit: false }),
} satisfies Record<string, Material>;
