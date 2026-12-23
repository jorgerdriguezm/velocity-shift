import { Color, DynamicDrawUsage, Euler, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Vector3, type Material } from 'three';
import type { EventBus } from '../core/EventBus';
import { clamp, damp, hash1, smoothstep } from '../core/MathUtil';
import type { FrameTime, GameContext, System } from '../core/Types';
import type { Fx } from '../fx/Fx';
import type { SunwaterKit } from '../graphics/SunwaterKit';
import { REPAIR_WHEEL } from '../meta/Expedition';
import { patch } from '../render/CurvedWorld';
import type { Renderer } from '../render/Renderer';
import { AXIS_X } from './Path';
import { Row, casters } from './Row';
import { BRICK, CROWN, FEET, HOOP, MARKS, RING, ROOTS, SPILL, SpillWater, TREE_D, surfaceAt, type SurfacePoint } from './Spillway';
import { zOf } from './Terrain';
import { ASLEEP, OPEN, TreeWave } from './TreeWave';
import type { World } from './World';

const O = 500;
const LEAF: readonly [number, number, number] = [0.42, 0.72, 0.16];
const CORAL: readonly [number, number, number] = [1.0, 0.36, 0.24];
const BRASS: readonly [number, number, number] = [0.9, 0.58, 0.16];
const SPRAY: readonly [number, number, number] = [0.82, 1.0, 0.98];
const DUST: readonly [number, number, number] = [0.62, 0.52, 0.36];

/** The gate: how long the flower (or the relic's light) takes to reach it, and how long it takes to turn open (s). */
const FLY = 0.4;
const TURN = 0.7;
const PETALS = 8;
const BLADES = 14;
const VALVE_Y = 1.2;
/** The wave through the tree: where it starts, how fast it climbs (m/s), and where it is past the last leaf. */
const WAVE_FROM = 0;
const WAVE_RATE = 26;
const WAVE_TOP = 56;
const BLOSSOMS = 62;
const ON_ROOTS = 14;
const GARLANDS = 14;

const _m = new Matrix4();
const _n = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _p = new Vector3();
const _s = new Vector3();
const _z = new Matrix4().makeScale(0, 0, 0);
const _pt: SurfacePoint = { x: 0, y: 0, tilt: 0 };

/** One node of the kit, standing in the gallery: drawn while the runner is between two distances. */
interface Piece {
  group: Group;
  from: number;
  to: number;
}
/** Copies of a small node that each move on their own. */
class Many {
  readonly meshes: InstancedMesh[] = [];
  constructor(readonly n: number) {}
  set(i: number, m: Matrix4): void {
    for (const k of this.meshes) m.toArray(k.instanceMatrix.array as Float32Array, i * 16);
  }
  flush(on: boolean): void {
    for (const k of this.meshes) {
      k.visible = on;
      if (on) k.instanceMatrix.needsUpdate = true;
    }
  }
}

const ease = (t: number): number => t * t * (3 - 2 * t);
/** Past its end and back: a thing that springs open. */
const spring = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2);

/**
 * What stands and moves along the gallery (Phase 6): the water gate and its brass flower, the sluice, the hoops of the
 * wake, the two root valves and the root between them, the crown of leaves with its seed, and the hanging tree waking.
 * It hears the chapter's own events and shows them; it decides nothing.
 */
export class GalleryView implements System {
  readonly name = 'gallery-view';
  readonly root = new Group();
  private ready = false;
  private time = 0;
  private readonly pieces: Piece[] = [];
  /** Everything here that never moves: gate, sluice, door, valves, barrier, crown, roots. */
  private readonly row = new Row(this.root);
  private petals = new Many(PETALS * 2);
  private hubs = new Many(2);
  private blades = new Many(BLADES * 2);
  private hoops = new Many(MARKS.length);
  private blossoms = new Many(BLOSSOMS + ON_ROOTS);
  private readonly spots: { m: Matrix4; y: number; phase: number }[] = [];
  private readonly shades = new Many(3);
  /** Flowering vines that let themselves down from the brass cradle, either side of the path. */
  private readonly vines = new Many(GARLANDS);
  private readonly vineSpots: { x: number; y: number; z: number; ry: number; s: number }[] = [];
  private seed: Piece | null = null;
  private tank: Piece | null = null;
  private pour: Piece | null = null;
  private hoop: Piece | null = null;
  private dome: Group[] = [];
  /** The gate: seconds since it was told to open (−1: shut), what is on its way to it, and from where. */
  private gateT = -1;
  private fly: 'flower' | 'light' | null = null;
  private from = { x: 0, y: 0, d: 0 };
  private flowerSpin = 0;
  /** The valves' turning speed (rad/s) and angle. */
  private readonly spin = [0, 0];
  private readonly turn = [0, 0];
  private readonly nod = [0, 0, 0];
  /** The seed: seconds since it was let go (−1: hanging). */
  private seedT = -1;
  /** The tree: how high the wave has climbed, and whether it is climbing. */
  private wave = OPEN;
  private rising = false;
  private lastWave = NaN;
  private petalFall = 0;
  private readonly sapTop = { value: -1 };
  private readonly poolBase = new Color();
  private pool: MeshStandardMaterial | null = null;

  constructor(
    private readonly rc: Renderer,
    private readonly fx: Fx,
    bus: EventBus,
    private readonly kit: SunwaterKit | null,
    private readonly world: World,
  ) {
    this.root.name = 'gallery';
    this.root.position.set(AXIS_X, 0, zOf(O));
    this.root.updateMatrix();
    this.root.matrixAutoUpdate = false;
    world.root.add(this.root);
    void kit?.late.then(() => this.build());

    bus.on('gate', (e) => {
      this.gateT = 0;
      this.fly = e.how === 'handle' ? 'flower' : 'light';
      this.from.x = this.rx;
      this.from.y = this.ry + 0.95;
      this.from.d = e.d;
    });
    bus.on('mark', (e) => {
      if (!e.hit) return;
      this.nod[e.i] = 1;
      surfaceAt(e.d, MARKS[e.i].u, _pt);
      this.fx.burst(_pt.x, _pt.y + 1.4, 0, 10, LEAF, 4, 0.1, 0.6, 5);
    });
    bus.on('valve', (e) => {
      if (!e.ok) return;
      this.spin[e.i] = 16;
      this.fx.burst(e.x, 1.4, 0, 14, BRASS, 4.5, 0.09, 0.55, 8);
      this.fx.burst(e.x, 0.3, 0, 12, SPRAY, 3.5, 0.08, 0.5, 10);
    });
    bus.on('roots', (e) => {
      if (e.way === 'high') {
        this.seedT = 0;
        this.fx.burst(e.x, e.y + 0.8, 0, 26, LEAF, 6, 0.14, 0.9, 6, true);
        this.fx.burst(e.x, e.y + 1.2, 0, 12, CORAL, 4, 0.1, 0.8, 4, true);
      } else this.fx.burst(e.x, 1.2, -0.4, 22, LEAF, 5.5, 0.12, 0.8, 6, true);
    });
    bus.on('bloom', () => {
      this.rising = true;
      this.wave = WAVE_FROM;
    });
  }

  private rx = 0;
  private ry = 0;

  // --- Making it --------------------------------------------------------------------------------------------------------

  private place(name: string, x: number, y: number, d: number, from: number, to: number, o: { cast?: boolean; swap?: Record<string, Material>; mirror?: boolean; rz?: number } = {}): Piece | null {
    const node = this.kit?.get(name);
    if (!node) return null;
    const group = new Group();
    group.name = name;
    group.position.set(x, y, -(d - O));
    if (o.rz) group.rotation.z = o.rz;
    if (o.mirror) group.scale.x = -1;
    const water = node.parts.some((part) => part.matName === 'Water' || part.matName === 'WaterFall');
    for (const part of node.parts) {
      const m = new Mesh(part.geo, o.swap?.[part.matName] ?? part.mat);
      m.receiveShadow = !water;
      if (water) m.renderOrder = 3;
      group.add(m);
    }
    if (o.cast !== false && !water) for (const m of casters(node)) group.add(m);
    this.root.add(group);
    const p = { group, from, to };
    this.pieces.push(p);
    return p;
  }

  private many(into: Many, name: string, cast = false): void {
    const node = this.kit?.get(name);
    if (!node) return;
    for (const part of node.parts) {
      const im = new InstancedMesh(part.geo, part.mat, into.n);
      im.instanceMatrix.setUsage(DynamicDrawUsage);
      im.frustumCulled = false;
      im.castShadow = cast;
      im.receiveShadow = true;
      im.name = `${name}:${part.matName}`;
      this.root.add(im);
      into.meshes.push(im);
    }
    for (let i = 0; i < into.n; i++) into.set(i, _z);
  }

  private build(): void {
    const kit = this.kit;
    if (this.ready || !kit?.has('WaterGate_LOD0')) return;
    // --- The gate.
    const stand = (name: string, x: number, d: number, from: number, to: number, y = 0, mirror = false): void => this.row.add(kit.get(name), x, y, -(d - O), from, to, mirror);
    stand('WaterGate_LOD0', RING.x, RING.d, 372, 500);
    this.tank = this.place('GateTank_LOD0', RING.x, 0, RING.d, 372, 500, { swap: { Water: kit.mats.WaterGlaze } });
    this.pour = this.place('GatePour_LOD0', RING.x, 0, RING.d, 372, 500);
    this.many(this.petals, 'GatePetal_LOD0');
    this.many(this.hubs, 'GateHub_LOD0');
    // --- The ride.
    stand('Sluice_LOD0', SPILL.lane * 2, SPILL.arch, 400, SPILL.arch + 1.2);
    surfaceAt(HOOP.d, 0, _pt);
    this.hoop = this.place('ReedHoop_LOD0', _pt.x + HOOP.dx, _pt.y, HOOP.d, 440, HOOP.d + 1.2);
    this.many(this.hoops, 'WakeHoop_LOD0', true);
    stand('PoolDoor_LOD0', BRICK.lane * 2, BRICK.d, 440, BRICK.d + 1.2);
    // --- The roots.
    for (const v of [ROOTS.valve1, ROOTS.valve2]) stand('RootValve_LOD0', v.lane * 2, v.d, 480, v.d + 1.4);
    this.many(this.blades, 'ValveLeaf_LOD0');
    stand('RootBarrier_LOD0', -2, ROOTS.arch, 500, ROOTS.arch + 1.2);
    const sap = this.rising_(kit.mats.WaterGlaze as MeshStandardMaterial);
    for (const mirror of [false, true]) {
      stand('TreeRoot_LOD0', 0, TREE_D, 500, 700, 0, mirror);
      this.place('TreeSap_LOD0', 0, 0, TREE_D, 500, 700, { mirror, cast: false, swap: { Water: sap } });
    }
    // --- The crown.
    stand('LeafCrown_LOD0', CROWN.x, CROWN.d, 490, CROWN.d + 1, CROWN.y + 0.8);
    this.row.build('gallery');
    this.seed = this.place('CrownSeed_LOD0', CROWN.x, CROWN.y + 1.5, CROWN.d, 490, 650);
    this.blossom();
    this.garlands();
    this.shade();
    // --- The dome's crown, seen from the garden and the crossing.
    for (const name of ['DomeCrown_LOD0', 'DomeCrown_LOD1']) {
      const p = this.place(name, 0, 0, 640, 0, 0, { cast: false });
      if (p) {
        this.pieces.pop();
        this.dome.push(p.group);
      }
    }
    const pool = kit.mats.WaterPool as MeshStandardMaterial;
    if (pool?.color) {
      this.pool = pool;
      this.poolBase.copy(pool.color);
    }
    this.root.traverse((o) => {
      if ((o as Mesh).isMesh || o.type === 'Group') {
        o.updateMatrix();
        o.matrixAutoUpdate = o === this.seed?.group || this.dome.includes(o as Group);
      }
    });
    this.ready = true;
    this.lastWave = NaN;
    this.rc.warm(this.root);
  }

  /** Water that has climbed only so high (the veins of the roots). */
  private rising_(src: MeshStandardMaterial): Material {
    const m = patch(src.clone(), { flow: 1.6, ripple: 0.4, caustic: 0.6, tag: 'sap' }) as MeshStandardMaterial;
    m.emissive.set(0x1fd0c0);
    m.emissiveIntensity = 0.75;
    m.opacity = 0.95;
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (shader, renderer) => {
      prev.call(m, shader, renderer);
      shader.uniforms.uSap = this.sapTop;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vSap;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSap = position.y;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSap;\nuniform float uSap;').replace('#include <color_fragment>', '#include <color_fragment>\nif ( vSap > uSap ) discard;\nfloat sapHead = exp( -( uSap - vSap ) * 1.4 );\ntotalEmissiveRadiance += vec3( 0.7, 0.9, 0.8 ) * sapHead;\ndiffuseColor.rgb = mix( diffuseColor.rgb, vec3( 1.0 ), 0.7 * sapHead );');
    };
    return m;
  }

  /** Where the tree flowers: clusters on the outside of its leaf masses, most of them low and on the side she comes from; and a few on its feet. */
  private blossom(): void {
    const kit = this.kit!;
    const node = kit.levels('CradleTree').lod[0];
    this.many(this.blossoms, 'Blossom_LOD0');
    if (!node) return;
    const cand: Vector3[] = [];
    for (const part of node.parts) {
      if (part.matName !== 'FoliageLight' && part.matName !== 'FoliageJade') continue;
      const P = part.geo.getAttribute('position');
      const N = part.geo.getAttribute('normal');
      for (let i = 0; i < P.count; i += 7) {
        const y = P.getY(i);
        const z = P.getZ(i);
        const r = Math.hypot(P.getX(i), z);
        // (Toward her, or low enough to be over her head; never on the far side, where no one looks.)
        if (r < 3.4 || y > 34 || (z < -5 && y > 19)) continue;
        if (N.getY(i) > 0.75 && y > 16) continue;
        cand.push(new Vector3(P.getX(i), y, z));
      }
    }
    const pick: Vector3[] = [];
    for (let k = 0; k < cand.length * 3 && pick.length < BLOSSOMS; k++) {
      const c = cand[Math.floor(hash1(k * 1.37 + 5) * cand.length)];
      if (!c) break;
      const near = 2.5 - 0.9 * smoothstep(0, cand.length * 2, k);
      if (pick.some((q) => q.distanceToSquared(c) < near * near)) continue;
      pick.push(c);
    }
    const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number, s: number): void => {
      _p.set(nx, ny, nz).normalize();
      _q.setFromUnitVectors(_s.set(0, 1, 0), _p);
      this.spots.push({ m: new Matrix4().compose(new Vector3(x, y, z), _q.clone(), new Vector3(s, s, s)), y, phase: hash1(this.spots.length * 3.1) });
    };
    pick.forEach((p, i) => {
      const s = 1.15 + 0.75 * hash1(i * 7.7) + 0.35 * smoothstep(14, 30, p.y);
      put(p.x, p.y, p.z - (640 - O), p.x, 5 + 6 * hash1(i * 2.3) - 7 * smoothstep(18, 11, p.y), p.z + 3, s);
    });
    // On the two roots by the path, from the floor up (they flower first).
    for (let i = 0; i < ON_ROOTS; i++) {
      const side = i & 1 ? 1 : -1;
      const t = Math.floor(i / 2) / (ON_ROOTS / 2 - 1);
      const x = 3.75 + 1.15 * Math.sin(t * Math.PI * 0.9);
      const y = 0.75 + 6.6 * t;
      const d = TREE_D - 1.2 + 7.6 * t ** 0.85;
      put(side * (x + 0.45), y + 0.35, -(d - O), side * 0.8, 0.7, 0.9, 0.42 + 0.3 * t);
    }
  }

  private garlands(): void {
    this.many(this.vines, 'Garland_LOD0');
    // Round the ring of the cradle, thick where she looks from and clear over the path itself.
    for (let i = 0; i < GARLANDS; i++) {
      const side = i & 1 ? 1 : -1;
      const a = 0.5 + Math.floor(i / 2) * 0.32;
      const r = 6.35;
      this.vineSpots.push({ x: side * Math.sin(a) * r, y: 8.75, z: -(640 - O) + Math.cos(a) * r, ry: side * a + hash1(i * 5.3), s: 0.85 + 0.4 * hash1(i * 2.9) });
    }
  }

  /** Leaf shade that moves over the paving beside her once there are leaves to throw it. */
  private shade(): void {
    const node = this.kit?.get('LeafShade_SHADOW');
    if (!node) return;
    const only = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    for (const part of node.parts) {
      const im = new InstancedMesh(part.geo, only, 3);
      im.instanceMatrix.setUsage(DynamicDrawUsage);
      im.frustumCulled = false;
      im.castShadow = true;
      this.root.add(im);
      this.shades.meshes.push(im);
    }
    for (let i = 0; i < 3; i++) this.shades.set(i, _z);
  }

  // --- Each attempt, each frame ------------------------------------------------------------------------------------------

  reset(ctx: GameContext): void {
    const run = ctx.run;
    const xp = run.mode === 'expedition';
    this.gateT = run.gate ? 99 : -1;
    this.fly = null;
    this.seedT = -1;
    this.spin[0] = this.spin[1] = xp && run.roots ? 0.8 : 0;
    this.nod.fill(0);
    this.rising = false;
    this.petalFall = 0;
    this.wave = !xp || run.bloom === 3 ? OPEN : ASLEEP;
    this.sapTop.value = run.spill && run.roots ? 99 : -1;
    this.showTree(xp);
  }

  private showTree(xp: boolean): void {
    if (this.wave === this.lastWave) return;
    this.lastWave = this.wave;
    TreeWave.value.x = this.wave;
    this.world.wakeTree(this.wave > 24);
    const k = smoothstep(4, 40, this.wave);
    if (this.pool) this.pool.color.copy(this.poolBase).lerp(REFLECT, xp ? 0.4 * k : 0);
    // (Endless has the tree it always had: leaves, no flowers.)
    const w = xp ? this.wave : ASLEEP;
    for (let i = 0; i < this.spots.length; i++) {
      const s = this.spots[i];
      const t = spring(clamp((w - s.y - 3.5 * s.phase) / 5, 0, 1));
      if (t <= 0.001) this.blossoms.set(i, _z);
      else this.blossoms.set(i, _n.copy(s.m).multiply(_m.makeScale(t, t, t)));
    }
    this.blossoms.flush(w > 0);
    for (let i = 0; i < this.vineSpots.length; i++) {
      const v = this.vineSpots[i];
      const t = clamp((w - 5.5 - (i >> 1) * 0.7) / 9, 0, 1);
      const k = spring(t);
      this.vines.set(i, t <= 0.001 ? _z : _m.compose(_p.set(v.x, v.y, v.z), _q.setFromEuler(_e.set(0, v.ry, 0.14 * (1 - t) * Math.sin(t * 9 + i))), _s.set(v.s * (0.5 + 0.5 * k), v.s * k, v.s * (0.5 + 0.5 * k))));
    }
    this.vines.flush(w > 5);
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const D = run.distance;
    const xp = run.mode === 'expedition';
    const home = run.phase === 'ready';
    const p = ctx.player;
    this.rx = p.x;
    this.ry = p.y;
    this.time += t.dt;
    if (!this.ready) return;
    // The dome wears its crown from the first restoration on, in the garden and all the way up to its door.
    const crowned = ctx.canopy.data.bloomed && (home || xp) && D < 470;
    this.dome.forEach((g, i) => (g.visible = crowned && (D < 250 ? 1 : 0) === i));

    const here = xp && D > 330 && D < 760;
    this.root.visible = here || crowned;
    if (!here) {
      if (this.root.visible) this.hideAll();
      return;
    }
    for (const q of this.pieces) q.group.visible = D > q.from && D < q.to;
    this.row.show(D);
    this.drawGate(ctx, D, t.dt);
    this.drawRide(D, t.dt);
    this.drawRoots(ctx, D, t.dt);
    this.drawTree(ctx, D, t.dt);
  }

  private hideAll(): void {
    this.row.show(0, false);
    for (const q of this.pieces) q.group.visible = false;
    for (const m of [this.petals, this.hubs, this.blades, this.hoops, this.shades, this.blossoms, this.vines]) m.flush(false);
    this.lastWave = NaN;
  }

  /** Eight petals round a hub: `open` 0 (a closed flower) … 1 (edge on), turned by `a`. */
  private flower(at: number, x: number, y: number, z: number, s: number, open: number, a: number, ry = 0): void {
    _n.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(0, ry, a)), _s.set(s, s, s));
    this.hubs.set(at / PETALS, _n);
    for (let k = 0; k < PETALS; k++) {
      _m.makeRotationFromEuler(_e.set(0, open * 1.42, (k * Math.PI * 2) / PETALS, 'ZYX'));
      _m.elements[14] = 0.024 * (k & 1) * (1 - open);
      this.petals.set(at + k, _m.premultiply(_n));
    }
  }

  private drawGate(ctx: GameContext, D: number, dt: number): void {
    const run = ctx.run;
    const on = D > 372 && D < 500;
    const wet = ctx.expedition.has(REPAIR_WHEEL);
    if (this.gateT >= 0 && this.gateT < 90) {
      const was = this.gateT;
      this.gateT += dt;
      if (was < FLY && this.gateT >= FLY) {
        this.fx.burst(RING.x, RING.y, D - RING.d + 0.4, 22, BRASS, 5.5, 0.1, 0.7, 6);
        if (!wet) this.fx.burst(RING.x, RING.y - 0.7, D - RING.d + 0.4, 12, DUST, 2.5, 0.14, 0.9, 3);
      }
      if (wet && was < FLY + 0.35 && this.gateT >= FLY + 0.35) this.fx.burst(RING.x + 0.2, 0.9, D - RING.d - 1.4, 30, SPRAY, 6.5, 0.12, 0.8, 11);
    }
    const open = this.gateT < 0 ? 0 : ease(clamp((this.gateT - FLY) / TURN, 0, 1));
    this.flowerSpin += dt * (open >= 1 && wet ? 0.55 : 0);
    if (this.tank) this.tank.group.visible &&= wet;
    if (this.pour) this.pour.group.visible &&= wet && open > 0.35;
    const beckon = this.gateT < 0 ? 0.06 * Math.sin(this.time * 2.4) : 0;
    this.flower(0, RING.x, RING.y, -(RING.d - O) + 0.08, 1, open, -open * Math.PI * 1.75 - this.flowerSpin + beckon);
    // The brass flower in the lane, waiting for a hand; or on its way to its seat.
    let shown = false;
    if (this.gateT < 0) {
      const K = ctx.course.picks;
      for (let i = 0; i < K.n; i++) {
        const k = K.items[i];
        if (!k.handle || !k.gate) continue;
        shown = true;
        this.flower(PETALS, k.x, k.y + Math.sin(this.time * 2.2) * 0.1, -(k.d - O), 0.52, 0.12 + 0.1 * Math.sin(this.time * 3), this.time * 1.1, Math.sin(this.time * 1.7) * 0.4);
      }
    } else if (this.gateT < FLY) {
      const u = this.gateT / FLY;
      const e = ease(u);
      const f = this.from;
      const x = f.x + (RING.x - f.x) * e;
      const y = f.y + (RING.y - f.y) * e + Math.sin(u * Math.PI) * 1.3;
      const d = f.d + (RING.d - f.d) * e;
      if (this.fly === 'flower') {
        shown = true;
        this.flower(PETALS, x, y, -(d - O), 0.52 - 0.2 * e, 0.2, this.time * 14);
      }
      const g = this.fly === 'light' ? 1.5 : 1.1;
      this.fx.glow.put(x, y, D - d, g, g, 1);
      this.fx.glow.tint(0.95, 0.62, 0.18);
      this.fx.burst(x, y, D - d, 1, BRASS, 1.2, 0.08, 0.5, 2);
    }
    if (!shown) {
      this.hubs.set(1, _z);
      for (let k = 0; k < PETALS; k++) this.petals.set(PETALS + k, _z);
    }
    if (!run.gate && this.gateT < 0 && D > 400) {
      // Shut: a slow gleam round the ring, the same beckon as the bare spindle by the lift wheel.
      const k = 0.5 + 0.5 * Math.sin(this.time * 3);
      this.fx.glow.put(RING.x, RING.y, D - RING.d + 0.3, 1.5 + 0.3 * k, 1.5 + 0.3 * k, 1);
      this.fx.glow.tint(0.2 + 0.1 * k, 0.14 + 0.07 * k, 0.04);
    }
    this.petals.flush(on);
    this.hubs.flush(on);
  }

  private drawRide(D: number, dt: number): void {
    const wet = SpillWater.front > SPILL.catch;
    if (this.hoop) this.hoop.group.visible &&= wet;
    const on = wet && D > 440 && D < MARKS[2].d + 1.5;
    if (on)
      MARKS.forEach((m, i) => {
        this.nod[i] = Math.max(0, this.nod[i] - dt * 1.6);
        const n = this.nod[i];
        surfaceAt(m.d, m.u, _pt);
        const s = D > m.d + 1.2 ? 0 : 1 + 0.12 * n;
        this.hoops.set(i, _m.compose(_p.set(_pt.x, _pt.y, -(m.d - O)), _q.setFromEuler(_e.set(-0.5 * n * Math.sin(n * 9), 0, -_pt.tilt)), _s.set(s, s, s)));
      });
    this.hoops.flush(on);
  }

  private drawRoots(ctx: GameContext, D: number, dt: number): void {
    const run = ctx.run;
    const on = D > 480 && D < ROOTS.valve2.d + 1.4;
    for (let i = 0; i < 2; i++) {
      const v = i ? ROOTS.valve2 : ROOTS.valve1;
      this.spin[i] = damp(this.spin[i], run.roots ? 1.1 : 0, 0.5, dt);
      this.turn[i] += this.spin[i] * dt;
      if (!on) continue;
      const gone = D > v.d + 1.2;
      for (let k = 0; k < BLADES; k++) {
        const a = ((k / BLADES) * Math.PI * 2 + this.turn[i]) % (Math.PI * 2);
        // (Below the paving nothing is drawn: the horseshoe is open there.)
        const down = Math.cos(a) < -0.58;
        if (gone || down) this.blades.set(i * BLADES + k, _z);
        else this.blades.set(i * BLADES + k, _m.compose(_p.set(v.lane * 2, VALVE_Y, -(v.d - O)), _q.setFromEuler(_e.set(0, 0, a)), _s.set(1, 1, 1)));
      }
    }
    this.blades.flush(on);
  }

  private drawTree(ctx: GameContext, D: number, dt: number): void {
    const run = ctx.run;
    // --- The seed: hangs turning in its crown; let go, it swings out ahead and drops into the rill at the tree's foot.
    if (this.seed) {
      const g = this.seed.group;
      const T = 1.15;
      if (this.seedT < 0) {
        const sway = Math.sin(this.time * 1.6) * 0.06;
        g.position.set(CROWN.x, CROWN.y + 1.5, -(CROWN.d - O));
        g.rotation.set(sway, this.time * 0.6, sway * 0.7);
        g.visible = D > this.seed.from && D < CROWN.d + 1.5;
        if (g.visible) {
          this.fx.glow.put(CROWN.x, CROWN.y + 1.0, D - CROWN.d, 1.3, 1.3, 1);
          this.fx.glow.tint(0.34, 0.12, 0.07);
        }
      } else {
        const was = this.seedT;
        this.seedT += dt;
        const u = Math.min(1, this.seedT / T);
        const x = CROWN.x * (1 - ease(u));
        const y = (CROWN.y + 1.5) * (1 - u * u) + 1.6 * Math.sin(u * Math.PI) * (1 - u) + 0.3;
        const d = CROWN.d + 1.5 + (FEET.d - 3 - CROWN.d - 1.5) * u;
        g.position.set(x, y, -(d - O));
        g.rotation.set(-this.seedT * 7, this.seedT * 3, 0);
        g.visible = u < 1;
        if (u < 1) {
          this.fx.glow.put(x, y - 0.4, D - d, 1.8, 1.8, 1);
          this.fx.glow.tint(0.8, 0.3, 0.16);
          this.fx.burst(x, y, D - d, 1, u % 0.1 < 0.05 ? CORAL : LEAF, 1.6, 0.1, 0.7, 3);
        } else if (was < T) {
          this.fx.burst(0, 0.3, D - FEET.d + 3, 24, SPRAY, 5, 0.1, 0.7, 11);
          this.fx.burst(0, 0.4, D - FEET.d + 3, 18, CORAL, 4.5, 0.1, 0.9, 5);
        }
      }
    }
    // --- The veins fill as the water reaches the tree's feet.
    if (SpillWater.front >= FEET.d && this.sapTop.value < 90) this.sapTop.value = Math.min(99, Math.max(0, this.sapTop.value) + dt * (this.sapTop.value < 13 ? 9 : 400));

    // --- The wave.
    if (this.rising) {
      this.wave += WAVE_RATE * dt;
      if (this.wave > WAVE_TOP) {
        this.wave = OPEN;
        this.rising = false;
      }
      this.petalFall = 5;
      // Leaves and petals let go along its edge, close enough to the path to be seen.
      if (this.wave > 6 && this.wave < 44 && hash1(this.time * 29.3) < this.fx.spare) {
        const a = hash1(this.time * 91.7) * Math.PI * 2;
        const r = 4 + 8 * hash1(this.time * 53.1);
        this.fx.burst(Math.cos(a) * r, Math.min(this.wave, 26), D - 640 + Math.abs(Math.sin(a)) * r, 2, hash1(this.time * 17.3) < 0.55 ? CORAL : LEAF, 3, 0.22, 1.5, 3);
      }
    }
    const awake = this.wave > 40;
    this.showTree(true);
    this.blossoms.flush(this.wave > 0 && D > 480);
    this.vines.flush(this.wave > 5 && D > 480);
    // --- Petals on the air under an open tree, and its shade moving on the paving.
    if (awake && D > 585 && D < 690 && dt > 0) {
      this.petalFall -= dt;
      if (hash1(this.time * 77.7) < 0.22 * this.fx.spare) this.fx.burst((hash1(this.time * 31) - 0.5) * 9, p_y(ctx) + 4.5 + 2 * hash1(this.time * 13), -6 - 14 * hash1(this.time * 7.1), 1, CORAL, 0.8, 0.13, 2.2, 1.6);
    }
    const lit = clamp((this.wave - 14) / 22, 0, 1);
    const under = lit > 0 && D > 560 && D < 700;
    if (under)
      for (let i = 0; i < 3; i++) {
        const w = this.time * (0.8 + i * 0.13) + i * 2.1;
        const d = [606, 634, 662][i];
        const s = lit * (1.05 + 0.05 * Math.sin(w * 0.7));
        this.shades.set(i, _m.compose(_p.set(4.6 + 0.35 * Math.sin(w), 9.5, -(d - O) + 4 + 0.3 * Math.cos(w * 0.8)), _q.setFromEuler(_e.set(0.05 * Math.sin(w), i * 2.2 + 0.07 * Math.sin(w * 0.9), 0)), _s.set(s, 1, s)));
      }
    this.shades.flush(under);
    void run;
  }
}
const p_y = (ctx: GameContext): number => ctx.player.y;
/** What the still water under the tree gives back once it has flowered. */
const REFLECT = new Color(0xc98f7c);
