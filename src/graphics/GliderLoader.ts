import { SRGBColorSpace, TextureLoader, type BufferGeometry, type Mesh, type Texture } from 'three';

/** The four parts of the authored wing (art/scripts/sunwater/glider.py), each as it moves. */
export type GliderPartName = 'GliderSail' | 'GliderRibs' | 'GliderFrame' | 'GliderBar';
export const GLIDER_PARTS: readonly GliderPartName[] = ['GliderSail', 'GliderRibs', 'GliderFrame', 'GliderBar'];

export interface GliderAsset {
  /** One geometry per material of each part, in the glider's own space (glTF: +Y up, −Z ahead). */
  parts: Record<GliderPartName, { geo: BufferGeometry; mat: string }[]>;
  /** The sail's painted maps: colour (sRGB), normal, and packed occlusion / roughness / owner. */
  maps: { c: Texture; n: Texture; m: Texture };
}

const isGlb = (buf: ArrayBuffer): boolean => buf.byteLength >= 12 && new DataView(buf).getUint32(0, true) === 0x46546c67;

function fallback(reason: string): null {
  console.warn(`[assets] glider ${reason}. FALLBACK: the simple procedural wing is drawn (public/models/glider.glb, built by art/scripts/sunwater/glider.py).`);
  return null;
}

/**
 * The Canopy Glide wing: `public/models/glider.glb` and its sail's maps in `public/textures/glider/`. Never fatal: without
 * them the old procedural wing is drawn.
 */
export async function loadGlider(anisotropy = 8): Promise<GliderAsset | null> {
  try {
    const base = import.meta.env.BASE_URL;
    const res = await fetch(`${base}models/glider.glb`);
    if (!res.ok) return fallback(`model is missing (HTTP ${res.status})`);
    const buf = await res.arrayBuffer();
    if (!isGlb(buf)) return fallback('model is missing (the server did not return a GLB)');
    const [{ GLTFLoader }, { DRACOLoader }] = await Promise.all([
      import('three/examples/jsm/loaders/GLTFLoader.js'),
      import('three/examples/jsm/loaders/DRACOLoader.js'),
    ]);
    const draco = new DRACOLoader();
    const tex = new TextureLoader();
    const load = async (k: 'c' | 'n' | 'm'): Promise<Texture> => {
      const t = await tex.loadAsync(`${base}textures/glider/sail_${k}.webp`);
      // The uvs are glTF's (v down the image), as the exporter wrote them.
      t.flipY = false;
      t.anisotropy = anisotropy;
      if (k === 'c') t.colorSpace = SRGBColorSpace;
      t.needsUpdate = true;
      return t;
    };
    const [gltf, c, n, m] = await Promise.all([new GLTFLoader().setDRACOLoader(draco).parseAsync(buf, ''), load('c'), load('n'), load('m')]);
    draco.dispose();
    const parts = { GliderSail: [], GliderRibs: [], GliderFrame: [], GliderBar: [] } as GliderAsset['parts'];
    gltf.scene.updateMatrixWorld(true);
    for (const name of GLIDER_PARTS) {
      const node = gltf.scene.getObjectByName(name);
      if (!node) return fallback(`model has no ${name}`);
      node.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const geo = mesh.geometry.clone();
        geo.applyMatrix4(mesh.matrixWorld);
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        parts[name].push({ geo, mat: mat?.name ?? '' });
      });
    }
    console.info(`[assets] glider.glb loaded (${(buf.byteLength / 1024).toFixed(0)} kB)`);
    return { parts, maps: { c, n, m } };
  } catch (err) {
    return fallback(`could not be loaded (${(err as Error).message})`);
  }
}
