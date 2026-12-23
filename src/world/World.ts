import { AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, Color, DoubleSide, Euler, type Object3D, Group, InstancedMesh, Matrix4, Mesh, Quaternion, ShaderMaterial, Vector3, type Material } from 'three';
import { STONE, balustrade, column, fallenDrums, lamp, ruinWall, weather } from '../art/Masonry';
import { fbm, rand } from '../art/Noise';
import { boulder, rockFormation, type RockAsset } from '../art/Rocks';
import { blossomTree, cypress, hedge, oak, shrub, stonePine, type PlantAsset } from '../art/Trees';
import type { SunwaterKit } from '../graphics/SunwaterKit';
import { Shade, WorldUniforms } from '../render/CurvedWorld';
import { SUN_DIR } from '../render/Renderer';
import { Geo } from '../render/Geo';
import { Mats } from '../render/Materials';
import { AXIS_SLIP, AXIS_X, Frame, pathAt, trackToWorld } from './Path';
import { PLAN } from './Plan';
import { Flow, Lift, lightShafts, splash, spray, type Emitter, type Shaft, DeckWater } from './Atmos';
import { Nave } from './Nave';
import { Stage, type Prop, type PropOptions } from './Stage';
import { BUTTE, CHANNEL, HOUSE, SHELF, eastWall, groundAt, riverZ, terrainGeometry, zOf } from './Terrain';

// ---------------------------------------------------------------------------------------------
// Static placement helpers for the pieces still built in code (trees, rocks, old masonry).

interface Part {
  geo: BufferGeometry;
  mat: Material;
}
/** Something to place many times: parts to instance here, or (Phase 7) a kit piece with levels of its own. */
type Asset = Part[] | Prop;

const plantAsset = (p: PlantAsset): Asset => (p.bark ? [{ geo: p.bark, mat: Mats.bark }, { geo: p.leaves, mat: Mats.foliage }] : [{ geo: p.leaves, mat: Mats.foliage }]);

const _m = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _p = new Vector3();
const _s = new Vector3();

/** Collects placements per asset and builds one static InstancedMesh per part. */
class Placer {
  private readonly map = new Map<Part[], number[]>();

  add(a: Asset, x: number, y: number, z: number, s = 1, ry = 0, sy = s): void {
    if (!Array.isArray(a)) {
      a.add(x, y, z, ry, s, sy);
      return;
    }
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
    // Phase 4: the placement lists are spent once built (a repair gate's callback can keep a placer's scope alive).
    this.map.clear();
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
    // Phase 4: drop the builders once their meshes exist. The repair gates' callbacks are created in the same
    // scopes as these mergers and kept for the whole session, and with them ~40 MB of plain-number build arrays
    // stayed alive (heap snapshot); that made every major garbage collection mid-run a long pause.
    this.geos.clear();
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
/**
 * Corner tower: the first leg's bays east of the hero bay, then the turn north. Phase 4: the first leg crosses the
 * whole gorge to the top of its east wall, so the second leg runs from the far rim to the headland and the near
 * right of the crossing is open air (it stood 30–50 m off the route's right shoulder and closed that view).
 */
const LEG1: readonly number[] = [18, 14, 18, 14, 18, 14, 18];
const TOWER_GAP = 5.2;
const towerOff = 12 + LEG1.reduce((a, b) => a + b, 0) + TOWER_GAP;
export const TOWER = { x: CROSS.x + AX * towerOff, z: CROSS.z + AZ * towerOff };
const sumOf = (a: readonly number[]): number => a.reduce((x, y) => x + y, 0);
/** Ledges down the east wall north of the crossing: [piece, z, offset from the wall's foot, top height, turn, scale]. */
const EAST_LEDGES: readonly (readonly ['A' | 'B', number, number, number, number, number])[] = [
  ['B', -178, 2, -14, 0.25, 2.6],
  ['A', -222, 18, 4, -0.1, 2.5],
  ['B', -268, -4, -20, 0.15, 3.0],
  ['A', -300, 22, 2, 0.05, 2.3],
];
/**
 * The second leg runs north along the top of the east wall, its spillways pouring down the wall into the gorge (the
 * second band of falls, far off in the haze); the third turns west along the headland's south face and ends above
 * the shelf pool.
 */
const LEG2: readonly number[] = [18, 14, 18, 14, 18, 14];
const RIM_AIM = { x: eastWall(-292) + 8, z: -292 };
const leg2Aim = Math.hypot(RIM_AIM.x - TOWER.x, RIM_AIM.z - TOWER.z);
const BX = (RIM_AIM.x - TOWER.x) / leg2Aim;
const BZ = (RIM_AIM.z - TOWER.z) / leg2Aim;
const LEG2_YAW = Math.atan2(-BZ, BX);
export const TOWER2 = { x: TOWER.x + BX * (2 * TOWER_GAP + sumOf(LEG2)), z: TOWER.z + BZ * (2 * TOWER_GAP + sumOf(LEG2)) };
const LEG3: readonly number[] = [18, 14, 14];
const LEG3_END = { x: AXIS_X + 30, z: zOf(PLAN.lip) + 8 };
const leg3Aim = Math.hypot(LEG3_END.x - TOWER2.x, LEG3_END.z - TOWER2.z);
const CX3 = (LEG3_END.x - TOWER2.x) / leg3Aim;
const CZ3 = (LEG3_END.z - TOWER2.z) / leg3Aim;
const LEG3_YAW = Math.atan2(-CZ3, CX3);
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

// ---------------------------------------------------------------------------------------------
// The water's way from the lift wheel to the glasshouse, as one distance `s` (metres from the wheel's
// outlet): up the flume into the head of the channel, east along the first leg to the corner tower,
// north along the second leg to the tower on the headland, down to the spouts in the landing's face
// and along the terrace rills to the gate. Everything that only exists while the wheel turns — a
// fall, a leak, a spout, the rills themselves — has a place on this line and appears as the front
// of restored water reaches it.

/** The wheel has to turn before anything pours: the front starts this far short of the outlet. */
const FLOW_LEAD = -16;
/** How fast restored water runs down the channel (m/s): quicker than any runner, slow enough to follow by eye. */
const FLOW_SPEED = 42;
/**
 * Phase 4 refinement: out of the runner's sight (the far part of the first leg and the second leg, behind the east
 * wall) the front runs faster, so it comes round onto the headland while the third leg's spillway is still ahead of her.
 */
const FLOW_HIDDEN = 2.8;
/** How fast the walk's own channels fill (m/s): ahead of the runner, slowly enough to stay in front of the camera through the bend. */
const DECK_SPEED = 24;
/** Once it is past her it runs on ahead (Phase 5): it has to reach the fork at 206 m while she still has 2 s to choose. */
const DECK_RACE = 46;
/** Past this distance the bucket pours are neither drawn nor placed (the wheel is far behind; none show from 120 m). */
const POURS_UNTIL = 240;
/** The lift wheel at work (rad/s). */
const WHEEL_RATE = 0.34;
const S_HEAD = 7;
const S_TOWER = S_HEAD + 12 + towerOff;
const S_TOWER2 = S_TOWER + TOWER_GAP + sumOf(LEG2) + TOWER_GAP;
const S_END = S_TOWER2 + TOWER_GAP + sumOf(LEG3) + TOWER_GAP;
const S_SPOUT = S_END + 24;
const S_RILL = S_SPOUT + 4;
/** The terrace channels lie between these lateral distances; their planters stand this far out. */
const CH_MID = (CHANNEL.x0 + CHANNEL.x1) / 2;
const PLANTER_X = 7.85;
/** A planter's spout points toward the walk and the oncoming runner; this is how far its water lands from the urn's axis. */
const SPOUT_YAW_L = 1.815;
const SPOUT_REACH = 2.16;
const PLANTER_SCALE = 1.3;
const ZERO = new Matrix4().makeScale(0, 0, 0);

/** Something that is only there while water reaches it. */
interface Gate {
  at: number;
  on: boolean | null;
  set(on: boolean): void;
}

/** A stretch of channel water whose triangles run in order of the water's way: drawn as far as the water has come. */
interface Run {
  mesh: Mesh;
  s0: number;
  len: number;
  steps: number;
}

/** A cluster of flowers on the terrace: buds while the channels are dry, open once the water has passed. */
interface Bloom {
  open: Prop;
  shut: Prop;
  io: number;
  is: number;
  base: Matrix4;
  at: number;
  wait: number;
  k: number;
}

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
  /** The shelf pool under the jump (Phase 4): deeper and quieter than the channels, so it reads as water below. */
  private readonly deep: Material;
  /** Vertex tones of code-built water (deep middle, pale edge): the kit's water material brings its own base colour. */
  private readonly tone: [number, number];
  /** Track distance of the relic's pulse front; negative while dormant. */
  private pulse = -1;
  private pulseLit = 0;
  /** The lift wheel: stalled or turning, with an angle of its own so it can stop, twitch and start. */
  private lift: Spinner | null = null;
  private liftAngle = 0;
  private liftRate = WHEEL_RATE;
  private liftTarget = WHEEL_RATE;
  private twitchT = -1;
  private twitched = false;
  /** The twitch as drawn this frame (rad), on top of the wheel's own angle. */
  private twitchNow = 0;
  /** False while the wheel is stalled and its water is missing from the island. */
  private alive = true;
  /** Front of the restored water along its way (see FLOW_LEAD); huge once it has all arrived. */
  private flow = 1e9;
  private readonly gates: Gate[] = [];
  private readonly runs: Run[] = [];
  private readonly blooms: Bloom[] = [];
  private bloomsBusy = false;
  private rillLen = 1;
  private crest: Mesh | null = null;
  /** The water each bucket tips into the launder as it comes over the crown (Phase 4 refinement), two per bucket. */
  private pours: InstancedMesh | null = null;
  /** The same crest along each terrace rill: what a repair made on the terrace looks like from the walk. */
  private readonly rillCrests: Mesh[] = [];
  private readonly crestFlow = { value: 1e9 };
  private houseUp = false;
  /** Called when the glasshouse is stood up after boot (its shaders still have to be compiled). */
  onRaise: (() => void) | null = null;
  private tree: Prop | null = null;
  private treeAwake = true;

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
    const ground = new Mesh(terrainGeometry(), Mats.ground);
    ground.receiveShadow = true;
    ground.matrixAutoUpdate = false;
    ground.frustumCulled = false;
    this.root.add(ground);

    this.stage = kit ? new Stage(this.root, kit) : null;
    this.water = kit?.mats.Water ?? Mats.pool;
    this.still = kit?.mats.WaterStill ?? Mats.pool;
    this.deep = kit?.mats.WaterDeep ?? this.still;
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
    // All of it, or none: the older file landing first would put up pieces that Phase 7 replaces, for good.
    if (kit?.whole) this.raiseHouse();
    else void kit?.late.then(() => this.raiseHouse());
    if (SHAFTS.length) this.gGarden.add(lightShafts(SHAFTS));
    if (this.emitters.length) this.root.add(spray(this.emitters));
    WorldUniforms.uPulse.value.set(-1e6, AXIS_SLIP, 0, 0);
    this.setWater(true);
  }

  /**
   * Phase 7: a tree or bush of the kit, at the fineness its distance asks for; built in code only without that file.
   * `near` = stands where she passes it (and casts a shadow); otherwise it is landscape.
   */
  private grown(name: string, near: boolean, make: () => PlantAsset): Asset {
    const st = this.stage;
    if (!st?.kit.has(`${name}_LOD0`)) return plantAsset(make());
    return near ? st.prop(name, { near: 44, mid: 130, cast: true, shadowRange: 58 }, `${name}@near`) : st.prop(name, { near: 0, mid: 135 }, `${name}@far`);
  }

  // -------------------------------------------------------------------------------------------
  // 0 … 96 m: the garden under the monumental tree.

  private buildGarden(near: Placer, stone: Merger): void {
    const st = this.stage;
    const rr = rand(808);
    if (st) {
      // (Phase 7: `near` counts from the piece's own origin at the start, ~26 m short of the trunk.)
      const n7 = st.kit.has('Border7_A_LOD0');
      st.prop('Tree_Trunk', n7 ? { near: 70, mid: 170 } : { near: 150, mid: 420 }).add(0, 0, 0);
      st.prop('Tree_Canopy', n7 ? { near: 70, mid: 170 } : { near: 150, mid: 420 }).add(0, 0, 0);
      st.prop('Tree_SHADOW', { shadowOnly: true, rule: (D) => (D < 150 ? 0 : -1) }).add(0, 0, 0);
      st.prop('RootWall_A', { near: 90, cast: true }).add(-6.6, 0, -30);
      st.prop('RootWall_B', { near: 90, cast: true }).add(6.6, 0, -50, Math.PI);
      st.prop('ExitGate', { near: 130, mid: 320, cast: true }).add(0, 0, -(PLAN.gardenEnd - 4));
      // Rills behind railings along both sides of the walk.
      // The module's railing is on its local +X and its water runs toward local −Z: the right-hand
      // run is the same module turned round, with its water running back the other way to match.
      const rail = st.prop('RillRail', { near: 45, mid: 150, far: 460 });
      const railR = st.prop('RillRail', { near: 45, mid: 150, far: 460, swap: { Water: 'WaterBack' } }, 'RillRail:right');
      // Phase 7: what grows in the raised borders, never the same either side of the walk; and beyond them the garden's
      // terraces, where there used to be lawn.
      const grow = n7 ? ['A', 'B', 'C'].map((n) => st.prop(`Border7_${n}`, { near: 34, mid: 90, far: 300 })) : null;
      const turns = [1, 0, 2, 0, 1, 2, 0, 1, 0, 2, 1, 0, 2, 1];
      if (n7) {
        const wall = ['A', 'B'].map((n) => st.prop(`Terrace7_${n}`, { near: 50, mid: 130, far: 420 }));
        for (const [x, z, up, k] of [
          [-10.2, 4, 0, 0], [-12.6, 14, 0.5, 1],
          [10.6, 20, 0, 1], [10.6, 9.6, 0, 0], [13.6, 14, 0.85, 1], [10.6, -34, 0, 1], [13.8, -38, 0.85, 0],
          [-10.2, -46, 0, 1], [-10.2, -56.4, 0, 0], [-13.4, -51, 0.85, 1], [-10.2, -76, 0, 0], [-13.6, -72, 0.85, 1],
          [10.4, -66, 0, 0], [10.4, -76.4, 0, 1], [13.6, -70, 0.85, 0], [13.6, -81, 0.85, 1],
        ] as const)
          wall[k].add(x, up, z, x < 0 ? 0 : Math.PI);
        // The slope behind the start, seen past her on the Style screen: planted in rows along its steps, low and leafy, so
        // what stands behind her hat is quiet green and not a bare lawn. (Never in view once she runs.)
        const row = ['A', 'B'].map((n) => st.prop(`Shrub7_${n}`, { near: 30, mid: 60, far: 260 }, `Shrub7_${n}@slope`));
        for (let r = 0; r < 13; r++)
          for (let i = 0; i < 17; i++) {
            const j = Math.sin(r * 12.9 + i * 78.2) * 43758.5453;
            const f = j - Math.floor(j);
            const x = (i - 8) * (4.4 + r * 0.75) + (r % 2) * 2.3 + f * 1.3;
            const z = 27 + r * (8 + r * 0.32) + f * 2.4;
            if (Math.abs(x) < 8.5 || f < 0.12) continue;
            row[Math.abs(x) > 34 && (i + r) % 3 === 0 ? 1 : 0].add(x, groundAt(x, z) - 0.15, z, f * 6.28, 1.5 + r * 0.2 + f * 0.8);
          }
      }
      for (let z = 22; z > -84; z -= 8) {
        // Unbroken past the root walls: their toes stop at the trough's outer edge.
        rail.add(-4.75, 0, z);
        railR.add(4.75, 0, z - 8, Math.PI);
        const i = Math.round((22 - z) / 8);
        grow?.[turns[i % 14]].add(-4.75, 0, z);
        grow?.[turns[(i * 3 + 2) % 14]].add(4.75, 0, z - 8, Math.PI);
      }
      const fernA = st.prop('Fern_A', { near: 60, far: 160 });
      const fernB = st.prop('Fern_B', { near: 60, far: 160 });
      const bed = st.prop('FlowerBed_A', { near: 70, far: 200 });
      const shA = st.prop('Shrub_Jade_A', { near: 70, far: 260 });
      const shB = st.prop('Shrub_Jade_B', { near: 70, far: 260 });
      for (let i = 0; i < 46; i++) {
        const z = 26 - i * 2.6 - rr() * 1.5;
        const sx = i % 2 ? -1 : 1;
        const x = sx * (n7 ? 7.3 + rr() * 5.5 : 6.2 + rr() * 5.5);
        const k = rr();
        if (k < 0.34) fernA.add(x, groundAt(x, z), z, rr() * 6.28, 0.5 + rr() * 0.3);
        else if (k < 0.62) fernB.add(x, groundAt(x, z), z, rr() * 6.28, 0.5 + rr() * 0.3);
        else if (k < 0.8) shA.add(x + sx * 1.5, groundAt(x, z) - 0.05, z, rr() * 6.28, 0.7 + rr() * 0.3);
        else shB.add(x + sx * 3, groundAt(x, z) - 0.05, z, rr() * 6.28, 0.65 + rr() * 0.25);
      }
      for (const [x, z, ry] of [
        ...(st.kit.has('Awning_LOD0') ? [] : ([[-8.2, 8, 1.57]] as const)),
        [8.4, -14, 1.57],
        [-8.6, -62, 1.57],
        [8.2, -70, 1.57],
        [8.6, 14, 1.57],
      ] as const)
        bed.add(x, 0, z, ry);
      if (st.kit.has('Awning_LOD0')) this.plantNursery(st);
      const vineA = st.prop('HangingVine_A', { near: 70, far: 220 });
      // Anchored on the coped wall sections (garden manifest: vineAnchors); +Y of the piece points out of the wall.
      if (!n7) {
        vineA.add(-6.45, 4.2, -35.2, -Math.PI / 2);
        vineA.add(6.45, 3.06, -50.2, Math.PI / 2);
      }
    }
    const n7 = !!st?.kit.has('Border7_A_LOD0');

    // Old masonry the garden grew around: a ruined colonnade and wall ends, kept well off the walk.
    // (Phase 7: kept terraces stand here instead.)
    if (!n7) {
      stone.add(Mats.masonry, ruinWall(3, 8, 3.2), -17, 0, -44, 0.15);
      stone.add(Mats.masonry, ruinWall(4, 16, 5.2, 0.9, true), 12.5, 0, -72, Math.PI / 2 + 0.04);
      stone.add(Mats.masonry, ruinWall(7, 12, 5.8, 1, true), 14, 0, -4, Math.PI / 2 - 0.1);
    }
    // Phase 4: behind the start the nursery takes the place of this wall end, and on the right of the walk its
    // second awning takes the place of three of the columns (`plantNursery`).
    const nursery = !!st?.kit.has('Awning_LOD0');
    if (!nursery) stone.add(Mats.masonry, ruinWall(6, 10, 3.6), -9.5, 0, 16, Math.PI / 2);
    for (let i = 0; i < (n7 ? 0 : nursery ? 1 : 4); i++) stone.add(Mats.stone, column(10 + i, [5.6, 3.1, 4.4, 1.6][i]), 9.4, 0, -12 - i * 4.2);
    for (let i = 0; i < (n7 ? 0 : 3); i++) stone.add(Mats.stone, column(20 + i, [2.4, 6.2, 3.8][i]), -9.6, 0, -66 - i * 4.6);
    if (!n7) {
      stone.add(Mats.stone, fallenDrums(41), 11.5, 0, -28.5, 0.4);
      stone.add(Mats.stone, fallenDrums(42), -11, 0, -80, 2.1);
    }

    // Planting: cypress spears and pines for silhouette behind the tree, oaks further out.
    const oaks = [this.grown('Oak7_A', true, () => oak(11)), this.grown('Oak7_B', true, () => oak(12)), this.grown('Bloom7_A', true, () => blossomTree(13))];
    const pines = [this.grown('Pine7', true, () => stonePine(31)), this.grown('Pine7', true, () => stonePine(32))];
    const cyps = [this.grown('Cypress7', true, () => cypress(41, 2)), this.grown('Cypress7', true, () => cypress(42, 2))];
    const shrubs = [this.grown('Shrub7_A', true, () => shrub(51, 1)), this.grown('Shrub7_B', true, () => shrub(52, 1.2, 0.5)), this.grown('Shrub7_B', true, () => shrub(53, 0.9, 0.9)), this.grown('Shrub7_A', true, () => shrub(54, 1.4))];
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
    // (Phase 4 refinement: out of the line behind her hat on the Style screen, where its crown sat like a second hat.)
    near.add(pines[1], -35, groundAt(-35, 28), 28, 1.1, 2.2);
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
      if (!n7) near.add(hedgeA, x, -0.05, z, 1, Math.PI / 2);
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

  /**
   * Phase 4: the sheltered nursery of the opening (art/scripts/sunwater/nursery.py). Behind the start, where the
   * Style screen looks past the explorer, a woven awning over potting benches, stepped beds by the walk and young
   * trees lifted with their roots; on the right of the walk a second awning against the old wall. The tall pieces
   * keep off the line behind her hat and face, so that stays calm lawn and sky.
   */
  private plantNursery(st: Stage): void {
    // (Phase 4 refinement: full detail for the whole garden. Their copies sit 0–80 m apart, and splitting them across
    // two levels drew every one of their dozen materials twice; the extra triangles are a few thousand.)
    const awning = st.prop('Awning', { near: 140, mid: 220, far: 420, cast: true, shadowRange: 60 });
    const bench = st.prop('PottingBench', { near: 140, mid: 180, far: 260 });
    const beds = st.prop('StepBeds', { near: 140, mid: 200, far: 320 });
    const treeA = st.prop('RootedTree_A', { near: 140, mid: 220, far: 360 });
    const treeB = st.prop('RootedTree_B', { near: 140, mid: 220, far: 360 });
    /** A piece in an awning's own frame: (lx, ly) in its Blender axes (+X right of the open side, +Y to the back). */
    const under = (ax: number, az: number, ry: number, lx: number, ly: number): [number, number] => [ax + lx * Math.cos(ry) - ly * Math.sin(ry), az - lx * Math.sin(ry) - ly * Math.cos(ry)];
    // Behind the start: open side toward the Style camera.
    // (Phase 4 refinement: stood further out to her left, so its roof no longer meets the brim of her hat.)
    const A = { x: -18.6, z: 13.6, ry: 2.5, s: 1.1 };
    awning.add(A.x, groundAt(A.x, A.z) - 0.05, A.z, A.ry, A.s);
    for (const lx of [-1.5, 1.5]) {
      const [x, z] = under(A.x, A.z, A.ry, lx * A.s, 1.45 * A.s);
      bench.add(x, groundAt(x, z) - 0.03, z, A.ry);
    }
    for (const [lx, ly, k, s, r] of [
      [6.9, 0.5, 0, 1.0, 0.4],
      [7.8, -1.7, 0, 0.92, 2.1],
      [4.5, 1.4, 1, 1.05, 1.2],
      [5.6, -0.4, 0, 0.95, 3.3],
      [4.8, -2.4, 1, 0.9, 5.0],
    ] as const) {
      const [x, z] = under(A.x, A.z, A.ry, lx * A.s, ly * A.s);
      (k ? treeB : treeA).add(x, groundAt(x, z) - 0.04, z, r, s);
    }
    beds.add(-8.0, 0, 7.2, Math.PI / 2);
    // Low, beside her on a phone's Style screen: a bench of seedlings by the rail, a tree waiting at the edge,
    // both clear of her head and hat.
    bench.add(-8.1, groundAt(-8.1, 15.0) - 0.03, 15.0, Math.PI / 2 + 0.15);
    treeB.add(-10.8, groundAt(-10.8, 18.6) - 0.04, 18.6, 2.2, 0.9);
    // Across the walk behind the start, a few more lifted trees waiting to go out: off to her side on the Style
    // screen, never behind her head.
    for (const [x, z, k, s, r] of [
      [7.4, 17.5, 0, 0.95, 1.1],
      [8.9, 21.0, 1, 0.9, 3.0],
      [6.9, 24.5, 0, 1.0, 4.6],
    ] as const)
      (k ? treeB : treeA).add(x, groundAt(x, z) - 0.04, z, r, s);
    // Right of the walk, between the column and the old wall end: a second awning, beds and trees.
    const n7 = st.kit.has('Border7_A_LOD0');
    const B = { x: n7 ? 9.3 : 14.6, z: -20.5, ry: -Math.PI / 2 };
    awning.add(B.x, groundAt(B.x, B.z) - 0.05, B.z, B.ry);
    for (const lx of [-1.4, 1.4]) {
      if (n7) break;
      const [x, z] = under(B.x, B.z, B.ry, lx, 1.45);
      bench.add(x, groundAt(x, z) - 0.03, z, B.ry);
    }
    beds.add(11.3, groundAt(11.3, -8.5) - 0.03, -8.5, -Math.PI / 2);
    for (const [x, z, k, s, r] of [
      [10.6, -29.6, 0, 1.0, 0.3],
      [12.2, -31.4, 1, 0.95, 1.7],
      [13.6, -29.0, 0, 0.9, 4.1],
      [10.4, -4.4, 1, 0.85, 2.6],
    ] as const)
      (k ? treeB : treeA).add(x, groundAt(x, z) - 0.04, z, r, s);
    // Phase 4 refinement: two working groups by the rails, past the root walls, where the running camera looks.
    // A phone held upright sees only a narrow slice beside the walk; from the start these stand in it for the
    // first forty metres. Each pairs stepped beds and a bench of seedlings with lifted trees and an old bed.
    if (n7) {
      // Phase 7: the terraces carry this stretch; two pairs of potted standards mark the turn to the gate.
      treeA.add(-7.6, groundAt(-7.6, -66) - 0.04, -66, 0.7, 1.05);
      treeB.add(8.0, groundAt(8.0, -59.6) - 0.04, -59.6, 1.9, 1);
      treeB.add(-7.7, groundAt(-7.7, -82) - 0.04, -82, 3.6, 0.98);
      treeA.add(7.8, groundAt(7.8, -82) - 0.04, -82, 5.2, 1);
      return;
    }
    beds.add(-9.0, groundAt(-9.0, -55.8) - 0.03, -55.8, Math.PI / 2);
    treeA.add(-11.2, groundAt(-11.2, -59.6) - 0.04, -59.6, 0.7, 1.05);
    treeB.add(-10.6, groundAt(-10.6, -66.0) - 0.04, -66.0, 3.6, 0.95);
    bench.add(-8.1, groundAt(-8.1, -66.2) - 0.03, -66.2, Math.PI / 2 + 0.08);
    beds.add(8.9, groundAt(8.9, -59.6) - 0.03, -59.6, -Math.PI / 2);
    treeB.add(10.0, groundAt(10.0, -64.2) - 0.04, -64.2, 1.9, 0.95);
    treeA.add(9.9, groundAt(9.9, -74.4) - 0.04, -74.4, 5.2, 0.9);
    bench.add(8.0, groundAt(8.0, -66.2) - 0.03, -66.2, -Math.PI / 2 - 0.06);
  }

  // -------------------------------------------------------------------------------------------
  // The gorge: cliffs, the river, the rock towers out in the haze.

  private buildGorge(far: Placer, water: Merger): void {
    const st = this.stage;
    const rr = rand(4242);
    const rocks = st?.kit.has('Cliff7_A_LOD0') ? ['A', 'B', 'C'].map((n) => st.prop(`Cliff7_${n}`, { near: 90, mid: 210 })) : null;
    const cliffs: RockAsset[] = rocks ? [] : [
      rockFormation(101, 26, 80, 22, { strata: 6, inset: 0.1, taper: 0.3, block: 0.5 }),
      rockFormation(102, 32, 82, 26, { strata: 5, inset: 0.14, taper: 0.22, block: 0.45 }),
      rockFormation(103, 22, 78, 20, { strata: 7, inset: 0.08, taper: 0.35, block: 0.55 }),
      rockFormation(104, 36, 90, 30, { strata: 6, inset: 0.12, taper: 0.4, block: 0.5 }),
    ];
    const cliffA: Asset[] = cliffs.map((r) => [{ geo: r.geo, mat: Mats.rock }]);
    const oaksLo = [this.grown('Oak7_A', false, () => oak(21, 1)), this.grown('Oak7_B', false, () => oak(22, 1)), this.grown('Oak7_A', false, () => oak(23, 1))];
    const pinesLo = [this.grown('Pine7', false, () => stonePine(33, 1))];
    const cypsLo = [this.grown('Cypress7', false, () => cypress(43, 1))];
    const shrubs = [this.grown('Shrub7_A', false, () => shrub(51, 1)), this.grown('Shrub7_B', false, () => shrub(52, 1.2, 0.5))];
    const blooms = [this.grown('Bloom7_A', false, () => blossomTree(27, 1)), this.grown('Bloom7_B', false, () => blossomTree(28, 1))];
    const topOf = (r: RockAsset): number => {
      r.geo.computeBoundingBox();
      return r.geo.boundingBox!.max.y;
    };
    /** Stand a formation against a cliff so its top sits just under the ground there, and plant its ledges. */
    const cliff = (i: number, x: number, z: number, topY: number, s: number, ry: number, seed: number): void => {
      if (rocks) {
        // (Phase 7: these carry their planting themselves. Their turf tops stand 60–63 m over their feet.)
        rocks[i % 3].add(x, topY - [62.8, 60.8, 58.8][i % 3] * s, z, ry, s);
        return;
      }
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
        // Phase 4 refinement: no tree on a ledge right beside the head of the bridge, where its crown stood at deck
        // height a few metres off the rail and swept across the screen at 100 m as a bare pink blob; shrubs only.
        const close = Math.abs(wx) < 16 && wz < -(PLAN.gardenEnd - 6) && wz > -(PLAN.gardenEnd + 40) && wy > -10;
        if (q() < 0.28 && !close) {
          const pick = q();
          // Phase 4: a third of the ledge trees flower, so the gorge reads as the concept's garden of falls.
          const a = pick < 0.34 ? blooms[Math.floor(q() * 2)] : pick < 0.6 ? oaksLo[Math.floor(q() * 3)] : pick < 0.8 ? pinesLo[0] : cypsLo[0];
          far.add(a, wx, wy - 0.3, wz, 0.7 + q() * 0.5, q() * 6);
        }
        else far.add(shrubs[Math.floor(q() * 2)], wx, wy - 0.2, wz, 1.2 + q() * 1.6, q() * 6);
      }
    };
    // Faces of the garden plateau and the headland, either side of the viaduct.
    [-12, -30, -52, -78, -110, -150, 14, 34, 58, 84].forEach((x, i) => cliff(i % 4, x, -103 - (i % 3) * 3, -1.2, 1 + (i % 3) * 0.12, i * 1.7, 300 + i));
    // Phase 4 refinement: the two formations that stood across the landing's face (x 38 and 70) are gone; the face
    // is built masonry now (World.buildTerrace, kit LandingFace) and they hid its shelves.
    [20, 38, 70, 92, 4, -16].forEach((x, i) => {
      if (!(this.stage?.kit.has('LandingFace_LOD0') && Math.abs(x - AXIS_X) < 20)) cliff((i + 2) % 4, x, zOf(PLAN.landing) - 9 + (i % 3) * 2, -1.2, 1 + (i % 2) * 0.1, i * 2.3 + 0.5, 400 + i);
    });
    // West flank of the headland: stepping back toward the glasshouse.
    for (let i = 0; i < 9; i++) {
      const z = zOf(PLAN.landing) - 26 - i * 34;
      const x = AXIS_X - 44 - 0.3 * Math.min(250, zOf(PLAN.landing) - z) + 6 * Math.sin(z * 0.03 + 1.7) - 6;
      cliff(i % 4, x, z, -1.4, 1.1 + (i % 3) * 0.14, i * 1.9 + 1, 500 + i);
    }
    // The east wall. Phase 4: south of the crossing the old formations stay; north of it, where the runner looks
    // across the open gorge, the wall steps down in the terrace's authored ledges (kit `Ledge_A/B`), each a step
    // further into the haze, so the far side of the crossing reads as staggered cliffs rather than a row of pillars.
    const ledges = !!st?.kit.has('Ledge_A_LOD0');
    for (let i = 0; i < 9; i++) {
      const z = -112 - i * 27;
      if (ledges && z < -150) continue;
      const x = eastWall(z) + 7;
      cliff((i + 1) % 4, x, z, groundAt(x + 8, z) - 3, 1.05 + (i % 2) * 0.15, i * 1.3 + 2, 600 + i);
    }
    if (st && ledges) {
      const hazed = { Rock: 'RockHaze', Moss: 'MossHaze', FoliageJade: 'FoliageHaze', Crag: 'CragHaze', Crown: 'CrownHaze' };
      const la = st.prop('Ledge_A', { near: 4000, swap: hazed }, 'Ledge_A@east');
      const lb = st.prop('Ledge_B', { near: 4000, swap: hazed }, 'Ledge_B@east');
      for (const [p, z, dx, top, ry, sc] of EAST_LEDGES) {
        const k = p === 'A' ? 29.4 : 14.6;
        (p === 'A' ? la : lb).add(eastWall(z) + dx, top - k * sc, z, Math.PI + ry, sc);
      }
    }
    // Phase 4: the hills east of the gorge and the headland's east swell were bare grass. Groves now stand on
    // them, cypress and pine on the slopes, oaks and flowering trees in the hollows, thinning toward the skyline.
    {
      const q = rand(9191);
      const slope = (x: number, z: number): number => Math.hypot(groundAt(x + 3, z) - groundAt(x - 3, z), groundAt(x, z + 3) - groundAt(x, z - 3)) / 6;
      const grove = (cx: number, cz: number, n: number, spread: number): void => {
        for (let i = 0; i < n; i++) {
          const x = cx + (q() - 0.5) * spread * 2;
          const z = cz + (q() - 0.5) * spread * 2;
          if (Math.abs(x - HOUSE.x) < 75 && z < HOUSE.z + 30 && z > zOf(PLAN.courtEnd) - 40) continue;
          if (x - AXIS_X < 34 && z < zOf(PLAN.landing) + 10) continue;
          const y = groundAt(x, z);
          const sl = slope(x, z);
          if (sl > 0.75 || y < -20) continue;
          const pick = q();
          const a = sl > 0.35 ? (pick < 0.6 ? cypsLo[0] : pinesLo[0]) : pick < 0.25 ? blooms[Math.floor(q() * 2)] : pick < 0.5 ? oaksLo[Math.floor(q() * 3)] : pick < 0.75 ? pinesLo[0] : cypsLo[0];
          far.add(a, x, y - 0.3, z, 0.85 + q() * 0.5, q() * 6);
          if (q() < 0.5) far.add(shrubs[Math.floor(q() * 2)], x + (q() - 0.5) * 6, groundAt(x, z) - 0.2, z + (q() - 0.5) * 6, 1.4 + q() * 1.4, q() * 6);
        }
      };
      // The east plateau, from the crossing to the glasshouse's latitude.
      for (let i = 0; i < 16; i++) {
        const z = -150 - i * 30 - q() * 12;
        grove(eastWall(z) + 22 + q() * 90 + (i % 3) * 40, z, 4 + Math.floor(q() * 3), 12);
      }
      // The headland's east swell, beside the terrace and the glasshouse.
      for (let i = 0; i < 10; i++) {
        const z = zOf(PLAN.landing) - 14 - i * 26 - q() * 8;
        grove(AXIS_X + 48 + q() * 60, z, 3 + Math.floor(q() * 3), 10);
      }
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
    // Phase 7: garden shelves standing out of the gorge's west side, one stack close to the crossing, one a step back.
    if (st?.kit.has('Shelf7_A_LOD0')) {
      const big = st.prop('Shelf7_A', { near: 95, mid: 200 });
      const small = st.prop('Shelf7_B', { near: 95, mid: 200 });
      const stack = (x: number, z: number, k: number, top: number, s: number, ry: number, list: readonly (readonly [number, number, number, number])[]): void => {
        rocks?.[k].add(x, top - [62.8, 60.8, 58.8][k] * s, z, ry, s);
        list.forEach(([y, a, r, sc], i) => (i % 2 ? small : big).add(x + Math.sin(a) * r, y, z + Math.cos(a) * r, a, sc));
      };
      stack(AXIS_X - 33, zOf(296), 1, 9.5, 0.62, 0.6, [[4.6, 0.95, 7.6, 0.92], [-1.8, 0.5, 8.2, 1.1], [-7.4, 1.15, 8.4, 1.05], [-15, 0.6, 9, 1.4]]);
      stack(AXIS_X - 62, zOf(352), 0, 20, 0.9, 2.2, [[13, 0.7, 10.2, 1.25], [5.5, 1.1, 10.6, 1.5], [-4, 0.5, 11, 1.5]]);
    }
    // Far ridges, layered into the haze: only ahead and to the east; the west stays open sky.
    const hills = ['A', 'B'].map((n) => st?.kit.has(`Ridge7_${n}`) && st.kit.get(`Ridge7_${n}`)!.parts[0].geo);
    const ridges = hills[0] && hills[1] ? [{ geo: hills[0] }, { geo: hills[1] }] : [rockFormation(121, 160, 150, 90, { strata: 5, inset: 0.12, taper: 0.5, block: 0.6, detail: 3 }), rockFormation(122, 220, 120, 120, { strata: 4, inset: 0.15, taper: 0.6, block: 0.7, detail: 3 })];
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
    water.add(this.water, ribbon((t) => -330 + t * 430, riverZ, () => PLAN.valleyY - 1.2, 10.5, 150, this.tone[0], this.tone[1]), 0, 0, 0);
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
    // Each outlet along the channel is its own set, so it can run dry and come back on its own.
    const WET = ['Water', 'WaterFall'] as const;
    // Phase 4 refinement: an outlet's stone is one set shared by every outlet of its kind; only its water is a set
    // per gate (each set is a draw per material, and all of a set's copies share one bound).
    const wet = (base: string, o: PropOptions, at: number): { add: Prop['add'] } => {
      const dry = st.prop(base, { ...o, drop: WET }, `${base}#dry${o.far ?? ''}`);
      const p = st.prop(base, { ...o, keep: WET, cast: false }, `${base}@${Math.round(at)}`);
      this.gates.push({ at, on: null, set: (on) => p.mute(WET, !on) });
      return { add: (...a) => (dry.add(...a), p.add(...a)) };
    };
    const spill = (at: number): { add: Prop['add'] } => wet('AqSpillway', { near: 150, mid: 2000, far: 520 }, at);
    const fall45 = (at: number): { add: Prop['add'] } => wet('AqFall45', { far: 600 }, at);
    const fall20 = (at: number): { add: Prop['add'] } => wet('AqFall20', { far: 600 }, at);
    const fall90 = (at: number): { add: Prop['add'] } => wet('AqFall90', { far: 700 }, at);
    const leak = (k: number, at: number): { add: Prop['add'] } => wet(k ? 'AqLeak_B' : 'AqLeak_A', { near: 150, far: 420 }, at);
    let footN = 0;
    const standPier = (x: number, z: number, yaw: number): void => {
      pier.add(x, 0, z, yaw);
      const g = groundAt(x, z);
      // Out over the gorge the pier comes down onto living rock a third of the way up the wall.
      if (g < -30) {
        const top = Math.min(-26, g + 34 + (footN % 3) * 5);
        feet[footN % 3].add(x, top, z, footN * 2.1, 1 + (footN % 2) * 0.15);
        tops.push({ x, z, top });
      }
      footN++;
    };
    // Phase 7: every fall is cut to the height it falls, onto the rock a pier stands on or the valley's floor, and lands
    // in a pool of its own among boulders.
    const tops: { x: number; z: number; top: number }[] = [];
    const pools = st.kit.has('FallPool7_LOD0') ? st.prop('FallPool7', { near: 70, mid: 150, far: 420 }) : null;
    const landing = (len: number, at: number, x: number, z: number, yaw: number): void => {
      const lip = CHANNEL_Y - 2.6;
      let y = groundAt(x, z);
      for (const t of tops) if (Math.hypot(t.x - x, t.z - z) < 8.5) y = Math.max(y, t.top + 0.5);
      if (!pools) return void (len === 90 ? fall90 : len === 45 ? fall45 : fall20)(at).add(x, lip, z, yaw);
      const drop = lip - y - 0.3;
      const own = drop > 62 ? 90 : drop > 30 ? 45 : 20;
      (own === 90 ? fall90 : own === 45 ? fall45 : fall20)(at).add(x, lip, z, yaw, 1, drop / own);
      pools.add(x - Math.sin(yaw) * 1.6, y, z - Math.cos(yaw) * 1.6, yaw * 3 + x, drop > 40 ? 1.35 : 1.1);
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
      if (i === 0 && st.kit.has('Blooms_A_LOD0')) {
        // Phase 4: the gateway the runner passes under is planted, as in the concept: blossom spilling over the
        // parapet and the cornice above each pier, greenery under it, creeper hanging down the pilasters.
        const f = faceN(AQ_YAW, -1);
        const bloomA = st.prop('Blooms_A', { near: 120, far: 400 }, 'Blooms_A@arch');
        const bloomB = st.prop('Blooms_B', { near: 120, far: 400 }, 'Blooms_B@arch');
        const leafy = st.prop('BroadLeaf_A', { near: 120, far: 400 }, 'BroadLeaf_A@arch');
        const at = (o: number, out: number): { x: number; z: number } => ({ x: cx + AX * o + f.x * out, z: cz + AZ * o + f.z * out });
        for (const [o, k] of [[-10.6, 0], [-8.2, 1], [8.2, 0], [10.6, 1]] as const) {
          const p = at(o, HALF_DEPTH - 0.4);
          leafy.add(p.x, 11.8, p.z, o * 1.7, 1.5);
          (k ? bloomB : bloomA).add(p.x, 12.1, p.z, o * 2.3, 2.1);
          const q = at(o * 0.92, 0.6);
          (k ? bloomA : bloomB).add(q.x, 14.0, q.z, o * 3.1, 1.9);
        }
        for (const o of [-10.9, 10.9]) {
          const p = at(o, HALF_DEPTH);
          leak(o < 0 ? 1 : 0, S_HEAD + 12).add(p.x, LEAK_Y, p.z, f.yaw);
        }
      }
      if (i === 1) {
        // A leak on the approach face, where the runner looks straight at it: hung from the beam on a
        // pier line, so the stain and the dribble have masonry behind them.
        const f = faceN(AQ_YAW, -1);
        leak(0, S_HEAD + 42).add(cx + f.x * HALF_DEPTH + AX * 9, LEAK_Y, cz + f.z * HALF_DEPTH + AZ * 9, f.yaw);
        // Phase 4 refinement: the first bay east of the arch spills toward the runner, down into the gorge: the first
        // fall to start once the wheel turns, to the right of the arch while she is still approaching it.
        const at = S_HEAD + 12 + 12 + 9 - 3;
        spill(at).add(cx + f.x * HALF_DEPTH - AX * 3, CHANNEL_Y, cz + f.z * HALF_DEPTH - AZ * 3, f.yaw);
        landing(90, at + 1, cx + f.x * (HALF_DEPTH + 1.1) - AX * 3, cz + f.z * (HALF_DEPTH + 1.1) - AZ * 3, f.yaw);
      }
    });
    // The head of the channel: a closure block on the terminal pier, where the lift's flume comes in.
    if (!this.study) st.prop('AqEnd', { near: 150, mid: 2000 }).add(w0.x, 0, w0.z, AQ_YAW);
    st.prop('AqTower', { near: 190, mid: 2000, cast: true, shadowRange: 90 }).add(TOWER.x, 0, TOWER.z, AQ_YAW);
    if (groundAt(TOWER.x, TOWER.z) < -30) feet[1].add(TOWER.x, -30, TOWER.z, 1.1, 1.5);

    // Leg 2: north along the top of the east wall. Its spillways face the gorge: from the crossing they are the
    // second band of falls, far off in the haze down the wall.
    const l0 = { x: TOWER.x + BX * TOWER_GAP, z: TOWER.z + BZ * TOWER_GAP };
    standPier(l0.x, l0.z, LEG2_YAW);
    run(l0.x, l0.z, BX, BZ, LEG2_YAW, LEG2, (i, cx, cz, len) => {
      const gorge = faceN(LEG2_YAW, 1);
      const at = S_TOWER + Math.hypot(cx - TOWER.x, cz - TOWER.z);
      if (i === 1 || i === 3 || i === 5) {
        spill(at).add(cx + gorge.x * HALF_DEPTH, CHANNEL_Y, cz + gorge.z * HALF_DEPTH, gorge.yaw);
        landing(i === 3 ? 45 : 90, at + 1, cx + gorge.x * (HALF_DEPTH + 1.1), cz + gorge.z * (HALF_DEPTH + 1.1), gorge.yaw);
      }
      if (i === 2) leak(1, at + len / 2).add(cx + gorge.x * HALF_DEPTH + (BX * len) / 2, LEAK_Y, cz + gorge.z * HALF_DEPTH + (BZ * len) / 2, gorge.yaw);
    });
    st.prop('AqTower', {}).add(TOWER2.x, 0, TOWER2.z, LEG2_YAW);
    // Leg 3: west along the headland's south face. The last spillway empties over the route's right shoulder
    // into the shelf pool under the gap; the tower beyond hands the rest down to the terrace rills.
    const m0 = { x: TOWER2.x + CX3 * TOWER_GAP, z: TOWER2.z + CZ3 * TOWER_GAP };
    standPier(m0.x, m0.z, LEG3_YAW);
    const end = run(m0.x, m0.z, CX3, CZ3, LEG3_YAW, LEG3, (i, cx, cz, len) => {
      const south = faceN(LEG3_YAW, 1);
      const at = S_TOWER2 + Math.hypot(cx - TOWER2.x, cz - TOWER2.z);
      if (i === 0) leak(0, at + len / 2).add(cx + south.x * HALF_DEPTH + (CX3 * len) / 2, LEAK_Y, cz + south.z * HALF_DEPTH + (CZ3 * len) / 2, south.yaw);
      if (i === LEG3.length - 1) {
        // Phase 4 refinement: the last bay is a weir the whole width of the bay, three spillways and their falls,
        // straight ahead of the runner beyond the arch; when the water comes round it is the big change in view.
        for (const o of [-4.4, 0, 4.4]) {
          const px = cx + CX3 * o;
          const pz = cz + CZ3 * o;
          spill(at + o).add(px + south.x * HALF_DEPTH, CHANNEL_Y, pz + south.z * HALF_DEPTH, south.yaw);
          // Phase 7: all three come down to the shelf, each into a pool; none stops against the wall.
          landing(o === 0 ? 45 : 20, at + o + 1, px + south.x * (HALF_DEPTH + 1.1), pz + south.z * (HALF_DEPTH + 1.1), south.yaw);
        }
        const fx = cx + south.x * (HALF_DEPTH + 2.5);
        const fz = cz + south.z * (HALF_DEPTH + 2.5);
        const foot = Math.max(groundAt(fx, fz), SHELF.top);
        for (const e of splash(fx, foot + 0.3, fz, 6.5, 1.7)) this.emitters.push({ ...e, from: at - 3 });
        this.emitters.push({ x: fx, y: CHANNEL_Y - 1, z: fz, spread: 5.5, vx: south.x * 2.5, vy: 1.5, vz: south.z * 2.5, jitter: 2, life: 2.2, size: 0.3, count: 40, weight: 0.6, opacity: 0.45, from: at - 3 });
      }
    });
    st.prop('AqTower', {}).add(end.x + CX3 * TOWER_GAP, 0, end.z + CZ3 * TOWER_GAP, LEG3_YAW);

    // The lift wheel on its rock table, the pool it dips into and the flume back to the channel.
    const frame = st.prop('LiftWheelFrame', { near: 190, mid: 2000, cast: true, shadowRange: 110 });
    frame.add(WHEEL.x, WHEEL.y, WHEEL.z, AQ_YAW);
    const wheel = st.prop('LiftWheel', { near: 190, mid: 2000, cast: true, shadowRange: 110 });
    this.lift = { prop: wheel, i: wheel.add(WHEEL.x, WHEEL.y, WHEEL.z, AQ_YAW), x: WHEEL.x, y: WHEEL.y, z: WHEEL.z, yaw: AQ_YAW, speed: WHEEL_RATE };
    this.spinners.push(this.lift);
    // Phase 4: water stands in the glazed buckets only once the wheel is working again.
    this.gates.push({ at: FLOW_LEAD, on: null, set: (on) => wheel.mute(['Water'], !on) });
    // A stalled wheel lifts nothing: no veil off its frame, nothing in the flume. The pool below stays
    // full and goes on spilling over the edge of its table, unused.
    this.gates.push({ at: 0, on: null, set: (on) => frame.mute(WET, !on) });
    // Set so the frame's long overflow veil (it lands 18–19 m toward the bridge) falls inside the basin.
    st.prop('LiftPool', { near: 190, mid: 2000 }).add(WHEEL.x - AX * 3.5, WHEEL.y - WHEEL.r + 0.9, WHEEL.z - AZ * 3.5, AQ_YAW);
    const fl = faceN(AQ_YAW, 1);
    const flume = st.prop('LiftFlume', { near: 190, mid: 2000 });
    flume.add(WHEEL.x + AX * 14, CHANNEL_Y, WHEEL.z + AZ * 14, fl.yaw);
    this.gates.push({ at: 0, on: null, set: (on) => flume.mute(WET, !on) });
    // Phase 4 refinement: each bucket tips its water into the launders as it comes over the crown, in step with the
    // wheel (sheets placed every frame from the wheel's own angle), and throws spray as it tips (`sync`).
    const fallMat = st.kit.mats.WaterFall;
    if (fallMat) {
      this.pours = new InstancedMesh(pourSheet(), fallMat, WHEEL_N * 2);
      this.pours.frustumCulled = false;
      this.pours.count = 0;
      this.pours.name = 'lift:pours';
      this.root.add(this.pours);
    }
    for (const sd of [-1, 1]) {
      const c = Math.cos(AQ_YAW);
      const s = Math.sin(AQ_YAW);
      const lx = -1.2;
      const lz = sd * 1.9;
      this.emitters.push({ x: WHEEL.x + lx * c + lz * s, y: WHEEL.y + 14.9, z: WHEEL.z - lx * s + lz * c, spread: 2.2, vx: 0, vy: 3.2, vz: 0, jitter: 3.4, life: 1.1, size: 0.26, count: 46, weight: 0.85, opacity: 0.6, from: FLOW_LEAD, sync: WHEEL_N });
    }
    // Where the wheel's buckets break the surface, and where the flume drops its water into the channel.
    for (const e of splash(WHEEL.x, WHEEL.y - WHEEL.r + 1.4, WHEEL.z, 2.2, 0.9)) this.emitters.push({ ...e, from: FLOW_LEAD + 5 });
    // The first water to arrive hits the empty channel hard: a plume over the head of the aqueduct, for a few seconds.
    this.emitters.push(
      { x: w0.x, y: CHANNEL_Y + 0.6, z: w0.z, spread: 1.3, vx: AX * 5, vy: 11, vz: AZ * 5, jitter: 7, life: 1.5, size: 0.6, count: 70, weight: 0.75, opacity: 0.8, from: S_HEAD, until: S_HEAD + 170 },
      { x: w0.x, y: CHANNEL_Y + 1.6, z: w0.z, spread: 2.4, vx: AX * 3, vy: 4, vz: AZ * 3, jitter: 3, life: 3.2, size: 4.2, count: 16, weight: 0.03, opacity: 0.3, from: S_HEAD, until: S_HEAD + 210 },
    );
    // The pool's overflow goes over the edge of the table.
    st.prop('AqFall45', { far: 600 }).add(BUTTE.x - BUTTE.rx * 0.72, BUTTE.top - 0.4, BUTTE.z + 3, Math.PI / 2 + 0.3);

    // The front of the returning water, seen from the viaduct: a bright crest running along the top of
    // the channel from the flume to the tower on the headland.
    const end2 = { x: end.x + CX3 * TOWER_GAP, z: end.z + CZ3 * TOWER_GAP };
    this.crest = crestRibbon(
      [
        { x: WHEEL.x + AX * 14, z: WHEEL.z + AZ * 14, s: 0 },
        { x: w0.x, z: w0.z, s: S_HEAD },
        { x: TOWER.x, z: TOWER.z, s: S_TOWER },
        { x: TOWER2.x, z: TOWER2.z, s: S_TOWER2 },
        { x: end2.x, z: end2.z, s: S_END },
      ],
      CHANNEL_Y - 0.4,
      CHANNEL_Y + 2.6,
      this.crestFlow,
    );
    this.root.add(this.crest);

    // Phase 4 refinement: the aqueduct carried on into the view past the court. A planted run on the far side of
    // the canyon, east of the causeway (it never crosses the route), ends in a spillway that pours toward the runner
    // from 700 m on; it runs once the water has come this far.
    if (!this.study) {
      const zA = zOf(FAR_AQ.d);
      const x0 = AXIS_X + FAR_AQ.x0;
      // Its own sets, at mid detail and only once the court is near: in the crossing's sets their one shared bound
      // would stretch from 110 to 905 m, and none of them would ever be left out of a frame.
      const rule = (D: number): number => (D > FAR_AQ.from ? 1 : -1);
      const o = { rule };
      // Seen from 150–350 m, only stone, water, leaves, petals and the piers' warm caps and banners read: the brass,
      // patina, small tiles and moss of the near kit are a pixel or less there, and each is a draw of its own.
      const STONE = ['LimestoneCarved', 'Limestone', 'Ashlar', 'Trim'];
      const fPier = st.prop('AqPier', { ...o, keep: [...STONE, 'Copper', 'CoralFabric', 'Teal', 'Banner'] }, 'AqPier@far');
      // (One kind of bay, foot and bloom: every kind of piece is a draw per material, however many copies.)
      const fBay = st.prop('AqBay18', { ...o, keep: [...STONE, 'TileTurquoise', 'Tile7', 'Water'] }, 'AqBay18@far');
      const fFoot = st.prop('RockFoot_B', { ...o, keep: ['Rock', 'Crag'] }, 'RockFoot_B@far');
      const fStand = (x: number, z: number): void => {
        fPier.add(x, 0, z, 0);
        const g = groundAt(x, z);
        if (g < -30) fFoot.add(x, Math.min(-26, g + 34 + (footN % 3) * 5), z, footN * 2.1, 1 + (footN % 2) * 0.15);
        footN++;
      };
      fStand(x0, zA);
      st.prop('AqEnd', { ...o, keep: STONE }, 'AqEnd@far').add(x0, 0, zA, Math.PI);
      let s0 = 0;
      ([18, 18, 18, 18] as const).forEach((len, i) => {
        const cx = x0 + s0 + len / 2;
        const cz = zA;
        fBay.add(cx, 0, cz, 0);
        s0 += len;
        fStand(x0 + s0, zA);
        const f = faceN(0, -1);
        const bloomA = st.prop('Blooms_A', { ...o, keep: ['Petal', 'Flora', 'Crown'] }, 'Blooms_A@far');
        const bloomB = bloomA;
        const leafy = st.prop('BroadLeaf_A', o, 'BroadLeaf_A@far');
        const vine = st.prop('HangingVine_B', o, 'HangingVine_B@far');
        for (const o of [-len / 2 + 1.2, len / 2 - 1.2]) {
          const ax = cx + o;
          leafy.add(ax, 11.8, cz + f.z * (HALF_DEPTH - 0.4), o * 1.3 + i, 1.6);
          ((i + (o > 0 ? 1 : 0)) & 1 ? bloomB : bloomA).add(ax, 12.1, cz + f.z * (HALF_DEPTH - 0.4), o * 2.1 + i, 2.2);
          vine.add(ax, 12.4, cz + f.z * (HALF_DEPTH + 0.05), 0, 0.8 + 0.2 * ((i + 1) % 2));
        }
        if (i === 0) {
          const at = S_END + FAR_AQ.wait;
          const sp = st.prop('AqSpillway', { ...o, keep: ['LimestoneCarved', 'Ashlar', 'Trim', ...WET] }, 'AqSpillway@far');
          const fl = st.prop('AqFall90', o, 'AqFall90@far');
          this.gates.push({ at, on: null, set: (on) => (sp.mute(WET, !on), fl.mute(WET, !on)) });
          sp.add(cx - 2, CHANNEL_Y, cz + f.z * HALF_DEPTH, f.yaw);
          fl.add(cx - 2, CHANNEL_Y - 2.6, cz + f.z * (HALF_DEPTH + 1.1), f.yaw);
          for (const e of splash(cx - 2, groundAt(cx - 2, cz + f.z * (HALF_DEPTH + 6)) + 0.6, cz + f.z * (HALF_DEPTH + 6), 7, 1.6)) this.emitters.push({ ...e, from: at });
        }
      });
    }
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
    // Phase 4: deeper than the channels' glaze, so from the jump it reads as a pool below and not a slab.
    water.add(this.deep, disc(SHELF.rx * 0.8, SHELF.rz * 0.8, 0x8fbcb6, 0xc9e4de), SHELF.x - 2, SHELF.top + 0.45, SHELF.z + 1);
    if (st) {
      // The pool is fed by the channel's last spillway: its weir runs when that does.
      const fall = st.prop('AqFall45', { far: 600 }, 'AqFall45@shelf');
      fall.add(SHELF.x - 14, SHELF.top + 0.3, SHELF.z + SHELF.rz * 0.86, 0, 1.6, 1.5);
      fall.add(SHELF.x + 10, SHELF.top + 0.3, SHELF.z + SHELF.rz * 0.9, 0.2, 1.2, 1.5);
      this.gates.push({ at: S_END - 4, on: null, set: (on) => fall.mute(['WaterFall'], !on) });
    }

    // First layer, close enough to feel: the terrace rills overflow through spouts in the landing's face,
    // either side of the gap, and the wind carries their spray across the jump.
    // Phase 4 refinement: the landing stands on built masonry (kit `LandingFace`: a cornice on corbels, piers,
    // the arch under the walk, shelves standing out at different depths), and the rills leave through carved
    // spouts as whole sheets that fall past the shelves into foaming basins (`LandingCascade_L/R`, muted while
    // the aqueduct is dry). Without that kit the old cut-down sheets stand in.
    const face = !!st?.kit.has('LandingFace_LOD0');
    if (st && face) {
      st.prop('LandingFace', { near: 130, mid: 3000 }).add(X, 0, zL, 0);
      for (const n of ['L', 'R']) {
        const c = st.prop(`LandingCascade_${n}`, { near: 3000 });
        c.add(X, 0, zL, 0);
        this.gates.push({ at: S_SPOUT, on: null, set: (on) => c.mute(['WaterFall', 'Water'], !on) });
      }
      // Vines over the cornice (their +Y out of the wall, toward the runner), green on the rock shelves.
      const vine = st.prop('HangingVine_A', { near: 70, far: 260 }, 'HangingVine_A@landing');
      for (const [x, s] of [[-25.6, 0.7], [-18.2, 0.55], [-10.4, 0.62], [2.6, 0.42], [11.6, 0.6], [19.6, 0.5], [25.9, 0.66]] as const) vine.add(X + x, -0.32, zL + 0.78, Math.PI, s);
      const green = [st.prop('Fern_A', { near: 60, far: 170 }), st.prop('BroadLeaf_A', { near: 34, mid: 90, far: 190 }), st.prop('Fern_B', { near: 60, far: 170 }), st.prop('Shrub_Jade_A', { near: 70, far: 260 })];
      const rl = rand(1717);
      for (const [x0, x1, top, reach] of LANDING_SHELVES)
        for (let x = x0 + 0.8; x < x1 - 0.6; x += 1.3 + rl() * 1.2) green[Math.floor(rl() * green.length)].add(X + x, top + 0.05, zL - 0.7 + reach * (0.25 + rl() * 0.35), rl() * 6.28, 0.55 + rl() * 0.35);
    }
    for (const sx of [-1, 1]) {
      const fx = X + sx * CH_MID;
      if (st && !face) {
        // A 20 m sheet cut to the 6 m between the spout and the pool.
        const spout = st.prop('AqFall20', { far: 420 });
        spout.add(fx, -0.9, zL + 1.0, Math.PI, 1.5, 0.3);
        if (sx < 0) this.gates.push({ at: S_SPOUT, on: null, set: (on) => spout.mute(['WaterFall'], !on) });
      }
      // Where the sheet lands in its basin, and the notch where the basin spills onto the shelf (landing.py).
      const foot = SHELF.top + 0.45;
      const nx = fx + sx * 0.62;
      const emit = face
        ? [
            { x: fx, y: -0.55, z: zL + 1.9, spread: 0.45, vx: -sx * 0.6, vy: 1.6, vz: 1.8, jitter: 1.4, life: 1.1, size: 0.15, count: 16, weight: 0.8, opacity: 0.45 },
            ...splash(fx, foot + 0.15, zL + 2.5, 1.4, 1.05),
            { x: fx - sx * 1.2, y: -2.6, z: zL + 3.6, spread: 2.2, vx: -sx * 1.2, vy: 2.2, vz: 0.8, jitter: 1.4, life: 4.4, size: 3.0, count: 8, weight: 0.02, opacity: 0.13 },
            ...splash(nx, -6.25, zL + 4.3, 0.5, 0.45),
          ]
        : [
            { x: fx, y: -1.2, z: zL + 1.6, spread: 0.7, vx: -sx * 1.6, vy: 3.2, vz: 3.6, jitter: 2.6, life: 1.7, size: 0.2, count: 26, weight: 0.7, opacity: 0.5 },
            { x: fx - sx * 1.5, y: -2.4, z: zL + 4, spread: 2.2, vx: -sx * 1.4, vy: 2.6, vz: 0.6, jitter: 1.6, life: 4.2, size: 3.0, count: 9, weight: 0.02, opacity: 0.15 },
            ...splash(fx, SHELF.top + 0.8, zL + 2.5, 2.0, 1.1),
          ];
      for (const e of emit) this.emitters.push({ ...e, from: S_SPOUT });
    }

    // Broken masonry hanging off both lips of the gap.
    for (let i = 0; i < 9; i++) {
      const r = rand(900 + i);
      const p = trackToWorld((r() - 0.5) * 7, PLAN.lip - 0.4 + r() * 1.5, w3);
      stone.add(Mats.masonry, new BoxGeometry(1 + r() * 1.4, 0.5 + r() * 0.6, 0.8 + r() * 1.2), p.x, -1.4 - r() * 3, p.z, r() * 2, 1, r() * 0.8, r() * 0.6);
    }

    // The landing: sunlit flagstones as wide as the headland, a balustrade along its broken edge. Between the
    // landing and the portico the paving stands back behind the channels and their planting.
    const dA = CHANNEL.from;
    const dB = CHANNEL.to;
    for (const sx of [-1, 1]) {
      const strip = (d0: number, d1: number, x0: number, x1: number, seed: number): void => {
        stone.add(Mats.paving, plaza(zOf(d0), zOf(d1), X + (sx > 0 ? x0 : -x1), X + (sx > 0 ? x1 : -x0), seed), 0, 0, 0);
      };
      strip(PLAN.landing - 0.5, dA - 0.3, 4.8, 27, 81 + sx);
      strip(dA - 0.3, dB + 0.3, CHANNEL.bed + 0.34, 27, 84 + sx);
      strip(dB + 0.3, PLAN.gate - 6, 4.8, 27, 87 + sx);
    }
    const t7 = !!st?.kit.has('TerraceBed7_A_LOD0');
    if (st && t7) {
      // Phase 7: panelled posts and turned balusters, as on the crossing.
      const edge = st.prop('Balustrade7', { near: 34, mid: 110, far: 420 });
      for (const sx of [-1, 1]) {
        for (let x = 7; x < 27; x += 4) edge.add(X + sx * x, 0, zL - 0.35, sx > 0 ? Math.PI / 2 : -Math.PI / 2);
        for (let k = 0; k < (sx > 0 ? 29 : 24); k++) edge.add(X + sx * 27.3, 0, zL - 2.6 - k * 4, 0);
      }
    } else {
      stone.add(Mats.stone, balustrade(22, 7), X + 16, 0, zL - 0.2, Math.PI / 2);
      stone.add(Mats.stone, balustrade(22, 8), X - 16, 0, zL - 0.2, Math.PI / 2);
      stone.add(Mats.stone, balustrade(120, 9), X + 27.3, 0, (zL + zG) / 2 + 8);
      stone.add(Mats.stone, balustrade(96, 10), X - 27.3, 0, (zL + zG) / 2 + 20);
    }

    // The aqueduct's water runs down a glazed channel on each side of the walk, from the landing to the
    // portico, and on in narrow rills through the gate's water arches. The stone is always there; the water
    // is the aqueduct's, and comes down the channels from the landing when the wheel is lifting it.
    const sAt = (d: number): number => S_RILL + (d - dA);
    const zR = zOf(dB + 0.6);
    for (const sx of [-1, 1]) stone.add(Mats.stone, rillTrough(zR, zG + 4, X + sx * RILL_X), 0, 0, 0);
    this.rillLen = PLAN.gate - 4 - dA;
    const glaze = st?.kit.mats.WaterGlaze ?? this.water;
    const addRun = (mesh: Mesh, s0: number, len: number, steps: number, name: string): void => {
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 1;
      mesh.name = name;
      this.root.add(mesh);
      this.runs.push({ mesh, s0, len, steps });
    };
    const chSteps = Math.round((dB - dA) / 4);
    addRun(new Mesh(rillWater(zOf(dA), zOf(dB), [X - CH_MID, X + CH_MID], CHANNEL.y, (CHANNEL.x1 - CHANNEL.x0) / 2, chSteps, 0xffffff, 0xdff7f2), glaze), sAt(dA), dB - dA, chSteps, 'terrace channels');
    addRun(new Mesh(rillWater(zR, zG + 4, [X - RILL_X, X + RILL_X], 0.34, 0.5, 9, this.tone[0], this.tone[1]), this.water), sAt(dB), PLAN.gate - 4 - dB, 9, 'gate rills');
    // The front of the water down each channel: a bright crest that races from the landing to the gate.
    for (const sx of [-1, 1]) {
      const c = crestRibbon(
        [
          { x: X + sx * CH_MID, z: zOf(dA), s: sAt(dA), w: 2.1, y: CHANNEL.y + 0.05 },
          { x: X + sx * CH_MID, z: zOf(dB), s: sAt(dB), w: 2.1, y: CHANNEL.y + 0.05 },
          { x: X + sx * RILL_X, z: zR, s: sAt(dB) + 1, w: 0.45, y: 0.39 },
          { x: X + sx * RILL_X, z: zG + 4, s: sAt(PLAN.gate - 4), w: 0.45, y: 0.39 },
        ],
        CHANNEL.y,
        0.75,
        this.crestFlow,
        // A band of foam a few metres long on the water, not a wall of light: the walk stays readable beside it.
        [0.8, 0.3, 5],
      );
      this.rillCrests.push(c);
      this.root.add(c);
    }

    if (st && st.kit.has('Channel_LOD0')) {
      const channel = st.prop('Channel', { near: 44, mid: 120 });
      const end = st.prop('ChannelEnd', { near: 60 });
      for (let d = dA; d < dB - 1; d += 8) {
        channel.add(X, 0, zOf(d), 0);
        channel.add(X, 0, zOf(d + 8), Math.PI);
      }
      for (const d of [dA, dB]) {
        end.add(X, 0, zOf(d), 0);
        end.add(X, 0, zOf(d), Math.PI);
      }
      // The terrace valve stands on a pier of its own, out over the right-hand channel.
      st.prop('ValvePier', { far: 200 }).add(X, 0, zOf(390), 0);

      // Planters stand in the channels, a spout on each: the water it pours and the flowers on top belong to
      // the aqueduct, and come back with it.
      const planter = st.prop('Planter', { near: 40, mid: 105, cast: true, shadowRange: 46 });
      const pour = st.prop('PlanterWater', { near: 60, mid: 130 });
      const open = [st.prop('Blooms_A', { near: 36, far: 240 }), st.prop('Blooms_B', { near: 36, far: 200 })];
      const shut = [st.prop('Buds_A', { far: 150 }), st.prop('Buds_B', { far: 130 })];
      const bloom = (v: number, x: number, y: number, z: number, yaw: number, scale: number, d: number, wait: number): void => {
        const base = new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(0, yaw, 0)), new Vector3(scale, scale, scale));
        // Placed where they stand (a piece's bounds are taken from its copies when it is built).
        const io = open[v].add(x, y, z, yaw, scale);
        const is = shut[v].add(x, y, z, yaw, scale);
        this.blooms.push({ open: open[v], shut: shut[v], io, is, base, at: sAt(d), wait, k: 0 });
      };
      this.bloom = bloom;
      // Phase 4 refinement: the planters stand in groups (pairs 7–8 m apart, then a longer reach of open channel),
      // each side to its own rhythm, instead of one every 12 m down both sides.
      // Phase 7: threes and pairs about a tree, then twenty-odd metres of quiet water.
      for (const sx of [-1, 1])
        for (const d of t7 ? rhythm(dA + (sx < 0 ? 9 : 18), dB - 4, sx < 0 ? [4.4, 4.4, 22, 4.6, 24] : [4.6, 23, 4.4, 4.4, 21]) : rhythm(dA + (sx < 0 ? 15 : 19), dB - 4, sx < 0 ? [7, 17, 8, 15] : [8, 15, 7, 19])) {
          const px = X + sx * PLANTER_X;
          const pz = zOf(d);
          const yaw = sx > 0 ? 0 : SPOUT_YAW_L;
          // Larger than modelled, and lifted so the modelled water line still meets the channel's.
          const py = -CHANNEL.y * (PLANTER_SCALE - 1);
          planter.add(px, py, pz, yaw, PLANTER_SCALE);
          const base = new Matrix4().compose(new Vector3(px, py, pz), new Quaternion().setFromEuler(new Euler(0, yaw, 0)), new Vector3(PLANTER_SCALE, PLANTER_SCALE, PLANTER_SCALE));
          const i = pour.add(px, py, pz, yaw, PLANTER_SCALE);
          this.gates.push({ at: sAt(d) + 1, on: null, set: (on) => pour.setMatrix(i, on ? base : ZERO) });
          bloom(0, px, py + 1.46 * PLANTER_SCALE, pz, rr() * 6.28, 1.6 * PLANTER_SCALE, d, 0.25 + rr() * 0.3);
          // Where the spout's water lands.
          const fx = px - sx * 0.788 * SPOUT_REACH * PLANTER_SCALE;
          const fz = pz + 0.616 * SPOUT_REACH * PLANTER_SCALE;
          this.emitters.push({ x: fx, y: CHANNEL.y + 0.05, z: fz, spread: 0.22, vx: 0, vy: 1.7, vz: 0, jitter: 1.3, life: 0.65, size: 0.085, count: 7, weight: 0.85, opacity: 0.6, from: sAt(d) + 1 });
        }
    }

    if (st) {
      const ferns = [st.prop('Fern_A', { near: 60, far: 170 }), st.prop('Fern_B', { near: 60, far: 170 })];
      const bed = st.prop('FlowerBed_A', { near: 70, far: 210 });
      const shrubsK = [st.prop('Shrub_Jade_A', { near: 70, far: 260 }), st.prop('Shrub_Jade_B', { near: 70, far: 260 })];
      // The beds beyond each channel: a low front of flowers along the wall, ferns behind, shrubs at the back.
      // (Phase 7: two planted steps, in lengths that go with the fountains; only what opens with the water is separate.)
      if (t7) {
        const beds = ['A', 'B', 'C'].map((n) => st.prop(`TerraceBed7_${n}`, { near: 34, mid: 95, far: 320 }));
        for (const sx of [-1, 1])
          for (let d = dA, i = 0; d < dB - 1; d += 8, i++) {
            const v = (sx < 0 ? [0, 2, 1, 1, 0, 2, 1] : [1, 1, 0, 2, 1, 1, 2, 0])[i % (sx < 0 ? 7 : 8)];
            if (sx > 0) beds[v].add(X, 0, zOf(d), 0);
            else beds[v].add(X, 0, zOf(d + 8), Math.PI);
            for (let k = 0; k < (v === 1 ? 1 : 2) && this.bloom; k++) this.bloom(1, X + sx * (10.7 + rr() * 0.3), 0.62 + rr() * 0.12, zOf(d + 2 + k * 3.6 + rr() * 1.2), rr() * 6.28, 1.05 + rr() * 0.4, d + 3, 0.2 + rr() * 0.7);
          }
        // Clipped oranges on the open paving, in twos; low planted walls where the lawn used to begin.
        const citrus = st.prop('Citrus7', { near: 40, mid: 110, far: 330, cast: true, shadowRange: 50 });
        for (const [x, d] of [[-17.2, 351], [-21.6, 354], [17.4, 372], [21.8, 375], [-17.2, 383], [-21.4, 380], [17.2, 409], [21.6, 412], [-17.6, 415], [-21.8, 418], [-14.8, 447], [14.8, 447], [-14.8, 470], [14.8, 470]] as const) citrus.add(X + x, 0, zOf(d), 0);
        const wall = ['A', 'B'].map((n) => st.prop(`Terrace7_${n}`, { near: 50, mid: 130, far: 420 }));
        for (const [x, d, y, k] of [[-19, 446, 0, 0], [-19, 456.4, 0, 1], [-19, 466.8, 0, 0], [-22.4, 451, 0.9, 1], [-22.4, 462, 0.9, 0], [19, 446, 0, 1], [19, 456.4, 0, 0], [19, 466.8, 0, 1], [22.4, 451, 0.9, 0], [22.4, 462, 0.9, 1]] as const) wall[k].add(X + x, y, zOf(d), x < 0 ? 0 : Math.PI);
      }
      for (const sx of t7 ? [] : [-1, 1])
        for (let d = dA + 2; d < dB - 1; d += 4) {
          const x0 = X + sx * (CHANNEL.wall + 0.75);
          bed.add(x0 + sx * rr() * 0.2, 0.2, zOf(d + rr()), 1.57 + (rr() - 0.5) * 0.3, 0.95 + rr() * 0.25);
          ferns[(d >> 2) & 1].add(X + sx * (CHANNEL.wall + 1.7 + rr() * 0.5), 0.2, zOf(d + 1.6 + rr() * 1.4), rr() * 6.28, 0.62 + rr() * 0.3);
          if (rr() < 0.75) shrubsK[(d >> 3) & 1].add(X + sx * (CHANNEL.wall + 2.55 + rr() * 0.3), 0.2, zOf(d + rr() * 3), rr() * 6.28, 0.75 + rr() * 0.35);
          if (this.bloom && rr() < 0.8) this.bloom(1, X + sx * (CHANNEL.wall + 1.0 + rr() * 1.2), 0.62 + rr() * 0.25, zOf(d + 2 + rr() * 1.6), rr() * 6.28, 1.05 + rr() * 0.4, d + 3, 0.2 + rr() * 0.7);
        }
    }

    if (st && st.kit.has('CanopyTree_LOD0')) {
      // Big-leaf plants fill the beds between the flowers; the tall flowering ones mark the ends and the valve.
      const broad = [st.prop('BroadLeaf_A', { near: 34, mid: 90, far: 190 }), st.prop('BroadLeaf_B', { near: 34, mid: 90, far: 190 })];
      const heli = st.prop('Heliconia', { near: 36, mid: 95, far: 200 });
      for (const sx of t7 ? [] : [-1, 1])
        for (let d = dA + 3, i = 0; d < dB - 1; d += 5, i++) {
          const x = X + sx * (CHANNEL.wall + 0.9 + rr() * 1.6);
          if (i % 4 === (sx > 0 ? 1 : 3)) heli.add(X + sx * (CHANNEL.wall + 1.9 + rr() * 0.8), 0.2, zOf(d + rr() * 2), rr() * 6.28, 0.95 + rr() * 0.3);
          else broad[i & 1].add(x, 0.2, zOf(d + rr() * 2.5), rr() * 6.28, 0.85 + rr() * 0.5);
        }
      // The canopy trees of the right-hand edge: each leans in over the planting, its flowers hanging toward the walk.
      const tree = st.prop('CanopyTree', { near: 55, mid: 130 });
      [362, 398, 434].forEach((d, i) => tree.add(X + 15.6 + (i === 1 ? 0 : 1.2), 0, zOf(d), (i - 1) * 0.5, 1 + (i === 1 ? 0.06 : -0.04)));
      // Their leaves break the sun on the walk. The sun stands ahead and to the left, so the boughs that
      // shade the walk are high over its left side: this is their shadow alone, as a light cookie would give it.
      const shade = st.prop('LeafShade_SHADOW', { shadowOnly: true, far: 64 });
      const H = 11;
      const k = H / SUN_DIR.y;
      for (const d of [357, 390, 423]) shade.add(X + 1.2 + SUN_DIR.x * k, H, zOf(d) + SUN_DIR.z * k, 0);

      // The left-hand view: rock ledges standing out of the valley beyond the headland, each a step further into the haze.
      const hazed = { Rock: 'RockHaze', Moss: 'MossHaze', FoliageJade: 'FoliageHaze', Crag: 'CragHaze', Crown: 'CrownHaze' };
      const ledgeA = st.prop('Ledge_A', { near: 4000, swap: hazed });
      const ledgeB = st.prop('Ledge_B', { near: 4000, swap: hazed });
      ledgeB.add(X - 118, -16, zOf(505), 0, 2.6);
      ledgeA.add(X - 152, -30, zOf(565), 0, 3.4);
      ledgeA.add(X - 232, -45, zOf(690), 0.2, 5);
      const falls = st.prop('AqFall45', { far: 900 }, 'AqFall45@ledges');
      const fall = (x: number, top: number, d: number, drop: number, wide: number): void => {
        falls.add(X + x, top, zOf(d), Math.PI / 2, wide, drop / 45);
      };
      fall(-108.5, 15, 510, 15.6, 1.5);
      fall(-150, 61.5, 585, 27, 2.2);
      fall(-135.5, 34.3, 562, 30, 2.6);
      fall(-136.5, 34.3, 545, 30, 1.6);
      fall(-229, 89.5, 722, 40, 3.2);
      fall(-205.5, 49.5, 686, 45, 3.6);
    }

    // Formal planting: cypresses stand in the beds behind the planters, hedges and more cypress further out.
    // The ridge in front of the glasshouse stays clear.
    const cyps = [this.grown('Cypress7', true, () => cypress(41, 2)), this.grown('Cypress7', true, () => cypress(42, 2))];
    const hedgeB: Asset = [{ geo: hedge(6, 1.3, 1.2, 62), mat: Mats.foliage }];
    // Phase 4 refinement: cypresses in twos and threes with gaps, not a row at 12 m.
    for (const sx of [-1, 1])
      rhythm(dA + (sx < 0 ? 26 : 10), dB - 2, t7 ? (sx < 0 ? [4.5, 34, 4.5, 4.5, 40] : [5, 46, 4.5, 40]) : sx < 0 ? [4.5, 4.5, 19, 5, 17] : [5, 16, 4.5, 4.5, 20]).forEach((d, i) => near.add(cyps[i & 1], X + sx * (CHANNEL.wall + (t7 ? 3.2 : 2.2)), t7 ? 0.7 : 0.2, zOf(d), 0.6 + (i % 3) * 0.07, i));
    for (let i = 0; i < 5; i++) for (const sx of [-1, 1]) near.add(cyps[i & 1], X + sx * 25.6, 0, zOf(PLAN.landing + 14 + i * 22), 0.8, i);
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 2; j++) {
        near.add(hedgeB, X - 16.8 - j * 4.8, 0, zOf(398 + i * 9), 1, 0);
        near.add(hedgeB, X + 16.8 + j * 4.8, 0, zOf(402 + i * 9), 1, 0);
      }
  }

  /** The glasshouse's long gallery (Phase 7). */
  private nave: Nave | null = null;

  /** Stand a flower cluster on the terrace (set while the terrace is being built). */
  private bloom: ((v: number, x: number, y: number, z: number, yaw: number, scale: number, d: number, wait: number) => void) | null = null;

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
    // On the terrace each of the pipe's saddles (every 2 m) is closed in a cast cradle: the pipe reads as the walk's rail.
    const post = st.kit.has('RailPost_LOD0') ? st.prop('RailPost', { near: 46, far: 190 }) : null;
    for (let d = PLAN.relic + 4; d < PORTICO[0] - 4; d += 8)
      for (const sx of [-1, 1]) {
        pipe.add(X + sx * 4.35, 0, zOf(d));
        if (post) for (let k = 1; k < 8; k += 2) post.add(X + sx * 4.35, 0, zOf(d + k));
      }
    const col = st.prop('PorticoColumn', { near: 150, mid: 420, cast: true, shadowRange: 100 });
    const ring = st.prop('PetalRing', { near: 150, mid: 420 });
    PORTICO.forEach((d, k) => {
      const g7 = st.kit.has('GateArch7_LOD0');
      for (const sx of [-1, 1]) col.add(X + sx * 7.5, 0, zOf(d), g7 ? 0 : k * 2.1 + (sx > 0 ? 1.3 : 0));
      // Phase 7: an enamelled arch from pier to pier, in front and behind; the middle pair carries the ring alone.
      if (g7 && k !== 1) st.prop('GateArch7', { near: 120, mid: 300, cast: true, shadowRange: 90 }).add(X, 0, zOf(d), 0);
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
    // Phase 4 refinement: the conservatory stands in clearer air than the gorge (half the fog density over its
    // footprint), so from the crossing its dome and gilt ribs read against the hills; far air elsewhere cools.
    WorldUniforms.uClear.value.set(X, Z - 150, 78, 172);
    WorldUniforms.uClearK.value = 0.5;
    WorldUniforms.uFarTint.value.set(0.9, 0.97, 1.07);
    // Phase 7: leaves overhead break the sunlight in the long gallery, under the orchard's fig and in the root court.
    Shade.box.value[0].set(X, Z - 58, 20, 70);
    Shade.box.value[1].set(X, Z - 160, 34, 36);
    Shade.box.value[2].set(0, -26, 26, 74);
    Shade.box.value[3].set(X, zOf(733), 18, 22);
    Shade.amt.value.set(0.78, 0.6, 0.62, 0.5);
    const section = (name: string, d0: number, d1: number, out: number): void => {
      // Far away the whole building is one light mesh; then each wing steps up as the runner closes on it.
      const rule = (D: number): number => (D < GLASS_FAR_UNTIL || D > out ? -1 : D > d0 && D < d1 ? 0 : 1);
      st.prop(`Shell_${name}`, { rule, cast: true }).addHome(X, 0, Z);
      if (name !== 'Cistern' && !(name === 'Nave' && st.kit.has('NavePortal_LOD0'))) st.prop(`Glass_${name}`, { rule: (D) => (rule(D) < 0 ? -1 : 0) }).addHome(X, 0, Z);
    };
    section('Nave', 430, 660, 790);
    // Phase 7: the gallery itself. (What is left of the old one is its gate front and the wheel's alcove.)
    if (st.kit.has('NavePortal_LOD0')) {
      this.nave = new Nave(this.root, st.kit).plan();
      this.nave.build();
    }
    section('Rotunda', 520, 705, 800);
    // (Phase 7: the dome is glazed all round and stands in its garden; the two closed wings beside it are gone.)
    section('Cistern', 600, 790, 830);
    // What carries the high walk: a slim enamelled rib from either side of the path, clear of the lanes and of the tree's feet.
    if (st.kit.has('WalkYoke_LOD0')) {
      const yoke = st.prop('WalkYoke', { rule: (D) => (D > 500 && D < 690 ? 0 : -1), cast: true });
      for (const d of [612.5, 620.5, 652.5, 660.5, 668.5]) yoke.add(X, 0, zOf(d));
    }
    // What grows in the wings: from the terrace the glass has green depth behind it, not sky.
    if (st.kit.has('EstateIn_A_LOD0')) {
      // Phase 7: terraces of oranges on both sides of the house, all the way along; round the dome only the upper one.
      const far = { near: 46, mid: 120, far: 420 };
      const inn = ['A', 'B'].map((v) => st.prop(`EstateIn_${v}`, far));
      const out = st.prop('EstateOut', far);
      for (const sx of [-1, 1])
        for (let i = 0; i < 12; i++) {
          const d = 456 + i * 24;
          const z = sx > 0 ? zOf(d) : zOf(d + 24);
          if (i < 6) inn[(i + (sx > 0 ? 1 : 0)) % 2].add(X, 0, z, sx > 0 ? 0 : Math.PI);
          out.add(X, 0, z, sx > 0 ? 0 : Math.PI);
        }
    } else if (st.kit.has('CanopyTree_LOD0')) {
      const wingRule = (D: number): number => (D < GLASS_FAR_UNTIL || D > 770 ? -1 : D > 570 && D < 690 ? 1 : 2);
      const grove = st.prop('CanopyTree', { rule: wingRule }, 'CanopyTree@wings');
      const under = st.prop('BroadLeaf_A', { rule: wingRule }, 'BroadLeaf_A@wings');
      for (const sx of [-1, 1])
        for (let i = 0; i < 5; i++) {
          const x = X + sx * (39 + i * 10);
          grove.add(x, 0, Z - 157 + (i % 2 ? 4.5 : -3.5), i * 1.9 + (sx > 0 ? 3.1 : 0), 1.2 + (i % 3) * 0.14);
          under.add(x + sx * 5, 0, Z - 149, i * 2.3, 3.2 + (i % 2) * 0.8);
          under.add(x + sx * 1.5, 0, Z - 163, i * 1.1 + 2, 3.6);
        }
    }
    const farRule = (D: number): number => (D < GLASS_FAR_UNTIL ? 0 : -1);
    st.prop('Shell_FAR', { rule: farRule }).addHome(X, 0, Z);
    st.prop('Glass_FAR', { rule: farRule }).addHome(X, 0, Z);
    const inside = (D: number): number => (D > 420 && D < 800 ? 0 : -1);
    st.prop('Water_Cistern', { rule: inside, swap: { Water: 'WaterPool' } }).addHome(X, 0, Z);
    st.prop('Water_Rotunda', { rule: inside, swap: { Water: 'WaterPool' } }).addHome(X, 0, Z);
    const treeSwap = { FoliageJade: 'TreeJade', FoliageLight: 'TreeLight', LeafCard: 'TreeCard' };
    this.tree = st.prop('CradleTree', { rule: (D) => (D < GLASS_FAR_UNTIL || D > 800 ? -1 : D > 500 && D < 720 ? 0 : 1), cast: true, swap: treeSwap });
    this.tree.add(X, 0, Z - 156);
    this.tree.shade(['FoliageJade'], this.treeAwake);
    // Phase 4: the drips from its root tips into the pool are their own piece (no shadow; old kits have none).
    if (st.kit.has('CradleDrips_LOD0')) st.prop('CradleDrips', { rule: (D) => (D > 500 && D < 720 ? 0 : -1) }).add(X, 0, Z - 156);
    st.prop('GalleryWheelFrame', { rule: inside, cast: true }).add(X + 12.5, 7.6, Z - 104);
    const gw = st.prop('GalleryWheel', { rule: inside, cast: true });
    // The trough delivers on the path side of the hub, so that rim travels downward.
    this.spinners.push({ prop: gw, i: gw.add(X + 12.5, 7.6, Z - 104), x: X + 12.5, y: 7.6, z: Z - 104, yaw: 0, speed: 0.5 });

    // Phase 4 refinement: canopy trees at the court's end lean in over the walk. The upper route, gliding down from
    // the cistern, looks across their sunlit crowns; the lower route runs under them, in their moving shade.
    if (st.kit.has('CanopyTree_LOD0')) {
      // (Their own sets: the terrace's are built before the glasshouse is.)
      const tree = st.prop('CanopyTree', { near: 55, mid: 130 }, 'CanopyTree@court');
      const shade = st.prop('LeafShade_SHADOW', { shadowOnly: true, far: 64 }, 'LeafShade_SHADOW@court');
      const H = 11;
      const k = H / SUN_DIR.y;
      for (const [d, side] of [[718, 1], [727, -1], [736, 1], [742, -1]] as const) {
        const z = zOf(d);
        tree.add(X + side * 16.4, 0, z, side > 0 ? (d - 727) * 0.04 : Math.PI + (d - 735) * 0.04, 0.92 + (d % 3) * 0.04);
        shade.add(X + side * 1.2 + SUN_DIR.x * k, H, z + SUN_DIR.z * k, side > 0 ? 0 : Math.PI);
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Past the cistern court: the headland ends and the causeway runs out over the canyon.

  private buildBeyond(far: Placer): void {
    const st = this.stage;
    if (st?.kit.has('Cliff7_A_LOD0')) {
      const z = zOf(PLAN.courtEnd + 14);
      for (let i = 0; i < 8; i++) {
        const x = AXIS_X - 78 + i * 26;
        if (Math.abs(x - AXIS_X) < 9) continue;
        const k = i % 3;
        st.prop(`Cliff7_${'ABC'[k]}`, { near: 90, mid: 210 }, `Cliff7_${'ABC'[k]}@end`).add(x, -1.4 - [62.8, 60.8, 58.8][k] * 1.3, z - 6 - (i % 3) * 3, i * 1.7, 1.3);
      }
      // The headland is a garden to its edge: flowering trees, cypresses in pairs, shrubs between.
      for (const s of [-1, 1]) {
        ([['Bloom7_A', 9.5, 4.5, 0.85], ['Cypress7', 7.4, 8.5, 0.9], ['Bloom7_B', 20, 6, 1], ['Cypress7', 14.6, 5, 1.05], ['Cypress7', 26, 5, 1.1], ['Oak7_A', 33, 4, 0.9]] as const).forEach(([n, x, back, k], i) => st.prop(n, { near: 60, mid: 260, cast: true, shadowRange: 60 }, `${n}@end`).add(AXIS_X + s * x, -0.9, zOf(PLAN.courtEnd) - back, i * 2.1 + s, k));
        for (let i = 0; i < 9; i++) st.prop(i % 2 ? 'Shrub7_A' : 'Shrub7_B', { near: 45, mid: 160 }, `Shrub7_${i % 2}@end`).add(AXIS_X + s * (6.6 + i * 2.9), -0.7, zOf(PLAN.courtEnd) - 3.2 - (i % 3) * 2.6, i * 1.9, 1.1 + 0.3 * (i % 3));
      }
      return;
    }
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

  /** Whether the hanging tree has leaves to cast a shade (Phase 6). */
  wakeTree(on: boolean): void {
    if (on === this.treeAwake) return;
    this.treeAwake = on;
    this.tree?.shade(['FoliageJade'], on);
  }

  /** The relic on the terrace was taken: send the pulse down the pipes. */
  firePulse(): void {
    if (this.pulse < 0) this.pulse = PLAN.relic;
  }

  /**
   * The machine as a new attempt finds it. `alive`: the wheel turns and its water is everywhere it
   * goes (the island as it always was). Otherwise the wheel stands still and everything it feeds is dry.
   */
  setWater(alive: boolean): void {
    this.alive = alive;
    this.flow = alive ? 1e9 : -1e9;
    DeckWater.front = alive ? 1e9 : -1e9;
    this.liftRate = this.liftTarget = alive ? WHEEL_RATE : 0;
    // Stalled, it always rests at the same angle: one bucket just short of the outlet.
    if (!alive) this.liftAngle = 0.16;
    this.twitchT = -1;
    this.twitched = false;
    this.applyFlow();
    this.moveBlooms(0, true);
  }

  /**
   * The valve is seated (the runner is at track distance `D`): the wheel starts to turn and its water
   * sets off down the channel. From the terrace the wheel is far behind and its water is already on
   * the way: the front starts in the rills just behind the runner, passes on both sides and races on
   * to the gate.
   */
  startWater(D: number): void {
    if (this.alive) return;
    this.alive = true;
    this.liftTarget = WHEEL_RATE;
    // The held-back water lets go: the wheel lurches off faster than it will run, then settles.
    this.liftRate = WHEEL_RATE * 2.1;
    this.twitchT = -1;
    this.flow = D > PLAN.lip - 30 ? S_RILL + Math.max(0, D - PLAN.landing) - 4 : FLOW_LEAD;
    // The walk's own channels fill from behind the runner and the water overtakes her (Phase 4).
    DeckWater.front = D > PLAN.lip - 30 ? 1e9 : D - 6;
    this.applyFlow();
  }

  /** True while the wheel stands still (tools). */
  get stalled(): boolean {
    return !this.alive;
  }

  /** Wheel speed (rad/s) and how far its water has run (tools). */
  get waterState(): { rate: number; flow: number; angle: number; twitch: number } {
    return { rate: this.liftRate, flow: this.flow, angle: this.liftAngle, twitch: this.twitchNow };
  }

  /** Show exactly what the water has reached. */
  private applyFlow(): void {
    const f = this.flow;
    Flow.value = f;
    for (const g of this.gates) {
      const on = f >= g.at;
      if (on !== g.on) {
        g.on = on;
        g.set(on);
      }
    }
    for (const r of this.runs) {
      const steps = Math.max(0, Math.min(r.steps, Math.floor(((f - r.s0) / r.len) * r.steps)));
      r.mesh.visible = steps > 0;
      r.mesh.geometry.setDrawRange(0, steps * RILL_VERTS);
    }
    this.bloomsBusy = true;
    if (this.crest) {
      this.crest.visible = f > 0 && f < S_END + 320;
      for (const c of this.rillCrests) c.visible = f > S_RILL && f < S_RILL + this.rillLen + 320;
      this.crestFlow.value = f;
    }
  }

  /** Open or close each flower cluster to match the water: at once, or over a moment as the front passes. */
  private moveBlooms(dt: number, now = false): void {
    let busy = false;
    for (const b of this.blooms) {
      const target = this.flow >= b.at ? 1 : 0;
      let k = b.k;
      if (now || target === 0) k = target;
      else if (k < 1) k = Math.min(1, k + dt / (0.9 + b.wait));
      if (k === b.k && !now) continue;
      b.k = k;
      if (k < 1 && target === 1) busy = true;
      // Held shut for its own short wait, then sprung open past full and settled.
      const t = Math.max(0, (k * (0.9 + b.wait) - b.wait) / 0.9);
      const so = t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.exp(-t * 5.5) * Math.cos(t * 8);
      const ss = 1 - Math.min(1, t * 2.5);
      b.open.setMatrix(b.io, so > 0 ? _m.copy(b.base).scale(_s.set(so, so, so)) : ZERO);
      b.shut.setMatrix(b.is, ss > 0 ? _m.copy(b.base).scale(_s.set(ss, ss, ss)) : ZERO);
    }
    this.bloomsBusy = busy;
  }

  /** Pour sheets for the buckets over the crown (wheel angle `a`); none while the wheel is dry. */
  private placePours(a: number): void {
    const im = this.pours!;
    let n = 0;
    if (this.alive && this.flow > FLOW_LEAD) {
      const c = Math.cos(AQ_YAW);
      const s = Math.sin(AQ_YAW);
      for (let k = 0; k < WHEEL_N; k++) {
        // Bucket k rides half a spoke past spoke k (crossing.py: pot(…, a + pi / WHEEL_N)).
        const th = ((((k + 0.5) / WHEEL_N) * TAU + a) % TAU + TAU) % TAU;
        const u = (th - POUR_FROM) / (POUR_TO - POUR_FROM);
        if (u <= 0 || u >= 1) continue;
        const w = Math.sin(u * Math.PI);
        const lx = 16.1 * Math.cos(th);
        const ly = 16.1 * Math.sin(th);
        for (const sd of [-1, 1]) {
          const lz = sd * 0.95;
          _p.set(WHEEL.x + lx * c + lz * s, WHEEL.y + ly, WHEEL.z - lx * s + lz * c);
          _m.compose(_p, _q.setFromEuler(_e.set(0, AQ_YAW, sd * 0.25, 'YXZ')), _s.set(0.35 + 0.75 * w, Math.max(0.4, ly - 14.2) * (0.5 + 0.5 * w), 1));
          im.setMatrixAt(n++, _m);
        }
      }
    }
    im.count = n;
    im.visible = n > 0;
    im.instanceMatrix.needsUpdate = true;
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
    // The lift wheel keeps an angle of its own: stalled it stands still, but for one short twitch as the
    // runner comes onto the viaduct — the water is still pushing at it — and once the valve is seated
    // it gathers speed.
    this.liftRate += (this.liftTarget - this.liftRate) * Math.min(1, dt * 1.1);
    this.liftAngle += this.liftRate * dt;
    let twitch = 0;
    if (!this.alive) {
      if (!this.twitched && D > 128 && D < PLAN.crossing) {
        this.twitched = true;
        this.twitchT = 0;
      }
      if (this.twitchT >= 0) {
        this.twitchT += dt;
        twitch = 0.13 * Math.exp(-this.twitchT * 3.4) * Math.sin(this.twitchT * 7.5);
        if (this.twitchT > 2.2) this.twitchT = -1;
      }
    } else if (this.flow < 1e8) {
      if (DeckWater.front < 1e8) DeckWater.front = DeckWater.front > PLAN.lip + 60 ? 1e9 : DeckWater.front + dt * (DeckWater.front > D + 5 ? DECK_RACE : DECK_SPEED);
      this.flow += dt * FLOW_SPEED * (this.flow > S_HEAD + 40 && this.flow < S_TOWER2 ? FLOW_HIDDEN : 1);
      if (this.flow > S_RILL + this.rillLen + 400) this.flow = 1e9;
      this.applyFlow();
    }
    if (this.bloomsBusy) this.moveBlooms(dt);
    this.twitchNow = twitch;
    Lift.value = this.liftAngle;
    // (Not drawn, nor placed, once the wheel is well behind her: frustum culling is off for these sheets.)
    if (this.pours) {
      this.pours.visible = D < POURS_UNTIL;
      if (this.pours.visible) this.placePours(this.liftAngle + twitch);
    }
    for (const s of this.spinners) {
      const a = s === this.lift ? this.liftAngle + twitch : time * s.speed;
      _m.compose(_p.set(s.x, s.y, s.z), _q.setFromEuler(_e.set(0, s.yaw, a, 'YXZ')), _s.set(1, 1, 1));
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
    this.nave?.update(D, GLASS_FAR_UNTIL);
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

/** The far aqueduct in the view past the court (Phase 4 refinement): track distance, first pier's offset east of the axis, how far past the leg 3 weir the water has to run before it spills, and from where on the route it is drawn. */
export const FAR_AQ = { d: 905, x0: 17, wait: 300, from: 560 };

/** The rock shelves of the landing's face (landing.py LEDGES, not carved): x0, x1, top, reach, in its frame. */
const LANDING_SHELVES: readonly (readonly [number, number, number, number])[] = [
  [-27.6, -19.8, -1.9, 2.9],
  [-19.3, -15.4, -5.4, 4.4],
  [-10.6, -8.2, -4.6, 3.3],
  [10.8, 13.4, -5.0, 3.6],
  [16.0, 21.6, -1.4, 2.1],
  [18.4, 27.6, -4.3, 3.9],
];

/** Distances from `d0` to `d1`, stepping through `steps` in turn (planting in groups rather than at one pitch). */
function rhythm(d0: number, d1: number, steps: readonly number[]): number[] {
  const out: number[] = [];
  for (let d = d0, i = 0; d < d1; d += steps[i++ % steps.length]) out.push(d);
  return out;
}

/** The buckets of the lift wheel (crossing.py: WHEEL_N) and the arc over the crown where they tip (rad from +X). */
const WHEEL_N = 16;
const POUR_FROM = (76 * Math.PI) / 180;
const POUR_TO = (114 * Math.PI) / 180;
const TAU = Math.PI * 2;

/** A short falling sheet, 1 m wide, hanging 1 m down from its origin (scaled per bucket): UV.v in metres from the lip. */
function pourSheet(): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const rows = 4;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const w = 0.5 * (1 - t * 0.35);
    for (const x of [-w, 0, w]) {
      pos.push(x, -t, x === 0 ? 0.06 : -0.04);
      const e = x === 0 ? 1 : 0.8;
      col.push(0.86 * e, 0.98 * e, 0.96 * e);
      uv.push(x, t * 2.2);
    }
    if (i > 0) {
      const a = (i - 1) * 3;
      const b = i * 3;
      idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
    }
  }
  return finish(pos, col, uv, idx);
}

/** Vertices per step of `rillWater` (two rills, two quads across each). */
const RILL_VERTS = 24;

/**
 * The water of the terrace rills as one mesh whose triangles run in order from the landing to the
 * gate, both rills together: drawing only the first part of it is the water arriving.
 */
function rillWater(z0: number, z1: number, xs: readonly number[], y: number, half: number, steps: number, mid: number, edge: number): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const c0 = new Color(mid);
  const c1 = new Color(edge);
  const len = Math.abs(z1 - z0);
  for (let i = 0; i < steps; i++)
    for (const x of xs) {
      const a = pos.length / 3;
      for (const k of [i, i + 1]) {
        const t = k / steps;
        for (const s of [-1, 0, 1]) {
          pos.push(x + s * half, y, z0 + (z1 - z0) * t);
          const c = s === 0 ? c0 : c1;
          col.push(c.r, c.g, c.b);
          uv.push(s * half, len * t);
        }
      }
      const b = a + 3;
      // Wound to face up (z runs toward −z along the water's way, x to the right).
      idx.push(a, a + 1, b, a + 1, b + 1, b, a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
    }
  return finish(pos, col, uv, idx);
}

/**
 * The crest of restored water running along the channel: an upright strip over the line of the
 * aqueduct, lit only just behind the front (`flow`, in metres along `pts`' own `s`) and fading to
 * nothing once the water has settled. Additive, in world coordinates, inside the authored route.
 */
function crestRibbon(
  pts: readonly { x: number; z: number; s: number; w?: number; y?: number }[],
  y0: number,
  y1: number,
  flow: { value: number },
  /** Brightness of the head and of the wake behind it, and the length (m) the head dies away over. */
  gain: readonly [number, number, number] = [1.6, 1, 12],
): Mesh {
  const pos: number[] = [];
  const par: number[] = [];
  const idx: number[] = [];
  pts.forEach((p, i) => {
    // A point with a width lies flat on the water, that wide; without one the ribbon stands on edge.
    if (p.w !== undefined) pos.push(p.x - p.w, p.y ?? y0, p.z, p.x + p.w, p.y ?? y0, p.z);
    else pos.push(p.x, y0, p.z, p.x, y1, p.z);
    par.push(p.s, 0, p.s, 1);
    if (i > 0) {
      const a = (i - 1) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aPar', new BufferAttribute(new Float32Array(par), 2));
  g.setIndex(idx);
  const mat = new ShaderMaterial({
    uniforms: { uTime: WorldUniforms.uTime, uFlow: flow, uGain: { value: new Vector3(gain[0], gain[1], gain[2]) } },
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    fog: false,
    vertexShader: /* glsl */ `
      attribute vec2 aPar;
      varying vec2 vPar;
      void main() {
        vPar = aPar;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uFlow; uniform vec3 uGain;
      varying vec2 vPar;
      void main() {
        float behind = uFlow - vPar.x;
        if ( behind < 0.0 ) discard;
        // A bright head, a rippling wake that dies away over the next few seconds.
        float head = exp( -behind / uGain.z );
        float wake = 0.4 * exp( -behind / 110.0 ) * ( 0.6 + 0.4 * sin( vPar.x * 1.9 - uTime * 11.0 ) );
        float across = sin( vPar.y * 3.14159 );
        float a = min( 1.0, ( head * uGain.x + wake * uGain.y ) * across );
        gl_FragColor = vec4( 0.74, 0.97, 1.0, a );
      }`,
  });
  const m = new Mesh(g, mat);
  m.frustumCulled = false;
  m.matrixAutoUpdate = false;
  m.renderOrder = 6;
  m.name = 'water crest';
  return m;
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

