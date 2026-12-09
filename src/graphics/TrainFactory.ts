import { Color, CylinderGeometry, SphereGeometry, type BufferGeometry, type Object3D, type Scene } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { Glow } from '../config/Palettes';
import { InstanceBatch, type FrameBatch } from '../render/InstanceBatch';
import type { WorldMaterials } from '../render/Materials';
import { MultiBuilder } from '../world/GeometryKit';
import { AssetManager } from './AssetManager';

export const CAR_LENGTH = 12;
export const CAR_GAP = 0.5;

const NEAR_CAP = 40;
const FAR_CAP = 96;

/**
 * Train cars: either clones of /models/train.glb, or a chunky procedural car — rounded body with the
 * painted livery (riveted panels, tinted windows), dark wraparound windscreen, glowing headlights and
 * bogies — baked into ONE geometry on the world atlas material.
 *
 * Cars are drawn immediate-mode: every frame the track (parked trains) and the obstacle views
 * (live trains) `pushCar()` a transform each, and all of them render as two instanced draw calls
 * (shadow-casting cars near the runner, everything else) instead of ~8 per car.
 */
export class TrainFactory implements FrameBatch {
  private readonly glb: Object3D | null;
  private readonly geometry: BufferGeometry | null;
  private near: InstanceBatch | null = null;
  private far: InstanceBatch | null = null;
  private scene: Scene | null = null;
  /** GLB fallback: pooled clones, one per pushed car. */
  private readonly clones: Object3D[] = [];
  private used = 0;

  constructor(glb: GLTF | null) {
    if (glb) {
      AssetManager.prepare(glb.scene, 'z', CAR_LENGTH, true);
      this.glb = glb.scene;
      this.geometry = null;
      return;
    }
    this.glb = null;
    // Narrow enough that trains in adjacent lanes (2.6 m apart) keep a visible gap.
    const W = 2.36;
    const H = 3.0;
    const Lc = CAR_LENGTH;
    const b = new MultiBuilder();
    const C = (hex: number, k = 1): Color => new Color(hex).multiplyScalar(k);
    const bodyY = 0.95 + H / 2;
    b.add('train', new RoundedBoxGeometry(W, H, Lc, 3, 0.42), 0, bodyY, 0, { ao: 0 });
    // Roof is kept flush (walkable at ≈4.2 m) — no pods for the runner to trip on.
    b.add('flat', new RoundedBoxGeometry(W * 0.86, 0.36, Lc * 0.9, 2, 0.16), 0, bodyY + H / 2 + 0.08, 0, { ao: 0, tint: C(0x6f7488) });
    // Front (−Z) and rear (+Z) caps: coloured nose band, wraparound windscreen, lights.
    for (const end of [-1, 1]) {
      const zf = end * (Lc / 2 + 0.02);
      b.add('flat', new RoundedBoxGeometry(W * 0.96, 1.0, 0.3, 2, 0.12), 0, 1.55, zf, { ao: 0, tint: C(0x00b3c7) });
      b.add('gloss', new RoundedBoxGeometry(W * 0.82, 1.15, 0.22, 2, 0.1), 0, 2.75, zf, { ao: 0, tint: C(0x141a33) });
      b.add('glow', new RoundedBoxGeometry(1.1, 0.2, 0.1, 1, 0.04), 0, 3.55, zf + end * 0.12, { ao: 0, tint: Glow.sodium, intensity: 1.8 });
      // Headlights stare you down on oncoming trains; parked ones show crimson tail lights.
      const lamp = end < 0 ? C(0xfff1d6, 2.8) : new Color(Glow.signal).multiplyScalar(2.2);
      for (const lx of [-0.78, 0.78]) b.add('glow', new SphereGeometry(0.15, 12, 8), lx, 1.45, zf + end * 0.12, { ao: 0, tint: lamp });
    }
    // Skirt + bogies with wheels.
    const dark = C(0x2b2840);
    b.add('flat', new RoundedBoxGeometry(W * 0.9, 0.5, Lc * 0.82, 2, 0.12), 0, 0.82, 0, { ao: 0, tint: dark });
    for (const bz of [-Lc * 0.36, Lc * 0.36]) {
      b.add('flat', new RoundedBoxGeometry(2.0, 0.55, 2.6, 2, 0.12), 0, 0.52, bz, { ao: 0, tint: dark });
      for (const wz of [-0.75, 0.75]) {
        for (const wx of [-0.68, 0.68]) b.add('flat', new CylinderGeometry(0.42, 0.42, 0.16, 14), wx, 0.36, bz + wz, { rz: Math.PI / 2, ao: 0, tint: dark });
      }
    }
    this.geometry = b.build().geometry;
  }

  /** Create the instanced batches (procedural car) and remember the scene (GLB clones). */
  attach(scene: Scene, mats: WorldMaterials): void {
    this.scene = scene;
    if (!this.geometry) return;
    this.near = new InstanceBatch(this.geometry, mats.world, NEAR_CAP);
    this.far = new InstanceBatch(this.geometry, mats.world, FAR_CAP, false);
    scene.add(this.near.mesh, this.far.mesh);
  }

  get usingGlb(): boolean {
    return this.glb !== null;
  }

  /** Cars drawn this frame. */
  get count(): number {
    return this.glb ? this.used : (this.near?.count ?? 0) + (this.far?.count ?? 0);
  }

  /** Instanced meshes, for GPU pre-warming. */
  get objects(): Object3D[] {
    return this.near && this.far ? [this.near.mesh, this.far.mesh] : [];
  }

  begin(): void {
    this.near?.begin();
    this.far?.begin();
    for (let i = 0; i < this.used; i++) this.clones[i].visible = false;
    this.used = 0;
  }

  /** One car this frame. Origin: centre of footprint, base at y = 0, headlights toward −Z. */
  pushCar(x: number, y: number, z: number, rx: number, ry: number, rz: number, shadow: boolean): void {
    if (this.glb) {
      let c = this.clones[this.used];
      if (!c) {
        c = cloneSkinned(this.glb);
        this.clones.push(c);
        this.scene?.add(c);
      }
      this.used++;
      c.visible = true;
      c.position.set(x, y, z);
      c.rotation.set(rx, ry, rz);
      return;
    }
    if (shadow && this.near && this.near.count < NEAR_CAP) this.near.push(x, y, z, rx, ry, rz, true);
    else this.far?.push(x, y, z, rx, ry, rz);
  }

  end(): void {
    this.near?.end();
    this.far?.end();
  }
}
