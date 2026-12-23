import type { Object3D } from 'three';
import { loadExplorer, type ExplorerAsset } from './ExplorerLoader';
import { loadGlider, type GliderAsset } from './GliderLoader';
import { loadSunwaterKit, type SunwaterKit } from './SunwaterKit';

export type { ExplorerAsset } from './ExplorerLoader';

/** Everything fetched before the first frame: the hero and the Sunwater kit. Both are optional at run time. */
export class AssetManager {
  explorer: ExplorerAsset | null = null;
  kit: SunwaterKit | null = null;
  /** The Canopy Glide wing (Phase 5 glider round). */
  glider: GliderAsset | null = null;
  /** Development only: the aqueduct study supplied with the brief, for comparison (`?sunwater=study`). */
  study: Object3D | null = null;

  async loadAll(): Promise<void> {
    [this.explorer, this.kit, this.study, this.glider] = await Promise.all([loadExplorer(), loadSunwaterKit(), loadStudy(), loadGlider()]);
  }
}

/**
 * The supplied study lives in art/reference/, which is never copied into a build: the dev server
 * serves it from the project root, a production build has no such file and never asks for it.
 */
async function loadStudy(): Promise<Object3D | null> {
  if (!import.meta.env.DEV) return null;
  const q = new URLSearchParams(location.search).get('sunwater');
  if (q !== 'study' && q !== '1') return null;
  try {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const { scene } = await new GLTFLoader().loadAsync('/art/reference/Sunwater.glb');
    scene.name = 'SunwaterStudy';
    scene.traverse((o) => {
      o.castShadow = true;
      o.receiveShadow = true;
    });
    console.info('[assets] ?sunwater=study: showing the supplied aqueduct study in place of the shipped arcade');
    return scene;
  } catch (error) {
    console.warn('[assets] Could not load the Sunwater study from art/reference/.', error);
    return null;
  }
}
