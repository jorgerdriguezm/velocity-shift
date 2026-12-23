import { Euler, type Texture } from 'three';

/**
 * The explorer's image-based light (Phase 4): the sky fill she was approved under. The world's fill became warmer
 * in Phase 4; her materials keep this one (`patchHero` binds it), so her calibrated look does not move with it.
 */
export const HeroLight: { env: Texture | null; rotation: Euler } = { env: null, rotation: new Euler() };

/**
 * The world's image-based light, bound to every patched standard material explicitly (Phase 4). With the sky only
 * in `scene.environment`, three.js gives every material the scene's single intensity and ignores the material's
 * own `envMapIntensity`; bound explicitly, brass, glaze and water get the reflection they were authored with,
 * scaled by `k`.
 */
export const WorldLight: { env: Texture | null; rotation: Euler; k: number } = { env: null, rotation: new Euler(), k: 0.75 };

/** The effective sky-fill strength the explorer was approved under (the old scene-wide value). */
export const HERO_ENV_INTENSITY = 0.6;
