import { DynamicDrawUsage, Euler, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type Material } from 'three';

const _m = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _p = new Vector3();
const _s = new Vector3(1, 1, 1);

/** Anything refilled from scratch every rendered frame (between the systems' updates and the draw). */
export interface FrameBatch {
  begin(): void;
  end(): void;
}

/**
 * Immediate-mode instancing: every frame the owners `push()` a transform per visible copy and the
 * batch draws them all in one call (one per material group). Matrices are written straight into the
 * instance buffer from pre-allocated scratch objects — nothing is allocated per frame.
 */
export class InstanceBatch implements FrameBatch {
  readonly mesh: InstancedMesh;
  private n = 0;
  private wantShadow = false;

  constructor(
    geometry: BufferGeometry,
    material: Material | Material[],
    readonly capacity: number,
    private readonly shadows = true,
  ) {
    const m = new InstancedMesh(geometry, material, capacity);
    m.instanceMatrix.setUsage(DynamicDrawUsage);
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.receiveShadow = true;
    m.castShadow = false;
    m.count = 0;
    m.visible = false;
    this.mesh = m;
  }

  get count(): number {
    return this.n;
  }

  begin(): void {
    this.n = 0;
    this.wantShadow = false;
  }

  /** Append one copy. `shadow` = this copy sits inside the sun's shadow window. */
  push(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, shadow = false): void {
    if (this.n >= this.capacity) return;
    _e.set(rx, ry, rz);
    _q.setFromEuler(_e);
    _p.set(x, y, z);
    _m.compose(_p, _q, _s);
    _m.toArray(this.mesh.instanceMatrix.array, this.n * 16);
    this.n++;
    if (shadow) this.wantShadow = true;
  }

  end(): void {
    const m = this.mesh;
    m.count = this.n;
    m.visible = this.n > 0;
    m.castShadow = this.shadows && this.wantShadow;
    if (this.n > 0) m.instanceMatrix.needsUpdate = true;
  }
}

/** All per-frame batches; the game loop brackets the frame's updates with begin() / end(). */
export class BatchRegistry implements FrameBatch {
  private readonly list: FrameBatch[] = [];

  add<T extends FrameBatch>(b: T): T {
    this.list.push(b);
    return b;
  }

  begin(): void {
    for (let i = 0; i < this.list.length; i++) this.list[i].begin();
  }

  end(): void {
    for (let i = 0; i < this.list.length; i++) this.list[i].end();
  }
}
