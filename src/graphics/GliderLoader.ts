import { ImageLoader, SRGBColorSpace, Texture, type BufferGeometry, type Mesh } from 'three';
import { download, isGlb, packIndex, parseGlb, type Meter } from './Stream';

/** The four parts of the authored wing (art/scripts/sunwater/glider.py), each as it moves. */
export type GliderPartName = 'GliderSail' | 'GliderRibs' | 'GliderFrame' | 'GliderBar';
export const GLIDER_PARTS: readonly GliderPartName[] = ['GliderSail', 'GliderRibs', 'GliderFrame', 'GliderBar'];

export interface GliderAsset {
  /** One geometry per material of each part, in the glider's own space (glTF: +Y up, −Z ahead). */
  parts: Record<GliderPartName, { geo: BufferGeometry; mat: string }[]>;
  /** The sail's painted maps: colour (sRGB), normal, and packed occlusion / roughness / owner. */
  maps: { c: Texture; n: Texture; m: Texture };
  /** Fetch the pictures of those maps: behind the home page, where the wing is not out, and before a run begins. */
  paint: (upload: (t: Texture) => void, meter?: Meter) => Promise<void>;
}

/** The sail's pictures, by path under the base. */
export const SAILS = ['c', 'n', 'm'].map((k) => `textures/glider/sail_${k}.webp`);

function fallback(reason: string): null {
  console.warn(`[assets] glider ${reason}. FALLBACK: the simple procedural wing is drawn (public/models/glider.glb, built by art/scripts/sunwater/glider.py).`);
  return null;
}

/**
 * The Canopy Glide wing: `public/models/glider.glb` and its sail's maps in `public/textures/glider/`. Never fatal: without
 * them the old procedural wing is drawn.
 */
export async function loadGlider(meter?: Meter, anisotropy = 8): Promise<GliderAsset | null> {
  try {
    const base = import.meta.env.BASE_URL;
    meter?.expect(packIndex.sizes['models/glider.glb']);
    const buf = await download(`${base}models/glider.glb`, meter);
    if (!isGlb(buf)) return fallback('model is missing (the server did not return a GLB)');
    const gltf = await parseGlb(buf);
    const map = (k: 'c' | 'n' | 'm'): Texture => {
      const t = new Texture();
      t.name = `sail_${k}`;
      // The uvs are glTF's (v down the image), as the exporter wrote them.
      t.flipY = false;
      t.anisotropy = anisotropy;
      if (k === 'c') t.colorSpace = SRGBColorSpace;
      return t;
    };
    const maps = { c: map('c'), n: map('n'), m: map('m') };
    const paint: GliderAsset['paint'] = async (upload, m) => {
      await Promise.all(
        Object.values(maps).map(async (t) => {
          const file = `textures/glider/${t.name}.webp`;
          for (let n = 0; ; n++)
            try {
              t.image = await new ImageLoader().loadAsync(`${base}${file}`);
              break;
            } catch {
              if (n >= 3) return void console.warn(`[assets] ${file} could not be loaded: the wing is drawn without it`);
              await new Promise((ok) => setTimeout(ok, 1000 * 2 ** n));
            }
          t.needsUpdate = true;
          upload(t);
          m?.add(packIndex.sizes[file]);
        }),
      );
    };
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
    return { parts, maps, paint };
  } catch (err) {
    return fallback(`could not be loaded (${(err as Error).message})`);
  }
}
