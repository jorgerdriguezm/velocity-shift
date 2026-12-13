import { DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, type BufferGeometry, type Material } from 'three';
import { Frame, laneToFrame } from '../world/Path';

const _f = { x: 0, z: 0, ry: 0 };

export interface BatchOptions {
  /** Instances cast into the sun's shadow map. */
  cast?: boolean;
  receive?: boolean;
  /** Per-instance tint (multiplies the vertex colours). */
  tint?: boolean;
  /** Placed in the runner's frame as given (sky, camera-anchored things) instead of along the path. */
  free?: boolean;
}

/**
 * Immediate-mode instancing: every frame the owner calls `put()` once per visible copy and the batch
 * draws them all in one call. Positions are lane space (x right of the centre line, z = D − d): each
 * copy goes through the shared path frame, so on a bend it lands — and turns — exactly where the
 * simulation's straight coordinates say it is. Matrices are written straight into the instance buffer with inline
 * maths — no Matrix4 / Quaternion objects, nothing allocated per frame — and an empty batch is hidden
 * so it costs no draw call at all.
 */
export class Batch {
  readonly mesh: InstancedMesh;
  private n = 0;
  private readonly m: Float32Array;
  private readonly c: Float32Array | null;
  private readonly free: boolean;

  constructor(geometry: BufferGeometry, material: Material, readonly capacity: number, o: BatchOptions = {}) {
    const mesh = new InstancedMesh(geometry, material, capacity);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = !!o.cast;
    mesh.receiveShadow = o.receive !== false;
    mesh.count = 0;
    mesh.visible = false;
    this.free = !!o.free;
    this.m = mesh.instanceMatrix.array as Float32Array;
    if (o.tint) {
      const attr = new InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
      attr.setUsage(DynamicDrawUsage);
      mesh.instanceColor = attr;
      this.c = attr.array as Float32Array;
    } else this.c = null;
    this.mesh = mesh;
  }

  get count(): number {
    return this.n;
  }

  begin(): void {
    this.n = 0;
  }

  /** Translate · yaw · scale. */
  put(x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0): void {
    if (this.n >= this.capacity) return;
    if (!Frame.straight && !this.free) {
      laneToFrame(x, z, _f);
      x = _f.x;
      z = _f.z;
      ry += _f.ry;
    }
    const m = this.m;
    const o = this.n * 16;
    const c = ry === 0 ? 1 : Math.cos(ry);
    const s = ry === 0 ? 0 : Math.sin(ry);
    m[o] = c * sx;
    m[o + 1] = 0;
    m[o + 2] = -s * sx;
    m[o + 3] = 0;
    m[o + 4] = 0;
    m[o + 5] = sy;
    m[o + 6] = 0;
    m[o + 7] = 0;
    m[o + 8] = s * sz;
    m[o + 9] = 0;
    m[o + 10] = c * sz;
    m[o + 11] = 0;
    m[o + 12] = x;
    m[o + 13] = y;
    m[o + 14] = z;
    m[o + 15] = 1;
    if (this.c) {
      const k = this.n * 3;
      this.c[k] = this.c[k + 1] = this.c[k + 2] = 1;
    }
    this.n++;
  }

  /** Translate · Euler XYZ · scale. */
  putR(x: number, y: number, z: number, sx: number, sy: number, sz: number, rx: number, ry: number, rz: number): void {
    if (this.n >= this.capacity) return;
    const m = this.m;
    const o = this.n * 16;
    const a = Math.cos(rx);
    const b = Math.sin(rx);
    const c = Math.cos(ry);
    const d = Math.sin(ry);
    const e = Math.cos(rz);
    const f = Math.sin(rz);
    m[o] = c * e * sx;
    m[o + 1] = (a * f + b * e * d) * sx;
    m[o + 2] = (b * f - a * e * d) * sx;
    m[o + 3] = 0;
    m[o + 4] = -c * f * sy;
    m[o + 5] = (a * e - b * f * d) * sy;
    m[o + 6] = (b * e + a * f * d) * sy;
    m[o + 7] = 0;
    m[o + 8] = d * sz;
    m[o + 9] = -b * c * sz;
    m[o + 10] = a * c * sz;
    m[o + 11] = 0;
    if (!Frame.straight && !this.free) {
      // Yaw the finished basis with the track and move the copy onto the bend.
      laneToFrame(x, z, _f);
      x = _f.x;
      z = _f.z;
      const yc = Math.cos(_f.ry);
      const ys = Math.sin(_f.ry);
      for (let k = 0; k < 12; k += 4) {
        const vx = m[o + k];
        const vz = m[o + k + 2];
        m[o + k] = yc * vx + ys * vz;
        m[o + k + 2] = -ys * vx + yc * vz;
      }
    }
    m[o + 12] = x;
    m[o + 13] = y;
    m[o + 14] = z;
    m[o + 15] = 1;
    if (this.c) {
      const k = this.n * 3;
      this.c[k] = this.c[k + 1] = this.c[k + 2] = 1;
    }
    this.n++;
  }

  /** Tint the copy just written (linear RGB). */
  tint(r: number, g: number, b: number): void {
    if (!this.c || this.n === 0) return;
    const k = (this.n - 1) * 3;
    this.c[k] = r;
    this.c[k + 1] = g;
    this.c[k + 2] = b;
  }

  end(): void {
    const mesh = this.mesh;
    mesh.count = this.n;
    mesh.visible = this.n > 0;
    if (this.n > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}

/** All per-frame batches; the game loop brackets the frame's visuals with begin() / end(). */
export class BatchSet {
  private readonly list: Batch[] = [];

  add(b: Batch): Batch {
    this.list.push(b);
    return b;
  }

  begin(): void {
    for (let i = 0; i < this.list.length; i++) this.list[i].begin();
  }

  end(): void {
    for (let i = 0; i < this.list.length; i++) this.list[i].end();
  }

  /** Instances drawn this frame (debug overlay). */
  get instances(): number {
    let n = 0;
    for (let i = 0; i < this.list.length; i++) n += this.list[i].count;
    return n;
  }
}
