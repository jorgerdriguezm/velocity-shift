import { BoxGeometry, ConeGeometry, CylinderGeometry, IcosahedronGeometry, MeshBasicMaterial, OctahedronGeometry, TorusGeometry, type BufferGeometry } from 'three';
import { Tuning } from '../config/Tuning';
import { hash1 } from '../core/MathUtil';
import type { FrameTime, GameContext, System } from '../core/Types';
import type { Fx } from '../fx/Fx';
import { Batch } from '../render/Batch';
import { patch } from '../render/CurvedWorld';
import { Geo } from '../render/Geo';
import { Mats } from '../render/Materials';
import type { Renderer } from '../render/Renderer';
import { SPAN_CRUMBLE, SPAN_GIRDER, SPAN_IRON, SPAN_STONE } from './Course';
import { C, OB_BOXES, OB_COUNT, Ob, buildObstacleGeometry, type ObKind } from './Obstacles';
import { zoneMixAt } from './Zones';

const TILE = 4;
const PIER_STEP = 12;

function deckTile(): BufferGeometry {
  const g = new Geo();
  // A dark bed with three raised lane slabs: the grooves between them are real geometry, so the lane
  // lines never shimmer or z-fight.
  g.add(new BoxGeometry(6.7, 0.5, TILE), C.limeDark, { at: [0, -0.29, 0] });
  for (let l = -1; l <= 1; l++) g.add(new BoxGeometry(2.0, 0.08, TILE - 0.07), l === 0 ? 0xecd9ae : C.lime, { at: [l * 2.06, -0.04, 0] });
  for (const s of [-1, 1]) {
    g.add(new BoxGeometry(0.26, 0.3, TILE), C.limeMid, { at: [s * 3.22, 0.07, 0] });
    g.add(new BoxGeometry(0.32, 0.07, TILE), C.moss, { at: [s * 3.22, 0.255, 0], top: C.mossDark });
  }
  return g.build();
}

function laneTile(): BufferGeometry {
  const g = new Geo();
  g.add(new BoxGeometry(2.1, 0.42, TILE - 0.07), C.limeMid, { at: [0, -0.21, 0], top: C.lime });
  g.add(new BoxGeometry(2.16, 0.08, TILE - 0.5), C.moss, { at: [0, -0.3, 0] });
  g.add(new IcosahedronGeometry(1, 1), C.limeDark, { at: [0, -0.95, 0], scale: [0.85, 0.75, 1.6], jitter: 0.06, top: C.limeMid });
  return g.build();
}

function ironTile(): BufferGeometry {
  const g = new Geo();
  g.add(new BoxGeometry(2.0, 0.08, TILE - 0.05), C.iron, { at: [0, -0.04, 0] });
  for (const s of [-1, 1]) {
    g.add(new BoxGeometry(0.08, 0.16, TILE), C.rust, { at: [s * 1.0, 0.02, 0] });
    g.add(new BoxGeometry(0.1, 0.3, TILE), C.ironDark, { at: [s * 0.8, -0.23, 0] });
  }
  g.add(new BoxGeometry(1.7, 0.1, 0.14), C.ironDark, { at: [0, -0.33, 0] });
  g.add(new BoxGeometry(0.55, 0.03, 1.1), C.moss, { at: [0.45, 0.015, 0.9] });
  return g.build();
}

function girderTile(): BufferGeometry {
  const g = new Geo();
  g.add(new BoxGeometry(1.24, 0.1, TILE - 0.03), C.iron, { at: [0, -0.05, 0] });
  g.add(new BoxGeometry(0.16, 0.4, TILE - 0.03), C.ironDark, { at: [0, -0.3, 0] });
  g.add(new BoxGeometry(0.8, 0.08, TILE - 0.03), C.ironDark, { at: [0, -0.54, 0] });
  for (const s of [-1, 1]) g.add(new BoxGeometry(0.13, 0.04, TILE - 0.03), C.moss, { at: [s * 0.555, 0.02, 0] });
  g.add(new BoxGeometry(0.5, 0.012, 0.7), C.rust, { at: [0.1, 0.006, -0.8] });
  return g.build();
}

function pier(): BufferGeometry {
  const g = new Geo();
  g.add(new BoxGeometry(6.3, 0.8, 2.4), C.limeMid, { at: [0, -0.95, 0] });
  g.add(new BoxGeometry(4.8, 0.9, 2.1), C.limeDark, { at: [0, -1.8, 0] });
  g.add(new BoxGeometry(3.3, 46, 1.8), C.limeDark, { at: [0, -25.2, 0], top: C.limeMid });
  g.add(new BoxGeometry(3.6, 0.5, 2.0), C.moss, { at: [0, -9, 0] });
  return g.build();
}

function coin(): BufferGeometry {
  const g = new Geo();
  g.add(new CylinderGeometry(0.3, 0.3, 0.07, 10), C.gold, { rot: [Math.PI / 2, 0, 0], glow: 0.4 });
  g.add(new CylinderGeometry(0.19, 0.19, 0.1, 8), C.goldPale, { rot: [Math.PI / 2, 0, 0], glow: 0.75 });
  return g.build();
}

function relic(): BufferGeometry {
  const g = new Geo();
  g.add(new OctahedronGeometry(0.34, 0), C.gold, { scale: [1, 1.5, 1], glow: 0.55, top: C.goldPale });
  g.add(new TorusGeometry(0.46, 0.05, 5, 14), C.brass, { rot: [Math.PI / 2, 0, 0], glow: 0.3 });
  return g.build();
}

function fern(): BufferGeometry {
  const g = new Geo();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    g.add(new ConeGeometry(0.09, 0.75, 4), C.mossDark, { at: [Math.cos(a) * 0.17, 0.3, Math.sin(a) * 0.17], rot: [Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6], top: C.moss });
  }
  g.add(new IcosahedronGeometry(0.07, 0), C.cream, { at: [0, 0.52, 0], glow: 0.5 });
  return g.build();
}

/**
 * Draws the course straight from the simulation's pools, once per frame, through instanced batches:
 * one draw call per kind of thing, however many are on screen. Each instance matrix is written
 * from the same (x, y, d) the collision test reads — there is no second copy of the level.
 */
export class CourseView implements System {
  readonly name = 'course-view';
  private readonly deck: Batch;
  private readonly lane: Batch;
  private readonly iron: Batch;
  private readonly girder: Batch;
  private readonly piers: Batch;
  private readonly ferns: Batch;
  private readonly coins: Batch;
  private readonly relics: Batch;
  private readonly obs: Batch[] = [];
  private readonly boxes: Batch;
  private time = 0;

  constructor(
    rc: Renderer,
    private readonly fx: Fx,
  ) {
    const add = (b: Batch): Batch => {
      rc.scene.add(b.mesh);
      return rc.batches.add(b);
    };
    this.deck = add(new Batch(deckTile(), Mats.world, 80, { tint: true }));
    this.lane = add(new Batch(laneTile(), Mats.world, 90, { tint: true }));
    this.iron = add(new Batch(ironTile(), Mats.world, 60, { cast: true }));
    this.girder = add(new Batch(girderTile(), Mats.world, 70, { cast: true }));
    this.piers = add(new Batch(pier(), Mats.world, 40));
    this.ferns = add(new Batch(fern(), Mats.world, 150, { tint: true }));
    this.coins = add(new Batch(coin(), Mats.world, 260, { receive: false }));
    this.relics = add(new Batch(relic(), Mats.world, 12, { receive: false }));
    const casts = [true, true, true, true, false, true, false, true, false];
    for (let k = 0; k < OB_COUNT; k++) this.obs.push(add(new Batch(buildObstacleGeometry(k as ObKind), Mats.world, k === Ob.Hurdle || k === Ob.Bramble ? 48 : 28, { cast: casts[k] })));
    // Collision boxes, drawn from the same numbers the rules test (F4 / ?debug).
    const wire = patch(new MeshBasicMaterial({ color: 0x00ffaa, wireframe: true, fog: false }), { lit: false });
    this.boxes = add(new Batch(new BoxGeometry(1, 1, 1), wire, 260, { receive: false }));
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    this.time += t.dt;
    const time = this.time;
    const c = ctx.course;
    const D = ctx.run.distance;
    const near = D - Tuning.course.behind;
    const far = D + Tuning.course.ahead + 20;
    const mix = ctx.run.zoneMix;

    // --- Floors --------------------------------------------------------------------------------
    const S = c.spans.items;
    for (let i = 0, n = c.spans.n; i < n; i++) {
      const s = S[i];
      if (s.d1 < near || s.d0 > far) continue;
      const len = s.d1 - s.d0;
      const count = Math.max(1, Math.round(len / TILE));
      const seg = len / count;
      const cx = (s.x0 + s.x1) * 0.5;
      const w = s.x1 - s.x0;
      const y = s.y - s.fall;
      const full = w > 5;
      const batch = s.kind === SPAN_IRON ? this.iron : s.kind === SPAN_GIRDER ? this.girder : full ? this.deck : this.lane;
      const sx = s.kind === SPAN_STONE && full ? 1 : s.kind === SPAN_GIRDER ? 1 : w / 2.1;
      const i0 = Math.max(0, Math.floor((near - s.d0) / seg));
      const i1 = Math.min(count - 1, Math.floor((far - s.d0) / seg));
      for (let k = i0; k <= i1; k++) {
        const d = s.d0 + (k + 0.5) * seg;
        const cell = Math.round(d / TILE);
        batch.put(cx, y, D - d, sx, 1, seg / TILE, s.kind === SPAN_CRUMBLE ? (hash1(s.id) - 0.5) * 0.12 * Math.min(1, s.fall) : 0);
        if (s.kind === SPAN_CRUMBLE) batch.tint(1, 0.8, 0.66);
        else if (s.kind === SPAN_STONE) {
          // Alternate warm and cool slabs so the ground reads its own speed.
          const v = 0.93 + 0.07 * (cell & 1) + (hash1(cell) - 0.5) * 0.05;
          batch.tint(v, v, v * (1 - mix * 0.06));
        }
      }
      if (s.kind === SPAN_STONE) {
        // Piers stand on a world grid, so they never slide when a span is clipped.
        const p0 = Math.ceil(Math.max(s.d0 + 1, near) / PIER_STEP);
        const p1 = Math.floor(Math.min(s.d1 - 1, far) / PIER_STEP);
        for (let k = p0; k <= p1; k++) this.piers.put(cx, 0, D - k * PIER_STEP, w / 6.6, 1, 1);
        if (full) {
          // Ferns along the kerbs.
          const f0 = Math.ceil(Math.max(s.d0 + 0.5, near) / 2.9);
          const f1 = Math.floor(Math.min(s.d1 - 0.5, far - 40) / 2.9);
          for (let k = f0; k <= f1; k++) {
            const h = hash1(k * 3.7);
            if (h < 0.42) continue;
            const side = hash1(k * 1.3) < 0.5 ? -1 : 1;
            const sc = 0.38 + h * 0.42;
            this.ferns.put(side * 3.22, 0.27, D - k * 2.9, sc, sc * (1 + Math.sin(time * 2 + k) * 0.05), sc, h * 6);
            const m = zoneMixAt(k * 2.9);
            this.ferns.tint(1 - m * 0.45, 1 - m * 0.25, 1 + m * 0.9);
          }
        }
      }
    }

    // --- Obstacles -----------------------------------------------------------------------------
    const O = c.obs.items;
    const glow = this.fx.glow;
    const debug = ctx.debug.boxes;
    for (let i = 0, n = c.obs.n; i < n; i++) {
      const o = O[i];
      if (o.d < near || o.d > far) continue;
      const z = D - o.d;
      const b = this.obs[o.kind];
      switch (o.kind) {
        case Ob.Roller:
          b.putR(o.x, o.y + 0.62, z, 1, 1, 1, o.t * 9, 0, 0);
          break;
        case Ob.Drone:
          b.put(o.x, o.y, z, 1, 1, 1, o.t * 2.2);
          break;
        case Ob.Mushroom: {
          // A squash and spring-back when it has just thrown the runner.
          const k = o.hit && o.t < 0.5 ? Math.cos(o.t * 26) * Math.exp(-o.t * 9) * 0.45 : 0;
          const sy = (o.chain ? 0.85 : 1) * (1 - k);
          b.put(o.x, o.y, z, 1 + k * 0.5, sy, 1 + k * 0.5);
          const pulse = 0.85 + Math.sin(time * 4 + o.d) * 0.15;
          glow.put(o.x, o.y + 0.75, z + 0.05, 1.5 * pulse, 1.5 * pulse, 1);
          glow.tint(0.5, 0.12, 0.16);
          break;
        }
        case Ob.Ring: {
          const k = o.hit ? Math.max(0, 1 - o.t * 3.5) : 1;
          if (k <= 0) break;
          const s = o.hit ? 1 + (1 - k) * 0.8 : 1 + Math.sin(time * 5 + o.d) * 0.05;
          b.putR(o.x, o.y, z, s, s, s, 0, 0, time * 1.5);
          glow.put(o.x, o.y, z + 0.05, 2.1 * s, 2.1 * s, 1);
          glow.tint(0.55 * k, 0.16 * k, 0.24 * k);
          break;
        }
        case Ob.Cracked: {
          b.put(o.x, o.y, z);
          const pulse = 0.8 + Math.sin(time * 6 + o.d) * 0.2;
          glow.put(o.x, o.y + 1.2, z + 0.4, 1.7 * pulse, 2.2 * pulse, 1);
          glow.tint(0.42, 0.3, 0.06);
          break;
        }
        default:
          b.put(o.x, o.y, z);
      }
      if (debug) {
        const boxes = OB_BOXES[o.kind];
        for (let k = 0; k < boxes.length; k++) {
          const q = boxes[k];
          this.boxes.put(o.x + q[0], o.y + q[1], z - q[2], q[3] * 2, q[4] * 2, q[5] * 2);
        }
      }
    }
    if (debug) {
      const p = ctx.player;
      const h = p.height;
      this.boxes.put(p.x, p.y + h / 2, 0, Tuning.player.halfW * 2, h, Tuning.player.halfL * 2);
    }

    // --- Collectibles --------------------------------------------------------------------------
    const K = c.picks.items;
    for (let i = 0, n = c.picks.n; i < n; i++) {
      const k = K[i];
      if (k.d < near || k.d > far) continue;
      const z = D - k.d;
      if (k.relic) {
        const y = k.y + Math.sin(time * 2.4 + k.d) * 0.12;
        this.relics.put(k.x, y, z, 1, 1, 1, time * 1.8);
        const pulse = 1 + Math.sin(time * 3.2 + k.d) * 0.12;
        glow.put(k.x, y, z + 0.05, 2.6 * pulse, 2.6 * pulse, 1);
        glow.tint(0.6, 0.42, 0.1);
      } else this.coins.put(k.x, k.y, z, 1, 1, 1, time * 3.2 + k.d * 0.45);
    }
  }
}
