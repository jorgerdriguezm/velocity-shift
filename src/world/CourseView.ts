import { BoxGeometry, CylinderGeometry, IcosahedronGeometry, MeshBasicMaterial, OctahedronGeometry, TorusGeometry, type BufferGeometry } from 'three';
import { Tuning } from '../config/Tuning';
import { hash1, smoothstep } from '../core/MathUtil';
import type { FrameTime, GameContext, System } from '../core/Types';
import type { Fx } from '../fx/Fx';
import { Batch } from '../render/Batch';
import { patch } from '../render/CurvedWorld';
import { Geo } from '../render/Geo';
import { Mats } from '../render/Materials';
import type { Renderer } from '../render/Renderer';
import { PLAN } from './Plan';
import type { SunwaterKit } from '../graphics/SunwaterKit';
import { deckFar, deckTile, viaductBay } from '../art/Masonry';
import { curvatureAt } from './Path';
import { SPAN_CRUMBLE, SPAN_GIRDER, SPAN_IRON, SPAN_STONE, WIND } from './Course';
import { ForkLook } from './Fork';
import { ROUTE, regionAt } from './Route';
import { BRICK } from './Spillway';
import { DeckWater } from './Atmos';
import { C, OB_BOXES, OB_COUNT, Ob, buildObstacleGeometry, type ObKind } from './Obstacles';

const TILE = 4;
const PIER_STEP = 12;
const VARIANTS = 3;
/** Paving detail by distance ahead: bevelled blocks, then flat tops, then a tile's average. */
const DECK_NEAR = 40;
const DECK_MID = 124;
/** Obstacles farther ahead than this draw their light level. */
const OB_NEAR = 45;
/** Urns on the walk's posts (art/scripts/sunwater/bridge.py: RAIL_X, URN_Z, POST_Y = 1.66 m behind a module's centre). */
const URN_X = 4.52;
const URN_Y = 1.24;
const URN_BACK = 1.66;
const URN_BLOOM = 1.22;
const URN_OPEN = 22;
/** Centre line of the walk's channels (art/scripts/sunwater/bridge.py: between KERB_OUT and CH_OUT). */
const CHANNEL_X = 3.86;
/** Petals thrown as an urn's flowers spring open (linear RGB). */
const PETALS: readonly [number, number, number] = [0.95, 0.32, 0.36];
/** Droplets off the head of the returning water. */
const SPRAY: readonly [number, number, number] = [0.78, 0.98, 0.95];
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
 * The head of the returning water in a walk channel (Phase 4 refinement): a churning white tongue that leads the
 * flow, so the front reads as something moving down the channel and not as water appearing tile by tile.
 */
function foamHead(): BufferGeometry {
  const g = new Geo();
  g.add(new IcosahedronGeometry(1, 2), 0xf2fffb, { at: [0, 0.02, -0.15], scale: [0.29, 0.13, 0.85], glow: 0.55, jitter: 0.06 });
  g.add(new IcosahedronGeometry(1, 1), 0xd9fbf3, { at: [0.08, 0.05, -0.75], scale: [0.18, 0.11, 0.32], glow: 0.5, jitter: 0.05 });
  g.add(new IcosahedronGeometry(1, 1), 0xe6fdf7, { at: [-0.09, 0.04, 0.45], scale: [0.2, 0.09, 0.5], glow: 0.45, jitter: 0.05 });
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
  /** The terrace's own walk (kit pieces `TerraceDeck_A…C`), per variant and level; empty when the file is missing. */
  private readonly terrace: Batch[][][] = [];
  /** Phase 7: the garden's and the glasshouse's walks (kit pieces `GardenDeck_A…C`, `HallDeck_A…C`), per variant, level and part. */
  private readonly walks: { garden: Batch[][][]; hall: Batch[][][] } = { garden: [], hall: [] };
  /** The viaduct walk (Phase 4 kit pieces `BridgeDeck_A/B`): flags, lane guides, glazed channels, carved balustrade. */
  private readonly bridge: Batch[][][] = [];
  /** Water in the walk's channels, near and mid levels: laid only where it has reached (`DeckWater`). */
  private readonly bridgeWater: Batch[][] = [];
  /** Urns on every third post of the walk (kit `BridgeUrn`), near and mid levels. */
  private readonly urns: Batch[][] = [];
  /** The terrace's flower clusters in the urns, per variant: buds while the crossing is dry, opening as the water passes. */
  private readonly urnOpen: Batch[][] = [];
  private readonly urnShut: Batch[][] = [];
  /** The terrace's own coins and hurdle (kit pieces `SunCoin`, `ThornTrough`): drawn in place of the plain ones from the landing to the gate. */
  private readonly sunCoins: Batch[] = [];
  private readonly troughs: Batch[] = [];
  /** Phase 4 obstacle pieces (kit `obstacles`): per level, per part; empty when the file is missing. */
  private readonly pods: Batch[][] = [];
  private readonly boughs: Batch[][] = [];
  private readonly caps: Batch[] = [];
  /** Phase 7: the hanging briar she rolls under, and the mended wall she breaks, near and far. */
  private readonly gates: Batch[][] = [];
  private readonly walls: Batch[][] = [];
  private readonly lane: Batch;
  private readonly iron: Batch;
  private readonly girder: Batch;
  private readonly galleryWalk: Batch[];
  private readonly causeway: Batch[];
  private readonly piers: Batch[][];
  private readonly coins: Batch;
  private readonly relics: Batch;
  private readonly obs: Batch[] = [];
  private readonly boxes: Batch;
  /** The foaming head of the returning water, one per channel (Phase 4 refinement). */
  private readonly foam: Batch;
  /** Where the channel water's front was last frame: flowers burst open as it passes them. */
  private lastFront = 1e9;
  private time = 0;

  constructor(
    private readonly rc: Renderer,
    private readonly fx: Fx,
    private readonly kit: SunwaterKit | null = null,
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
    this.foam = add(new Batch(foamHead(), Mats.world, 4, { receive: false }));
    this.foam.mesh.name = 'deck:foam';
    this.lane = add(new Batch(laneTile(), Mats.world, 90, { tint: true }));
    this.iron = add(new Batch(ironTile(), Mats.world, 60, { cast: true }));
    this.girder = add(new Batch(girderTile(), Mats.world, 70, { cast: true }));
    // (Phase 7: both are pieces of the garden kit, and travel with the home page; the old boards stand in where a kit has none.)
    const made = (name: string, n: number, old: () => Batch): Batch[] => {
      const parts = kit?.get(name)?.parts ?? [];
      return parts.length ? parts.map((p) => add(new Batch(p.geo, p.mat, n, { cast: true }))) : [add(old())];
    };
    this.galleryWalk = made('WalkTile_LOD0', 30, () => new Batch(galleryWalkTile(), Mats.world, 30, { cast: true }));
    this.causeway = made('CausewayTile_LOD0', 40, () => new Batch(causewayTile(), Mats.stone, 40, { cast: true }));
    // (Phase 7: three finenesses of the garden's own bay; the old one stands in where a kit has none.)
    this.piers = kit?.here('ViaBay7_LOD0') ? [0, 1, 2].map((k) => kit.get(`ViaBay7_LOD${k}`)!.parts.map((p) => add(new Batch(p.geo, p.mat, k === 0 ? 10 : 40)))) : [[add(new Batch(viaductBay(5), Mats.masonry, 60))]];
    for (const level of this.piers) for (const b of level) b.mesh.name = 'viaduct bays';
    this.coins = add(new Batch(coin(), Mats.world, 260, { receive: false }));
    this.relics = add(new Batch(relic(), Mats.world, 12, { receive: false }));
    const casts = [true, true, true, true, false, true, false, true, false];
    for (let k = 0; k < OB_COUNT; k++) this.obs.push(add(new Batch(buildObstacleGeometry(k as ObKind), Mats.world, k === Ob.Hurdle || k === Ob.Bramble ? 48 : 28, { cast: casts[k] })));
    this.raise();
    // Collision boxes, drawn from the same numbers the rules test (F4 / ?debug).
    const wire = patch(new MeshBasicMaterial({ color: 0x00ffaa, wireframe: true, fog: false }), { lit: false });
    this.boxes = add(new Batch(new BoxGeometry(1, 1, 1), wire, 260, { receive: false }));
  }

  /**
   * The kit's own decks, coins and obstacles, as far as their packs are in (called again as each lands). Until then the plain
   * ones built in code stand in, far off, behind the home page.
   */
  raise(): void {
    const kit = this.kit;
    if (!kit) return;
    const add = (b: Batch): Batch => {
      this.rc.scene.add(b.mesh);
      return this.rc.batches.add(b);
    };
    const fresh = !this.bridge.length;
    if (!this.terrace.length && kit.here('TerraceDeck_A_LOD0'))
      for (const v of ['A', 'B', 'C']) {
        const { lod } = kit.levels(`TerraceDeck_${v}`);
        if (lod.length < 3) break;
        this.terrace.push(
          lod.map((node, k) =>
            node.parts.map((part) => {
              const b = add(new Batch(part.geo, part.mat, k === 0 ? 14 : k === 1 ? 24 : 110));
              b.mesh.name = `deck:terrace${k}`;
              return b;
            }),
          ),
        );
      }
    for (const [key, name] of [['garden', 'GardenDeck'], ['hall', 'HallDeck']] as const) {
      if (this.walks[key].length || !kit.here(`${name}_A_LOD0`)) continue;
      for (const v of ['A', 'B', 'C']) {
        const { lod } = kit.levels(`${name}_${v}`);
        if (lod.length < 3) break;
        this.walks[key].push(
          lod.map((node, k) =>
            node.parts.map((part) => {
              const b = add(new Batch(part.geo, part.mat, k === 0 ? 16 : k === 1 ? 26 : 110));
              b.mesh.name = `deck:${key}${k}`;
              return b;
            }),
          ),
        );
      }
    }
    if (fresh && kit.here('BridgeDeck_A_LOD0'))
      for (const v of ['A', 'B']) {
        const { lod } = kit.levels(`BridgeDeck_${v}`);
        if (lod.length < 3) break;
        this.bridge.push(
          lod.map((node, k) =>
            node.parts.map((part) => {
              // The near level's stone casts (balusters and posts on the flags); farther out it only receives.
              const b = add(new Batch(part.geo, part.mat, k === 0 ? 16 : k === 1 ? 26 : 110, { cast: k === 0 }));
              b.mesh.name = `deck:bridge${k}`;
              return b;
            }),
          ),
        );
      }
    if (fresh && this.bridge.length)
      for (let k = 0; k < 2; k++) {
        const node = kit.get(`BridgeWater_LOD${k}`);
        if (!node) break;
        this.bridgeWater.push(
          node.parts.map((part) => {
            const b = add(new Batch(part.geo, kit.mats.WaterRill ?? part.mat, k === 0 ? 16 : 26, { receive: false }));
            b.mesh.name = `deck:bridgeWater${k}`;
            return b;
          }),
        );
      }
    if (fresh && this.bridge.length && kit.here('BridgeUrn_LOD0')) {
      for (let k = 0; k < 2; k++) this.urns.push((kit.get(`BridgeUrn_LOD${k}`)?.parts ?? []).map((part) => add(new Batch(part.geo, part.mat, k === 0 ? 8 : 16, { cast: k === 0 }))));
      for (const v of ['A', 'B']) {
        this.urnOpen.push((kit.get(`Blooms_${v}_LOD0`)?.parts ?? []).map((part) => add(new Batch(part.geo, part.mat, 24, { receive: false }))));
        this.urnShut.push((kit.get(`Buds_${v}_LOD0`)?.parts ?? []).map((part) => add(new Batch(part.geo, part.mat, 24, { receive: false }))));
      }
    }
    if (!this.gates.length && kit.here('ThornGate_LOD0'))
      for (let k = 0; k < 2; k++) {
        this.gates.push((kit.get(`ThornGate_LOD${k}`)?.parts ?? []).map((part) => add(new Batch(part.geo, part.mat, k === 0 ? 12 : 40, { cast: true }))));
        this.walls.push((kit.get(`MendedWall_LOD${k}`)?.parts ?? []).map((part) => add(new Batch(part.geo, part.mat, k === 0 ? 6 : 16, { cast: true }))));
      }
    if (!this.sunCoins.length && kit.here('SunCoin_LOD0')) for (const part of kit.get('SunCoin_LOD0')?.parts ?? []) this.sunCoins.push(add(new Batch(part.geo, part.mat, 260, { receive: false })));
    if (!this.troughs.length && kit.here('ThornTrough_LOD0')) for (const part of kit.get('ThornTrough_LOD0')?.parts ?? []) this.troughs.push(add(new Batch(part.geo, part.mat, 16, { cast: true })));
    if (!this.pods.length && kit.here('SeedPod_LOD0'))
      for (let k = 0; k < 2; k++) {
        this.pods.push((kit.get(`SeedPod_LOD${k}`)?.parts ?? []).map((part) => add(new Batch(part.geo, part.mat, k === 0 ? 10 : 28, { cast: true }))));
        this.boughs.push((kit.get(`ThornBough_LOD${k}`)?.parts ?? []).map((part) => add(new Batch(part.geo, part.mat, k === 0 ? 14 : 40, { cast: true }))));
      }
    if (!this.caps.length && kit.here('BounceCap_LOD0')) for (const part of kit.get('BounceCap_LOD0')?.parts ?? []) this.caps.push(add(new Batch(part.geo, part.mat, 28, { cast: true })));
  }

  /**
   * An urn on the post either side of a walk module, and its flowers: buds while the crossing is dry; as the
   * restored water runs past they spring open (over URN_OPEN metres of the front's travel, ~0.5 s).
   */
  private putUrns(cx: number, y: number, D: number, d: number, cell: number, k: number): void {
    const front = DeckWater.front;
    const t = (front - d) / URN_OPEN;
    // The moment the water reaches an urn its buds burst: a puff of petals from both (Phase 4 refinement).
    const burst = front < 1e8 && this.lastFront < d && front >= d && k === 0;
    const so = t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.exp(-t * 5.5) * Math.cos(t * 8);
    const ss = 1 - Math.min(1, Math.max(0, t) * 2.5);
    for (const sx of [-1, 1]) {
      const x = cx + sx * URN_X;
      const h = hash1(cell * 3.17 + sx);
      const v = h < 0.5 ? 0 : 1;
      const ry = h * 40;
      for (const b of this.urns[k]) b.put(x, y + URN_Y, D - d, 1, 1, 1, ry);
      const top = y + URN_Y + 0.78;
      if (so > 0) for (const b of this.urnOpen[v]) b.put(x, top, D - d, URN_BLOOM * so, URN_BLOOM * so, URN_BLOOM * so, ry);
      if (ss > 0) for (const b of this.urnShut[v]) b.put(x, top, D - d, URN_BLOOM * ss, URN_BLOOM * ss, URN_BLOOM * ss, ry);
      if (burst) this.fx.burst(x, top + 0.4, D - d, 14, PETALS, 3.2, 0.1, 1.3, 2.4);
    }
  }

  /** The head of the returning water in both channels, at lane-space depth `z`. */
  private putFront(cx: number, y: number, z: number, time: number): void {
    const glow = this.fx.glow;
    for (const sx of [-1, 1]) {
      const x = cx + sx * CHANNEL_X;
      const w = 1 + Math.sin(time * 17 + sx) * 0.12;
      this.foam.put(x, y - 0.1, z + 0.35, w, 1 + Math.sin(time * 23 + sx * 2) * 0.25, 1 + Math.sin(time * 11) * 0.1, Math.sin(time * 9 + sx) * 0.12);
      glow.put(x, y + 0.12, z + 0.3, 1.1, 0.55, 1);
      glow.tint(0.2, 0.3, 0.28);
      if (hash1(time * 61.7 + sx) < 0.55) this.fx.burst(x, y, z, 1, SPRAY, 2.4, 0.07, 0.45, 9);
    }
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
          if (reg === 'terrace' && this.terrace.length) {
            // The terrace has its own flags; the far level is one piece whichever variant stands there.
            const k = ahead > DECK_MID ? 2 : ahead > DECK_NEAR ? 1 : 0;
            const tv = this.terrace[k === 2 ? 0 : Math.floor(hash1(Math.floor(d / TILE) * 1.71) * this.terrace.length)][k];
            for (let q = 0; q < tv.length; q++) tv[q].put(cx, y, D - d, 1, 1, sz);
            continue;
          }
          if ((reg === 'bridge' || reg === 'wild') && this.bridge.length) {
            const k = ahead > DECK_MID ? 2 : ahead > DECK_NEAR ? 1 : 0;
            const bv = this.bridge[k === 2 ? 0 : Math.floor(hash1(Math.floor(d / TILE) * 1.71) * this.bridge.length)][k];
            for (let q = 0; q < bv.length; q++) bv[q].put(cx, y, D - d, 1, 1, sz);
            const wet = this.bridgeWater[k];
            // Phase 4 refinement: the water fills each module up to the front, which a foaming head leads.
            const front = DeckWater.front;
            const d0 = d - seg * 0.5;
            if (wet && d0 < front) {
              const f = Math.min(1, (front - d0) / seg);
              for (let q = 0; q < wet.length; q++) wet[q].put(cx, y, D - (d0 + seg * f * 0.5), 1, 1, sz * f);
              if (f < 1) this.putFront(cx, y, D - front, time);
            }
            const cell = Math.floor(d / TILE);
            if (k < 2 && this.urns.length && cell % 3 === 0) this.putUrns(cx, y, D, d - URN_BACK * sz, cell, k);
            continue;
          }
          const walk = reg === 'garden' ? this.walks.garden : reg === 'hall' ? this.walks.hall : null;
          if (walk?.length) {
            const lv = ahead > DECK_MID ? 2 : ahead > DECK_NEAR ? 1 : 0;
            const tv = walk[lv === 2 ? 0 : Math.floor(hash1(Math.floor(d / TILE) * 1.71) * walk.length)][lv];
            for (let q = 0; q < tv.length; q++) tv[q].put(cx, y, D - d, 1, 1, sz);
            continue;
          }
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
        const p0 = Math.ceil(Math.max(s.from ? s.d0 : s.d0 + 6, near - 6) / PIER_STEP);
        const p1 = Math.floor(Math.min(s.into ? s.d1 : s.d1 - 6, farDeck + 6) / PIER_STEP);
        for (let k = p0; k <= p1; k++) {
          const d = k * PIER_STEP;
          const reg = regionAt(d);
          if (reg === 'garden' || reg === 'terrace' || reg === 'hall' || (reg === 'bridge' && d > ROUTE.lip - 7) || d < ROUTE.gardenEnd + 6) continue;
          const bays = this.piers[Math.min(this.piers.length - 1, d - D > 110 ? 2 : d - D > 45 ? 1 : 0)];
          for (const b of bays) b.put(cx, y, D - d, 1, 1, 1 + Math.abs(curvatureAt(d)) * BEND_FILL);
        }
        continue;
      }
      // Inside the glasshouse the high walk and the cistern causeways are the building's own.
      const hall = regionAt(s.d0 + 1) === 'hall';
      if (hall && (s.kind === SPAN_IRON || s.kind === SPAN_STONE)) {
        const b = s.kind === SPAN_IRON ? this.galleryWalk : this.causeway;
        const wx = s.kind === SPAN_IRON ? w / 2.1 : w / 1.7;
        for (let k = i0; k <= i1; k++) for (const q of b) q.put(cx, y, D - (s.d0 + (k + 0.5) * seg), wx, 1, seg / TILE);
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

    this.lastFront = DeckWater.front;

    // --- Obstacles -----------------------------------------------------------------------------
    const O = c.obs.items;
    const glow = this.fx.glow;
    const debug = ctx.debug.boxes;
    for (let i = 0, n = c.obs.n; i < n; i++) {
      const o = O[i];
      if (o.d < near || o.d > far) continue;
      const z = D - o.d;
      const b = this.obs[o.kind];
      const onTerrace = o.d >= PLAN.landing && o.d < PLAN.gate;
      const lv = o.d - D > OB_NEAR ? 1 : 0;
      if (o.kind === Ob.Hurdle && onTerrace && this.troughs.length) for (let q = 0; q < this.troughs.length; q++) this.troughs[q].put(o.x, o.y, z);
      else if (o.kind === Ob.Hurdle && this.boughs.length) for (const q of this.boughs[lv]) q.put(o.x, o.y, z);
      else if (o.kind === Ob.Bramble && this.pods.length) for (const q of this.pods[lv]) q.put(o.x, o.y, z);
      else switch (o.kind) {
        case Ob.Roller:
          b.putR(o.x, o.y + 0.62, z, 1, 1, 1, o.t * 9, 0, 0);
          break;
        case Ob.Drone:
          b.put(o.x, o.y, z, 1, 1, 1, o.t * 2.2);
          break;
        case Ob.Arch:
          // Phase 4 refinement: once she is through, the lintel is not drawn. It sat between her and the camera for a
          // moment, filling the lower half of the picture with the inside of a stone block (collision is unchanged).
          if (z < 1.2 && !o.own) {
            if (this.gates.length) for (const q of this.gates[lv]) q.put(o.x, o.y, z);
            else b.put(o.x, o.y, z);
          }
          break;
        case Ob.Mushroom: {
          // A squash and spring-back when it has just thrown the runner.
          const k = o.hit && o.t < 0.5 ? Math.cos(o.t * 26) * Math.exp(-o.t * 9) * 0.45 : 0;
          const sy = (o.chain ? 0.85 : 1) * (1 - k);
          if (this.caps.length) for (const q of this.caps) q.put(o.x, o.y, z, 1 + k * 0.5, sy, 1 + k * 0.5);
          else b.put(o.x, o.y, z, 1 + k * 0.5, sy, 1 + k * 0.5);
          // Phase 4: a soft warm halo only, so the caps read by their coral, not by flashing.
          const pulse = 0.9 + Math.sin(time * 4 + o.d) * 0.1;
          glow.put(o.x, o.y + 0.75, z + 0.05, 1.0 * pulse, 1.0 * pulse, 1);
          glow.tint(0.12, 0.045, 0.03);
          break;
        }
        case Ob.Ring: {
          const k = o.hit ? Math.max(0, 1 - o.t * 3.5) : 1;
          if (k <= 0) break;
          const s = o.hit ? 1 + (1 - k) * 0.8 : 1 + Math.sin(time * 5 + o.d) * 0.05;
          b.putR(o.x, o.y, z, s, s, s, 0, 0, time * 1.5);
          // Phase 4 refinement: the halo marks the ring from afar and calms as she closes on it, so passing
          // through no longer floods the screen with pink; the ring itself stays as bright.
          const far = Math.min(1, Math.max(0, (-z - 5) / 30));
          const h = (1.35 + 0.75 * far) * s;
          glow.put(o.x, o.y, z + 0.05, h, h, 1);
          const g = k * (0.38 + 0.62 * far);
          glow.tint(0.5 * g, 0.15 * g, 0.22 * g);
          break;
        }
        case Ob.Cracked: {
          // (Phase 6: whoever ran past the brick by the plunge pool turns in behind it at once. It goes with its doorway, or it stood
          // between her and the camera for the next six metres.)
          if (ctx.run.mode === 'expedition' && o.d === BRICK.d && z > 1.2) break;
          if (this.walls.length) for (const q of this.walls[lv]) q.put(o.x, o.y, z);
          else b.put(o.x, o.y, z);
          const pulse = 0.8 + Math.sin(time * 6 + o.d) * 0.2;
          glow.put(o.x, o.y + 1.2, z + 0.4, 1.7 * pulse, 2.2 * pulse, 1);
          glow.tint(0.26, 0.18, 0.04);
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
        // Phase 4: a relic the runner passes under (the rotunda's, seen from the low route) shrinks away as it goes
        // overhead, so it never sits on her hat in the picture; one at her own height is untouched.
        const under = ctx.player.y < k.y - 2 ? Math.min(1, Math.max(0.2, (Math.abs(z) - 1) / 5)) : 1;
        this.relics.put(k.x, y, z, under, under, under, time * 1.8);
        // Phase 4: a smaller, steadier halo (it was the brightest flash in the foreground).
        const pulse = (1 + Math.sin(time * 3.2 + k.d) * 0.06) * under;
        glow.put(k.x, y, z + 0.05, 1.3 * pulse, 1.3 * pulse, 1);
        glow.tint(0.26, 0.19, 0.05);
      } else if (k.stamp) {
        // (The leaf stamp is the fork's own: `ForkView`.)
      } else if (this.sunCoins.length) {
        // A sun coin keeps its face to the runner and only sways: the face is what it is for. Since Phase 4 every
        // coin on the island is one (the plain disc remains only if the kit is missing).
        const ry = Math.sin(time * 2.3 + k.d * 0.7) * 0.7;
        // The wind's coins come into sight with its leaves.
        let s = k.route === WIND ? ForkLook.air : 1;
        // Refinement pass: one a vine-cuff sweep is pulling shrinks into her as it arrives, and is never drawn large
        // between her and the camera.
        if (k.pull) {
          const pl = ctx.player;
          s *= 0.45 + 0.55 * smoothstep(0.35, 1.6, Math.hypot(k.x - pl.x, k.y - pl.y - 0.75, z));
        }
        // And any coin she has passed (out of reach beyond 1.1 m) shrinks away before it reaches the camera, as the
        // sparks do: a missed coin of a bounce arc used to sweep past the lens bigger than she is.
        s *= 1 - smoothstep(1.2, 3.2, z);
        if (s > 0.01) for (let q = 0; q < this.sunCoins.length; q++) this.sunCoins[q].put(k.x, k.y, z, s, s, s, ry);
      } else this.coins.put(k.x, k.y, z, 1, 1, 1, time * 3.2 + k.d * 0.45);
    }
  }
}
