import {
  AnimationMixer,
  Bone,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  DynamicDrawUsage,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  RGBAFormat,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Uint16BufferAttribute,
  Float32BufferAttribute,
  Vector2,
  Vector3,
  type AnimationAction,
  type Material,
  type Object3D,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Tuning } from '../config/Tuning';
import { clamp, damp, smoothstep, TAU } from '../core/MathUtil';
import type { FrameTime, GameContext, System } from '../core/Types';
import type { Fx } from '../fx/Fx';
import type { ExplorerAsset } from '../graphics/AssetManager';
import type { ExplorerMeta } from '../graphics/ExplorerLoader';
import { CLOAKS, GLIDERS, styleById } from '../meta/Styles';
import { patch } from '../render/CurvedWorld';
import { Geo, type Part } from '../render/Geo';
import { Mats } from '../render/Materials';
import type { Renderer } from '../render/Renderer';

/** Height of the somersault pivot above the feet. */
const PIV = 0.62;
const SCARF_N = 14;
const SCARF_L = 0.075;

// Proportions (m, feet at 0, facing −Z).
const HIP_Y = 0.84;
const HIP_X = 0.095;
const THIGH = 0.4;
const SHIN = 0.37;
const ANKLE = 0.07;
const SPINE_Y = 0.98;
const CHEST_Y = 1.16;
const SHOULDER_Y = 1.3;
const SHOULDER_X = 0.205;
const UPPER = 0.27;
const FORE = 0.24;
const NECK_Y = 1.36;
const HEAD_Y = 1.5;

const SKIN = 0xe2a982;
const HAIR = 0x3a261b;
const HAT = 0xc7a26b;
const HAT_BAND = 0x5b3a24;
const SHIRT = 0xf0e4c8;
const TROUSERS = 0x6f5d45;
const BOOT = 0x4e3221;
const LEATHER = 0x5f3c25;
const CANVAS = 0x6d6b46;
const BRASS = 0xc99a45;
const BEDROLL = 0xa9583f;

/** Bone indices. */
const B = {
  root: 0,
  hips: 1,
  spine: 2,
  chest: 3,
  neck: 4,
  head: 5,
  shL: 6,
  elL: 7,
  haL: 8,
  shR: 9,
  elR: 10,
  haR: 11,
  thL: 12,
  knL: 13,
  ftL: 14,
  thR: 15,
  knR: 16,
  ftR: 17,
} as const;

/** Colour slots that follow the cloak style. */
const SLOT_NONE = 0;
const SLOT_JACKET = 1;

interface Piece {
  bone: number;
  slot?: number;
}

/**
 * Builds the explorer as one skinned mesh: every piece is modelled in the bind pose and bound
 * rigidly to one bone, with round caps at the joints so bends stay clean. One draw call (plus its
 * shadow), one material, and a silhouette that reads from behind: wide-brim hat, scarf, backpack
 * with a rolled blanket, jacket, belt, rolled sleeves, gloves and boots.
 */
function buildBody(): { geo: BufferGeometry; slots: Uint8Array; shade: Float32Array } {
  const geo = new Geo();
  const bones: number[] = [];
  const slots: number[] = [];
  const put = (src: BufferGeometry, color: number, o: Part, p: Piece): void => {
    const before = geo.count;
    geo.add(src, color, o);
    for (let i = before; i < geo.count; i++) {
      bones.push(p.bone);
      slots.push(p.slot ?? SLOT_NONE);
    }
  };
  const vgrad = (dark: number) => (_x: number, _y: number, _z: number, _nx: number, ny: number, _nz: number, out: Color): void => {
    out.multiplyScalar(1 - dark * Math.max(0, -ny));
  };

  // ---- Head -----------------------------------------------------------------------------------
  put(new SphereGeometry(0.128, 20, 14), SKIN, { at: [0, HEAD_Y, 0], scale: [0.96, 1.06, 1] }, { bone: B.head });
  put(new SphereGeometry(0.135, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), HAIR, { at: [0, HEAD_Y + 0.008, 0.012], scale: [1, 1.04, 1.03], rot: [0.35, 0, 0] }, { bone: B.head });
  put(new CapsuleGeometry(0.045, 0.07, 4, 8), HAIR, { at: [0, HEAD_Y - 0.06, 0.12], rot: [0.5, 0, 0] }, { bone: B.head });
  for (const s of [-1, 1]) {
    put(new SphereGeometry(0.03, 8, 6), SKIN, { at: [s * 0.122, HEAD_Y - 0.01, 0.005], scale: [0.6, 1, 0.9] }, { bone: B.head });
    put(new SphereGeometry(0.016, 8, 6), 0x23170f, { at: [s * 0.046, HEAD_Y + 0.01, -0.118] }, { bone: B.head });
    put(new BoxGeometry(0.04, 0.008, 0.01), HAIR, { at: [s * 0.047, HEAD_Y + 0.045, -0.12], rot: [0, 0, s * -0.15] }, { bone: B.head });
  }
  put(new SphereGeometry(0.02, 8, 6), 0xd99a74, { at: [0, HEAD_Y - 0.02, -0.13] }, { bone: B.head });
  // Hat: a slightly drooping brim, a pinched crown and a leather band.
  const brim = new LatheGeometry(
    [
      [0.0, 0.0],
      [0.15, 0.004],
      [0.26, -0.012],
      [0.31, -0.035],
      [0.315, -0.05],
      [0.3, -0.045],
      [0.25, -0.024],
      [0.15, -0.012],
      [0.0, -0.012],
    ].map(([a, b]) => new Vector2(a, b)),
    28,
  );
  put(brim, HAT, { at: [0, HEAD_Y + 0.1, 0.005], rot: [-0.06, 0, 0], paint: vgrad(0.3) }, { bone: B.head });
  const crown = new LatheGeometry(
    [
      [0.0, 0.0],
      [0.145, 0.0],
      [0.15, 0.06],
      [0.13, 0.13],
      [0.09, 0.155],
      [0.0, 0.14],
    ].map(([a, b]) => new Vector2(a, b)),
    20,
  );
  put(crown, HAT, { at: [0, HEAD_Y + 0.1, 0.005], scale: [1, 1, 1.08] }, { bone: B.head });
  put(new CylinderGeometry(0.151, 0.152, 0.04, 20, 1, true), HAT_BAND, { at: [0, HEAD_Y + 0.125, 0.005], scale: [1, 1, 1.08] }, { bone: B.head });
  put(new CylinderGeometry(0.048, 0.055, 0.12, 10), SKIN, { at: [0, NECK_Y - 0.01, 0.01] }, { bone: B.neck });

  // ---- Torso: shirt collar, jacket, belt ------------------------------------------------------
  const jacket = new LatheGeometry(
    [
      [0.0, 0.86],
      [0.158, 0.86],
      [0.17, 0.92],
      [0.168, 1.0],
      [0.19, 1.12],
      [0.2, 1.22],
      [0.18, 1.3],
      [0.1, 1.345],
      [0.0, 1.35],
    ].map(([a, b]) => new Vector2(a, b)),
    18,
  );
  put(jacket, 0xffffff, { scale: [1, 1, 0.72], paint: vgrad(0.25) }, { bone: B.chest, slot: SLOT_JACKET });
  put(new CylinderGeometry(0.075, 0.09, 0.07, 12), SHIRT, { at: [0, 1.345, -0.005] }, { bone: B.chest });
  put(new BoxGeometry(0.06, 0.2, 0.02), SHIRT, { at: [0, 1.25, -0.145] }, { bone: B.chest });
  put(new CylinderGeometry(0.168, 0.165, 0.065, 18), LEATHER, { at: [0, 0.905, 0], scale: [1, 1, 0.75] }, { bone: B.spine });
  put(new BoxGeometry(0.06, 0.05, 0.02), BRASS, { at: [0, 0.905, -0.125] }, { bone: B.spine });
  put(new RoundedBoxGeometry(0.08, 0.09, 0.05, 1, 0.015), LEATHER, { at: [0.15, 0.87, -0.04], rot: [0, 0.5, 0] }, { bone: B.spine });
  // Strap across the chest to the backpack.
  for (const s of [-1, 1]) put(new BoxGeometry(0.045, 0.34, 0.02), LEATHER, { at: [s * 0.11, 1.17, -0.142], rot: [0.08, 0, s * 0.1] }, { bone: B.chest });
  // Backpack and bedroll.
  put(new RoundedBoxGeometry(0.3, 0.36, 0.16, 2, 0.045), CANVAS, { at: [0, 1.12, 0.2], paint: vgrad(0.3) }, { bone: B.chest });
  put(new RoundedBoxGeometry(0.31, 0.12, 0.17, 2, 0.035), 0x58563a, { at: [0, 1.26, 0.205] }, { bone: B.chest });
  put(new RoundedBoxGeometry(0.2, 0.12, 0.05, 1, 0.02), 0x5e5c3d, { at: [0, 1.04, 0.29] }, { bone: B.chest });
  put(new BoxGeometry(0.05, 0.04, 0.01), BRASS, { at: [0, 1.22, 0.29] }, { bone: B.chest });
  put(new CylinderGeometry(0.068, 0.068, 0.4, 14), BEDROLL, { at: [0, 1.36, 0.2], rot: [0, 0, Math.PI / 2] }, { bone: B.chest });
  for (const s of [-1, 1]) put(new CylinderGeometry(0.071, 0.071, 0.025, 14), LEATHER, { at: [s * 0.12, 1.36, 0.2], rot: [0, 0, Math.PI / 2] }, { bone: B.chest });

  // ---- Hips and legs ----------------------------------------------------------------------------
  put(new CylinderGeometry(0.16, 0.15, 0.12, 16), TROUSERS, { at: [0, 0.83, 0], scale: [1, 1, 0.78] }, { bone: B.hips });
  for (const s of [-1, 1]) {
    const th = s < 0 ? B.thL : B.thR;
    const kn = s < 0 ? B.knL : B.knR;
    const ft = s < 0 ? B.ftL : B.ftR;
    const x = s * HIP_X;
    put(new CapsuleGeometry(0.072, THIGH - 0.08, 4, 10), TROUSERS, { at: [x, HIP_Y - THIGH / 2, 0] }, { bone: th });
    put(new RoundedBoxGeometry(0.05, 0.08, 0.06, 1, 0.012), 0x655440, { at: [x + s * 0.07, HIP_Y - 0.2, 0], rot: [0, 0, 0] }, { bone: th });
    const knee = HIP_Y - THIGH;
    put(new CapsuleGeometry(0.06, SHIN - 0.1, 4, 10), TROUSERS, { at: [x, knee - SHIN * 0.28, 0] }, { bone: kn });
    // Boot shaft with a turned cuff.
    put(new CylinderGeometry(0.07, 0.066, 0.24, 12), BOOT, { at: [x, ANKLE + 0.12, 0.0], paint: vgrad(0.2) }, { bone: kn });
    put(new CylinderGeometry(0.078, 0.074, 0.045, 12), 0x6a4630, { at: [x, ANKLE + 0.235, 0] }, { bone: kn });
    put(new RoundedBoxGeometry(0.11, 0.085, 0.25, 2, 0.035), BOOT, { at: [x, 0.045, -0.045] }, { bone: ft });
    put(new BoxGeometry(0.112, 0.02, 0.25), 0x2e1f15, { at: [x, 0.008, -0.045] }, { bone: ft });
  }

  // ---- Arms ------------------------------------------------------------------------------------
  for (const s of [-1, 1]) {
    const sh = s < 0 ? B.shL : B.shR;
    const el = s < 0 ? B.elL : B.elR;
    const ha = s < 0 ? B.haL : B.haR;
    const x = s * SHOULDER_X;
    put(new SphereGeometry(0.07, 12, 8), 0xffffff, { at: [x, SHOULDER_Y - 0.02, 0], scale: [1, 0.9, 1] }, { bone: sh, slot: SLOT_JACKET });
    put(new CapsuleGeometry(0.056, UPPER - 0.1, 4, 10), 0xffffff, { at: [x, SHOULDER_Y - UPPER / 2, 0] }, { bone: sh, slot: SLOT_JACKET });
    const elbow = SHOULDER_Y - UPPER;
    put(new CylinderGeometry(0.062, 0.06, 0.06, 12), SHIRT, { at: [x, elbow + 0.02, 0] }, { bone: sh });
    put(new CapsuleGeometry(0.044, FORE - 0.09, 4, 10), SKIN, { at: [x, elbow - FORE / 2 + 0.01, 0] }, { bone: el });
    const wrist = elbow - FORE;
    put(new CylinderGeometry(0.05, 0.047, 0.06, 10), LEATHER, { at: [x, wrist + 0.03, 0] }, { bone: el });
    put(new RoundedBoxGeometry(0.075, 0.1, 0.06, 2, 0.025), LEATHER, { at: [x, wrist - 0.04, -0.005] }, { bone: ha });
    put(new CapsuleGeometry(0.018, 0.04, 3, 6), LEATHER, { at: [x - s * 0.04, wrist - 0.02, -0.03], rot: [0.4, 0, s * 0.6] }, { bone: ha });
  }

  const g = geo.build();
  const n = g.getAttribute('position').count;
  const idx = new Uint16Array(n * 4);
  const w = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    idx[i * 4] = bones[i];
    w[i * 4] = 1;
  }
  g.setAttribute('skinIndex', new Uint16BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new Float32BufferAttribute(w, 4));
  // Remember each vertex's baked shading so a style change only swaps the hue.
  const C = g.getAttribute('color');
  const shade = new Float32Array(n);
  for (let i = 0; i < n; i++) shade[i] = (C.getX(i) + C.getY(i) + C.getZ(i)) / 3;
  return { geo: g, slots: Uint8Array.from(slots), shade };
}

function skeleton(): Bone[] {
  const mk = (x: number, y: number, z: number): Bone => {
    const b = new Bone();
    b.position.set(x, y, z);
    return b;
  };
  // Positions are relative to the parent, in the bind pose.
  const root = mk(0, 0, 0);
  const hips = mk(0, HIP_Y, 0);
  const spine = mk(0, SPINE_Y - HIP_Y, 0);
  const chest = mk(0, CHEST_Y - SPINE_Y, 0);
  const neck = mk(0, NECK_Y - CHEST_Y, 0);
  const head = mk(0, HEAD_Y - 0.1 - NECK_Y, 0);
  const shL = mk(-SHOULDER_X, SHOULDER_Y - CHEST_Y, 0);
  const elL = mk(0, -UPPER, 0);
  const haL = mk(0, -FORE, 0);
  const shR = mk(SHOULDER_X, SHOULDER_Y - CHEST_Y, 0);
  const elR = mk(0, -UPPER, 0);
  const haR = mk(0, -FORE, 0);
  const thL = mk(-HIP_X, 0, 0);
  const knL = mk(0, -THIGH, 0);
  const ftL = mk(0, -(SHIN + 0.0) + ANKLE - (HIP_Y - THIGH - SHIN - ANKLE) * 0, 0);
  const thR = mk(HIP_X, 0, 0);
  const knR = mk(0, -THIGH, 0);
  const ftR = mk(0, ftL.position.y, 0);
  root.add(hips);
  hips.add(spine, thL, thR);
  spine.add(chest);
  chest.add(neck, shL, shR);
  neck.add(head);
  shL.add(elL);
  elL.add(haL);
  shR.add(elR);
  elR.add(haR);
  thL.add(knL);
  knL.add(ftL);
  thR.add(knR);
  knR.add(ftR);
  return [root, hips, spine, chest, neck, head, shL, elL, haL, shR, elR, haR, thL, knL, ftL, thR, knR, ftR];
}

/** The Canopy Glide wing: a curved fabric canopy on brass spars, tinted by the glider style. */
function gliderGeometry(): BufferGeometry {
  const g = new Geo();
  const span = 2.5;
  const chord = 0.95;
  const cols = 16;
  const rows = 4;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= cols; i++) {
      const u = i / cols - 0.5;
      const v = j / rows - 0.5;
      const taper = 1 - Math.abs(u) * 0.55;
      pos.push(u * span, 0.32 - u * u * 0.9 + (v < 0 ? 0.03 : 0) - v * v * 0.08, v * chord * taper + Math.abs(u) * 0.22);
    }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i;
      idx.push(a, a + cols + 1, a + 1, a + 1, a + cols + 1, a + cols + 2);
    }
  const sail = new BufferGeometry();
  sail.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  sail.setIndex(idx);
  sail.computeVertexNormals();
  g.add(sail, 0xffffff, {
    paint: (x, _y, _z, _nx, _ny, _nz, out) => {
      // Panels: alternate stripes so the canopy reads as sewn fabric.
      const k = Math.floor((x / span + 0.5) * 6) % 2;
      out.multiplyScalar(k ? 1 : 0.86);
    },
  });
  g.add(new CylinderGeometry(0.014, 0.014, span * 0.95, 6), 0xc99a45, { at: [0, 0.3, -chord * 0.42], rot: [0, 0, Math.PI / 2] });
  for (const s of [-1, 1]) g.add(new CylinderGeometry(0.008, 0.008, 0.62, 4), 0x5b3a24, { at: [s * 0.32, 0.02, -0.05], rot: [0.2, 0, s * 0.62] });
  g.add(new CylinderGeometry(0.012, 0.012, 0.44, 6), 0xc99a45, { at: [0, -0.24, -0.08], rot: [0, 0, Math.PI / 2] });
  return g.build();
}

/** A soft contact shadow: a radial gradient texture, so the falloff never depends on vertex alpha. */
function blobMesh(): Mesh {
  const N = 64;
  const data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const r = Math.min(1, Math.hypot(i + 0.5 - N / 2, j + 0.5 - N / 2) / (N / 2));
      const o = (j * N + i) * 4;
      data[o] = data[o + 1] = data[o + 2] = 0;
      data[o + 3] = Math.round(255 * 0.78 * Math.pow(1 - r, 1.4));
    }
  const tex = new DataTexture(data, N, N, RGBAFormat);
  tex.needsUpdate = true;
  const g = new PlaneGeometry(1, 1);
  g.rotateX(-Math.PI / 2);
  const m = new Mesh(
    g,
    new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
  return m;
}

// ---- The authored model (public/models/explorer.glb) -------------------------------------------

type ClipKey = 'idle' | 'run' | 'jump' | 'fall' | 'roll' | 'glide';
const CLIP_KEYS: readonly ClipKey[] = ['idle', 'run', 'jump', 'fall', 'roll', 'glide'];
/** Where a state goes when the file has no clip for it. */
const CLIP_FALLBACK: Record<ClipKey, readonly ClipKey[]> = {
  idle: ['run'],
  run: ['idle'],
  jump: ['fall', 'run'],
  fall: ['jump', 'run'],
  roll: ['run'],
  glide: ['fall', 'jump', 'run'],
};
/** The leather the mantle is deepened toward (same constant as the generator). */
const CLOAK_DEEP = 0x4a3122;

interface Collider {
  bone: Object3D;
  inv: Matrix4;
  /** Centre in the model's rest space, radius in model units. */
  c: Vector3;
  r: number;
}

/** The model's own scarf tail: a bone chain steered by the same rope the procedural ribbon uses. */
interface ScarfChain {
  bones: Object3D[];
  parent: Object3D;
  parentRest: Quaternion;
  rest: Quaternion[];
  dir: Vector3[];
  seg: number[];
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  colliders: Collider[];
  live: boolean;
}

interface Model {
  wrap: Object3D;
  meta: ExplorerMeta | null;
  scale: number;
  mixer: AnimationMixer;
  actions: Partial<Record<ClipKey, AnimationAction>>;
  route: Record<ClipKey, ClipKey | null>;
  w: Record<ClipKey, number>;
  lods: Object3D[];
  lod: number;
  meshes: SkinnedMesh[];
  cloth: { color: BufferAttribute; style: BufferAttribute }[];
  spine: Object3D | null;
  chest: Object3D | null;
  head: Object3D | null;
  toeL: Object3D | null;
  toeR: Object3D | null;
  footL: Object3D | null;
  footR: Object3D | null;
  /** Ball of the foot to the tip of the toe, in bone-local units. */
  toeLen: number;
  /** Per skinned mesh: 1 where a vertex belongs to the scarf tail (left out of the body's bounds). */
  tail: Uint8Array[];
  scarf: ScarfChain | null;
  pivotY: number;
  pivotZ: number;
  support: number[] | null;
  stance: number;
  stride: number;
  runPhase: number;
  angle: number;
  lean: number;
  grounded: boolean;
  fresh: boolean;
}

const zero = (): Record<ClipKey, number> => ({ idle: 0, run: 0, jump: 0, fall: 0, roll: 0, glide: 0 });

/** Game materials for the model's surfaces that `Mats` has no entry for (leather, skin, straw). */
const EXTRA = new Map<string, MeshStandardMaterial>();
function surface(key: string, roughness: number, metalness: number, envMapIntensity: number): MeshStandardMaterial {
  let m = EXTRA.get(key);
  if (!m) {
    m = patch(new MeshStandardMaterial({ vertexColors: true, roughness, metalness, envMapIntensity }));
    m.name = `explorer-${key}`;
    EXTRA.set(key, m);
  }
  return m;
}

/**
 * The game material for one of the model's authored materials, by name. Cloth stays matte, leather
 * gets a tighter sheen, brass is the world's metallic brass; all of them take the world's curve,
 * fog and haze through `patch()`, and all read albedo (with the model's baked occlusion) from
 * vertex colour.
 */
function gameMaterial(src: Material): Material {
  const n = src.name.toLowerCase();
  if (n.includes('brass') || n.includes('metal')) return Mats.brass;
  if (n.includes('leather')) return surface('leather', 0.46, 0, 1.0);
  if (n.includes('skin')) return surface('skin', 0.62, 0, 0.7);
  if (n.includes('hat') || n.includes('straw')) return surface('hat', 0.9, 0, 0.7);
  if (n.includes('cloth') || n.includes('fabric')) return Mats.cloth;
  const std = src as Partial<MeshStandardMaterial>;
  return surface(`other-${n}`, typeof std.roughness === 'number' ? std.roughness : 0.8, typeof std.metalness === 'number' ? std.metalness : 0, 0.8);
}

const X_AXIS = new Vector3(1, 0, 0);
/** Clearance of the ball-of-foot and ankle joints above the sole (model units): the floor clamp's feelers. */
const BALL_CLEAR = 0.026;
const ANKLE_CLEAR = 0.06;
const TOE_CLEAR = 0.02;
const _q = new Quaternion();
const _qa = new Quaternion();
const _qb = new Quaternion();
const _qc = new Quaternion();
const _v = new Vector3();
const _va = new Vector3();
const _vb = new Vector3();
const _m4 = new Matrix4();
const _box = new Box3();

/**
 * The explorer, animated procedurally on a bone rig.
 *
 * Nothing here is a keyframe: stride (with knee and elbow bends), lean, bank, the tucked roll, the
 * arms-up glide, the slam and the landing crouch are all functions of the simulation state,
 * smoothed so every change of state blends. The hips are lowered each frame until the lower boot
 * touches the floor, so the feet plant instead of floating or sinking. The Wind-Scarf is a rope
 * dragged behind the neck in world space.
 *
 * Drop a rigged `public/models/explorer.glb` in and `useModel()` swaps the body for it while the
 * scarf, glider, shadow and the root motion keep working.
 */
export class ExplorerRig implements System {
  readonly name = 'explorer';
  readonly root = new Group();
  private readonly pose = new Group();
  private readonly spin = new Group();
  private readonly body: SkinnedMesh;
  private readonly bones: Bone[];
  private readonly slots: Uint8Array;
  private readonly shade: Float32Array;
  private readonly glider: Mesh;
  private readonly scarf: Mesh;
  private readonly blob: Mesh;
  private readonly scarfPos: Float32Array;
  private readonly sx = new Float32Array(SCARF_N);
  private readonly sy = new Float32Array(SCARF_N);
  private readonly sz = new Float32Array(SCARF_N);
  private scarfLive = false;
  // Smoothed pose channels.
  private readonly ch = {
    pitch: 0,
    bank: 0,
    yaw: 0,
    crouch: 0,
    thL: 0,
    thR: 0,
    knL: 0,
    knR: 0,
    ftL: 0,
    ftR: 0,
    shL: 0,
    shR: 0,
    spreadL: 0.12,
    spreadR: 0.12,
    elL: 0.3,
    elR: 0.3,
    spine: 0,
    twist: 0,
    head: 0,
    headYaw: 0,
    wing: 0,
    size: 1,
  };
  private phase = 0;
  private time = 0;
  private readonly scarfTint = new Color();
  private model: Model | null = null;
  /** Length of the roll in progress (a slam landing rolls for less than a full dive roll). */
  private rollT0 = 0;
  private cloakId = CLOAKS[0].id;

  constructor(
    rc: Renderer,
    private readonly fx: Fx,
  ) {
    const { geo, slots, shade } = buildBody();
    this.slots = slots;
    this.shade = shade;
    this.bones = skeleton();
    this.body = new SkinnedMesh(geo, Mats.cloth);
    this.body.add(this.bones[0]);
    this.body.bind(new Skeleton(this.bones));
    this.body.castShadow = true;
    this.body.frustumCulled = false;
    this.body.position.y = -PIV;

    this.glider = new Mesh(gliderGeometry(), this.tinted(Mats.clothDouble));
    this.glider.castShadow = true;
    this.glider.position.set(0, 1.62, 0.05);
    this.glider.visible = false;

    this.spin.position.y = PIV;
    this.spin.add(this.body);
    this.pose.add(this.spin, this.glider);
    this.root.add(this.pose);

    // Wind-Scarf ribbon.
    const sg = new BufferGeometry();
    this.scarfPos = new Float32Array(SCARF_N * 2 * 3);
    const sAttr = new BufferAttribute(this.scarfPos, 3);
    sAttr.setUsage(DynamicDrawUsage);
    sg.setAttribute('position', sAttr);
    sg.setAttribute('color', new BufferAttribute(new Float32Array(SCARF_N * 2 * 3), 3));
    sg.setAttribute('glow', new BufferAttribute(new Float32Array(SCARF_N * 2), 1));
    const si: number[] = [];
    for (let i = 0; i < SCARF_N - 1; i++) si.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    sg.setIndex(si);
    sg.computeVertexNormals();
    this.scarf = new Mesh(sg, Mats.clothDouble);
    this.scarf.frustumCulled = false;
    this.scarf.castShadow = true;

    this.blob = blobMesh();
    this.blob.frustumCulled = false;
    this.blob.renderOrder = 2;

    rc.scene.add(this.root, this.scarf, this.blob);
    this.setStyle(CLOAKS[0].id, GLIDERS[0].id);
  }

  private tinted<T extends typeof Mats.clothDouble>(base: T): T {
    const m = base.clone() as T;
    m.onBeforeCompile = base.onBeforeCompile;
    m.customProgramCacheKey = base.customProgramCacheKey;
    return m;
  }

  setStyle(cloakId: string, gliderId: string): void {
    const cloak = styleById(CLOAKS, cloakId);
    // The jacket wears the cloak colour, deepened toward leather so it sits with the earthy kit.
    const jacket = new Color(cloak.color).lerp(new Color(0x4a3122), 0.32);
    const col = this.body.geometry.getAttribute('color') as BufferAttribute;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i] !== SLOT_JACKET) continue;
      const k = this.shade[i];
      col.setXYZ(i, jacket.r * k, jacket.g * k, jacket.b * k);
    }
    col.needsUpdate = true;
    const main = new Color(cloak.color);
    const trim = new Color(cloak.trim);
    const sc = this.scarf.geometry.getAttribute('color') as BufferAttribute;
    const c = new Color();
    for (let i = 0; i < SCARF_N; i++) {
      c.copy(main).lerp(trim, i === SCARF_N - 1 || i === SCARF_N - 2 ? 0.6 : 0);
      sc.setXYZ(i * 2, c.r, c.g, c.b);
      sc.setXYZ(i * 2 + 1, c.r * 0.85, c.g * 0.85, c.b * 0.85);
    }
    sc.needsUpdate = true;
    this.scarfTint.copy(main);
    this.cloakId = cloakId;
    if (this.model) this.paintModel(this.model);
    (this.glider.material as typeof Mats.clothDouble).color.set(styleById(GLIDERS, gliderId).color);
  }

  /**
   * Swap the procedural body for the authored model. The steering bank, yaw, roll size, glider and
   * contact shadow keep working because they live on the groups above it; the wardrobe recolours the
   * model's cloth through its `_style` attribute; and the scarf belongs to exactly one of the two:
   * if the model has `Scarf_NN` bones its own scarf is driven by the rope and the procedural ribbon
   * is switched off, otherwise the ribbon stays.
   */
  useModel(asset: ExplorerAsset): void {
    const wrap = asset.scene;
    const meta = asset.meta ?? null;
    const scale = meta?.scale ?? 1;
    wrap.updateMatrixWorld(true);

    const meshes: SkinnedMesh[] = [];
    const cloth: Model['cloth'] = [];
    wrap.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      const src = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as Material;
      const g = mesh.geometry;
      const n = g.getAttribute('position').count;
      // Albedo as plain linear RGB floats, like every other mesh in the game.
      const from = g.getAttribute('color');
      const rgb = new Float32Array(n * 3);
      const flat = (src as Partial<MeshStandardMaterial>).color;
      for (let i = 0; i < n; i++) {
        rgb[i * 3] = from ? from.getX(i) : (flat?.r ?? 1);
        rgb[i * 3 + 1] = from ? from.getY(i) : (flat?.g ?? 1);
        rgb[i * 3 + 2] = from ? from.getZ(i) : (flat?.b ?? 1);
      }
      const color = new BufferAttribute(rgb, 3);
      g.setAttribute('color', color);
      if (!g.getAttribute('glow')) g.setAttribute('glow', new BufferAttribute(new Float32Array(n), 1));
      mesh.userData.authoredMaterial = src.name;
      mesh.material = gameMaterial(src);
      const style = g.getAttribute('_style') as BufferAttribute | undefined;
      if (style && src.name.toLowerCase().includes('cloth')) cloth.push({ color, style });
      if ((mesh as SkinnedMesh).isSkinnedMesh) meshes.push(mesh as SkinnedMesh);
    });

    const lods = meta && meta.lods.length ? meta.lods : [wrap];
    lods.forEach((l, i) => (l.visible = i === 0));

    const mixer = new AnimationMixer(wrap);
    const actions: Model['actions'] = {};
    for (const clip of asset.clips) {
      const n = clip.name.toLowerCase();
      for (const key of CLIP_KEYS) {
        if (!n.includes(key) || actions[key]) continue;
        const a = mixer.clipAction(clip);
        a.setEffectiveWeight(0);
        // Run and Jump are scrubbed by the simulation (stride phase, time since take-off).
        if (key === 'run' || key === 'jump') a.timeScale = 0;
        a.play();
        actions[key] = a;
      }
    }
    const route = {} as Model['route'];
    for (const key of CLIP_KEYS) route[key] = actions[key] ? key : (CLIP_FALLBACK[key].find((k) => actions[k]) ?? CLIP_KEYS.find((k) => actions[k]) ?? null);

    const bone = (name: string): Object3D | null => wrap.getObjectByName(name) ?? null;
    const pivot = meta?.rollPivot ?? null;
    const m: Model = {
      wrap,
      meta,
      scale,
      mixer,
      actions,
      route,
      w: zero(),
      lods,
      lod: 0,
      meshes,
      cloth,
      spine: bone('Spine'),
      chest: bone('Chest'),
      head: bone('Head'),
      toeL: bone('Toe_L'),
      toeR: bone('Toe_R'),
      footL: bone('Foot_L'),
      footR: bone('Foot_R'),
      toeLen: bone('Toe_L')?.position.length() ? Math.min(0.12, bone('Toe_L')!.position.length() * 0.75) : 0,
      tail: meshes.map((mesh) => {
        const si = mesh.geometry.getAttribute('skinIndex');
        const sw = mesh.geometry.getAttribute('skinWeight');
        const out = new Uint8Array(si.count);
        for (let i = 0; i < si.count; i++) {
          const w = [sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)];
          const b = [si.getX(i), si.getY(i), si.getZ(i), si.getW(i)][w.indexOf(Math.max(...w))];
          if (mesh.skeleton.bones[b]?.name.startsWith('Scarf_')) out[i] = 1;
        }
        return out;
      }),
      scarf: this.scarfChain(wrap, meshes[0] ?? null, meta, scale),
      pivotY: (pivot ? pivot[0] : PIV / scale) * scale,
      pivotZ: (pivot ? pivot[1] : 0) * scale,
      support: meta?.rollSupport && meta.rollSupport.length >= 3 ? meta.rollSupport.map((v) => v * scale) : null,
      stance: meta && meta.runStance > 0 && meta.runStance < 0.5 ? meta.runStance : 0,
      stride: (meta?.runStride ?? 0) * scale,
      runPhase: 0,
      angle: 0,
      lean: 0,
      grounded: true,
      fresh: true,
    };
    this.model = m;

    // One body: the procedural explorer goes, and with it the procedural ribbon if the model has a scarf.
    this.body.visible = false;
    this.scarf.visible = m.scarf === null;
    wrap.position.set(0, -m.pivotY, -m.pivotZ);
    this.spin.position.set(0, m.pivotY, m.pivotZ);
    this.spin.add(wrap);
    this.paintModel(m);
  }

  /** Read the scarf bone chain and its rest frame out of the model (null: the model has no scarf). */
  private scarfChain(wrap: Object3D, skinned: SkinnedMesh | null, meta: ExplorerMeta | null, scale: number): ScarfChain | null {
    const bones: Object3D[] = [];
    for (let i = 1; i <= (meta?.scarfBones ?? 0); i++) {
      const b = wrap.getObjectByName(`Scarf_${String(i).padStart(2, '0')}`);
      if (!b) break;
      bones.push(b);
    }
    const parent = bones[0]?.parent;
    if (bones.length < 2 || !parent) return null;
    const n = bones.length;
    const seg: number[] = [];
    for (let i = 0; i < n; i++) seg.push((i < n - 1 ? bones[i + 1].position.length() : bones[n - 1].position.length()) * scale);
    const colliders: Collider[] = [];
    if (skinned) {
      const sk = skinned.skeleton;
      const add = (name: string, x: number, y: number, z: number, r: number): void => {
        const i = sk.bones.findIndex((b) => b.name === name);
        if (i >= 0) colliders.push({ bone: sk.bones[i], inv: sk.boneInverses[i], c: new Vector3(x, y, z), r });
      };
      // Rest-space spheres (m, +Y up, −Z forward): pack and back, both shoulders, head under the hat.
      add('Chest', 0, 1.08, 0.16, 0.19);
      add('Chest', 0.13, 1.17, 0, 0.13);
      add('Chest', -0.13, 1.17, 0, 0.13);
      add('Head', 0, 1.43, 0, 0.13);
    }
    return {
      bones,
      parent,
      parentRest: parent.getWorldQuaternion(new Quaternion()),
      rest: bones.map((b) => b.getWorldQuaternion(new Quaternion())),
      dir: bones.map((b) => new Vector3(0, 1, 0).applyQuaternion(b.getWorldQuaternion(new Quaternion())).normalize()),
      seg,
      px: new Float32Array(n + 1),
      py: new Float32Array(n + 1),
      pz: new Float32Array(n + 1),
      colliders,
      live: false,
    };
  }

  /** Wardrobe: recolour the model's mantle, scarf and trim from the cloak style, keeping the baked shading. */
  private paintModel(m: Model): void {
    const cloak = styleById(CLOAKS, this.cloakId);
    const main = new Color(cloak.color);
    const trim = new Color(cloak.trim);
    const deep = new Color(CLOAK_DEEP);
    const k = m.meta?.mantleDeepen ?? 0.3;
    for (const { color, style } of m.cloth) {
      for (let i = 0; i < color.count; i++) {
        const shade = style.getX(i);
        const t = style.getY(i);
        const d = style.getZ(i) * k;
        const r = main.r + (deep.r - main.r) * d;
        const g = main.g + (deep.g - main.g) * d;
        const b = main.b + (deep.b - main.b) * d;
        color.setXYZ(i, (r + (trim.r - r) * t) * shade, (g + (trim.g - g) * t) * shade, (b + (trim.b - b) * t) * shade);
      }
      color.needsUpdate = true;
    }
  }

  /** Show one level of detail (0 = full). Both share the skeleton, so nothing else changes. */
  setLod(level: number): void {
    const m = this.model;
    if (!m) return;
    m.lod = clamp(Math.round(level), 0, m.lods.length - 1);
    m.lods.forEach((l, i) => (l.visible = i === m.lod));
  }

  reset(ctx: GameContext): void {
    this.scarfLive = false;
    const c = this.ch;
    c.pitch = c.bank = c.crouch = 0;
    c.size = 1;
    c.wing = 0;
    this.rollT0 = 0;
    const m = this.model;
    if (m) {
      m.runPhase = 0;
      m.angle = 0;
      m.lean = 0;
      m.grounded = true;
      m.fresh = true;
      if (m.scarf) m.scarf.live = false;
    }
    this.setStyle(ctx.save.data.cloak, ctx.save.data.glider);
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const p = ctx.player;
    const run = ctx.run;
    const dt = Math.min(t.dt, 1 / 30);
    this.time += t.realDt;
    const time = this.time;
    const running = run.phase === 'running';
    const speed = running || run.phase === 'dead' ? run.speed : 0;
    const latV = running ? p.xs.velocity : 0;
    const P = Tuning.player;
    if (p.rollT <= 0) this.rollT0 = 0;
    else if (this.rollT0 <= 0) this.rollT0 = p.rollT > 0.3 ? P.rollTime : Math.max(p.rollT, 0.26);

    // ---- Targets ------------------------------------------------------------------------------
    const g = {
      pitch: 0,
      bank: clamp(-latV * 0.03, -0.4, 0.4),
      yaw: clamp(-latV * 0.02, -0.3, 0.3),
      crouch: 0,
      thL: 0,
      thR: 0,
      knL: 0.05,
      knR: 0.05,
      ftL: 0,
      ftR: 0,
      shL: 0,
      shR: 0,
      spreadL: 0.1,
      spreadR: 0.1,
      elL: 0.25,
      elR: 0.25,
      spine: 0,
      twist: 0,
      head: 0,
      headYaw: 0,
      wing: 0,
      size: 1,
    };
    let somersault = 0;
    let clip: ClipKey = 'run';
    let rollU = 0;
    let rate = 0.045;

    if (run.phase === 'ready') {
      // Idle: weight on one leg, a hand on the belt, looking out over the garden.
      clip = 'idle';
      const br = Math.sin(time * 1.6);
      g.yaw = -0.3 + Math.sin(time * 0.37) * 0.08;
      g.crouch = 0.01 + br * 0.006;
      g.thL = 0.08;
      g.knL = 0.16;
      g.thR = -0.04;
      g.knR = 0.04;
      g.shL = 0.05 + br * 0.02;
      g.spreadL = 0.16;
      g.elL = 0.2;
      g.shR = -0.25;
      g.spreadR = 0.52;
      g.elR = 1.65;
      g.spine = 0.02 + br * 0.015;
      g.headYaw = Math.sin(time * 0.29) * 0.4;
      g.head = -0.08;
      rate = 0.12;
    } else if (!p.alive) {
      clip = 'fall';
      const cause = run.deathCause;
      if (cause === 'fall') {
        g.shL = g.shR = -2.6 + Math.sin(time * 16) * 0.3;
        g.spreadL = g.spreadR = 0.5;
        g.thL = Math.sin(time * 14) * 0.7;
        g.thR = -g.thL;
        g.knL = g.knR = 0.6;
        g.pitch = -0.25;
      } else if (cause === 'caught') {
        g.pitch = 0.25;
        g.spreadL = g.spreadR = 0.6;
        g.thL = 0.25;
        g.knL = 0.5;
        g.yaw = time * 1.6;
      } else {
        g.pitch = 1.3;
        g.shL = g.shR = -2.2;
        g.spreadL = g.spreadR = 0.4;
        g.thL = 0.9;
        g.knL = 0.8;
        g.thR = 0.5;
        g.knR = 1.2;
      }
    } else if (p.grounded && p.rollT > 0) {
      clip = 'roll';
      // Normalised over this roll's own length, so the short roll out of a slam still starts at 0.
      rollU = clamp(1 - p.rollT / this.rollT0, 0, 1);
      somersault = -rollU * Math.PI * 2;
      g.size = 0.92;
      g.thL = g.thR = 1.9;
      g.knL = g.knR = 2.3;
      g.ftL = g.ftR = 0.4;
      g.shL = g.shR = 0.9;
      g.elL = g.elR = 1.7;
      g.spine = 0.6;
      g.head = 0.4;
      rate = 0.025;
    } else if (!p.grounded) {
      clip = 'jump';
      if (p.gliding) {
        clip = 'glide';
        // Hanging from the glider bar: arms up, body streamlined, legs trailing.
        g.pitch = -0.95;
        g.shL = g.shR = -2.75;
        g.spreadL = g.spreadR = 0.42;
        g.elL = g.elR = 0.35;
        g.thL = -0.12 + Math.sin(time * 3) * 0.08;
        g.thR = -0.26 - Math.sin(time * 3) * 0.08;
        g.knL = 0.35;
        g.knR = 0.55;
        g.ftL = g.ftR = 0.5;
        g.head = -0.5;
        g.wing = 1;
        g.bank = g.bank * 1.6 + Math.sin(time * 2.1) * 0.06;
      } else if (p.slamming) {
        g.pitch = 0.1;
        g.shL = g.shR = -2.9;
        g.spreadL = g.spreadR = 0.25;
        g.elL = g.elR = 0.1;
        g.thL = g.thR = 0.05;
        g.knL = g.knR = 0.05;
        g.ftL = g.ftR = -0.3;
      } else {
        // Rising: knee driven up, trailing leg extended; falling: both legs reach for the ground.
        const up = clamp(p.vy / 12, -1, 1);
        g.pitch = -0.08 - up * 0.06;
        g.thL = 0.95 * Math.max(0.3, up) + 0.25;
        g.knL = 1.35 * Math.max(0.4, up);
        g.thR = -0.35 + (1 - Math.max(0, up)) * 0.45;
        g.knR = 0.5 + (1 - Math.max(0, up)) * 0.5;
        g.shL = -0.9;
        g.shR = 0.7;
        g.spreadL = g.spreadR = 0.55;
        g.elL = 0.7;
        g.elR = 0.9;
        g.ftL = 0.2;
        g.ftR = 0.4;
        g.head = -0.1;
      }
      rate = 0.05;
    } else {
      // Run cycle.
      this.phase += dt * (8.2 + speed * 0.4);
      const s = Math.sin(this.phase);
      const c = Math.cos(this.phase);
      const sp = 0.85 + run.speedNorm * 0.2;
      g.thL = s * 0.9 * sp + 0.15;
      g.thR = -s * 0.9 * sp + 0.15;
      // The knee folds as the leg swings through (back half of the cycle) and is near straight at contact.
      g.knL = 0.25 + Math.max(0, -c) * 1.35 * sp + Math.max(0, -s) * 0.4;
      g.knR = 0.25 + Math.max(0, c) * 1.35 * sp + Math.max(0, s) * 0.4;
      g.ftL = -0.15 + Math.max(0, -s) * 0.6;
      g.ftR = -0.15 + Math.max(0, s) * 0.6;
      g.shL = -s * 0.85;
      g.shR = s * 0.85;
      g.elL = 1.25 + Math.max(0, -s) * 0.35;
      g.elR = 1.25 + Math.max(0, s) * 0.35;
      g.spreadL = g.spreadR = 0.14;
      g.pitch = -0.22 - run.speedNorm * 0.08;
      g.twist = s * 0.12;
      g.crouch = 0.03 + Math.abs(c) * 0.02;
      g.head = 0.12;
      rate = 0.018;
    }
    if (p.alive && running) {
      if (p.dashT > 0) {
        g.pitch = Math.min(g.pitch, -0.5);
        g.shL = g.shR = 0.9;
        g.spreadL = g.spreadR = 0.35;
        g.elL = g.elR = 0.2;
      }
      if (p.stumbleT > 0) {
        const k = p.stumbleT / 0.55;
        g.bank += Math.sin(p.stumbleT * 30) * 0.35 * k;
        g.pitch += 0.3 * k;
        g.spreadL = g.spreadR = 1.0;
      }
      if (p.bumpT > 0) g.bank -= p.bumpDir * 0.3 * (p.bumpT / 0.22);
      // Landing: a crouch through the knees, not a squash of the whole body.
      if (p.landT < 0.22 && p.grounded) {
        const k = (1 - p.landT / 0.22) * clamp(p.landImpact, 0.3, 1);
        g.crouch += 0.18 * k;
        g.thL += 0.55 * k;
        g.thR += 0.4 * k;
        g.knL += 1.0 * k;
        g.knR += 0.85 * k;
        g.pitch -= 0.2 * k;
        g.spreadL = g.spreadR = 0.35 * k + 0.14;
      }
      if (p.jumpT < 0.08) {
        g.thL -= 0.2;
        g.thR -= 0.2;
      }
    }

    // ---- Smooth ------------------------------------------------------------------------------
    const ch = this.ch as Record<string, number>;
    const tg = g as Record<string, number>;
    for (const k in tg) {
      if (k === 'yaw' && run.deathCause === 'caught' && !p.alive) ch[k] = tg[k];
      else ch[k] = damp(ch[k], tg[k], k === 'pitch' || k === 'bank' || k === 'yaw' || k === 'wing' ? 0.05 : rate, dt);
    }
    const c = this.ch;

    // ---- Pose the skeleton ---------------------------------------------------------------------
    const bn = this.bones;
    bn[B.hips].rotation.set(0, -c.twist * 0.5, 0);
    bn[B.spine].rotation.set(c.spine * 0.5, c.twist, 0);
    bn[B.chest].rotation.set(c.spine * 0.5, c.twist * 0.6, 0);
    bn[B.neck].rotation.set(c.head * 0.4, c.headYaw * 0.4, 0);
    bn[B.head].rotation.set(c.head * 0.6 - c.pitch * 0.4, c.headYaw * 0.6 - c.twist * 0.8, 0);
    bn[B.thL].rotation.set(c.thL, 0, -0.02);
    bn[B.thR].rotation.set(c.thR, 0, 0.02);
    bn[B.knL].rotation.set(-c.knL, 0, 0);
    bn[B.knR].rotation.set(-c.knR, 0, 0);
    bn[B.ftL].rotation.set(c.ftL + c.knL - c.thL * 0.6, 0, 0);
    bn[B.ftR].rotation.set(c.ftR + c.knR - c.thR * 0.6, 0, 0);
    bn[B.shL].rotation.set(c.shL, 0, -c.spreadL, 'ZXY');
    bn[B.shR].rotation.set(c.shR, 0, c.spreadR, 'ZXY');
    bn[B.elL].rotation.set(c.elL, 0, 0);
    bn[B.elR].rotation.set(c.elR, 0, 0);

    // Plant the feet: lower the hips until the lower ankle reaches its height above the floor.
    const pitchAll = c.pitch;
    const ankle = (th: number, kn: number): number => HIP_Y - THIGH * Math.cos(th + pitchAll) - SHIN * Math.cos(th - kn + pitchAll);
    const grounded = p.alive && p.grounded && p.rollT <= 0 && run.phase !== 'ready' ? 1 : run.phase === 'ready' ? 1 : 0;
    let drop = 0;
    if (grounded) drop = Math.max(0, Math.min(ankle(c.thL, c.knL), ankle(c.thR, c.knR)) - ANKLE);
    bn[B.hips].position.y = HIP_Y - drop * 0.92 - c.crouch * 0.4;

    this.root.position.set(p.x, p.y, 0);
    this.pose.scale.setScalar(c.size);
    this.pose.rotation.set(0, c.yaw, c.bank);
    this.spin.rotation.x = c.pitch * (p.gliding ? 1 : 0.35) + somersault;
    if (!p.gliding) bn[B.spine].rotation.x += c.pitch * 0.65;
    const model = this.model;
    if (model) this.driveModel(model, ctx, clip, rollU, dt, run.phase === 'ready' ? Math.min(t.realDt, 1 / 30) : dt, speed);

    this.glider.visible = c.wing > 0.03;
    if (this.glider.visible) {
      const w = c.wing;
      this.glider.scale.set(w, w, w);
      this.glider.rotation.set(0.15, 0, Math.sin(time * 2.6) * 0.05);
    }

    // ---- Wind-Scarf (procedural ribbon; off when the model brings its own) ---------------------
    if (this.scarf.visible) {
      const ax = p.x - Math.sin(c.bank) * 0.5;
      const ay = p.y + (somersault !== 0 ? 0.6 : NECK_Y - drop - Math.max(0, -c.pitch) * 0.12);
      const az = 0.08 - Math.sin(c.pitch) * 0.5;
      if (!this.scarfLive) {
        this.scarfLive = true;
        for (let i = 0; i < SCARF_N; i++) {
          this.sx[i] = ax;
          this.sy[i] = ay - i * 0.05;
          this.sz[i] = az + i * SCARF_L * 0.5;
        }
      }
      this.sx[0] = ax;
      this.sy[0] = ay;
      this.sz[0] = az;
      const wind = (1.4 + speed * 0.3) * dt;
      for (let i = 1; i < SCARF_N; i++) {
        const u = i / SCARF_N;
        this.sz[i] += wind;
        this.sy[i] += (Math.sin(time * 9 - i * 0.9) * 0.9 * u - 0.5 - (speed < 1 ? 1.6 : 0)) * dt;
        this.sx[i] += Math.sin(time * 6.3 - i * 0.7) * 0.5 * u * dt;
        const dx = this.sx[i] - this.sx[i - 1];
        const dy = this.sy[i] - this.sy[i - 1];
        const dz = this.sz[i] - this.sz[i - 1];
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const k = SCARF_L / len;
        this.sx[i] = this.sx[i - 1] + dx * k;
        this.sy[i] = this.sy[i - 1] + dy * k;
        this.sz[i] = this.sz[i - 1] + dz * k;
      }
      const SP = this.scarfPos;
      for (let i = 0; i < SCARF_N; i++) {
        const u = i / (SCARF_N - 1);
        const w = 0.045 * (1 - u * u * 0.5) + 0.008;
        const th = 0.4 + Math.sin(time * 5 - i * 0.6) * 0.5;
        const cx = Math.cos(th) * w;
        const cy = Math.sin(th) * w;
        const o = i * 6;
        SP[o] = this.sx[i] - cx;
        SP[o + 1] = this.sy[i] - cy;
        SP[o + 2] = this.sz[i];
        SP[o + 3] = this.sx[i] + cx;
        SP[o + 4] = this.sy[i] + cy;
        SP[o + 5] = this.sz[i];
      }
      this.scarf.geometry.getAttribute('position').needsUpdate = true;
      this.scarf.geometry.computeVertexNormals();
    }

    // ---- Contact shadow -----------------------------------------------------------------------
    const floor = ctx.course.floorAt(p.x, run.distance, p.y + 0.2);
    this.blob.visible = floor > -Infinity && p.y - floor < 9;
    if (this.blob.visible) {
      const h = Math.max(0, p.y - floor);
      const k = clamp(1 - h / 7, 0.3, 1);
      this.blob.position.set(p.x, floor + 0.02, -0.04);
      this.blob.scale.set(k * 0.95, 1, k * 1.1);
    }
    void this.fx;
  }

  // ---- The authored model ----------------------------------------------------------------------

  /**
   * Animate the GLB body for this frame.
   *
   *  - Clips cross-fade through weights that always sum to one (no fade restarts, so no pops).
   *  - Run is scrubbed by a stride phase whose stance segments last exactly stride / ground speed:
   *    the planted foot travels back at the speed the course does. The flight between steps absorbs
   *    the rest, so the cadence stays readable from 13 to 25 m/s.
   *  - Roll is a held tuck; the one somersault comes from `spin`, pivoting on the tuck's centre and
   *    riding its measured reach to the floor. Nothing else rotates the body in a roll.
   *  - The clips own the lean, so `spin` carries no pitch except for the death poses.
   */
  private driveModel(m: Model, ctx: GameContext, clip: ClipKey, rollU: number, dt: number, animDt: number, speed: number): void {
    const p = ctx.player;
    const run = ctx.run;
    const c = this.ch;
    const grounded = clip === 'run';

    // Weights.
    const want = zero();
    const give = (key: ClipKey, w: number): void => {
      const to = m.route[key];
      if (to) want[to] += w;
    };
    if (clip === 'jump') {
      // Airborne: the take-off clip while rising, the fall loop once she is coming down.
      const up = p.slamming ? 0 : smoothstep(-3, 4, p.vy);
      give('jump', up);
      give('fall', 1 - up);
    } else give(clip, 1);
    const half = clip === 'roll' ? 0.018 : clip === 'idle' ? 0.09 : m.w.roll > 0.3 ? 0.03 : 0.04;
    let sum = 0;
    for (const k of CLIP_KEYS) {
      m.w[k] = m.fresh ? want[k] : damp(m.w[k], want[k], half, animDt);
      sum += m.w[k];
    }
    for (const k of CLIP_KEYS) m.actions[k]?.setEffectiveWeight(sum > 1e-5 ? m.w[k] / sum : 0);
    m.fresh = false;

    // Run: advance the stride. A landing starts on the nearer foot strike.
    if (grounded && !m.grounded) m.runPhase = m.runPhase >= 0.25 && m.runPhase < 0.75 ? 0.5 : 0;
    m.grounded = grounded;
    if (grounded) m.runPhase = this.stride(m, m.runPhase, speed, dt);
    const runA = m.actions.run;
    if (runA) runA.time = (m.runPhase % 1) * runA.getClip().duration;
    const jumpA = m.actions.jump;
    if (jumpA) jumpA.time = clamp(p.jumpT, 0, jumpA.getClip().duration - 1e-3);
    m.mixer.update(animDt);

    // Somersault: only while rolling; an interrupted roll unwinds the short way instead of snapping.
    if (clip === 'roll') m.angle = -TAU * (rollU - (Math.sin(TAU * rollU) / TAU) * 0.35);
    else {
      let a = m.angle % TAU;
      if (a > Math.PI) a -= TAU;
      else if (a < -Math.PI) a += TAU;
      m.angle = Math.abs(a) < 1e-3 ? 0 : damp(a, 0, 0.03, dt);
    }
    const rollW = sum > 1e-5 ? m.w.roll / sum : 0;
    let reach = m.pivotY;
    if (m.support && m.angle !== 0) {
      const n = m.support.length;
      const f = ((((-m.angle / TAU) % 1) + 1) % 1) * n;
      const i = Math.floor(f) % n;
      reach = m.support[i] + (m.support[(i + 1) % n] - m.support[i]) * (f - Math.floor(f));
    }
    this.spin.position.set(0, m.pivotY + (reach - m.pivotY) * rollW, m.pivotZ);
    this.spin.rotation.x = m.angle + (p.alive ? 0 : c.pitch);

    // Reactions the clips do not carry: dash, stumble and landing lean through the spine.
    let lean = 0;
    if (p.alive && run.phase === 'running') {
      if (grounded) lean -= 0.05 * run.speedNorm;
      if (p.dashT > 0) lean -= 0.3;
      if (p.stumbleT > 0) lean += 0.25 * (p.stumbleT / 0.55);
      if (p.landT < 0.22 && p.grounded) lean -= 0.24 * (1 - p.landT / 0.22) * clamp(p.landImpact, 0.3, 1);
    }
    m.lean = damp(m.lean, lean, 0.04, dt);
    if (Math.abs(m.lean) > 1e-3 && m.spine && m.chest) {
      _q.setFromAxisAngle(X_AXIS, m.lean * 0.5);
      m.spine.quaternion.multiply(_q);
      m.chest.quaternion.multiply(_q);
      if (m.head) m.head.quaternion.multiply(_q.setFromAxisAngle(X_AXIS, -m.lean * 0.55));
    }

    // Feet stay on the floor through the blends (standing up out of the tuck, touching down): if a
    // foot joint would sink, the whole body rises by that much. Authored stances never trigger it.
    this.root.updateMatrixWorld(true);
    if (p.grounded && p.alive) {
      const k = m.scale * this.pose.scale.x;
      let low = Infinity;
      for (const toe of [m.toeL, m.toeR]) {
        if (!toe) continue;
        low = Math.min(low, toe.getWorldPosition(_v).y - BALL_CLEAR * k);
        // The tip of the toe: the end of the toe bone (bones run along their local +Y).
        low = Math.min(low, toe.localToWorld(_v.set(0, m.toeLen, 0)).y - TOE_CLEAR * k);
      }
      if (m.footL) low = Math.min(low, m.footL.getWorldPosition(_v).y - ANKLE_CLEAR * k);
      if (m.footR) low = Math.min(low, m.footR.getWorldPosition(_v).y - ANKLE_CLEAR * k);
      const sink = this.root.position.y - low;
      if (sink > 1e-4 && sink < 1) {
        this.spin.position.y += sink / this.pose.scale.x;
        this.root.updateMatrixWorld(true);
      }
    }

    if (m.scarf) this.driveScarf(m.scarf, p.grounded ? 0 : p.vy, speed, dt, p.grounded ? this.root.position.y + 0.04 : -Infinity);
  }

  /**
   * Advance the run phase by `dt`. Each foot is planted for `stance` of the cycle (starting at 0 and
   * at 0.5); those segments take stride / speed seconds, the two flights share what is left of the
   * cycle. Without stride data (a foreign model) the phase simply follows a speed-scaled cadence.
   */
  private stride(m: Model, phase: number, speed: number, dt: number): number {
    const v = Math.max(speed, 0.5);
    // Cycles per second: 2.8 at the starting speed, 3.35 flat out.
    const cadence = clamp(2.8 + ((v - Tuning.speed.start) / Math.max(1, Tuning.speed.max - Tuning.speed.start)) * 0.55, 2.2, 3.4);
    if (!(m.stance > 0) || !(m.stride > 0)) return (phase + dt * cadence) % 1;
    const tStance = m.stride / v;
    // The stances may fill at most 60% of a cycle; a slow shuffle lengthens the cycle instead.
    const cycle = Math.max(1 / cadence, (2 * tStance) / 0.6);
    const rStance = m.stance / tStance;
    const rFlight = (0.5 - m.stance) / (cycle / 2 - tStance);
    let left = dt;
    for (let guard = 0; guard < 16 && left > 1e-7; guard++) {
      const h = phase % 0.5;
      const inStance = h < m.stance;
      const rate = inStance ? rStance : rFlight;
      const room = (inStance ? m.stance : 0.5) - h;
      const need = room / rate;
      if (need > left) {
        phase += left * rate;
        left = 0;
      } else {
        phase += room + 1e-9;
        left -= need;
      }
    }
    return phase % 1;
  }

  /**
   * The model's scarf tail: the same dragged rope as the procedural ribbon (world space, so it lags
   * a lane change and lifts in a fall), kept off the pack, shoulders and head, then written into
   * the `Scarf_NN` bones with minimal twist.
   */
  private driveScarf(s: ScarfChain, vy: number, speed: number, dt: number, floor: number): void {
    const n = s.bones.length;
    const time = this.time;
    const { px, py, pz } = s;
    s.bones[0].getWorldPosition(_v);
    if (!s.live) {
      s.live = true;
      let l = 0;
      for (let i = 0; i <= n; i++) {
        px[i] = _v.x + l * 0.3;
        py[i] = _v.y - l * 0.4;
        pz[i] = _v.z + l * 0.86;
        l += s.seg[Math.min(i, n - 1)];
      }
    }
    px[0] = _v.x;
    py[0] = _v.y;
    pz[0] = _v.z;
    const wind = 1.4 + speed * 0.3;
    const lift = clamp(-vy * 0.22, -3.5, 5);
    const settle = speed < 1 ? 0.3 : 0;
    const pull = (i: number): void => {
      const dx = px[i] - px[i - 1];
      const dy = py[i] - py[i - 1];
      const dz = pz[i] - pz[i - 1];
      const k = s.seg[i - 1] / (Math.sqrt(dx * dx + dy * dy + dz * dz) || 1);
      px[i] = px[i - 1] + dx * k;
      py[i] = py[i - 1] + dy * k;
      pz[i] = pz[i - 1] + dz * k;
    };
    for (let i = 1; i <= n; i++) {
      const u = i / n;
      // Blown back, out to her right and a little up: seen from behind, the tail has to leave the
      // silhouette of the mantle and the pack to read at all.
      px[i] += (wind * 0.7 + Math.sin(time * 6.3 - i * 0.7) * 0.7 * u) * dt;
      py[i] += (Math.sin(time * 9 - i * 0.9) * 1.1 * u - 0.55 - settle + lift + wind * 0.22) * dt;
      pz[i] += wind * dt;
      if (py[i] < floor) py[i] = floor;
      pull(i);
    }
    for (const col of s.colliders) {
      _m4.multiplyMatrices(col.bone.matrixWorld, col.inv);
      _va.copy(col.c).applyMatrix4(_m4);
      const r = col.r * _m4.getMaxScaleOnAxis();
      for (let i = 1; i <= n; i++) {
        const dx = px[i] - _va.x;
        const dy = py[i] - _va.y;
        const dz = pz[i] - _va.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r * r) continue;
        const k = r / (Math.sqrt(d2) || 1e-3);
        px[i] = _va.x + dx * k;
        py[i] = _va.y + dy * k;
        pz[i] = _va.z + dz * k;
      }
    }
    for (let i = 1; i <= n; i++) pull(i);

    // Rope → bones. `_qa` is the running world rotation away from the rest pose, `_qb` the parent's world rotation.
    s.parent.getWorldQuaternion(_qb);
    _qa.copy(_qb).multiply(_q.copy(s.parentRest).invert());
    for (let i = 0; i < n; i++) {
      _va.set(px[i + 1] - px[i], py[i + 1] - py[i], pz[i + 1] - pz[i]).normalize();
      _vb.copy(s.dir[i]).applyQuaternion(_qa);
      _qa.premultiply(_q.setFromUnitVectors(_vb, _va));
      _qc.copy(_qa).multiply(s.rest[i]);
      s.bones[i].quaternion.copy(_qb).invert().multiply(_qc);
      _qb.copy(_qc);
    }
  }

  /** What is on screen, read back from the live objects (tools/validate-explorer.mjs). */
  inspect(): Record<string, unknown> {
    const m = this.model;
    if (!m) return { source: 'procedural', scarf: 'ribbon', bodyVisible: this.body.visible, ribbonVisible: this.scarf.visible };
    const tris = (o: Object3D): number => {
      let n = 0;
      o.traverse((c) => {
        const g = (c as Mesh).geometry as BufferGeometry | undefined;
        if (g) n += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
      });
      return n;
    };
    let vertices = 0;
    let unweighted = 0;
    let unnormalised = 0;
    let influences = 0;
    for (const mesh of m.meshes) {
      const w = mesh.geometry.getAttribute('skinWeight');
      for (let i = 0; i < w.count; i++) {
        const a = [w.getX(i), w.getY(i), w.getZ(i), w.getW(i)];
        const sum = a[0] + a[1] + a[2] + a[3];
        vertices++;
        if (sum < 1e-4) unweighted++;
        else if (Math.abs(sum - 1) > 0.01) unnormalised++;
        influences = Math.max(influences, a.filter((x) => x > 1e-4).length);
      }
    }
    const surfaces: Record<string, { roughness: number; metalness: number; game: string }> = {};
    for (const mesh of m.meshes) {
      const mat = mesh.material as MeshStandardMaterial;
      surfaces[String(mesh.userData.authoredMaterial)] = { roughness: mat.roughness, metalness: mat.metalness, game: mat.name || 'Mats' };
    }
    return {
      source: 'glb',
      height: m.meta?.height ?? null,
      minY: m.meta?.minY ?? null,
      facing: m.meta?.facing ?? 'unknown',
      scale: m.scale,
      bones: m.meshes[0]?.skeleton.bones.length ?? 0,
      boneNames: m.meshes[0]?.skeleton.bones.map((b) => b.name) ?? [],
      clips: CLIP_KEYS.map((k) => ({ state: k, clip: m.actions[k]?.getClip().name ?? null, duration: m.actions[k]?.getClip().duration ?? null, playedBy: m.route[k] })),
      missingClips: m.meta?.missingClips ?? [],
      triangles: Object.fromEntries(m.lods.map((l, i) => [l.name || `LOD${i}`, tris(l)])),
      lod: m.lod,
      materials: m.meta?.materials ?? [],
      surfaces,
      skin: { vertices, unweighted, unnormalised, maxInfluences: influences },
      castShadow: m.meshes.every((x) => x.castShadow),
      styledClothVertices: m.cloth.reduce((a, x) => a + x.color.count, 0),
      scarf: m.scarf ? 'bones' : 'ribbon',
      scarfBones: m.scarf?.bones.length ?? 0,
      bodyVisible: this.body.visible,
      ribbonVisible: this.scarf.visible,
      run: { stance: m.stance, stride: m.stride },
      roll: { pivotY: m.pivotY, pivotZ: m.pivotZ, support: m.support },
    };
  }

  /** This frame's pose in numbers: skinned bounds relative to the feet anchor, the balls of the feet, clip weights. */
  measure(): Record<string, unknown> {
    const m = this.model;
    if (!m) return { source: 'procedural' };
    this.root.updateMatrixWorld(true);
    // Exact world bounds of the skinned vertices (a rotated local box would overstate a rolling body).
    _box.makeEmpty();
    let bodyTop = -Infinity;
    m.meshes.forEach((mesh, j) => {
      if (!mesh.parent?.visible) return;
      const n = mesh.geometry.getAttribute('position').count;
      for (let i = 0; i < n; i++) {
        _box.expandByPoint(mesh.getVertexPosition(i, _va).applyMatrix4(mesh.matrixWorld));
        if (!m.tail[j][i] && _va.y > bodyTop) bodyTop = _va.y;
      }
    });
    const at = (o: Object3D | null): number[] | null => (o ? o.getWorldPosition(new Vector3()).toArray() : null);
    let total = 0;
    for (const k of CLIP_KEYS) total += m.w[k];
    return {
      source: 'glb',
      rootY: this.root.position.y,
      minY: _box.min.y - this.root.position.y,
      maxY: _box.max.y - this.root.position.y,
      /** Top of everything except the scarf tail, which trails behind in world space. */
      bodyMaxY: bodyTop - this.root.position.y,
      width: _box.max.x - _box.min.x,
      depth: _box.max.z - _box.min.z,
      ballL: at(m.toeL),
      ballR: at(m.toeR),
      weights: Object.fromEntries(CLIP_KEYS.map((k) => [k, total > 0 ? m.w[k] / total : 0])),
      runPhase: m.runPhase,
      somersault: m.angle,
      bank: this.pose.rotation.z,
      yaw: this.pose.rotation.y,
      size: this.pose.scale.x,
      gliderVisible: this.glider.visible,
      scarfTip: m.scarf ? [m.scarf.px[m.scarf.bones.length], m.scarf.py[m.scarf.bones.length], m.scarf.pz[m.scarf.bones.length]] : null,
    };
  }
}
