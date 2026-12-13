import { Box3, Group, Vector3, type AnimationClip, type Object3D } from 'three';

export interface ExplorerAsset {
  scene: Object3D;
  clips: AnimationClip[];
}

const TARGET_HEIGHT = 1.5;

/**
 * The hero model, `public/models/explorer.glb`: a rigged character facing −Z with clips whose names
 * contain `idle`, `run`, `jump`, `fall`, `roll` and `glide`. It is scaled to 1.5 m with its feet at
 * y = 0. Returns null (and the procedural explorer is used) if the file is missing or unusable.
 */
export async function loadExplorer(): Promise<ExplorerAsset | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}models/explorer.glb`);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    // A dev server answers a missing file with index.html: check for the GLB magic ("glTF").
    if (buf.byteLength < 12 || new DataView(buf).getUint32(0, true) !== 0x46546c67) return null;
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
    console.info(`[assets] explorer.glb loaded (${gltf.animations.length} clips: ${gltf.animations.map((c) => c.name).join(', ')})`);
    return { scene: wrap, clips: gltf.animations };
  } catch (err) {
    console.warn('[assets] explorer.glb could not be used; keeping the built-in explorer.', err);
    return null;
  }
}
