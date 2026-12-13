import { Box3, Group, Vector3, type AnimationClip, type Object3D } from 'three';

export interface ExplorerAsset {
  scene: Object3D;
  clips: AnimationClip[];
}

const TARGET_HEIGHT = 1.5;

/**
 * Optional hero model. If `public/models/explorer.glb` exists it replaces the procedural explorer:
 * a rigged, Mixamo-compatible character facing −Z, with clips whose names contain `idle`, `run`,
 * `jump`, `roll` and (optionally) `glide` / `fall`. It is scaled to 1.5 m with its feet at y = 0.
 *
 * The loader itself is only downloaded when the file is really there, so the game ships without it.
 */
export class AssetManager {
  explorer: ExplorerAsset | null = null;

  async loadAll(): Promise<void> {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}models/explorer.glb`);
      if (!res.ok) return;
      const buf = await res.arrayBuffer();
      // A dev server answers a missing file with index.html: check for the GLB magic ("glTF").
      if (buf.byteLength < 12 || new DataView(buf).getUint32(0, true) !== 0x46546c67) return;
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      const scene = gltf.scene;
      const box = new Box3().setFromObject(scene);
      const size = box.getSize(new Vector3());
      const k = TARGET_HEIGHT / Math.max(0.001, size.y);
      scene.scale.setScalar(k);
      scene.position.set(0, 0, 0);
      const wrap = new Group();
      scene.position.y = -box.min.y * k;
      wrap.add(scene);
      this.explorer = { scene: wrap, clips: gltf.animations };
      console.info(`[assets] explorer.glb loaded (${gltf.animations.length} clips: ${gltf.animations.map((c) => c.name).join(', ')})`);
    } catch (err) {
      console.warn('[assets] explorer.glb could not be used; keeping the built-in explorer.', err);
    }
  }
}
