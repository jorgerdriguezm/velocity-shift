import { Color, Group, Mesh, type Material, type Object3D } from 'three';
import { Glow } from '../config/Palettes';
import { Tuning } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import { ObjectPool } from '../core/ObjectPool';
import { CAR_GAP, CAR_LENGTH } from '../graphics/TrainFactory';
import type { WorldMaterials } from '../render/Materials';
import { MultiBuilder } from '../world/GeometryKit';
import type { Obstacle } from './Obstacles';
import { RAIL_GAPS, WALL_LENGTHS, railLength } from './PatternLibrary';

/** A pooled visual bound to one obstacle. */
export interface ObstacleView {
  kind: Obstacle['kind'];
  root: Object3D;
  /** Train cars (trains only). */
  cars: Object3D[];
  /** Knock-over animation clock (hurdles / overheads), −1 = standing. */
  hitT: number;
  shadow: boolean | null;
  /** Pool key for length-bucketed walls / rails. */
  sizeKey: string;
  /** Shock barrier has finished its drop-in (landing burst emitted). */
  dropped: boolean;
}

/** Shock barriers stay hidden until this far ahead, then fall in over `SHOCK_FALL` metres. */
const SHOCK_SHOW = 78;
const SHOCK_FALL = 14;

const C = (c: number | Color, k = 1): Color => new Color(c).multiplyScalar(k);

function buildRamp(): MultiBuilder {
  const O = Tuning.obstacles;
  const L = O.rampLen;
  const H = O.trainTop;
  const W = O.rampHalfW * 2;
  const slope = Math.atan2(H, L);
  const deck = Math.hypot(H, L);
  const b = new MultiBuilder(1.5);
  // Deck: striped plate whose top surface runs from (z 0, y 0) to (z −L, y H).
  b.box('metal', W, 0.22, deck, 0, H / 2 - 0.13, -L / 2, { rx: slope, ao: 0, tint: C(0xb9c2d6) });
  b.box('stripes', 0.22, 0.3, deck, -W / 2 + 0.06, H / 2 - 0.02, -L / 2, { rx: slope, ao: 0, uv: { mode: 'world', su: 0.5, sv: 0.5 } });
  b.box('stripes', 0.22, 0.3, deck, W / 2 - 0.06, H / 2 - 0.02, -L / 2, { rx: slope, ao: 0, uv: { mode: 'world', su: 0.5, sv: 0.5 } });
  // Scaffold legs under the deck + cross-bracing.
  for (const f of [0.3, 0.55, 0.8, 0.98]) {
    const z = -L * f;
    const h = H * f - 0.2;
    for (const sx of [-1, 1]) b.box('steel', 0.16, h, 0.16, sx * (W / 2 - 0.15), h / 2, z, { ao: 0.35 });
    b.box('steel', W - 0.3, 0.1, 0.1, 0, h * 0.5, z, { ao: 0 });
  }
  b.box('steel', 0.08, 0.08, L * 0.9, -(W / 2 - 0.15), 0.35, -L * 0.52, { ao: 0 });
  b.box('steel', 0.08, 0.08, L * 0.9, W / 2 - 0.15, 0.35, -L * 0.52, { ao: 0 });
  // Chevron lights along the lip so the ramp reads from far away.
  for (let i = 0; i < 3; i++) b.glowBox(0.5, 0.06, 0.08, (i - 1) * 0.65, 0.08, -0.05, C(Glow.signalGreen), 3);
  return b;
}

function buildHurdle(): MultiBuilder {
  const O = Tuning.obstacles;
  const W = O.hurdleHalfW * 2;
  const top = O.hurdleTop;
  const b = new MultiBuilder();
  for (const sx of [-1, 1]) {
    b.box('steel', 0.12, top - 0.05, 0.12, sx * (W / 2 - 0.12), (top - 0.05) / 2, -O.hurdleDepth / 2, { ao: 0.3 });
    b.rbox('paint', 0.42, 0.1, 0.5, 0.04, sx * (W / 2 - 0.12), 0.05, -O.hurdleDepth / 2, { tint: C(0x2b2f45) });
  }
  b.rbox('stripes', W, 0.4, 0.12, 0.05, 0, top - 0.22, -0.06, { ao: 0, uv: { mode: 'world', su: 0.5, sv: 0.5 } });
  b.box('steel', W - 0.2, 0.08, 0.08, 0, 0.36, -0.1, { ao: 0 });
  for (const sx of [-1, 1]) b.sphere('glow', 0.07, sx * (W / 2 - 0.12), top + 0.02, -0.06, { tint: C(Glow.sodium), intensity: 3.2, ao: 0 });
  return b;
}

function buildOverhead(): MultiBuilder {
  const O = Tuning.obstacles;
  const W = O.overheadHalfW * 2;
  const b = new MultiBuilder();
  const z = -O.overheadDepth / 2;
  const postH = O.overheadTop + 0.25;
  for (const sx of [-1, 1]) {
    b.box('steel', 0.18, postH, 0.18, sx * (W / 2 + 0.05), postH / 2, z, { ao: 0.3 });
    b.rbox('paint', 0.5, 0.12, 0.6, 0.04, sx * (W / 2 + 0.05), 0.06, z, { tint: C(0x2b2f45) });
  }
  // Striped crash beam on the underside (the bit you duck under) + a sign board above it.
  b.rbox('stripes', W + 0.1, 0.48, O.overheadDepth, 0.06, 0, O.overheadBottom + 0.24, z, { ao: 0, uv: { mode: 'world', su: 0.5, sv: 0.5 } });
  b.box('signs', W - 0.1, O.overheadTop - O.overheadBottom - 0.55, 0.08, 0, (O.overheadTop + O.overheadBottom + 0.48) / 2, z + 0.02, {
    uv: { mode: 'rect', rect: [0.5, 0.5, 1, 1] },
    ao: 0,
  });
  b.rbox('paint', W + 0.2, 0.14, O.overheadDepth + 0.05, 0.05, 0, O.overheadTop - 0.07, z, { tint: C(0x30324a) });
  b.glowBox(W - 0.2, 0.05, 0.06, 0, O.overheadBottom + 0.02, 0.02, C(Glow.signal), 3.2);
  return b;
}

const SHOCK = C(0xff2a6a);
const SHOCK_HOT = C(0xffd0e0);

/** Emitter post: dark housing, glowing cap and coil rings. */
function shockPost(b: MultiBuilder, x: number, h: number, z: number): void {
  b.rbox('paint', 0.34, h, 0.34, 0.06, x, h / 2, z, { tint: C(0x1c1a2e), ao: 0.2 });
  b.rbox('paint', 0.6, 0.14, 0.6, 0.05, x, 0.07, z, { tint: C(0x2b2f45) });
  for (let y = 0.3; y < h - 0.1; y += 0.35) b.glowBox(0.38, 0.04, 0.38, x, y, z, SHOCK, 1.8);
  b.sphere('glow', 0.13, x, h + 0.08, z, { tint: SHOCK, intensity: 4.5, ao: 0 }, 10, 8);
}

/** Sentinel shock hurdle: two emitters and a crackling energy band at hurdle height. */
function buildShockHurdle(): MultiBuilder {
  const O = Tuning.obstacles;
  const W = O.hurdleHalfW * 2;
  const top = O.hurdleTop;
  const z = -O.hurdleDepth / 2;
  const b = new MultiBuilder();
  for (const sx of [-1, 1]) shockPost(b, sx * (W / 2 - 0.12), top, z);
  b.glowBox(W - 0.3, 0.07, 0.07, 0, top - 0.08, z, SHOCK_HOT, 4);
  b.glowBox(W - 0.3, 0.05, 0.05, 0, top - 0.32, z, SHOCK, 3.2);
  b.glowBox(W - 0.3, 0.04, 0.04, 0, top - 0.55, z, SHOCK, 2.4);
  b.box('additive', W - 0.3, top - 0.1, 0.5, 0, (top - 0.1) / 2 + 0.05, z, { tint: C(SHOCK, 0.18), ao: 0 });
  return b;
}

/** Sentinel shock overhead: tall emitters holding an energy sheet; its bright lower edge is the duck line. */
function buildShockOverhead(): MultiBuilder {
  const O = Tuning.obstacles;
  const W = O.overheadHalfW * 2;
  const z = -O.overheadDepth / 2;
  const b = new MultiBuilder();
  for (const sx of [-1, 1]) shockPost(b, sx * (W / 2 + 0.05), O.overheadTop + 0.2, z);
  b.glowBox(W, 0.08, 0.08, 0, O.overheadBottom + 0.04, z, SHOCK_HOT, 4.2);
  for (let y = O.overheadBottom + 0.4; y < O.overheadTop; y += 0.4) b.glowBox(W, 0.035, 0.035, 0, y, z, SHOCK, 2.2);
  b.box('additive', W, O.overheadTop - O.overheadBottom, 0.4, 0, (O.overheadTop + O.overheadBottom) / 2, z, { tint: C(SHOCK, 0.16), ao: 0 });
  return b;
}

/**
 * Neon wall-run billboard for the RIGHT side (left side is mirrored with scale.x = −1).
 * Board leans outward; cyan base strip, magenta crown, forward chevrons so it reads as "run here".
 */
function buildWall(len: number): MultiBuilder {
  const W = Tuning.wallRun;
  const b = new MultiBuilder(2);
  const tilt = -0.2; // top leans away from the track
  const x = W.panelX + 0.12;
  const h = 3.1;
  const yc = 0.55 + h / 2;
  b.box('paint', 0.14, h, len, x, yc, -len / 2, { rz: tilt, tint: C(0x1a1d3a), ao: 0.15 });
  // Glowing face strips (slightly proud of the board, on the track side).
  const fx = x - 0.09;
  b.box('glow', 0.04, 0.12, len, fx + Math.sin(-tilt) * (0.62 - yc), 0.62, -len / 2, { rz: tilt, tint: C(Glow.neonCyan), intensity: 3.2, ao: 0 });
  b.box('glow', 0.04, 0.12, len, fx + Math.sin(-tilt) * (3.55 - yc), 3.55, -len / 2, { rz: tilt, tint: C(Glow.neonMagenta), intensity: 3.2, ao: 0 });
  // Chevrons » pointing down-track every 3 m.
  for (let z = 2; z < len - 1; z += 3) {
    for (const s of [-1, 1]) {
      b.box('glow', 0.04, 0.09, 1.0, fx + Math.sin(-tilt) * (2.05 + s * 0.28 - yc), 2.05 + s * 0.28, -z, {
        rz: tilt,
        rx: -s * 0.6,
        tint: C(Glow.neonCyan),
        intensity: 2.2,
        ao: 0,
      });
    }
  }
  // Steel legs and back bracing.
  for (let z = 1; z < len; z += 6) {
    b.box('steel', 0.14, 3.8, 0.14, x + 0.35, 1.9, -z, { ao: 0.3 });
    b.box('steel', 0.1, 0.1, 0.9, x + 0.2, 0.3, -z, { ry: Math.PI / 2, ao: 0 });
  }
  return b;
}

/** Mag-rail spanning a gap between two roofs (origin = rail start on the first roof). */
function buildRail(gap: number): MultiBuilder {
  const R = Tuning.rail;
  const len = railLength(gap);
  const b = new MultiBuilder(1.5);
  const y = R.y;
  b.cyl('steel', 0.1, 0.1, len, 0, y - 0.1, -len / 2, 10, { rx: Math.PI / 2, ao: 0 });
  b.box('glow', 0.07, 0.05, len, 0, y - 0.02, -len / 2, { tint: C(Glow.neonCyan), intensity: 3.4, ao: 0 });
  b.box('paint', 0.34, 0.12, len, 0, y - 0.24, -len / 2, { tint: C(0x262a4a), ao: 0 });
  // Magnetic clamps every 2 m (glow underside).
  for (let z = 1; z < len; z += 2) b.glowBox(0.42, 0.04, 0.18, 0, y - 0.31, -z, C(Glow.neonMagenta), 2.4);
  // A-frame pylons standing in the gap.
  for (const z of [R.overlap + 1.2, len - R.overlap - 1.2]) {
    for (const sx of [-1, 1]) {
      b.box('steel', 0.14, y + 0.1, 0.14, sx * 0.85, (y - 0.3) / 2, -z, { rz: sx * 0.2, ao: 0.3 });
    }
    b.box('steel', 1.4, 0.12, 0.14, 0, y - 0.32, -z, { ao: 0 });
    b.rbox('paint', 2.2, 0.16, 0.6, 0.05, 0, 0.08, -z, { tint: C(0x2b2f45) });
  }
  return b;
}

/**
 * Pools of obstacle meshes. Static geometry is built once per kind (merged per material →
 * 3–5 draw calls each); trains reuse the TrainFactory cars.
 */
export class ObstacleViews {
  private readonly cars: ObjectPool<Object3D>;
  private readonly pools: Record<'ramp' | 'hurdle' | 'overhead' | 'shockHurdle' | 'shockOverhead', ObjectPool<ObstacleView>>;
  private readonly bus: GameContext['bus'];
  /** Walls / rails: one pool per prebuilt length. */
  private readonly sized = new Map<string, ObjectPool<ObstacleView>>();
  private readonly trainViews: ObjectPool<ObstacleView>;

  constructor(ctx: GameContext) {
    this.bus = ctx.bus;
    const scene = ctx.rc.scene;
    const mats = ctx.gfx.materials;
    this.cars = new ObjectPool<Object3D>(
      () => {
        const c = ctx.gfx.trains.createCar();
        c.visible = false;
        scene.add(c);
        return c;
      },
      30,
      (c) => (c.visible = true),
      (c) => (c.visible = false),
    );
    const staticPool = (b: MultiBuilder, kind: ObstacleView['kind'], cap: number): ObjectPool<ObstacleView> => {
      const built = b.build();
      const materials: Material[] = built.keys.map((k) => (mats as WorldMaterials)[k]);
      return new ObjectPool<ObstacleView>(
        () => {
          const g = new Group();
          const m = new Mesh(built.geometry, materials);
          m.frustumCulled = false;
          m.castShadow = true;
          m.receiveShadow = true;
          g.add(m);
          g.visible = false;
          scene.add(g);
          return { kind, root: g, cars: [], hitT: -1, shadow: null, sizeKey: '', dropped: false };
        },
        cap,
        (v) => {
          v.root.visible = true;
          v.hitT = -1;
          v.dropped = false;
          v.root.rotation.set(0, 0, 0);
          v.root.position.y = 0;
        },
        (v) => (v.root.visible = false),
      );
    };
    this.pools = {
      ramp: staticPool(buildRamp(), 'ramp', 6),
      hurdle: staticPool(buildHurdle(), 'hurdle', 18),
      overhead: staticPool(buildOverhead(), 'overhead', 18),
      shockHurdle: staticPool(buildShockHurdle(), 'hurdle', 12),
      shockOverhead: staticPool(buildShockOverhead(), 'overhead', 12),
    };
    for (const L of WALL_LENGTHS) this.sized.set(`wall${L}`, staticPool(buildWall(L), 'wall', 3));
    for (const g of RAIL_GAPS) this.sized.set(`rail${railLength(g)}`, staticPool(buildRail(g), 'rail', 3));
    this.trainViews = new ObjectPool<ObstacleView>(() => ({ kind: 'train', root: new Group(), cars: [], hitT: -1, shadow: null, sizeKey: '', dropped: false }), 12);
  }

  acquire(o: Obstacle): ObstacleView | null {
    if (o.kind === 'train') {
      const v = this.trainViews.acquire();
      if (!v) return null;
      v.shadow = null;
      v.hitT = -1;
      for (let i = 0; i < o.cars; i++) {
        const c = this.cars.acquire();
        if (c) v.cars.push(c);
      }
      return v;
    }
    const key = this.poolKey(o);
    const pool = key.startsWith('wall') || key.startsWith('rail') ? this.sized.get(key) : this.pools[key as keyof ObstacleViews['pools']];
    if (!pool) return null;
    const v = pool.acquire();
    if (v) {
      v.shadow = null;
      v.sizeKey = key;
      v.root.scale.x = o.kind === 'wall' && o.x < 0 ? -1 : 1;
    }
    return v;
  }

  private poolKey(o: Obstacle): string {
    if (o.kind === 'wall' || o.kind === 'rail') return `${o.kind}${Math.round(o.len)}`;
    if (o.shock) return o.kind === 'hurdle' ? 'shockHurdle' : 'shockOverhead';
    return o.kind;
  }

  release(v: ObstacleView): void {
    if (v.kind === 'train') {
      for (const c of v.cars) this.cars.release(c);
      v.cars.length = 0;
      this.trainViews.release(v);
    } else if (this.sized.has(v.sizeKey)) {
      this.sized.get(v.sizeKey)!.release(v);
    } else {
      this.pools[v.sizeKey as keyof ObstacleViews['pools']].release(v);
    }
  }

  /** One of each static view, for GPU pre-warming. */
  get samples(): Object3D[] {
    return [...Object.values(this.pools), ...this.sized.values()].map((p) => {
      const v = p.acquire()!;
      p.release(v);
      return v.root;
    });
  }

  releaseAll(): void {
    for (const v of [...this.trainViews.active]) this.release(v);
    for (const p of Object.values(this.pools)) p.releaseAll();
    for (const p of this.sized.values()) p.releaseAll();
  }

  /** Position a view at track distance `d` (near end) relative to the runner. */
  place(v: ObstacleView, o: Obstacle, runnerD: number, dt: number): void {
    const z0 = -(o.d - runnerD);
    const shadowOn = o.d < runnerD + 38 && o.d + o.len > runnerD - 22;
    if (o.kind === 'train') {
      const moving = o.closeRatio > 0;
      let blastT = -1;
      if (v.hitT >= 0) blastT = v.hitT += dt;
      for (let k = 0; k < v.cars.length; k++) {
        const c = v.cars[k];
        c.position.set(o.x, 0, z0 - (k * (CAR_LENGTH + CAR_GAP) + CAR_LENGTH / 2));
        // Cars face −Z (headlights). Static trains show their tail lights to the runner;
        // oncoming trains are turned around so the headlights stare you down.
        c.rotation.y = moving ? Math.PI : 0;
        if (blastT < 0) {
          c.rotation.x = c.rotation.z = 0;
          continue;
        }
        // Shockwave: each car is flung up and off the side of the track, tumbling, then gone.
        const side = (o.id + k) % 2 ? 1 : -1;
        const t = Math.max(0, blastT - k * 0.04);
        c.position.x += side * t * 16;
        c.position.y = 7 * t - 14 * t * t;
        c.position.z -= t * 10;
        c.rotation.z = side * t * 3.2;
        c.rotation.x = -t * 1.5;
        c.visible = t < 0.75;
      }
      if (v.shadow !== shadowOn) {
        v.shadow = shadowOn;
        for (const c of v.cars) {
          c.traverse((m) => {
            const mesh = m as Mesh;
            if (!mesh.isMesh) return;
            if (mesh.userData.castsShadow === undefined) mesh.userData.castsShadow = mesh.castShadow;
            mesh.castShadow = shadowOn && mesh.userData.castsShadow;
          });
        }
      }
      return;
    }
    const r = v.root;
    r.position.set(o.kind === 'wall' ? 0 : o.x, 0, z0);
    if (o.shock && v.hitT < 0) {
      // Dropped in by the Sentinel: hidden far out, then falls onto the track with a burst.
      const ahead = o.d - runnerD;
      r.visible = ahead < SHOCK_SHOW;
      const f = Math.min(1, Math.max(0, (SHOCK_SHOW - ahead) / SHOCK_FALL));
      r.position.y = (1 - f) * (1 - f) * 11;
      r.rotation.y = (1 - f) * 2.5;
      if (f >= 1 && !v.dropped) {
        v.dropped = true;
        this.bus.emit('shockDrop', { x: o.x, d: o.d, y: 0.2 });
      }
    }
    if (v.shadow !== shadowOn) {
      v.shadow = shadowOn;
      (r.children[0] as Mesh).castShadow = shadowOn;
    }
    if (v.hitT >= 0) {
      // Knocked flying: tip away from the runner, pop up, slide off.
      v.hitT += dt;
      const t = v.hitT;
      r.rotation.x = -Math.min(1.45, t * 7);
      r.rotation.z = (o.id % 2 ? 1 : -1) * Math.min(0.5, t * 2);
      r.position.y = Math.max(0, 2.2 * t - 6 * t * t) + (o.kind === 'overhead' ? 0 : 0);
      r.position.z = z0 - Math.min(4, t * 14);
    }
  }

  get stats(): { cars: number; statics: number } {
    return { cars: this.cars.active.length, statics: this.pools.ramp.active.length + this.pools.hurdle.active.length + this.pools.overhead.active.length };
  }
}
