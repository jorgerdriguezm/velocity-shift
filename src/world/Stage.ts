import { DynamicDrawUsage, Euler, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Sphere, Vector3, type Group, type Material } from 'three';
import type { KitNode, SunwaterKit } from '../graphics/SunwaterKit';

export interface PropOptions {
  /** Inside this distance (m) the piece is drawn at full detail; out to `mid` at LOD1; beyond at LOD2 (or the last level it has). */
  near?: number;
  mid?: number;
  /** Not drawn at all beyond this distance. */
  far?: number;
  /** Cast sun shadows: from the `_SHADOW` proxy when the piece has one, else from its full-detail mesh. */
  cast?: boolean;
  /** Shadow casters are only submitted this close to the runner (the shadow window is small). */
  shadowRange?: number;
  /** Replace palette materials by name for this piece (e.g. Glow → GlowPulse on the relic's pipes). */
  swap?: Record<string, string>;
  /** Pick the level from the runner's track distance instead of range: return 0…2, or −1 to hide. */
  rule?: (D: number) => number;
  /** The piece is itself only a shadow caster (a bare `…_SHADOW` node with no visible partner). */
  shadowOnly?: boolean;
  /**
   * Phase 4 refinement: build only the parts in these palette materials (`keep`), or all but these (`drop`). A gated
   * outlet is then two sets: its stone shared by every outlet, its water one set per gate, so each extra gate costs
   * only its water's draws.
   */
  keep?: readonly string[];
  drop?: readonly string[];
}

const _m = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _p = new Vector3();
const _s = new Vector3();

/** Shadow proxies are drawn only into the sun's depth map. */
const SHADOW_ONLY = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });

interface Level {
  meshes: InstancedMesh[];
  n: number;
}

/**
 * Every copy of one kit piece. Copies are fixed in the world; each frame they are dealt out to the
 * piece's detail levels by how far they are from the runner, so one call per level and material
 * draws them all and nothing far away costs what it costs up close.
 */
export class Prop {
  private readonly mats: number[] = [];
  private e = new Float32Array(0);
  private readonly levels: Level[] = [];
  private shadow: Level | null = null;
  private readonly near2: number;
  private readonly mid2: number;
  private readonly far2: number;
  private readonly shadow2: number;
  private lastKey = '';
  /** Palette materials of this piece that are not drawn right now (a dry outlet: the stone stays, the water goes). */
  private readonly muted = new Set<string>();
  /** Palette materials of its shadow proxy that cast nothing right now (Phase 6: the leaves of a sleeping tree). */
  private readonly unshaded = new Set<string>();
  /** Set when a copy moved this frame (wheels, petals). */
  dirty = true;

  constructor(
    readonly base: string,
    private readonly lod: KitNode[],
    private readonly shadowNode: KitNode | null,
    private readonly o: PropOptions,
    private readonly kit: SunwaterKit,
  ) {
    this.near2 = (o.near ?? 90) ** 2;
    this.mid2 = (o.mid ?? 260) ** 2;
    this.far2 = (o.far ?? 1e9) ** 2;
    this.shadow2 = (o.shadowRange ?? 85) ** 2;
  }

  get count(): number {
    return this.mats.length / 16;
  }

  /** Place a copy: position, yaw, uniform scale (or separate height scale), then optional tilt. Returns its index. */
  add(x: number, y: number, z: number, ry = 0, s = 1, sy = s, rx = 0, rz = 0): number {
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')), _s.set(s, sy, s));
    this.mats.push(..._m.elements);
    return this.count - 1;
  }

  /** Place a copy where the file has it (pieces authored in place), offset by a parent origin and yaw. */
  addHome(ox: number, oy: number, oz: number, ry = 0): number {
    const h = this.lod[0]?.home ?? _p.set(0, 0, 0);
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    return this.add(ox + h.x * c + h.z * s, oy + h.y, oz - h.x * s + h.z * c, ry);
  }

  setMatrix(i: number, m: Matrix4): void {
    m.toArray(this.mats, i * 16);
    if (this.e.length) m.toArray(this.e, i * 16);
    this.dirty = true;
  }

  /** Hide or show every part of this piece that uses one of the named palette materials. */
  mute(names: readonly string[], off: boolean): void {
    let changed = false;
    for (const n of names)
      if (off !== this.muted.has(n)) {
        if (off) this.muted.add(n);
        else this.muted.delete(n);
        changed = true;
      }
    if (changed) this.dirty = true;
  }

  /** Let these materials of the shadow proxy cast, or not. */
  shade(names: readonly string[], on: boolean): void {
    for (const n of names) if (on ? this.unshaded.delete(n) : !this.unshaded.has(n) && !!this.unshaded.add(n)) this.dirty = true;
  }

  getMatrix(i: number, out: Matrix4): Matrix4 {
    return out.fromArray(this.mats, i * 16);
  }

  private built = false;

  /** Make the meshes. Safe to call again: pieces that arrive later are built then, the rest are left alone. */
  build(root: Group): void {
    const n = this.count;
    if (n === 0 || this.built) return;
    this.built = true;
    this.e = Float32Array.from(this.mats);
    // One bound for every copy at every level: copies never leave their places.
    const bound = new Sphere();
    const pts: Vector3[] = [];
    let radius = 0;
    for (const node of this.lod) for (const part of node.parts) radius = Math.max(radius, part.geo.boundingSphere!.center.length() + part.geo.boundingSphere!.radius);
    let maxScale = 1;
    for (let i = 0; i < n; i++) {
      const e = this.mats;
      const o = i * 16;
      pts.push(new Vector3(e[o + 12], e[o + 13], e[o + 14]));
      maxScale = Math.max(maxScale, Math.hypot(e[o], e[o + 1], e[o + 2]), Math.hypot(e[o + 4], e[o + 5], e[o + 6]));
    }
    bound.setFromPoints(pts);
    bound.radius += radius * maxScale;

    const make = (node: KitNode, shadowOnly: boolean, cast: boolean): Level => {
      const meshes: InstancedMesh[] = [];
      for (const part of node.parts) {
        if (this.o.keep && !this.o.keep.includes(part.matName)) continue;
        if (this.o.drop?.includes(part.matName)) continue;
        const swapped = this.o.swap?.[part.matName];
        const mat: Material = shadowOnly ? SHADOW_ONLY : swapped ? this.kit.material(swapped, node.name) : part.mat;
        const see = part.matName === 'Glass' || part.matName === 'WaterFall';
        if (shadowOnly && see) continue;
        const im = new InstancedMesh(part.geo, mat, n);
        im.instanceMatrix.setUsage(DynamicDrawUsage);
        im.matrixAutoUpdate = false;
        im.castShadow = cast && !see;
        im.receiveShadow = !shadowOnly && !see;
        if (see) im.renderOrder = part.matName === 'Glass' ? 4 : 3;
        im.boundingSphere = bound;
        im.count = 0;
        im.visible = false;
        im.name = `${node.name}:${part.matName}`;
        im.userData.mat = part.matName;
        root.add(im);
        meshes.push(im);
      }
      return { meshes, n: 0 };
    };
    const ownShadow = !!this.o.cast && !this.shadowNode;
    if (this.o.shadowOnly) this.lod.slice(0, 1).forEach((node) => this.levels.push(make(node, true, true)));
    else this.lod.forEach((node, i) => this.levels.push(make(node, false, ownShadow && i === 0)));
    if (this.o.cast && this.shadowNode) this.shadow = make(this.shadowNode, true, true);
  }

  /** Deal the copies out for a runner at world (wx, wz), track distance D. */
  update(wx: number, wz: number, D: number): void {
    const L = this.levels;
    if (L.length === 0) return;
    const rule = this.o.rule;
    // Cheap early-out: nothing moved and the runner is in the same 2 m cell.
    const key = rule ? `r${rule(D)}` : `${Math.round(wx / 2)},${Math.round(wz / 2)}`;
    if (key === this.lastKey && !this.dirty) return;
    this.lastKey = key;
    this.dirty = false;
    for (const l of L) l.n = 0;
    if (this.shadow) this.shadow.n = 0;
    const e = this.e;
    const top = L.length - 1;
    const fixed = rule ? rule(D) : 0;
    for (let i = 0, n = this.count; i < n; i++) {
      const o = i * 16;
      const dx = e[o + 12] - wx;
      const dz = e[o + 14] - wz;
      const d2 = dx * dx + dz * dz;
      let k: number;
      if (rule) k = fixed;
      else if (d2 > this.far2) k = -1;
      else k = d2 < this.near2 ? 0 : d2 < this.mid2 ? 1 : 2;
      if (k >= 0) {
        const l = L[Math.min(k, top)];
        for (const im of l.meshes) im.instanceMatrix.array.set(e.subarray(o, o + 16), l.n * 16);
        l.n++;
      }
      if (this.shadow && (rule ? fixed === 0 : d2 < this.shadow2)) {
        const l = this.shadow;
        for (const im of l.meshes) im.instanceMatrix.array.set(e.subarray(o, o + 16), l.n * 16);
        l.n++;
      }
    }
    const flush = (l: Level, off = this.muted): void => {
      for (const im of l.meshes) {
        im.count = l.n;
        im.visible = l.n > 0 && !(off.size > 0 && off.has(im.userData.mat as string));
        if (l.n > 0) im.instanceMatrix.needsUpdate = true;
      }
    };
    for (const l of L) flush(l);
    if (this.shadow) flush(this.shadow, this.unshaded.size > 0 ? new Set([...this.muted, ...this.unshaded]) : this.muted);
  }
}

/** All the kit pieces standing in the authored world. */
export class Stage {
  private readonly props = new Map<string, Prop>();
  private readonly list: Prop[] = [];

  constructor(
    private readonly root: Group,
    readonly kit: SunwaterKit,
  ) {}

  /** The set of copies of a piece (created on first use; later calls return the same set). `key` separates sets with different options. */
  prop(base: string, o: PropOptions = {}, key = base): Prop {
    let p = this.props.get(key);
    if (!p) {
      const { lod, shadow } = this.kit.levels(base);
      p = new Prop(base, lod, shadow, o, this.kit);
      this.props.set(key, p);
      this.list.push(p);
    }
    return p;
  }

  build(): void {
    for (const p of this.list) p.build(this.root);
  }

  update(wx: number, wz: number, D: number): void {
    for (let i = 0; i < this.list.length; i++) this.list[i].update(wx, wz, D);
  }
}
