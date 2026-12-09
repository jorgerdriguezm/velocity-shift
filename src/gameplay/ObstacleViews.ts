import { Color, type BufferGeometry, type Object3D } from 'three';
import { Glow } from '../config/Palettes';
import { Tuning } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import { ObjectPool } from '../core/ObjectPool';
import { CAR_GAP, CAR_LENGTH, type TrainFactory } from '../graphics/TrainFactory';
import { InstanceBatch } from '../render/InstanceBatch';
import { MultiBuilder, mirrorX } from '../world/GeometryKit';
import type { Obstacle } from './Obstacles';
import { RAIL_GAPS, WALL_LENGTHS, railLength } from './PatternLibrary';

/** Pooled per-obstacle visual state; the geometry itself lives in shared instanced batches. */
export interface ObstacleView {
  kind: Obstacle['kind'];
  /** Which instanced batch draws it ('' for trains, which use the shared car batch). */
  key: string;
  /** Knock-over animation clock (hurdles / overheads / blasted trains), −1 = standing. */
  hitT: number;
  /** Shock barrier has finished its drop-in (landing burst emitted). */
  dropped: boolean;
}

/** Shock barriers stay hidden until this far ahead, then fall in over `SHOCK_FALL` metres. */
const SHOCK_SHOW = 78;
const SHOCK_FALL = 14;

const C = (c: number | Color, k = 1): Color => new Color(c).multiplyScalar(k);

/** Colour grammar: lethal things glow crimson / amber, rideable things glow cyan. */
const HAZARD_CRIMSON = 0xff2038;
const HAZARD_AMBER = 0xffa52e;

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
  for (let i = 0; i < 3; i++) b.glowBox(0.5, 0.06, 0.08, (i - 1) * 0.65, 0.08, -0.05, C(Glow.neonCyan), 2.6);
  // Cyan edge strips up the deck: cyan always means "you can ride this".
  for (const sx of [-1, 1]) b.box('glow', 0.05, 0.05, deck, sx * (W / 2 - 0.2), H / 2 + 0.01, -L / 2, { rx: slope, tint: C(Glow.neonCyan), intensity: 2, ao: 0 });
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
  for (const sx of [-1, 1]) b.sphere('glow', 0.07, sx * (W / 2 - 0.12), top + 0.02, -0.06, { tint: C(HAZARD_AMBER), intensity: 2.6, ao: 0 });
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
  b.glowBox(W - 0.2, 0.05, 0.06, 0, O.overheadBottom + 0.02, 0.02, C(HAZARD_CRIMSON), 2.8);
  return b;
}

const SHOCK = C(HAZARD_CRIMSON);
const SHOCK_HOT = C(0xffd8c8);

/** Emitter post: dark housing, glowing cap and coil rings. */
function shockPost(b: MultiBuilder, x: number, h: number, z: number): void {
  b.rbox('paint', 0.34, h, 0.34, 0.06, x, h / 2, z, { tint: C(0x1c1a2e), ao: 0.2 });
  b.rbox('paint', 0.6, 0.14, 0.6, 0.05, x, 0.07, z, { tint: C(0x2b2f45) });
  for (let y = 0.3; y < h - 0.1; y += 0.35) b.glowBox(0.38, 0.04, 0.38, x, y, z, SHOCK, 1.8);
  b.sphere('glow', 0.13, x, h + 0.08, z, { tint: SHOCK, intensity: 3.4, ao: 0 }, 10, 8);
}

/** Sentinel shock hurdle: two emitters and a crackling energy band at hurdle height. */
function buildShockHurdle(): MultiBuilder {
  const O = Tuning.obstacles;
  const W = O.hurdleHalfW * 2;
  const top = O.hurdleTop;
  const z = -O.hurdleDepth / 2;
  const b = new MultiBuilder();
  for (const sx of [-1, 1]) shockPost(b, sx * (W / 2 - 0.12), top, z);
  b.glowBox(W - 0.3, 0.07, 0.07, 0, top - 0.08, z, SHOCK_HOT, 3);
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
  b.glowBox(W, 0.08, 0.08, 0, O.overheadBottom + 0.04, z, SHOCK_HOT, 3.2);
  for (let y = O.overheadBottom + 0.4; y < O.overheadTop; y += 0.4) b.glowBox(W, 0.035, 0.035, 0, y, z, SHOCK, 2.2);
  b.box('additive', W, O.overheadTop - O.overheadBottom, 0.4, 0, (O.overheadTop + O.overheadBottom) / 2, z, { tint: C(SHOCK, 0.16), ao: 0 });
  return b;
}

/**
 * Neon wall-run billboard for the RIGHT side (left side is mirrored with scale.x = −1).
 * Board leans outward; cyan base strip and crown, forward chevrons so it reads as "run here".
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
  b.box('glow', 0.04, 0.12, len, fx + Math.sin(-tilt) * (0.62 - yc), 0.62, -len / 2, { rz: tilt, tint: C(Glow.neonCyan), intensity: 2.6, ao: 0 });
  b.box('glow', 0.04, 0.12, len, fx + Math.sin(-tilt) * (3.55 - yc), 3.55, -len / 2, { rz: tilt, tint: C(Glow.neonCyan), intensity: 2.6, ao: 0 });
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
  b.box('glow', 0.07, 0.05, len, 0, y - 0.02, -len / 2, { tint: C(Glow.neonCyan), intensity: 2.8, ao: 0 });
  b.box('paint', 0.34, 0.12, len, 0, y - 0.24, -len / 2, { tint: C(0x262a4a), ao: 0 });
  // Magnetic clamps every 2 m (glow underside).
  for (let z = 1; z < len; z += 2) b.glowBox(0.42, 0.04, 0.18, 0, y - 0.31, -z, C(Glow.neonCyan), 1.6);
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
 * Obstacle visuals. Each kind is built once (one atlas draw group, plus an additive group for the
 * shock barriers) and drawn through an instanced batch: every frame each live obstacle pushes its
 * transform, so N hurdles cost one draw call, not N × materials. Trains push their cars into the
 * shared TrainFactory batch.
 */
export class ObstacleViews {
  private readonly bus: GameContext['bus'];
  private readonly trains: TrainFactory;
  private readonly batches = new Map<string, InstanceBatch>();
  private readonly pool: ObjectPool<ObstacleView>;

  constructor(ctx: GameContext) {
    this.bus = ctx.bus;
    this.trains = ctx.gfx.trains;
    const mats = ctx.gfx.materials;
    const batch = (key: string, built: { geometry: BufferGeometry; keys: ('world' | 'glass' | 'additive')[] }, cap: number): void => {
      const b = new InstanceBatch(
        built.geometry,
        built.keys.map((k) => mats[k]),
        cap,
      );
      ctx.rc.scene.add(b.mesh);
      ctx.gfx.batches.add(b);
      this.batches.set(key, b);
    };
    batch('ramp', buildRamp().build(), 8);
    batch('hurdle', buildHurdle().build(), 28);
    batch('overhead', buildOverhead().build(), 28);
    batch('shockHurdle', buildShockHurdle().build(), 16);
    batch('shockOverhead', buildShockOverhead().build(), 16);
    for (const L of WALL_LENGTHS) {
      const right = buildWall(L).build();
      batch(`wall${L}R`, right, 4);
      // Left-hand boards are true mirrored geometry (a negative instance scale would flip winding).
      batch(`wall${L}L`, { geometry: mirrorX(right.geometry), keys: right.keys }, 4);
    }
    for (const g of RAIL_GAPS) batch(`rail${railLength(g)}`, buildRail(g).build(), 4);
    this.pool = new ObjectPool<ObstacleView>(() => ({ kind: 'train', key: '', hitT: -1, dropped: false }), 96);
  }

  acquire(o: Obstacle): ObstacleView | null {
    const v = this.pool.acquire();
    if (!v) return null;
    v.kind = o.kind;
    v.hitT = -1;
    v.dropped = false;
    v.key = this.keyOf(o);
    return v;
  }

  private keyOf(o: Obstacle): string {
    if (o.kind === 'train') return '';
    if (o.kind === 'wall') return `wall${Math.round(o.len)}${o.x < 0 ? 'L' : 'R'}`;
    if (o.kind === 'rail') return `rail${Math.round(o.len)}`;
    if (o.shock) return o.kind === 'hurdle' ? 'shockHurdle' : 'shockOverhead';
    return o.kind;
  }

  release(v: ObstacleView): void {
    this.pool.release(v);
  }

  /** Every batch mesh, for GPU pre-warming. */
  get samples(): Object3D[] {
    return [...this.batches.values()].map((b) => b.mesh);
  }

  releaseAll(): void {
    this.pool.releaseAll();
  }

  /** Push this frame's transform(s) for an obstacle at track distance `o.d`, relative to the runner. */
  place(v: ObstacleView, o: Obstacle, runnerD: number, dt: number): void {
    const z0 = -(o.d - runnerD);
    const shadow = o.d < runnerD + 38 && o.d + o.len > runnerD - 22;
    if (v.hitT >= 0) v.hitT += dt;
    if (o.kind === 'train') {
      // Cars face −Z (headlights). Static trains show their tail lights to the runner;
      // oncoming trains are turned around so the headlights stare you down.
      const ry = o.closeRatio > 0 ? Math.PI : 0;
      for (let k = 0; k < o.cars; k++) {
        const z = z0 - (k * (CAR_LENGTH + CAR_GAP) + CAR_LENGTH / 2);
        if (v.hitT < 0) {
          this.trains.pushCar(o.x, 0, z, 0, ry, 0, shadow);
          continue;
        }
        // Shockwave: each car is flung up and off the side of the track, tumbling, then gone.
        const side = (o.id + k) % 2 ? 1 : -1;
        const t = Math.max(0, v.hitT - k * 0.04);
        if (t >= 0.75) continue;
        this.trains.pushCar(o.x + side * t * 16, 7 * t - 14 * t * t, z - t * 10, -t * 1.5, ry, side * t * 3.2, shadow);
      }
      return;
    }
    const batch = this.batches.get(v.key);
    if (!batch) return;
    const x = o.kind === 'wall' ? 0 : o.x;
    if (v.hitT >= 0) {
      // Knocked flying: tip away from the runner, pop up, slide off.
      const t = v.hitT;
      if (t > 1.2) return;
      batch.push(x, Math.max(0, 2.2 * t - 6 * t * t), z0 - Math.min(4, t * 14), -Math.min(1.45, t * 7), 0, (o.id % 2 ? 1 : -1) * Math.min(0.5, t * 2), shadow);
      return;
    }
    if (o.shock) {
      // Dropped in by the Sentinel: hidden far out, then falls onto the track with a burst.
      const ahead = o.d - runnerD;
      if (ahead >= SHOCK_SHOW) return;
      const f = Math.min(1, Math.max(0, (SHOCK_SHOW - ahead) / SHOCK_FALL));
      if (f >= 1 && !v.dropped) {
        v.dropped = true;
        this.bus.emit('shockDrop', { x: o.x, d: o.d, y: 0.2 });
      }
      batch.push(x, (1 - f) * (1 - f) * 11, z0, 0, (1 - f) * 2.5, 0, shadow);
      return;
    }
    batch.push(x, 0, z0, 0, 0, 0, shadow);
  }

  get stats(): { cars: number; statics: number } {
    let statics = 0;
    for (const b of this.batches.values()) statics += b.count;
    return { cars: this.trains.count, statics };
  }
}
