import { Box3, BufferAttribute, Group, Vector3, type AnimationClip, type BufferGeometry, type Mesh, type Object3D } from 'three';
import { reviewExplorer, reviewHatOff } from '../config/Review';
import { parseFace, type FaceData } from '../player/ExplorerFace';

/** What the rig needs to know about the model beyond its meshes (all lengths in model units before scaling). */
export interface ExplorerMeta {
  /** Uniform scale applied to reach the target height. */
  scale: number;
  /** Rest-pose height over everything she wears, hat included, and lowest point after normalisation (m). */
  height: number;
  /** Her own height: the top of her head (skin and hair), the hat not counted (m). */
  bodyHeight: number;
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
  /** Eyes, lids and brows the game can move (null: a face that does not move). */
  face: FaceData | null;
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
  const msg = `[assets] explorer.glb ${reason}. FALLBACK: the procedural explorer is on screen, not the authored model (public/models/explorer.glb, built by art/scripts/p3/run.sh).`;
  if (err !== undefined) console.warn(msg, err);
  else if (loud()) console.warn(msg);
  return null;
}

const isGlb = (buf: ArrayBuffer): boolean => buf.byteLength >= 12 && new DataView(buf).getUint32(0, true) === 0x46546c67;

/** Whether the GLB's JSON chunk asks for the Draco mesh decoder. */
function usesDraco(buf: ArrayBuffer): boolean {
  const view = new DataView(buf);
  if (buf.byteLength < 20 || view.getUint32(16, true) !== 0x4e4f534a) return false;
  const json = new TextDecoder().decode(new Uint8Array(buf, 20, Math.min(view.getUint32(12, true), buf.byteLength - 20)));
  return /"extensionsRequired"\s*:\s*\[[^\]]*KHR_draco_mesh_compression/.test(json) || /"extensionsUsed"\s*:\s*\[[^\]]*KHR_draco_mesh_compression/.test(json);
}

/**
 * Review only (`?hat=0`, the H2E look study): take the hat off. The model marks the hat's vertices
 * (`_VSHAT`) and carries, for the hair gathered under it, the way back to the hair as sculpted
 * (`_VSFREE`, an offset) and its shading (`_VSFREEN`, the normal there); both are in the modelling
 * program's axes (z up), hence the swaps.
 */
function hatOff(lod: Object3D): void {
  lod.traverse((o) => {
    const g = (o as Mesh).geometry as BufferGeometry | undefined;
    const hat = g?.getAttribute('_vshat');
    const free = g?.getAttribute('_vsfree');
    const freeN = g?.getAttribute('_vsfreen');
    if (!g || !hat) return;
    const index = g.getIndex();
    if (index) {
      const keep: number[] = [];
      for (let i = 0; i < index.count; i += 3) {
        const a = index.getX(i);
        if (hat.getX(a) < 0.5) keep.push(a, index.getX(i + 1), index.getX(i + 2));
      }
      g.setIndex(keep);
    }
    const pos = g.getAttribute('position') as BufferAttribute;
    const nor = g.getAttribute('normal') as BufferAttribute | undefined;
    if (free) {
      for (let i = 0; i < pos.count; i++) {
        const x = free.getX(i);
        const y = free.getY(i);
        const z = free.getZ(i);
        if (x === 0 && y === 0 && z === 0) continue;
        pos.setXYZ(i, pos.getX(i) + x, pos.getY(i) + z, pos.getZ(i) - y);
        if (nor && freeN) nor.setXYZ(i, freeN.getX(i), freeN.getZ(i), -freeN.getY(i));
      }
      pos.needsUpdate = true;
      if (nor) nor.needsUpdate = true;
    }
    g.computeBoundingBox();
    g.computeBoundingSphere();
  });
}

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const nums = (v: unknown): number[] | null => (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'number') ? (v as number[]) : null);

/**
 * The hero model, `public/models/explorer.glb`: a rigged character facing −Z with clips named
 * `Idle`, `Run`, `Jump`, `Fall`, `Roll` and `Glide` (matched case-insensitively by substring). It is
 * scaled so the rest pose is 1.5 m tall with its feet at y = 0 (a model that names its own reference height,
 * `vs_ref_height`, keeps the body at the size that reference gives it, whatever hat it wears). Returns null (and the procedural
 * explorer is used) if the file is missing or unusable; dev builds and `?debug` sessions say so
 * with a console warning.
 */
export async function loadExplorer(): Promise<ExplorerAsset | null> {
  try {
    // Review builds only (see config/Review.ts): the characters to compare with are files of their own; if
    // one is not there the game's character is loaded, as always.
    const variant = reviewExplorer();
    let res = await fetch(`${import.meta.env.BASE_URL}models/${variant === 'current' ? 'explorer.glb' : `explorer-${variant}.glb`}`);
    let buf = res.ok ? await res.arrayBuffer() : new ArrayBuffer(0);
    if (variant !== 'current' && !isGlb(buf)) {
      console.warn(`[assets] ?explorer=${variant}: review/models/explorer-${variant}.glb is missing. FALLBACK: the game's character is on screen.`);
      res = await fetch(`${import.meta.env.BASE_URL}models/explorer.glb`);
      buf = res.ok ? await res.arrayBuffer() : new ArrayBuffer(0);
    }
    if (!res.ok) return fallback(`is missing (HTTP ${res.status})`);
    // A dev server answers a missing file with index.html: check for the GLB magic ("glTF").
    if (!isGlb(buf)) return fallback('is missing (the server did not return a GLB)');
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const loader = new GLTFLoader();
    // A compressed model says so in its header; only then is the decoder (already in the bundle for the
    // world's models) fetched for it.
    let draco: { dispose(): void } | null = null;
    if (usesDraco(buf)) {
      const { DRACOLoader } = await import('three/examples/jsm/loaders/DRACOLoader.js');
      const d = new DRACOLoader();
      loader.setDRACOLoader(d);
      draco = d;
    }
    const gltf = await loader.parseAsync(buf, '');
    draco?.dispose();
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
    // A variant of the approved model (a taller hat, say) names the height the 1.5 m applies to, so
    // that her body, stride and reach stay exactly the size they were.
    let refHeight = 0;
    scene.traverse((o) => {
      if (typeof o.userData.vs_ref_height === 'number') refHeight = o.userData.vs_ref_height as number;
    });
    const k = TARGET_HEIGHT / (refHeight > 0.001 ? refHeight : size.y);
    if (reviewHatOff()) lods.forEach(hatOff);
    scene.scale.setScalar(k);
    scene.position.set(0, -box.min.y * k, 0);
    const wrap = new Group();
    wrap.name = 'ExplorerModel';
    wrap.add(scene);
    wrap.updateMatrixWorld(true);
    const after = new Box3().setFromObject(subject);
    const own = new Box3();
    subject.traverse((o) => {
      const m = (o as Mesh).material as { name?: string } | undefined;
      if (m && !Array.isArray(m) && /skin|hair|head/i.test(m.name ?? '')) own.expandByObject(o);
    });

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
      bodyHeight: (own.isEmpty() ? after.max.y : own.max.y) - after.min.y,
      minY: after.min.y,
      facing,
      lods,
      runStance: num(extras.vs_run_stance, 0),
      runStride: num(extras.vs_run_stride, 0),
      rollPivot: pivot && pivot.length >= 2 ? [pivot[0], pivot[1]] : null,
      rollSupport: nums(extras.vs_roll_support),
      scarfBones,
      mantleDeepen: num(extras.vs_mantle_deepen, 0.3),
      face: parseFace(extras.vs_face),
      materials,
      missingClips: CLIPS.filter((c) => !names.some((n) => n.includes(c.toLowerCase()))),
    };
    if (loud()) {
      if (meta.missingClips.length) console.warn(`[assets] explorer.glb has no ${meta.missingClips.join(', ')} clip: those states fall back to the nearest clip it does have.`);
      if (facing === '+Z') console.warn('[assets] explorer.glb faces +Z; the game expects −Z (she will run backwards). No fallback is applied for this.');
    }
    console.info(
      `[assets] explorer.glb loaded: ${meta.bodyHeight.toFixed(3)} m tall (${meta.height.toFixed(3)} with the hat), feet at y=${meta.minY.toFixed(3)}, facing ${facing}, ${lods.length} LOD(s), ` +
        `${gltf.animations.length} clips (${gltf.animations.map((c) => `${c.name} ${c.duration.toFixed(2)}s`).join(', ')})`,
    );
    return { scene: wrap, clips: gltf.animations, meta };
  } catch (err) {
    return fallback('could not be used', err);
  }
}
