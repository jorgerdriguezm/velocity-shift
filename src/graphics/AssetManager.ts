import { Box3, Material, Mesh, Vector3, type Object3D } from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { applyCurvedWorld } from '../render/CurvedWorld';

export interface LoadedAssets {
  runner: GLTF | null;
  train: GLTF | null;
}

const BASE = import.meta.env.BASE_URL;
const GLB_MAGIC = 0x46546c67; // 'glTF' little-endian

/**
 * Optional drop-in hero models. Looks for /models/runner.glb and /models/train.glb; anything missing
 * (or served as an HTML fallback by the dev server) silently falls back to the procedural meshes.
 */
export class AssetManager {
  private readonly loader: GLTFLoader;

  constructor() {
    // r187's DRACOLoader bundles its own wasm decoder (via import.meta.url) — no decoder path needed.
    const draco = new DRACOLoader();
    this.loader = new GLTFLoader();
    this.loader.setDRACOLoader(draco);
  }

  async loadAll(): Promise<LoadedAssets> {
    const [runner, train] = await Promise.all([this.tryLoad('models/runner.glb'), this.tryLoad('models/train.glb')]);
    AssetManager.logGuide(runner, train);
    return { runner, train };
  }

  private async tryLoad(path: string): Promise<GLTF | null> {
    const url = `${BASE}${path}`;
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      if (buf.byteLength < 12 || new DataView(buf).getUint32(0, true) !== GLB_MAGIC) return null;
      const gltf = await this.loader.parseAsync(buf, url.slice(0, url.lastIndexOf('/') + 1));
      console.info(`[assets] loaded ${path}: ${gltf.animations.length} clip(s) [${gltf.animations.map((a) => a.name).join(', ')}]`);
      return gltf;
    } catch (err) {
      console.warn(`[assets] ${path} present but failed to load — using procedural fallback.`, err);
      return null;
    }
  }

  /**
   * Prepare an imported model for this renderer: curved-world projection, Fresnel rim,
   * shadows, and normalisation so its size along `axis` equals `target` with its base at y = 0
   * and its footprint centred on x/z = 0.
   */
  static prepare(root: Object3D, axis: 'y' | 'z', target: number, rim = true): void {
    root.updateMatrixWorld(true);
    const box = new Box3().setFromObject(root);
    const size = box.getSize(new Vector3());
    const len = axis === 'y' ? size.y : size.z;
    const s = len > 1e-4 ? target / len : 1;
    root.scale.multiplyScalar(s);
    root.updateMatrixWorld(true);
    box.setFromObject(root);
    const c = box.getCenter(new Vector3());
    root.position.x -= c.x;
    root.position.z -= c.z;
    root.position.y -= box.min.y;
    const seen = new Set<Material>();
    root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      m.receiveShadow = !rim;
      m.frustumCulled = false;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        if (seen.has(mat)) continue;
        seen.add(mat);
        applyCurvedWorld(mat, { rim });
      }
    });
  }

  static logGuide(runner: GLTF | null, train: GLTF | null): void {
    const ok = (b: unknown): string => (b ? '✅ loaded' : '— not found, using procedural fallback');
    console.groupCollapsed(
      '%c VELOCITY SHIFT %c hero model pipeline — drop GLBs into /public/models/',
      'background:#ff3fa4;color:#fff;font-weight:900;padding:2px 6px;border-radius:3px',
      'color:#3ff7ff',
    );
    console.log(`runner.glb  ${ok(runner)}`);
    console.log(`train.glb   ${ok(train)}`);
    console.log(
      [
        'runner.glb — rigged humanoid (Mixamo / Tripo3D / any glTF 2.0):',
        '  • Facing −Z (away from the camera), feet at y = 0. Height is auto-normalised to 1.8 m.',
        '  • Animation clips matched by case-insensitive substring: "Idle", "Run", "Jump", "Roll", "Stumble".',
        '    (Mixamo: rename "mixamo.com" takes to these names when exporting / in Blender.)',
        '  • Optional bone named like "Neck" or "Head" anchors the scarf trail; otherwise it uses +1.5 m.',
        '  • Missing Roll → procedural forward flip is applied to the whole model.',
        'train.glb — one car, length along Z (auto-normalised to 12 m), wheels at y = 0, front toward −Z.',
        'Draco-compressed files are supported (decoder is bundled by Vite).',
        'All materials get the curved-world projection, Fresnel rim light and shadows automatically.',
      ].join('\n'),
    );
    console.groupEnd();
  }
}
