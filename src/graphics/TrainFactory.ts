import {
  CylinderGeometry,
  Euler,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { Glow } from '../config/Palettes';
import { applyCurvedWorld } from '../render/CurvedWorld';
import { characterMaterial, glowMaterial } from '../render/Materials';
import { AssetManager } from './AssetManager';
import type { TextureLibrary } from './ProceduralTextures';

export const CAR_LENGTH = 12;
export const CAR_GAP = 0.5;

interface Part {
  geo: BufferGeometry;
  mat: Material;
  x: number;
  y: number;
  z: number;
  rx?: number;
  rz?: number;
  shadow?: boolean;
}

/**
 * Builds train cars: either clones of /models/train.glb, or a chunky procedural car —
 * rounded body with the painted livery (riveted panels, tinted windows), dark wraparound
 * windscreen, glowing headlights, roof pods and bogies. Geometry/materials are shared by all cars.
 */
export class TrainFactory {
  private readonly parts: Part[] = [];
  /** Parts baked into one geometry per (material, shadow) → ~8 draw calls per car. */
  private readonly merged: { geo: BufferGeometry; mat: Material; shadow: boolean }[] = [];
  private readonly glb: Object3D | null;

  constructor(tex: TextureLibrary, glb: GLTF | null) {
    if (glb) {
      AssetManager.prepare(glb.scene, 'z', CAR_LENGTH, true);
      this.glb = glb.scene;
      return;
    }
    this.glb = null;
    // Narrow enough that trains in adjacent lanes (2.6 m apart) keep a visible gap.
    const W = 2.36;
    const H = 3.0;
    const Lc = CAR_LENGTH;
    const body = applyCurvedWorld(
      new MeshStandardMaterial({
        map: tex.train.map,
        bumpMap: tex.train.bump ?? null,
        bumpScale: 0.6,
        roughnessMap: tex.train.rough ?? null,
        roughness: 0.75,
        metalness: 0.25,
        emissive: 0xffffff,
        emissiveMap: tex.train.emissive ?? null,
        emissiveIntensity: 0.9,
        envMapIntensity: 1.0,
      }),
      { rim: true },
    );
    const glass = characterMaterial(0x141a33, { roughness: 0.12, metalness: 0.6 });
    const dark = characterMaterial(0x2b2840, { roughness: 0.7, metalness: 0.4 });
    const roof = characterMaterial(0x6f7488, { roughness: 0.62, metalness: 0.45 });
    const nose = characterMaterial(0x00b3c7, { roughness: 0.45, metalness: 0.2 });
    const head = glowMaterial(Glow.headlight, 3.5);
    const tail = glowMaterial(Glow.signal, 2.5);
    const dest = glowMaterial(Glow.sodium, 2.2);

    const bodyY = 0.95 + H / 2;
    this.parts.push({ geo: new RoundedBoxGeometry(W, H, Lc, 3, 0.42), mat: body, x: 0, y: bodyY, z: 0, shadow: true });
    this.parts.push({ geo: new RoundedBoxGeometry(W * 0.86, 0.36, Lc * 0.9, 2, 0.16), mat: roof, x: 0, y: bodyY + H / 2 + 0.08, z: 0, shadow: true });
    // Roof is kept flush (walkable at ≈4.2 m) — no pods for the runner to trip on.
    // Front (−Z) and rear (+Z) caps: coloured nose band, wraparound windscreen, lights
    for (const end of [-1, 1]) {
      const zf = end * (Lc / 2 + 0.02);
      this.parts.push({ geo: new RoundedBoxGeometry(W * 0.96, 1.0, 0.3, 2, 0.12), mat: nose, x: 0, y: 1.55, z: zf });
      this.parts.push({ geo: new RoundedBoxGeometry(W * 0.82, 1.15, 0.22, 2, 0.1), mat: glass, x: 0, y: 2.75, z: zf });
      this.parts.push({ geo: new RoundedBoxGeometry(1.1, 0.2, 0.1, 1, 0.04), mat: dest, x: 0, y: 3.55, z: zf + end * 0.12 });
      const lamp = end < 0 ? head : tail;
      for (const lx of [-0.78, 0.78]) {
        this.parts.push({ geo: new SphereGeometry(0.15, 12, 8), mat: lamp, x: lx, y: 1.45, z: zf + end * 0.12 });
      }
    }
    // Skirt + bogies with wheels
    this.parts.push({ geo: new RoundedBoxGeometry(W * 0.9, 0.5, Lc * 0.82, 2, 0.12), mat: dark, x: 0, y: 0.82, z: 0, shadow: true });
    const wheel = new CylinderGeometry(0.42, 0.42, 0.16, 14);
    for (const bz of [-Lc * 0.36, Lc * 0.36]) {
      this.parts.push({ geo: new RoundedBoxGeometry(2.0, 0.55, 2.6, 2, 0.12), mat: dark, x: 0, y: 0.52, z: bz, shadow: true });
      for (const wz of [-0.75, 0.75]) {
        for (const wx of [-0.68, 0.68]) {
          this.parts.push({ geo: wheel, mat: dark, x: wx, y: 0.36, z: bz + wz, rz: Math.PI / 2 });
        }
      }
    }
    this.bake();
  }

  private bake(): void {
    const groups = new Map<string, { mat: Material; shadow: boolean; list: BufferGeometry[] }>();
    const m = new Matrix4();
    for (const p of this.parts) {
      const key = `${p.mat.uuid}|${p.shadow ? 1 : 0}`;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { mat: p.mat, shadow: !!p.shadow, list: [] }));
      let geo = p.geo.clone();
      if (geo.index) geo = geo.toNonIndexed();
      for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') geo.deleteAttribute(k);
      m.compose(new Vector3(p.x, p.y, p.z), new Quaternion().setFromEuler(new Euler(p.rx ?? 0, 0, p.rz ?? 0)), new Vector3(1, 1, 1));
      geo.applyMatrix4(m);
      g.list.push(geo);
    }
    for (const g of groups.values()) {
      const geo = mergeGeometries(g.list, false);
      if (geo) this.merged.push({ geo, mat: g.mat, shadow: g.shadow });
    }
    this.parts.length = 0;
  }

  get usingGlb(): boolean {
    return this.glb !== null;
  }

  /** A new car instance (shares geometry/materials). Origin: centre of footprint, base at y = 0. */
  createCar(): Object3D {
    if (this.glb) {
      const g = new Group();
      g.add(cloneSkinned(this.glb));
      return g;
    }
    const g = new Group();
    for (const p of this.merged) {
      const m = new Mesh(p.geo, p.mat);
      m.castShadow = p.shadow;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      g.add(m);
    }
    return g;
  }
}
