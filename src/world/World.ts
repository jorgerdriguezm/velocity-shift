import { BoxGeometry, BufferAttribute, BufferGeometry, Color, Euler, type Object3D, Group, InstancedMesh, Matrix4, Mesh, Quaternion, Vector3, type Material } from 'three';
import { STONE, balustrade, column, fallenDrums, lamp, ruinWall, urn, weather } from '../art/Masonry';
import { fbm, rand } from '../art/Noise';
import { boulder, rockFormation, type RockAsset } from '../art/Rocks';
import { cypress, hedge, oak, shrub, stonePine, type PlantAsset } from '../art/Trees';
import type { SunwaterKit } from '../graphics/SunwaterKit';
import { WorldUniforms } from '../render/CurvedWorld';
import { Geo } from '../render/Geo';
import { Mats } from '../render/Materials';
import { AXIS_SLIP, AXIS_X, Frame, pathAt, trackToWorld } from './Path';
import { PLAN } from './Plan';
import { lightShafts, splash, spray, type Emitter, type Shaft } from './Atmos';
import { Stage, type Prop } from './Stage';
import { BUTTE, HOUSE, SHELF, eastWall, groundAt, riverZ, terrainGeometry, zOf } from './Terrain';

// ---------------------------------------------------------------------------------------------
// Static placement helpers for the pieces still built in code (trees, rocks, old masonry).

interface Part {
  geo: BufferGeometry;
  mat: Material;
}
type Asset = Part[];

const plantAsset = (p: PlantAsset): Asset => (p.bark ? [{ geo: p.bark, mat: Mats.bark }, { geo: p.leaves, mat: Mats.foliage }] : [{ geo: p.leaves, mat: Mats.foliage }]);

const _m = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _p = new Vector3();
const _s = new Vector3();

/** Collects placements per asset and builds one static InstancedMesh per part. */
class Placer {
  private readonly map = new Map<Asset, number[]>();

  add(a: Asset, x: number, y: number, z: number, s = 1, ry = 0, sy = s): void {
    let list = this.map.get(a);
    if (!list) this.map.set(a, (list = []));
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(s, sy, s));
    list.push(..._m.elements);
  }

  build(root: Group, cast: boolean): void {
    for (const [asset, list] of this.map) {
      const n = list.length / 16;
      for (const part of asset) {
        const im = new InstancedMesh(part.geo, part.mat, n);
        for (let i = 0; i < n; i++) im.setMatrixAt(i, _m.fromArray(list, i * 16));
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere();
        im.castShadow = cast;
        im.receiveShadow = true;
        im.matrixAutoUpdate = false;
        root.add(im);
      }
    }
  }
}

/** Unique pieces, merged per material. */
class Merger {
  private readonly geos = new Map<Material, Geo>();

  add(mat: Material, g: BufferGeometry, x: number, y: number, z: number, ry = 0, s: number | [number, number, number] = 1, rx = 0, rz = 0): void {
    let geo = this.geos.get(mat);
    if (!geo) this.geos.set(mat, (geo = new Geo()));
    geo.add(g.clone(), 0xffffff, { at: [x, y, z], rot: [rx, ry, rz], scale: s, keep: true });
  }

  build(root: Group, cast: boolean, order = 0): void {
    for (const [mat, geo] of this.geos) {
      if (geo.count === 0) continue;
      const mesh = new Mesh(geo.build(), mat);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.renderOrder = order;
      root.add(mesh);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The plan of the crossing, in world coordinates.

const pt = (d: number): { x: number; z: number; th: number } => pathAt(d, { x: 0, z: 0, th: 0 });
const w3 = { x: 0, z: 0, ry: 0 };

/** Where the aqueduct's hero bay stands over the route, and the line of its first leg (east along +a). */
const CROSS = pt(PLAN.crossing);
const AQ_YAW = (6.8 * Math.PI) / 180;
const AX = Math.cos(AQ_YAW);
const AZ = -Math.sin(AQ_YAW);
/** Corner tower: the first leg's bays east of the hero bay, then the turn north. */
const LEG1: readonly number[] = [18, 14];
const TOWER_GAP = 5.2;
const towerOff = 12 + LEG1.reduce((a, b) => a + b, 0) + TOWER_GAP;
export const TOWER = { x: CROSS.x + AX * towerOff, z: CROSS.z + AZ * towerOff };
/** The second leg runs along the east wall to the headland, ending above the shelf pool. */
const LEG2: readonly number[] = [18, 14, 18, 18, 14, 18, 14, 18];
const LEG2_END = { x: AXIS_X + 30, z: zOf(PLAN.lip) + 8 };
const leg2Len = Math.hypot(LEG2_END.x - TOWER.x, LEG2_END.z - TOWER.z);
const BX = (LEG2_END.x - TOWER.x) / leg2Len;
const BZ = (LEG2_END.z - TOWER.z) / leg2Len;
const LEG2_YAW = Math.atan2(-BZ, BX);
/** The lift wheel: 7 m in front of the arcade (south), its axle west of the hero bay's west pier. */
// Chosen so the wheel's delivery basin (14 m toward the bridge from the axle) lines up with the closure
// block at the head of the channel, 0.9 m west of the terminal pier.
const WHEEL_BACK = 26.9;
const WHEEL_FRONT = 7;
export const WHEEL = { x: CROSS.x - AX * WHEEL_BACK - AZ * WHEEL_FRONT, y: -1.5, z: CROSS.z - AZ * WHEEL_BACK + AX * WHEEL_FRONT, r: 15 };
/** Channel water level above the deck datum. */
const CHANNEL_Y = 13;

/** The terrace rills, and the water arches in the gate they run into (glasshouse manifest). */
const RILL_X = 11;
/** How fast the relic's pulse runs down the pipes (m/s): well ahead of any runner, slow enough to follow by eye. */
const PULSE_SPEED = 40;
const GLASS_FAR_UNTIL = 300;

/** Pieces that move. */
interface Spinner {
  prop: Prop;
  i: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** rad/s about the wheel's own axle. */
  speed: number;
}

interface Petal {
  prop: Prop;
  i: number;
  /** Ring-space hinge frame. */
  base: Matrix4;
  /** When (as a track distance of the pulse front) this petal starts to open. */
  at: number;
  phase: number;
}

/**
 * The authored world of the Sunwater Crossing, built once at boot and held still: each frame the
 * whole group is given the inverse of the runner's pose on the path, so the runner stays at the
 * origin heading −Z while the island turns and slides past.
 */
export class World {
  readonly root = new Group();
  private readonly stage: Stage | null;
  private readonly spinners: Spinner[] = [];
  private readonly petals: Petal[] = [];
  private readonly emitters: Emitter[] = [];
  /** Code-built dressing, grouped by where it stands so each group is only drawn while it can be seen. */
  private readonly gGarden = new Group();
  private readonly gTerrace = new Group();
  private readonly water: Material;
  private readonly still: Material;
  /** Vertex tones of code-built water (deep middle, pale edge): the kit's water material brings its own base colour. */
  private readonly tone: [number, number];
  /** Track distance of the relic's pulse front; negative while dormant. */
  private pulse = -1;
  private pulseLit = 0;
  private houseUp = false;
  /** Called when the glasshouse is stood up after boot (its shaders still have to be compiled). */
  onRaise: (() => void) | null = null;

  /** Development comparison: the supplied study, shown instead of the shipped arcade's first leg. */
  private readonly study: Object3D | null;

  constructor(kit: SunwaterKit | null, study: Object3D | null = null) {
    this.study = study;
    if (study) {
      // Where its own patch put it: 2.1 m right of the centre line at 175 m, 0.28 rad against the path.
      const p = trackToWorld(2.1, PLAN.crossing, w3);
      study.position.set(p.x, 0, p.z);
      study.rotation.y = p.ry + 0.28;
      this.root.add(study);
    }
    this.root.matrixAutoUpdate = true;
    this.root.name = 'world';
    const ground = new Mesh(terrainGeometry(), Mats.rock);
    ground.receiveShadow = true;
    ground.matrixAutoUpdate = false;
    ground.frustumCulled = false;
    this.root.add(ground);

    this.stage = kit ? new Stage(this.root, kit) : null;
    this.water = kit?.mats.Water ?? Mats.pool;
    this.still = kit?.mats.WaterStill ?? Mats.pool;
    this.tone = kit?.mats.Water ? [0xb9ddd6, 0xffffff] : [0x2f8f8a, 0x74c4b6];
    this.root.add(this.gGarden, this.gTerrace);
    const far = new Placer();
    const water = new Merger();
    {
      const near = new Placer();
      const stone = new Merger();
      this.buildGarden(near, stone);
      near.build(this.gGarden, true);
      stone.build(this.gGarden, true);
    }
    this.buildGorge(far, water);
    this.buildCrossing();
    {
      const near = new Placer();
      const stone = new Merger();
      this.buildTerrace(near, stone, water);
      near.build(this.gTerrace, true);
      stone.build(this.gTerrace, true);
    }
    this.buildBeyond(far);

    far.build(this.root, false);
    water.build(this.root, false, 1);
    this.stage?.build();
    // The glasshouse file streams in behind the first screen: stand it up now if it is already here,
    // otherwise as soon as it lands.
    if (kit?.loaded.has('glasshouse')) this.raiseHouse();
    else void kit?.late.then(() => this.raiseHouse());
    if (SHAFTS.length) this.gGarden.add(lightShafts(SHAFTS));
    if (this.emitters.length) this.root.add(spray(this.emitters));
    WorldUniforms.uPulse.value.set(-1e6, AXIS_SLIP, 0, 0);
  }

  // -------------------------------------------------------------------------------------------
  // 0 … 96 m: the garden under the monumental tree.

  private buildGarden(near: Placer, stone: Merger): void {
    const st = this.stage;
    const rr = rand(808);
    if (st) {
      st.prop('Tree_Trunk', { near: 150, mid: 420 }).add(0, 0, 0);
      st.prop('Tree_Canopy', { near: 150, mid: 420 }).add(0, 0, 0);
      st.prop('Tree_SHADOW', { shadowOnly: true, rule: (D) => (D < 150 ? 0 : -1) }).add(0, 0, 0);
      st.prop('RootWall_A', { near: 90, cast: true }).add(-6.6, 0, -30);
      st.prop('RootWall_B', { near: 90, cast: true }).add(6.6, 0, -50, Math.PI);
      st.prop('ExitGate', { near: 130, mid: 320, cast: true }).add(0, 0, -(PLAN.gardenEnd - 4));
      // Rills behind railings along both sides of the walk.
      // The module's railing is on its local +X and its water runs toward local −Z: the right-hand
      // run is the same module turned round, with its water running back the other way to match.
      const rail = st.prop('RillRail', { near: 70, mid: 220, far: 460 });
      const railR = st.prop('RillRail', { near: 70, mid: 220, far: 460, swap: { Water: 'WaterBack' } }, 'RillRail:right');
      for (let z = 22; z > -84; z -= 8) {
        // Unbroken past the root walls: their toes stop at the trough's outer edge.
        rail.add(-4.75, 0, z);
        railR.add(4.75, 0, z - 8, Math.PI);
      }
      const fernA = st.prop('Fern_A', { near: 60, far: 160 });
      const fernB = st.prop('Fern_B', { near: 60, far: 160 });
      const bed = st.prop('FlowerBed_A', { near: 70, far: 200 });
      const shA = st.prop('Shrub_Jade_A', { near: 70, far: 260 });
      const shB = st.prop('Shrub_Jade_B', { near: 70, far: 260 });
      for (let i = 0; i < 46; i++) {
        const z = 26 - i * 2.6 - rr() * 1.5;
        const sx = i % 2 ? -1 : 1;
        const x = sx * (6.2 + rr() * 5.5);
        const k = rr();
        if (k < 0.34) fernA.add(x, groundAt(x, z), z, rr() * 6.28, 0.5 + rr() * 0.3);
        else if (k < 0.62) fernB.add(x, groundAt(x, z), z, rr() * 6.28, 0.5 + rr() * 0.3);
        else if (k < 0.8) shA.add(x + sx * 1.5, groundAt(x, z) - 0.05, z, rr() * 6.28, 0.7 + rr() * 0.3);
        else shB.add(x + sx * 3, groundAt(x, z) - 0.05, z, rr() * 6.28, 0.65 + rr() * 0.25);
      }
      for (const [x, z, ry] of [
        [-8.2, 8, 1.57],
        [8.4, -14, 1.57],
        [-8.6, -62, 1.57],
        [8.2, -70, 1.57],
        [8.6, 14, 1.57],
      ] as const)
        bed.add(x, 0, z, ry);
      const vineA = st.prop('HangingVine_A', { near: 70, far: 220 });
      // Anchored on the coped wall sections (garden manifest: vineAnchors); +Y of the piece points out of the wall.
      vineA.add(-6.45, 4.2, -35.2, -Math.PI / 2);
      vineA.add(6.45, 3.06, -50.2, Math.PI / 2);
    }

    // Old masonry the garden grew around: a ruined colonnade and wall ends, kept well off the walk.
    stone.add(Mats.masonry, ruinWall(3, 8, 3.2), -17, 0, -44, 0.15);
    stone.add(Mats.masonry, ruinWall(4, 16, 5.2, 0.9, true), 12.5, 0, -72, Math.PI / 2 + 0.04);
    stone.add(Mats.masonry, ruinWall(7, 12, 5.8, 1, true), 14, 0, -4, Math.PI / 2 - 0.1);
    stone.add(Mats.masonry, ruinWall(6, 10, 3.6), -9.5, 0, 16, Math.PI / 2);
    for (let i = 0; i < 4; i++) stone.add(Mats.stone, column(10 + i, [5.6, 3.1, 4.4, 1.6][i]), 9.4, 0, -12 - i * 4.2);
    for (let i = 0; i < 3; i++) stone.add(Mats.stone, column(20 + i, [2.4, 6.2, 3.8][i]), -9.6, 0, -66 - i * 4.6);
    stone.add(Mats.stone, fallenDrums(41), 11.5, 0, -28.5, 0.4);
    stone.add(Mats.stone, fallenDrums(42), -11, 0, -80, 2.1);

    // Planting: cypress spears and pines for silhouette behind the tree, oaks further out.
    const oaks = [oak(11), oak(12), oak(13)].map(plantAsset);
    const pines = [stonePine(31), stonePine(32)].map(plantAsset);
    const cyps = [cypress(41, 2), cypress(42, 2)].map(plantAsset);
    const shrubs = [shrub(51, 1), shrub(52, 1.2, 0.5), shrub(53, 0.9, 0.9), shrub(54, 1.4)].map(plantAsset);
    const hedgeA: Asset = [{ geo: hedge(10, 1.3, 1.2, 61), mat: Mats.foliage }];
    const lampA = lamp();
    const lampAsset: Asset = [
      { geo: lampA.brass, mat: Mats.brass },
      { geo: lampA.glass, mat: Mats.world },
    ];
    for (const [x, z] of [
      [12.5, -40],
      [13.5, -58],
      [-17, 6],
      [15, 20],
      [-15, -84],
      [13, -88],
    ] as const)
      near.add(cyps[(x * z) & 1], x, groundAt(x, z) - 0.1, z, 0.9 + ((x * 7) % 5) * 0.04, z);
    near.add(pines[0], 27, groundAt(27, -6), -6, 1.2, 2.3);
    near.add(pines[1], 28, groundAt(28, -70), -70, 1.15, 4.4);
    near.add(pines[0], -34, groundAt(-34, -80), -80, 1.2, 1.1);
    near.add(pines[1], -26, groundAt(-26, 34), 34, 1.1, 2.2);
    near.add(oaks[1], 20, groundAt(20, 30), 30, 1.15, 5.0);
    near.add(oaks[2], 22, groundAt(22, -36), -36, 1.1, 3.0);
    for (let i = 0; i < 30; i++) {
      const z = 60 - rr() * 150;
      const sx = rr() < 0.5 ? -1 : 1;
      const x = sx * (sx < 0 ? 38 : 26) + sx * rr() * 40;
      near.add(rr() < 0.55 ? oaks[i % 3] : rr() < 0.5 ? pines[i & 1] : cyps[i & 1], x, groundAt(x, z) - 0.2, z, 0.9 + rr() * 0.4, rr() * 6);
    }
    for (const [x, z] of [
      [-7.6, 38],
      [7.6, 34],
      [-7.6, 50],
      [7.6, 46],
    ] as const)
      near.add(hedgeA, x, -0.05, z, 1, Math.PI / 2);
    for (let i = 0; i < 16; i++) {
      const z = 44 - rr() * 130;
      const x = (rr() < 0.5 ? -1 : 1) * (12 + rr() * 14);
      near.add(shrubs[i & 3], x, groundAt(x, z) - 0.05, z, 0.7 + rr() * 0.6, rr() * 6);
    }
    for (const z of [-10, -54, -82]) for (const sx of [-1, 1]) near.add(lampAsset, sx * 5.9, -0.05, z + sx * 3, 1, 0);
    const boulders: Asset[] = [boulder(71, 1.2), boulder(72, 0.8), boulder(73, 1.8)].map((g) => [{ geo: g, mat: Mats.rock }]);
    for (let i = 0; i < 14; i++) {
      const z = 40 - rr() * 130;
      const x = (rr() < 0.5 ? -1 : 1) * (9 + rr() * 16);
      near.add(boulders[i % 3], x, groundAt(x, z) - 0.2, z, 0.35 + rr() * 0.45, rr() * 6);
    }
  }

  // -------------------------------------------------------------------------------------------
  // The gorge: cliffs, the river, the rock towers out in the haze.

  private buildGorge(far: Placer, water: Merger): void {
    const st = this.stage;
    const rr = rand(4242);
    const cliffs: RockAsset[] = [
      rockFormation(101, 26, 80, 22, { strata: 6, inset: 0.1, taper: 0.3, block: 0.5 }),
      rockFormation(102, 32, 82, 26, { strata: 5, inset: 0.14, taper: 0.22, block: 0.45 }),
      rockFormation(103, 22, 78, 20, { strata: 7, inset: 0.08, taper: 0.35, block: 0.55 }),
      rockFormation(104, 36, 90, 30, { strata: 6, inset: 0.12, taper: 0.4, block: 0.5 }),
    ];
    const cliffA: Asset[] = cliffs.map((r) => [{ geo: r.geo, mat: Mats.rock }]);
    const oaksLo = [oak(21, 1), oak(22, 1), oak(23, 1)].map(plantAsset);
    const pinesLo = [stonePine(33, 1)].map(plantAsset);
    const cypsLo = [cypress(43, 1)].map(plantAsset);
    const shrubs = [shrub(51, 1), shrub(52, 1.2, 0.5)].map(plantAsset);
    const topOf = (r: RockAsset): number => {
      r.geo.computeBoundingBox();
      return r.geo.boundingBox!.max.y;
    };
    /** Stand a formation against a cliff so its top sits just under the ground there, and plant its ledges. */
    const cliff = (i: number, x: number, z: number, topY: number, s: number, ry: number, seed: number): void => {
      const r = cliffs[i];
      const y = topY - topOf(r) * s;
      far.add(cliffA[i], x, y, z, s, ry, s);
      const q = rand(seed);
      const c = Math.cos(ry);
      const sn = Math.sin(ry);
      for (const p of r.ledges) {
        if (q() > 0.5) continue;
        const wx = x + (p.x * c + p.z * sn) * s;
        const wz = z + (-p.x * sn + p.z * c) * s;
        const wy = y + p.y * s;
        // Nothing on the two corners of the landing: that is where the rills fall, and the runner must see them.
        if (Math.abs(wx - AXIS_X) < 20 && Math.abs(wz - zOf(PLAN.landing)) < 14 && wy > -12) {
          q();
          q();
          q();
          continue;
        }
        if (q() < 0.28) far.add(q() < 0.5 ? oaksLo[Math.floor(q() * 3)] : q() < 0.5 ? pinesLo[0] : cypsLo[0], wx, wy - 0.3, wz, 0.7 + q() * 0.5, q() * 6);
        else far.add(shrubs[Math.floor(q() * 2)], wx, wy - 0.2, wz, 1.2 + q() * 1.6, q() * 6);
      }
    };
    // Faces of the garden plateau and the headland, either side of the viaduct.
    [-12, -30, -52, -78, -110, -150, 14, 34, 58, 84].forEach((x, i) => cliff(i % 4, x, -103 - (i % 3) * 3, -1.2, 1 + (i % 3) * 0.12, i * 1.7, 300 + i));
    [20, 38, 70, 92, 4, -16].forEach((x, i) => cliff((i + 2) % 4, x, zOf(PLAN.landing) - 9 + (i % 3) * 2, -1.2, 1 + (i % 2) * 0.1, i * 2.3 + 0.5, 400 + i));
    // West flank of the headland: stepping back toward the glasshouse.
    for (let i = 0; i < 9; i++) {
      const z = zOf(PLAN.landing) - 26 - i * 34;
      const x = AXIS_X - 44 - 0.3 * Math.min(250, zOf(PLAN.landing) - z) + 6 * Math.sin(z * 0.03 + 1.7) - 6;
      cliff(i % 4, x, z, -1.4, 1.1 + (i % 3) * 0.14, i * 1.9 + 1, 500 + i);
    }
    // The east wall.
    for (let i = 0; i < 9; i++) {
      const z = -112 - i * 27;
      const x = eastWall(z) + 7;
      cliff((i + 1) % 4, x, z, groundAt(x + 8, z) - 3, 1.05 + (i % 2) * 0.15, i * 1.3 + 2, 600 + i);
    }
    // The two rock tables.
    for (let i = 0; i < 5; i++) {
      const a = 0.4 + i * 1.3;
      cliff(i % 4, BUTTE.x + Math.cos(a) * BUTTE.rx * 0.78, BUTTE.z + Math.sin(a) * BUTTE.rz * 0.8, BUTTE.top - 0.6, 0.62, a, 700 + i);
    }
    for (let i = 0; i < 3; i++) cliff((i + 1) % 4, SHELF.x - 20 + i * 20, SHELF.z + 10, SHELF.top - 0.6, 0.55, i * 2.1, 720 + i);

    // Free-standing towers out west, in three depths, clear of the ridges behind them.
    if (st) {
      const towers = ['RockTower_A', 'RockTower_B', 'RockTower_C'].map((n) => st.prop(n, { near: 200, mid: 2000 }));
      for (const [k, x, z, ry, s] of [
        [1, -92, -238, 0.4, 0.92],
        [0, -128, -318, 2.1, 1.05],
        [2, -196, -292, 4.0, 1.0],
        [1, -168, -420, 5.2, 1.2],
        [0, -84, -372, 1.3, 0.8],
        [2, -290, -470, 0.9, 1.25],
        [0, -236, -206, 3.3, 1.1],
        [1, -330, -330, 2.6, 1.3],
      ] as const)
        towers[k].add(x, Math.max(-150, groundAt(x, z)) - 6, z, ry, s);
    }
    // Far ridges, layered into the haze: only ahead and to the east; the west stays open sky.
    const ridges = [rockFormation(121, 160, 150, 90, { strata: 5, inset: 0.12, taper: 0.5, block: 0.6, detail: 3 }), rockFormation(122, 220, 120, 120, { strata: 4, inset: 0.15, taper: 0.6, block: 0.7, detail: 3 })];
    const ridgeA: Asset[] = ridges.map((r) => [{ geo: r.geo, mat: Mats.far }]);
    (
      [
        [330, -140, 1.5, 1, 0.8],
        [400, -420, 1.4, 0, 1.0],
        [300, -700, 1.6, 1, 1.0],
        [-520, -760, 2.2, 0, 1.0],
        [-640, -430, 2.0, 1, 0.9],
        [-300, -1100, 2.4, 1, 1.2],
        // Kept low: this one lies straight behind the glasshouse as seen from the bridge, and the dome has to
        // stand above the ridge line, against the sky.
        [200, -1150, 2.6, 0, 0.42],
        [620, -900, 2.4, 1, 1.1],
      ] as const
    ).forEach(([x, z, s, k, sy], i) => far.add(ridgeA[k], x, -100, z, s, i * 1.3, sy * s * 0.6));

    // Woodland on the gorge floor and along the tops of its walls.
    for (let i = 0; i < 240; i++) {
      const x = -70 + rr() * 170;
      const z = -106 - rr() * 222;
      const y = groundAt(x, z);
      if (Math.abs(z - riverZ(x)) < 10 || y > PLAN.valleyY + 26 || y < PLAN.valleyY - 14) continue;
      if (fbm(x * 0.03, 0, z * 0.03, 2) < -0.12) continue;
      const k = rr();
      const s = 1.2 + rr() * 0.7;
      if (k < 0.5) far.add(oaksLo[Math.floor(rr() * 3)], x, y - 0.4, z, s, rr() * 6);
      else if (k < 0.75) far.add(pinesLo[0], x, y - 0.4, z, s * 0.9, rr() * 6);
      else far.add(cypsLo[0], x, y - 0.4, z, s * 0.8, rr() * 6);
    }
    for (let i = 0; i < 90; i++) {
      const z = -70 - rr() * 660;
      const x = 118 + rr() * 150;
      far.add(rr() < 0.5 ? oaksLo[i % 3] : rr() < 0.5 ? pinesLo[0] : cypsLo[0], x, groundAt(x, z) - 0.5, z, 1.4 + rr() * 0.7, rr() * 6);
    }

    // Water, third layer: the river on the gorge floor.
    water.add(this.water, ribbon((t) => -330 + t * 430, riverZ, () => PLAN.valleyY - 1.7, 7.5, 150, this.tone[0], this.tone[1]), 0, 0, 0);
  }

  // -------------------------------------------------------------------------------------------
  // 96 … 330 m: the aqueduct, its lift wheel and the water it carries.

  private buildCrossing(): void {
    const st = this.stage;
    if (!st) return;
    const hero = st.prop('AqBayHero', { near: 150, mid: 330, cast: true, shadowRange: 120 });
    const bay18 = st.prop('AqBay18', { near: 120, mid: 300, cast: true, shadowRange: 70 });
    const bay14 = st.prop('AqBay14', { near: 120, mid: 300, cast: true, shadowRange: 70 });
    const pier = st.prop('AqPier', { near: 120, mid: 300, cast: true, shadowRange: 70 });
    const feet = ['RockFoot_A', 'RockFoot_B', 'RockFoot_C'].map((n) => st.prop(n, { near: 170, mid: 2000 }));
    const spill = st.prop('AqSpillway', { near: 150, mid: 2000, far: 520 });
    const fall45 = st.prop('AqFall45', { far: 600 });
    const fall90 = st.prop('AqFall90', { far: 700 });
    const leaks = [st.prop('AqLeak_A', { near: 150, far: 420 }), st.prop('AqLeak_B', { near: 150, far: 420 })];
    let footN = 0;
    const standPier = (x: number, z: number, yaw: number): void => {
      pier.add(x, 0, z, yaw);
      const g = groundAt(x, z);
      // Out over the gorge the pier comes down onto living rock a third of the way up the wall.
      if (g < -30) feet[footN % 3].add(x, Math.min(-26, g + 34 + (footN % 3) * 5), z, footN * 2.1, 1 + (footN % 2) * 0.15);
      footN++;
    };
    /** A run of bays from (x, z) along the direction (ux, uz); returns the far end. */
    const run = (x: number, z: number, ux: number, uz: number, yaw: number, bays: readonly number[], onBay?: (i: number, cx: number, cz: number, len: number) => void): { x: number; z: number } => {
      let s = 0;
      bays.forEach((len, i) => {
        const cx = x + ux * (s + len / 2);
        const cz = z + uz * (s + len / 2);
        (len === 24 ? hero : len === 18 ? bay18 : bay14).add(cx, 0, cz, yaw);
        s += len;
        standPier(x + ux * s, z + uz * s, yaw);
        onBay?.(i, cx, cz, len);
      });
      return { x: x + ux * s, z: z + uz * s };
    };
    // Face normals of a bay: +Y in its file is −Z in game axes, turned by the bay's yaw.
    const faceN = (yaw: number, side: 1 | -1): { x: number; z: number; yaw: number } => ({ x: -Math.sin(yaw) * side, z: -Math.cos(yaw) * side, yaw: side > 0 ? yaw : yaw + Math.PI });
    const HALF_DEPTH = 2.6;
    /** Underside of the channel beam: leaks hang from here. */
    const LEAK_Y = 10.9;

    // Leg 1: terminal pier, hero bay over the route, two bays to the corner tower.
    const w0 = { x: CROSS.x - AX * 12, z: CROSS.z - AZ * 12 };
    if (!this.study) standPier(w0.x, w0.z, AQ_YAW);
    if (!this.study) run(w0.x, w0.z, AX, AZ, AQ_YAW, [24, ...LEG1], (i, cx, cz) => {
      if (i === 1) {
        // A leak on the approach face, where the runner looks straight at it: hung from the beam on a
        // pier line, so the stain and the dribble have masonry behind them.
        const f = faceN(AQ_YAW, -1);
        leaks[0].add(cx + f.x * HALF_DEPTH + AX * 9, LEAK_Y, cz + f.z * HALF_DEPTH + AZ * 9, f.yaw);
      }
    });
    // The head of the channel: a closure block on the terminal pier, where the lift's flume comes in.
    if (!this.study) st.prop('AqEnd', { near: 150, mid: 2000 }).add(w0.x, 0, w0.z, AQ_YAW);
    st.prop('AqTower', { near: 190, mid: 2000, cast: true, shadowRange: 90 }).add(TOWER.x, 0, TOWER.z, AQ_YAW);
    feet[1].add(TOWER.x, -30, TOWER.z, 1.1, 1.5);

    // Leg 2: north along the wall. Spillways alternate sides; the last one feeds the shelf pool under the gap.
    const l0 = { x: TOWER.x + BX * TOWER_GAP, z: TOWER.z + BZ * TOWER_GAP };
    standPier(l0.x, l0.z, LEG2_YAW);
    const end = run(l0.x, l0.z, BX, BZ, LEG2_YAW, LEG2, (i, cx, cz, len) => {
      const west = faceN(LEG2_YAW, 1);
      const east = faceN(LEG2_YAW, -1);
      if (i === 1 || i === 4) {
        const f = i === 1 ? east : west;
        spill.add(cx + f.x * HALF_DEPTH, CHANNEL_Y, cz + f.z * HALF_DEPTH, f.yaw);
        (i === 1 ? fall90 : fall45).add(cx + f.x * (HALF_DEPTH + 1.1), CHANNEL_Y - 2.6, cz + f.z * (HALF_DEPTH + 1.1), f.yaw);
      }
      if (i === 2 || i === 5) leaks[i === 2 ? 1 : 0].add(cx + west.x * HALF_DEPTH + (BX * len) / 2, LEAK_Y, cz + west.z * HALF_DEPTH + (BZ * len) / 2, west.yaw);
      if (i === LEG2.length - 1) {
        // First layer of water at the gap: the channel empties over the route's right shoulder.
        spill.add(cx + west.x * HALF_DEPTH, CHANNEL_Y, cz + west.z * HALF_DEPTH, west.yaw);
        fall45.add(cx + west.x * (HALF_DEPTH + 1.1), CHANNEL_Y - 2.6, cz + west.z * (HALF_DEPTH + 1.1), west.yaw);
      }
    });
    // The channel ends in a second tower on the headland, which hands the water down to the rills.
    st.prop('AqTower', {}).add(end.x + BX * TOWER_GAP, 0, end.z + BZ * TOWER_GAP, LEG2_YAW);

    // The lift wheel on its rock table, the pool it dips into and the flume back to the channel.
    const frame = st.prop('LiftWheelFrame', { near: 190, mid: 2000, cast: true, shadowRange: 110 });
    frame.add(WHEEL.x, WHEEL.y, WHEEL.z, AQ_YAW);
    const wheel = st.prop('LiftWheel', { near: 190, mid: 2000, cast: true, shadowRange: 110 });
    this.spinners.push({ prop: wheel, i: wheel.add(WHEEL.x, WHEEL.y, WHEEL.z, AQ_YAW), x: WHEEL.x, y: WHEEL.y, z: WHEEL.z, yaw: AQ_YAW, speed: 0.34 });
    // Set so the frame's long overflow veil (it lands 18–19 m toward the bridge) falls inside the basin.
    st.prop('LiftPool', { near: 190, mid: 2000 }).add(WHEEL.x - AX * 3.5, WHEEL.y - WHEEL.r + 0.9, WHEEL.z - AZ * 3.5, AQ_YAW);
    const fl = faceN(AQ_YAW, 1);
    st.prop('LiftFlume', { near: 190, mid: 2000 }).add(WHEEL.x + AX * 14, CHANNEL_Y, WHEEL.z + AZ * 14, fl.yaw);
    // Where the wheel's buckets break the surface, and where the flume drops its water into the channel.
    this.emitters.push(...splash(WHEEL.x, WHEEL.y - WHEEL.r + 1.4, WHEEL.z, 2.2, 0.9));
    // The pool's overflow goes over the edge of the table.
    fall45.add(BUTTE.x - BUTTE.rx * 0.72, BUTTE.top - 0.4, BUTTE.z + 3, Math.PI / 2 + 0.3);
  }

  // -------------------------------------------------------------------------------------------
  // 330 … 484 m: the spillway under the gap, the terrace and the conservatory grounds.

  private buildTerrace(near: Placer, stone: Merger, water: Merger): void {
    const st = this.stage;
    const rr = rand(909);
    const X = AXIS_X;
    const zL = zOf(PLAN.landing);
    const zG = zOf(PLAN.gate);

    // Second layer of water: the shelf pool under the broken span, and its weir down to the river.
    water.add(this.still, disc(SHELF.rx * 0.8, SHELF.rz * 0.8, this.tone[0], this.tone[1]), SHELF.x - 2, SHELF.top + 0.45, SHELF.z + 1);
    if (st) {
      const fall = st.prop('AqFall45', { far: 600 });
      fall.add(SHELF.x - 14, SHELF.top + 0.3, SHELF.z + SHELF.rz * 0.86, 0, 1.6, 1.5);
      fall.add(SHELF.x + 10, SHELF.top + 0.3, SHELF.z + SHELF.rz * 0.9, 0.2, 1.2, 1.5);
    }

    // First layer, close enough to feel: the terrace rills overflow through spouts in the landing's face,
    // either side of the gap, and the wind carries their spray across the jump.
    for (const sx of [-1, 1]) {
      const fx = X + sx * RILL_X;
      // A 20 m sheet cut to the 6 m between the spout and the pool.
      if (st) st.prop('AqFall20', { far: 420 }).add(fx, -0.9, zL + 1.0, Math.PI, 1.5, 0.3);
      this.emitters.push(
        { x: fx, y: -1.2, z: zL + 1.6, spread: 0.7, vx: -sx * 1.6, vy: 3.2, vz: 3.6, jitter: 2.6, life: 1.7, size: 0.2, count: 26, weight: 0.7, opacity: 0.5 },
        { x: fx - sx * 1.5, y: -2.4, z: zL + 4, spread: 2.2, vx: -sx * 1.4, vy: 2.6, vz: 0.6, jitter: 1.6, life: 4.2, size: 3.0, count: 9, weight: 0.02, opacity: 0.15 },
        ...splash(fx, SHELF.top + 0.8, zL + 2.5, 2.0, 1.1),
      );
    }

    // Broken masonry hanging off both lips of the gap.
    for (let i = 0; i < 9; i++) {
      const r = rand(900 + i);
      const p = trackToWorld((r() - 0.5) * 7, PLAN.lip - 0.4 + r() * 1.5, w3);
      stone.add(Mats.masonry, new BoxGeometry(1 + r() * 1.4, 0.5 + r() * 0.6, 0.8 + r() * 1.2), p.x, -1.4 - r() * 3, p.z, r() * 2, 1, r() * 0.8, r() * 0.6);
    }

    // The landing: sunlit flagstones as wide as the headland, a balustrade along its broken edge.
    stone.add(Mats.paving, plaza(zL - 0.5, zG + 6, X + 3.65, X + 27, 81), 0, 0, 0);
    stone.add(Mats.paving, plaza(zL - 0.5, zG + 6, X - 27, X - 3.65, 82), 0, 0, 0);
    stone.add(Mats.stone, balustrade(22, 7), X + 16, 0, zL - 0.2, Math.PI / 2);
    stone.add(Mats.stone, balustrade(22, 8), X - 16, 0, zL - 0.2, Math.PI / 2);
    stone.add(Mats.stone, balustrade(120, 9), X + 27.3, 0, (zL + zG) / 2 + 8);
    stone.add(Mats.stone, balustrade(96, 10), X - 27.3, 0, (zL + zG) / 2 + 20);

    // Rills carry the aqueduct's water down both sides of the walk and in through the gate's water arches.
    for (const sx of [-1, 1]) {
      stone.add(Mats.stone, rillTrough(zL - 1.2, zG + 4, X + sx * RILL_X), 0, 0, 0);
      water.add(this.water, ribbon(() => X + sx * RILL_X, undefined, () => 0.34, 0.5, 2, this.tone[0], this.tone[1], zL - 1.2, zG + 4), 0, 0, 0);
    }

    if (st) {
      const fernA = st.prop('Fern_A', { near: 60, far: 160 });
      const bed = st.prop('FlowerBed_A', { near: 70, far: 200 });
      for (let d = PLAN.landing + 12; d < PLAN.gate - 40; d += 14) for (const sx of [-1, 1]) bed.add(X + sx * 8.6, 0, zOf(d + (sx > 0 ? 5 : 0)), 1.57);
      for (let i = 0; i < 20; i++) {
        const sx = i % 2 ? -1 : 1;
        fernA.add(X + sx * (12.6 + rr() * 2.4), 0, zOf(PLAN.landing + 10 + rr() * 110), rr() * 6.28, 0.5 + rr() * 0.3);
      }
    }

    // Formal planting kept low and to the sides: the ridge in front of the glasshouse stays clear.
    const cyps = [cypress(41, 2), cypress(42, 2)].map(plantAsset);
    const hedgeB: Asset = [{ geo: hedge(6, 1.3, 1.2, 62), mat: Mats.foliage }];
    const urnAsset: Asset = [{ geo: urn(), mat: Mats.stone }];
    const shrubs = [shrub(51, 1), shrub(53, 0.9, 0.9)].map(plantAsset);
    for (let d = PLAN.landing + 10; d < PLAN.gate - 36; d += 20)
      for (const sx of [-1, 1]) {
        near.add(urnAsset, X + sx * 6.2, 0, zOf(d), 1, 0);
        near.add(shrubs[(d / 20) & 1], X + sx * 6.2, 1.45, zOf(d), 0.6, d);
      }
    for (let i = 0; i < 5; i++) for (const sx of [-1, 1]) near.add(cyps[i & 1], X + sx * 25.6, 0, zOf(PLAN.landing + 14 + i * 22), 0.8, i);
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 2; j++) {
        near.add(hedgeB, X - 16.8 - j * 4.8, 0, zOf(398 + i * 9), 1, 0);
        near.add(hedgeB, X + 16.8 + j * 4.8, 0, zOf(402 + i * 9), 1, 0);
      }
  }

  // -------------------------------------------------------------------------------------------
  // 484 … 746 m: the glasshouse, outside and in. One plan, one set of pieces.

  /** Everything that comes from the glasshouse file. Runs at boot, or later when that file lands. */
  private raiseHouse(): void {
    const st = this.stage;
    if (!st || !st.kit.loaded.has('glasshouse') || this.houseUp) return;
    this.houseUp = true;
    this.buildGrounds(st);
    this.buildGlasshouse(st);
    st.build();
    this.onRaise?.();
  }

  /** The relic's pulse on the terrace: a brass sun under the relic, pipes along the kerbs, three flowers at the portico. */
  private buildGrounds(st: Stage): void {
    const X = AXIS_X;
    // The pipes' own brass carries the pulse as well as their glow windows: it has to read from 30 m back.
    const swap = { Glow: 'GlowPulse', Brass: 'BrassPulse' };
    st.prop('PulseSource', { near: 120, far: 400, swap }).add(X, 0.02, zOf(PLAN.relic));
    const pipe = st.prop('PipeRun', { near: 90, mid: 260, far: 520, swap });
    for (let d = PLAN.relic + 4; d < PORTICO[0] - 4; d += 8) for (const sx of [-1, 1]) pipe.add(X + sx * 4.35, 0, zOf(d));
    const col = st.prop('PorticoColumn', { near: 150, mid: 420, cast: true, shadowRange: 100 });
    const ring = st.prop('PetalRing', { near: 150, mid: 420 });
    PORTICO.forEach((d, k) => {
      for (const sx of [-1, 1]) col.add(X + sx * 7.5, 0, zOf(d), k * 2.1 + (sx > 0 ? 1.3 : 0));
      ring.add(X, 10.5, zOf(d), 0);
      for (let j = 0; j < 8; j++) {
        const name = `Petal_0${j}`;
        const node = st.kit.levels(name).lod[0];
        if (!node) continue;
        const prop = st.prop(name, { near: 400, far: 520 });
        const base = new Matrix4().compose(new Vector3(X + node.home.x, 10.5 + node.home.y, zOf(d) + node.home.z), node.quat, new Vector3(1, 1, 1));
        const i = prop.add(0, 0, 0);
        prop.setMatrix(i, base);
        this.petals.push({ prop, i, base, at: d - 20 - k * 2, phase: j * 0.05 });
      }
    });
  }

  private buildGlasshouse(st: Stage): void {
    const { x: X, z: Z } = HOUSE;
    const section = (name: string, d0: number, d1: number, out: number): void => {
      // Far away the whole building is one light mesh; then each wing steps up as the runner closes on it.
      const rule = (D: number): number => (D < GLASS_FAR_UNTIL || D > out ? -1 : D > d0 && D < d1 ? 0 : 1);
      st.prop(`Shell_${name}`, { rule, cast: true }).addHome(X, 0, Z);
      if (name !== 'Cistern') st.prop(`Glass_${name}`, { rule: (D) => (rule(D) < 0 ? -1 : 0) }).addHome(X, 0, Z);
    };
    section('Nave', 430, 660, 790);
    section('Rotunda', 520, 705, 800);
    section('WingL', 570, 690, 770);
    section('WingR', 570, 690, 770);
    section('Cistern', 600, 790, 830);
    const farRule = (D: number): number => (D < GLASS_FAR_UNTIL ? 0 : -1);
    st.prop('Shell_FAR', { rule: farRule }).addHome(X, 0, Z);
    st.prop('Glass_FAR', { rule: farRule }).addHome(X, 0, Z);
    const inside = (D: number): number => (D > 420 && D < 800 ? 0 : -1);
    st.prop('Water_Cistern', { rule: inside }).addHome(X, 0, Z);
    st.prop('Water_Rotunda', { rule: inside }).addHome(X, 0, Z);
    st.prop('CradleTree', { rule: (D) => (D < GLASS_FAR_UNTIL || D > 800 ? -1 : D > 500 && D < 720 ? 0 : 1), cast: true }).add(X, 0, Z - 156);
    st.prop('GalleryWheelFrame', { rule: inside, cast: true }).add(X + 12.5, 7.6, Z - 104);
    const gw = st.prop('GalleryWheel', { rule: inside, cast: true });
    // The trough delivers on the path side of the hub, so that rim travels downward.
    this.spinners.push({ prop: gw, i: gw.add(X + 12.5, 7.6, Z - 104), x: X + 12.5, y: 7.6, z: Z - 104, yaw: 0, speed: 0.5 });
  }

  // -------------------------------------------------------------------------------------------
  // Past the cistern court: the headland ends and the causeway runs out over the canyon.

  private buildBeyond(far: Placer): void {
    const cliffs = [rockFormation(131, 30, 86, 26, { strata: 6, inset: 0.1, taper: 0.3, block: 0.5 }), rockFormation(132, 36, 90, 30, { strata: 5, inset: 0.14, taper: 0.3, block: 0.5 })];
    const zE = zOf(PLAN.courtEnd + 14);
    cliffs.forEach((r) => r.geo.computeBoundingBox());
    for (let i = 0; i < 8; i++) {
      const r = cliffs[i & 1];
      const x = AXIS_X - 78 + i * 26;
      if (Math.abs(x - AXIS_X) < 9) continue;
      far.add([{ geo: r.geo, mat: Mats.rock }], x, -1.4 - r.geo.boundingBox!.max.y, zE - 6 - (i % 3) * 3, 1, i * 1.7, 1);
    }
  }

  // -------------------------------------------------------------------------------------------

  /** The relic on the terrace was taken: send the pulse down the pipes. */
  firePulse(): void {
    if (this.pulse < 0) this.pulse = PLAN.relic;
  }

  reset(): void {
    this.pulse = -1;
    this.pulseLit = 0;
    WorldUniforms.uPulse.value.set(-1e6, AXIS_SLIP, 0, 0);
    for (const p of this.petals) p.prop.setMatrix(p.i, p.base);
  }

  update(D: number, time: number, dt: number): void {
    const root = this.root;
    root.rotation.y = Frame.th;
    root.position.set(-(Frame.x * Frame.cos + Frame.z * Frame.sin), 0, Frame.x * Frame.sin - Frame.z * Frame.cos);
    root.visible = D < PLAN.end + 700;
    if (!root.visible) return;
    this.gGarden.visible = D < 240;
    if (this.study) this.study.visible = D < 222;
    this.gTerrace.visible = D > 150 && D < PLAN.rotunda + 40;

    // Wheels turn about their own axle: +Z in game axes once the file's Y-forward is converted.
    for (const s of this.spinners) {
      _m.compose(_p.set(s.x, s.y, s.z), _q.setFromEuler(_e.set(0, s.yaw, time * s.speed, 'YXZ')), _s.set(1, 1, 1));
      s.prop.setMatrix(s.i, _m);
    }

    // The pulse runs down the pipes well ahead of the runner; each flower opens as it arrives.
    if (this.pulse >= 0) {
      this.pulse = Math.min(PLAN.gate + 30, this.pulse + dt * PULSE_SPEED);
      this.pulseLit = Math.min(1, this.pulseLit + dt * 0.8);
      WorldUniforms.uPulse.value.set(this.pulse, AXIS_SLIP, this.pulseLit, 0);
      for (const p of this.petals) {
        const t = Math.min(1, Math.max(0, (this.pulse - p.at) / 26 - p.phase));
        if (t <= 0) continue;
        // Overshoot and settle, like sprung metal.
        const k = 1 - Math.exp(-t * 6) * Math.cos(t * 9);
        _m.makeRotationX(PETAL_OPEN * k);
        p.prop.setMatrix(p.i, _m.premultiply(p.base));
      }
    }
    this.stage?.update(Frame.x, Frame.z, D);
  }
}

/**
 * Gaps in the monumental tree's canopy that the sun comes through (world coordinates of the gap).
 * Measured from the exported canopy: see the garden manifest notes.
 */
const SHAFTS: readonly Shaft[] = [
  // The convincing one: its pool lies on the walk at 37–42 m, straight ahead of the runner under the second limb.
  { x: -11.74, y: 14, z: -52.9, r: 2.7, strength: 1 },
  // Two thinner ones nearer the trunk, kept faint so the big one stays the event.
  { x: -11.74, y: 14, z: -38.5, r: 2.2, strength: 0.45 },
  { x: -11.74, y: 14, z: -28.25, r: 1.8, strength: 0.3 },
];

/** Portico column pairs (and the flower each pair carries), by track distance. */
export const PORTICO: readonly number[] = [452, 464, 476];
/** Swing of a petal about its hinge from closed bud to open flower (rad); sign per the glasshouse manifest. */
export let PETAL_OPEN = (-155 * Math.PI) / 180;
export const setPetalOpen = (rad: number): void => {
  PETAL_OPEN = rad;
};

// ---------------------------------------------------------------------------------------------
// Small pieces built in code.

/** A ribbon of water along a line: x(t), z from zf(x) (or z0…z1 straight), with a darker middle. */
function ribbon(xf: (t: number) => number, zf: ((x: number) => number) | undefined, yf: (x: number, z: number) => number, half: number, steps: number, mid: number, edge: number, z0 = 0, z1 = 0): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const c0 = new Color(mid);
  const c1 = new Color(edge);
  let run = 0;
  let px = 0;
  let pz = 0;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = xf(t);
    const z = zf ? zf(x) : z0 + (z1 - z0) * t;
    if (i > 0) run += Math.hypot(x - px, z - pz);
    // Across the ribbon: perpendicular to its run (rivers run mostly along x, rills along z).
    const ax = zf ? 0 : 1;
    const az = zf ? 1 : 0;
    for (const s of [-1, 0, 1]) {
      pos.push(x + ax * s * half, yf(x, z), z + az * s * half);
      const c = s === 0 ? c0 : c1;
      col.push(c.r, c.g, c.b);
      uv.push(s * half, run);
    }
    if (i > 0) {
      const a = (i - 1) * 3;
      const b = i * 3;
      if (zf) idx.push(a, a + 1, b, a + 1, b + 1, b, a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
      else idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
    }
    px = x;
    pz = z;
  }
  return finish(pos, col, uv, idx);
}

/** An elliptical pool surface. */
function disc(rx: number, rz: number, mid: number, edge: number): BufferGeometry {
  const pos: number[] = [0, 0, 0];
  const c0 = new Color(mid);
  const c1 = new Color(edge);
  const col: number[] = [c0.r, c0.g, c0.b];
  const uv: number[] = [0, 0];
  const idx: number[] = [];
  const n = 28;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + 0.12 * Math.sin(a * 3 + 1) + 0.07 * Math.sin(a * 5);
    pos.push(Math.cos(a) * rx * k, 0, Math.sin(a) * rz * k);
    col.push(c1.r, c1.g, c1.b);
    uv.push(Math.cos(a) * rx, Math.sin(a) * rz);
    idx.push(0, 1 + ((i + 1) % n), 1 + i);
  }
  return finish(pos, col, uv, idx);
}

function finish(pos: number[], col: number[], uv: number[], idx: number[]): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('glow', new BufferAttribute(new Float32Array(pos.length / 3), 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

/** A raised stone rill between two z, centred on x: kerbs, bed and a tile-coloured lining. */
function rillTrough(z0: number, z1: number, x: number): BufferGeometry {
  const g = new Geo();
  const len = Math.abs(z1 - z0);
  const zc = (z0 + z1) / 2;
  for (const s of [-1, 1]) g.add(new BoxGeometry(0.3, 0.5, len), STONE.trim, { at: [x + s * 0.66, 0.22, zc], paint: weather(0, 0.5, 5) });
  g.add(new BoxGeometry(1.1, 0.1, len), 0x2f7f86, { at: [x, 0.2, zc] });
  return g.build();
}

/** Large flagstones between two z and two x. */
function plaza(z0: number, z1: number, x0: number, x1: number, seed: number): BufferGeometry {
  const r = rand(seed);
  const g = new Geo();
  const zc = (z0 + z1) / 2;
  const len = Math.abs(z1 - z0);
  const zs = Math.min(z0, z1);
  g.add(new BoxGeometry(x1 - x0, 0.3, len), STONE.mortar, { at: [(x0 + x1) / 2, -0.2, zc] });
  const s = 1.25;
  for (let z = zs; z < zs + len - 0.1; z += s) {
    const off = (Math.floor((z - zs) / s) % 2) * 0.6;
    for (let x = x0 - off; x < x1 - 0.1; x += s * 1.4) {
      const xa = Math.max(x0, x);
      const xb = Math.min(x1, x + s * 1.4);
      if (xb - xa < 0.3) continue;
      const colr = STONE.pave[Math.floor(r() * STONE.pave.length)];
      const k = 0.9 + r() * 0.12;
      g.add(new BoxGeometry(xb - xa - 0.035, 0.14, s - 0.035), colr, {
        at: [(xa + xb) / 2, -0.07 + (r() - 0.5) * 0.01, z + s / 2],
        paint: (x2, y2, z2, nx, ny, nz, out) => {
          weather(-0.2, 0.3, seed)(x2, y2, z2, nx, ny, nz, out);
          out.multiplyScalar(k * (ny > 0.5 ? 1 : 0.7));
        },
      });
    }
  }
  return g.build();
}

