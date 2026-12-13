import { Box3, Group, Vector3, type AnimationClip, type Object3D } from 'three';

/** What the rig needs to know about the model beyond its meshes (all lengths in model units before scaling). */
export interface ExplorerMeta {
  /** Uniform scale applied to reach the target height. */
  scale: number;
  /** Rest-pose height and lowest point after normalisation (m). */
  height: number;
  minY: number;
  /** Which way the toes point in the rest pose; the game expects '-Z'. */
  facing: '-Z' | '+Z' | 'unknown';
  /** `Explorer_LOD0`, `Explorer_LOD1` … (the whole scene if the file has no such nodes). */
  lods: Object3D[];
  /** Fraction of the Run clip each foot is planted for, and how far the ball of the foot travels while planted. */
  runStance: number;
  runStride: number;
  /** Centre of the Roll tuck above the feet / behind the origin, and its reach to the floor every 15° of somersault. */
  rollPivot: [number, number] | null;
  rollSupport: number[] | null;
  /** Number of `Scarf_NN` bones (0: the model has no scarf of its own). */
  scarfBones: number;
  /** How far the mantle is deepened toward leather before the wardrobe colour is applied. */
  mantleDeepen: number;
  /** Material names as authored (the rig swaps them for the game's own materials). */
  materials: string[];
  /** Expected clips the file does not have. */
  missingClips: string[];
}

export interface ExplorerAsset {
  scene: Object3D;
  clips: AnimationClip[];
  meta?: ExplorerMeta;
}

const TARGET_HEIGHT = 1.5;
const CLIPS = ['Idle', 'Run', 'Jump', 'Fall', 'Roll', 'Glide'];

/** Dev builds and `?debug` sessions are told loudly when the hero falls back to the procedural body. */
function loud(): boolean {
  if (import.meta.env.DEV) return true;
  try {
    return new URLSearchParams(location.search).has('debug');
  } catch {
    return false;
  }
}

function fallback(reason: string, err?: unknown): null {
  const msg = `[assets] explorer.glb ${reason}. FALLBACK: the procedural explorer is on screen, not the authored model (public/models/explorer.glb, built by art/scripts/build_explorer.py).`;
  if (err !== undefined) console.warn(msg, err);
  else if (loud()) console.warn(msg);
  return null;
}

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const nums = (v: unknown): number[] | null => (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'number') ? (v as number[]) : null);

/**
 * The hero model, `public/models/explorer.glb`: a rigged character facing −Z with clips named
 * `Idle`, `Run`, `Jump`, `Fall`, `Roll` and `Glide` (matched case-insensitively by substring). It is
 * scaled so the rest pose is 1.5 m tall with its feet at y = 0. Returns null (and the procedural
 * explorer is used) if the file is missing or unusable; dev builds and `?debug` sessions say so
 * with a console warning.
 */
export async function loadExplorer(): Promise<ExplorerAsset | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}models/explorer.glb`);
    if (!res.ok) return fallback(`is missing (HTTP ${res.status})`);
    const buf = await res.arrayBuffer();
    // A dev server answers a missing file with index.html: check for the GLB magic ("glTF").
    if (buf.byteLength < 12 || new DataView(buf).getUint32(0, true) !== 0x46546c67) return fallback('is missing (the server did not return a GLB)');
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const gltf = await new GLTFLoader().parseAsync(buf, '');
    const scene = gltf.scene;
    scene.updateMatrixWorld(true);

    const lods: Object3D[] = [];
    for (let i = 0; i < 4; i++) {
      const o = scene.getObjectByName(`Explorer_LOD${i}`);
      if (!o) break;
      lods.push(o);
    }
    // Measure the full-detail mesh in its rest pose (a skinned mesh's box follows its bones).
    const subject = lods[0] ?? scene;
    const box = new Box3().setFromObject(subject);
    const size = box.getSize(new Vector3());
    if (!(size.y > 0.001)) return fallback('has no measurable geometry');
    const k = TARGET_HEIGHT / size.y;
    scene.scale.setScalar(k);
    scene.position.set(0, -box.min.y * k, 0);
    const wrap = new Group();
    wrap.name = 'ExplorerModel';
    wrap.add(scene);
    wrap.updateMatrixWorld(true);
    const after = new Box3().setFromObject(subject);

    let facing: ExplorerMeta['facing'] = 'unknown';
    const toe = scene.getObjectByName('Toe_L') ?? scene.getObjectByName('Toe_R');
    const foot = scene.getObjectByName('Foot_L') ?? scene.getObjectByName('Foot_R');
    if (toe && foot) {
      const dz = toe.getWorldPosition(new Vector3()).z - foot.getWorldPosition(new Vector3()).z;
      if (Math.abs(dz) > 0.01) facing = dz < 0 ? '-Z' : '+Z';
    }

    let extras: Record<string, unknown> = {};
    scene.traverse((o) => {
      if (typeof o.userData.vs_run_stride === 'number') extras = o.userData as Record<string, unknown>;
    });
    const materials: string[] = [];
    scene.traverse((o) => {
      const m = (o as { material?: { name?: string } | { name?: string }[] }).material;
      for (const one of Array.isArray(m) ? m : m ? [m] : []) if (one.name && !materials.includes(one.name)) materials.push(one.name);
    });
    let scarfBones = 0;
    while (scene.getObjectByName(`Scarf_${String(scarfBones + 1).padStart(2, '0')}`)) scarfBones++;
    const names = gltf.animations.map((c) => c.name.toLowerCase());
    const pivot = nums(extras.vs_roll_pivot);
    const meta: ExplorerMeta = {
      scale: k,
      height: after.max.y - after.min.y,
      minY: after.min.y,
      facing,
      lods,
      runStance: num(extras.vs_run_stance, 0),
      runStride: num(extras.vs_run_stride, 0),
      rollPivot: pivot && pivot.length >= 2 ? [pivot[0], pivot[1]] : null,
      rollSupport: nums(extras.vs_roll_support),
      scarfBones,
      mantleDeepen: num(extras.vs_mantle_deepen, 0.3),
      materials,
      missingClips: CLIPS.filter((c) => !names.some((n) => n.includes(c.toLowerCase()))),
    };
    if (loud()) {
      if (meta.missingClips.length) console.warn(`[assets] explorer.glb has no ${meta.missingClips.join(', ')} clip: those states fall back to the nearest clip it does have.`);
      if (facing === '+Z') console.warn('[assets] explorer.glb faces +Z; the game expects −Z (she will run backwards). No fallback is applied for this.');
    }
    console.info(
      `[assets] explorer.glb loaded: ${meta.height.toFixed(3)} m tall, feet at y=${meta.minY.toFixed(3)}, facing ${facing}, ${lods.length} LOD(s), ` +
        `${gltf.animations.length} clips (${gltf.animations.map((c) => `${c.name} ${c.duration.toFixed(2)}s`).join(', ')})`,
    );
    return { scene: wrap, clips: gltf.animations, meta };
  } catch (err) {
    return fallback('could not be used', err);
  }
}
