import { BoxGeometry, CylinderGeometry, IcosahedronGeometry, MeshBasicMaterial, OctahedronGeometry, TorusGeometry, type BufferGeometry } from 'three';
import { Tuning } from '../config/Tuning';
import { hash1 } from '../core/MathUtil';
import type { FrameTime, GameContext, System } from '../core/Types';
import type { Fx } from '../fx/Fx';
import { Batch } from '../render/Batch';
import { patch } from '../render/CurvedWorld';
import { Geo } from '../render/Geo';
import { Mats } from '../render/Materials';
import type { Renderer } from '../render/Renderer';
import { deckFar, deckTile, viaductBay } from '../art/Masonry';
import { curvatureAt } from './Path';
import { SPAN_CRUMBLE, SPAN_GIRDER, SPAN_IRON, SPAN_STONE } from './Course';
import { ROUTE, regionAt } from './Route';
import { C, OB_BOXES, OB_COUNT, Ob, buildObstacleGeometry, type ObKind } from './Obstacles';

const TILE = 4;
const PIER_STEP = 12;
const VARIANTS = 3;
/** Paving detail by distance ahead: bevelled blocks, then flat tops, then a tile's average. */
const DECK_NEAR = 40;
const DECK_MID = 124;
/** Authored paving is drawn this far ahead, so the viaduct is whole from its far end of the gorge. */
const DECK_FAR = 540;
/** How much a 1 m wide strip at the outer kerb stretches per unit of curvature: closes the wedge between tiles on a bend. */
const BEND_FILL = 4.6;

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

/**
 * The glasshouse's own gallery walk: teak slats on copper beams with an enamel edge, carried on
 * brass yokes. Lane-wide, 4 m long; the hanger rods that hold it up belong to the building.
 */
function galleryWalkTile(): BufferGeometry {
  const g = new Geo();
  const teak = [0x9a6b3f, 0xa87748, 0x8c5f38, 0xb08150];
  for (let i = 0; i < 12; i++) g.add(new BoxGeometry(1.84, 0.05, TILE / 12 - 0.035), teak[(i * 7) % 4], { at: [0, -0.03, -TILE / 2 + (i + 0.5) * (TILE / 12)] });
  for (const s of [-1, 1]) {
    g.add(new BoxGeometry(0.1, 0.34, TILE), 0xb5673a, { at: [s * 0.98, -0.16, 0], top: 0xd08a52 });
    g.add(new BoxGeometry(0.05, 0.07, TILE), 0x2fa3a0, { at: [s * 1.0, 0.03, 0], glow: 0.06 });
    g.add(new BoxGeometry(0.06, 0.06, TILE), 0x7a4a2c, { at: [s * 0.9, -0.36, 0] });
  }
  // A yoke under each end, with a little branching knee to the beams.
  for (const z of [-TILE / 2 + 0.2, TILE / 2 - 0.2]) {
    g.add(new BoxGeometry(2.3, 0.1, 0.12), 0xc79a45, { at: [0, -0.4, z] });
    for (const s of [-1, 1]) g.add(new BoxGeometry(0.07, 0.34, 0.07), 0xc79a45, { at: [s * 0.72, -0.27, z], rot: [0, 0, s * 0.7] });
  }
  return g.build();
}

/** A cistern causeway: a run of limestone slabs with a tiled edge, standing in the water on a cutwater pier. */
function causewayTile(): BufferGeometry {
  const g = new Geo();
  const lime = [0xe9dfc6, 0xe2d6ba, 0xeee6d0, 0xdccfb2];
  g.add(new BoxGeometry(1.62, 0.34, TILE - 0.02), 0xcfc3a6, { at: [0, -0.21, 0] });
  for (let i = 0; i < 4; i++) g.add(new BoxGeometry(1.5, 0.08, TILE / 4 - 0.04), lime[i], { at: [0, -0.04, -TILE / 2 + (i + 0.5) * (TILE / 4)] });
  for (const s of [-1, 1]) g.add(new BoxGeometry(0.07, 0.1, TILE - 0.02), 0x2f9aa0, { at: [s * 0.8, -0.05, 0] });
  g.add(new BoxGeometry(1.76, 0.1, TILE - 0.02), 0xbfb293, { at: [0, -0.42, 0] });
  // The pier and its pointed cutwaters, down through the surface.
  g.add(new BoxGeometry(1.0, 3.2, 1.3), 0xc9bd9f, { at: [0, -2.05, 0], top: 0xd9cdb0 });
  for (const s of [-1, 1]) g.add(new CylinderGeometry(0.5, 0.5, 3.2, 3), 0xc2b596, { at: [0, -2.05, s * 0.9], rot: [0, s > 0 ? Math.PI / 6 : -Math.PI / 6, 0] });
  g.add(new BoxGeometry(1.2, 0.14, 1.6), 0x3d8f86, { at: [0, -1.05, 0] });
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

/**
 * Draws the course straight from the simulation's pools, once per frame, through instanced batches:
 * one draw call per kind of thing, however many are on screen. Each instance matrix is written
 * from the same (x, y, d) the collision test reads — there is no second copy of the level.
 */
export class CourseView implements System {
  readonly name = 'course-view';
  /** Paving + edge trim, per kind (garden kerb / viaduct balustrade) and variant, at two levels; one far tile per kind. */
  private readonly decks: { pave: Batch; trim: Batch; paveMid: Batch; trimMid: Batch }[][] = [];
  private readonly decksFar: { pave: Batch; trim: Batch }[] = [];
  private readonly lane: Batch;
  private readonly iron: Batch;
  private readonly girder: Batch;
  private readonly galleryWalk: Batch;
  private readonly causeway: Batch;
  private readonly piers: Batch;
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
    for (const kind of ['garden', 'bridge'] as const) {
      const list: { pave: Batch; trim: Batch; paveMid: Batch; trimMid: Batch }[] = [];
      for (let v = 0; v < VARIANTS; v++) {
        const t = deckTile(17 + v * 31 + (kind === 'bridge' ? 7 : 0), kind);
        const row = {
          pave: add(new Batch(t.paving, Mats.paving, 20)),
          trim: add(new Batch(t.trim, Mats.stone, 20, { cast: true })),
          paveMid: add(new Batch(t.pavingMid, Mats.paving, 26)),
          trimMid: add(new Batch(t.trimMid, Mats.stone, 26)),
        };
        for (const [k, b] of Object.entries(row)) b.mesh.name = `deck:${k}`;
        list.push(row);
      }
      this.decks.push(list);
      const f = deckFar(kind);
      const far = { pave: add(new Batch(f.paving, Mats.paving, 120)), trim: add(new Batch(f.trim, Mats.stone, 120)) };
      far.pave.mesh.name = 'deck:paveFar';
      far.trim.mesh.name = 'deck:trimFar';
      this.decksFar.push(far);
    }
    this.lane = add(new Batch(laneTile(), Mats.world, 90, { tint: true }));
    this.iron = add(new Batch(ironTile(), Mats.world, 60, { cast: true }));
    this.girder = add(new Batch(girderTile(), Mats.world, 70, { cast: true }));
    this.galleryWalk = add(new Batch(galleryWalkTile(), Mats.world, 30, { cast: true }));
    this.causeway = add(new Batch(causewayTile(), Mats.stone, 40, { cast: true }));
    this.piers = add(new Batch(viaductBay(5), Mats.masonry, 60));
    this.piers.mesh.name = 'viaduct bays';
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
    const farDeck = D + DECK_FAR;

    // --- Floors --------------------------------------------------------------------------------
    const S = c.spans.items;
    for (let i = 0, n = c.spans.n; i < n; i++) {
      const s = S[i];
      if (s.d1 < near || s.d0 > farDeck) continue;
      const len = s.d1 - s.d0;
      const count = Math.max(1, Math.round(len / TILE));
      const seg = len / count;
      const cx = (s.x0 + s.x1) * 0.5;
      const w = s.x1 - s.x0;
      const y = s.y - s.fall;
      const full = w > 5;
      const i0 = Math.max(0, Math.floor((near - s.d0) / seg));
      const i1 = Math.min(count - 1, Math.floor(((s.kind === SPAN_STONE && full ? farDeck : far) - s.d0) / seg));
      if (s.kind === SPAN_STONE && full) {
        // Paved path: garden kerbs on the plateaus and indoors, balustrades on the viaduct and in the wilds.
        for (let k = i0; k <= i1; k++) {
          const d = s.d0 + (k + 0.5) * seg;
          const reg = regionAt(d);
          const kind = reg === 'bridge' || reg === 'wild' ? 1 : 0;
          const sz = (seg / TILE) * (1 + Math.abs(curvatureAt(d)) * BEND_FILL);
          const ahead = d - D;
          if (ahead > DECK_MID) {
            const f = this.decksFar[kind];
            f.pave.put(cx, y, D - d, 1, 1, sz);
            f.trim.put(cx, y, D - d, 1, 1, sz);
            continue;
          }
          const cell = Math.floor(d / TILE);
          const v = this.decks[kind][Math.floor(hash1(cell * 1.71) * VARIANTS)];
          if (ahead > DECK_NEAR) {
            v.paveMid.put(cx, y, D - d, 1, 1, sz);
            v.trimMid.put(cx, y, D - d, 1, 1, sz);
          } else {
            v.pave.put(cx, y, D - d, 1, 1, sz);
            v.trim.put(cx, y, D - d, 1, 1, sz);
          }
        }
        // Viaduct bays on a world grid, so they never slide when a span is clipped.
        const p0 = Math.ceil(Math.max(s.d0 + 6, near - 6) / PIER_STEP);
        const p1 = Math.floor(Math.min(s.d1 - 6, farDeck + 6) / PIER_STEP);
        for (let k = p0; k <= p1; k++) {
          const d = k * PIER_STEP;
          const reg = regionAt(d);
          if (reg === 'garden' || reg === 'terrace' || reg === 'hall' || (reg === 'bridge' && d > ROUTE.lip - 7) || d < ROUTE.gardenEnd + 6) continue;
          this.piers.put(cx, y, D - d, 1, 1, 1 + Math.abs(curvatureAt(d)) * BEND_FILL);
        }
        continue;
      }
      // Inside the glasshouse the high walk and the cistern causeways are the building's own.
      const hall = regionAt(s.d0 + 1) === 'hall';
      if (hall && (s.kind === SPAN_IRON || s.kind === SPAN_STONE)) {
        const b = s.kind === SPAN_IRON ? this.galleryWalk : this.causeway;
        const wx = s.kind === SPAN_IRON ? w / 2.1 : w / 1.7;
        for (let k = i0; k <= i1; k++) b.put(cx, y, D - (s.d0 + (k + 0.5) * seg), wx, 1, seg / TILE);
        continue;
      }
      const batch = s.kind === SPAN_IRON ? this.iron : s.kind === SPAN_GIRDER ? this.girder : this.lane;
      const sx = s.kind === SPAN_GIRDER ? 1 : w / 2.1;
      for (let k = i0; k <= i1; k++) {
        const d = s.d0 + (k + 0.5) * seg;
        batch.put(cx, y, D - d, sx, 1, seg / TILE, s.kind === SPAN_CRUMBLE ? (hash1(s.id) - 0.5) * 0.12 * Math.min(1, s.fall) : 0);
        if (s.kind === SPAN_CRUMBLE) batch.tint(1, 0.8, 0.66);
        else if (s.kind === SPAN_STONE) batch.tint(1, 1, 1);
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
