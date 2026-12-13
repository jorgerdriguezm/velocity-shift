import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type Material,
} from 'three';
import { conservatory } from '../art/Conservatory';
import { STONE, balustrade, column, fallenDrums, fountain, gateArch, lamp, pylon, ruinWall, urn, weather } from '../art/Masonry';
import { fbm, noise3, rand } from '../art/Noise';
import { boulder, rockFormation, type RockAsset } from '../art/Rocks';
import { cypress, hedge, oak, shrub, stonePine, type PlantAsset } from '../art/Trees';
import { Geo } from '../render/Geo';
import { Mats } from '../render/Materials';
import { Frame } from './Path';
import { ROUTE } from './Route';

// ---------------------------------------------------------------------------------------------
// Terrain

const sm = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The river's lateral line through the valley. */
export const riverX = (d: number): number => 24 * Math.sin(d / 70 + 0.6) + 10 * Math.sin(d / 29 + 2.1) - 6;

/**
 * Ground height at (x, track distance d): the garden plateau, a cliff, the valley with its river
 * and walls, a cliff back up, and the headland the Conservatory stands on.
 */
export function groundAt(x: number, d: number): number {
  const ax = Math.abs(x);
  const V = ROUTE.valleyY;
  // Garden plateau and the headland: lawns near the path, hills enclosing them further out.
  const lawn = -0.06 + fbm(x * 0.05, 0.3, d * 0.05, 2) * 0.3 * sm(7, 16, ax);
  const hillsG = sm(24, 95, ax) * (8 + fbm(x * 0.013, 1.1, d * 0.013, 3) * 14);
  const hillsH = sm(40, 140, x < 0 ? ax * 1.2 : ax * 0.7) * (6 + fbm(x * 0.011, 2.1, d * 0.011, 3) * 12);
  const garden = lawn + hillsG;
  const head = lawn + (x > 30 && x < 100 && d > 380 && d < 600 ? 0 : hillsH * sm(360, 520, d + ax * 0.6));
  // Valley.
  const r = Math.abs(x - riverX(d));
  let valley = V + fbm(x * 0.018, 2.7, d * 0.018, 3) * 6 + sm(55, 175, ax + (x > 0 ? 15 : 0)) * 92;
  valley -= sm(16, 3, r) * 3.2;
  const wG = 1 - sm(98, 118, d);
  const wH = sm(338, 345, d) * (1 - sm(590, 640, d + Math.max(0, 40 - ax) * 0));
  return valley * (1 - Math.max(wG, wH)) + garden * wG + head * wH * (1 - wG);
}

const GRASS_DARK = new Color(0x3c5f2a);
const GRASS = new Color(0x5f8a38);
const GRASS_LIGHT = new Color(0x8eaa4c);
const MEADOW = new Color(0xa7aa5c);
const LIMESTONE = new Color(0xb9a27c);
const LIMESTONE_DARK = new Color(0x8b7658);
const GRAVEL = new Color(0xb8a786);
const _c = new Color();

function terrainColor(x: number, y: number, d: number, ny: number, out: Color): void {
  const n = fbm(x * 0.06, y * 0.06, d * 0.06, 3);
  const n2 = noise3(x * 0.3, 0.5, d * 0.3);
  // Grass: lawn-green on the plateaus, darker woodland green in the valley, sun-bleached on hills.
  out.copy(GRASS_DARK).lerp(GRASS, 0.5 + n * 0.8);
  if (y > -10) out.lerp(GRASS_LIGHT, sm(-10, 4, y) * (0.45 + n2 * 0.3));
  if (y > 6) out.lerp(MEADOW, sm(6, 24, y) * 0.55);
  // Steep ground shows rock.
  const steep = sm(0.82, 0.55, ny);
  if (steep > 0) out.lerp(_c.copy(LIMESTONE).lerp(LIMESTONE_DARK, 0.5 + n * 0.8), steep);
  // River banks: gravel.
  const r = Math.abs(x - riverX(d));
  if (y < ROUTE.valleyY + 6) out.lerp(GRAVEL, sm(9, 5.5, r) * 0.85);
  // Worn grass beside the garden path.
  if (Math.abs(x) < 6 && y > -1) out.lerp(GRAVEL, sm(6, 3.8, Math.abs(x)) * 0.5);
}

function terrain(): BufferGeometry {
  // Columns are dense near the path and open out toward the horizon.
  const xs: number[] = [0];
  let x = 0;
  while (x < 330) {
    x += 1.8 + x * 0.035;
    xs.push(x);
  }
  const cols = [...xs.slice(1).reverse().map((v) => -v), ...xs];
  const d0 = -90;
  const d1 = 720;
  const rows: number[] = [];
  for (let d = d0; d <= d1; d += d < 380 ? 2.5 : 4) rows.push(d);
  const W = cols.length;
  const pos = new Float32Array(W * rows.length * 3);
  let k = 0;
  for (const d of rows)
    for (const cx of cols) {
      pos[k++] = cx;
      pos[k++] = groundAt(cx, d);
      pos[k++] = -d;
    }
  const idx: number[] = [];
  for (let j = 0; j < rows.length - 1; j++)
    for (let i = 0; i < W - 1; i++) {
      const a = j * W + i;
      const b = a + 1;
      const c = a + W;
      const e = c + 1;
      idx.push(a, b, c, b, e, c);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const N = g.getAttribute('normal');
  const col = new Float32Array(pos.length);
  for (let i = 0; i < pos.length / 3; i++) {
    terrainColor(pos[i * 3], pos[i * 3 + 1], -pos[i * 3 + 2], N.getY(i), _c);
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
  }
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.setAttribute('glow', new BufferAttribute(new Float32Array(pos.length / 3), 1));
  return g;
}

// ---------------------------------------------------------------------------------------------
// Placement helpers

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

  add(a: Asset, x: number, y: number, d: number, s = 1, ry = 0, sy = s): void {
    let list = this.map.get(a);
    if (!list) this.map.set(a, (list = []));
    _m.compose(_p.set(x, y, -d), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(s, sy, s));
    list.push(..._m.elements);
  }

  build(root: Group, cast: boolean): void {
    for (const [asset, list] of this.map) {
      const n = list.length / 16;
      for (const part of asset) {
        const im = new InstancedMesh(part.geo, part.mat, n);
        for (let i = 0; i < n; i++) {
          _m.fromArray(list, i * 16);
          im.setMatrixAt(i, _m);
        }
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

  add(mat: Material, g: BufferGeometry, x: number, y: number, d: number, ry = 0, s: number | [number, number, number] = 1, rx = 0, rz = 0): void {
    let geo = this.geos.get(mat);
    if (!geo) this.geos.set(mat, (geo = new Geo()));
    geo.add(g.clone(), 0xffffff, { at: [x, y, -d], rot: [rx, ry, rz], scale: s, keep: true });
  }

  build(root: Group, cast: boolean): void {
    for (const [mat, geo] of this.geos) {
      if (geo.count === 0) continue;
      const mesh = new Mesh(geo.build(), mat);
      mesh.castShadow = cast && mat !== Mats.glass;
      mesh.receiveShadow = mat !== Mats.glass;
      mesh.matrixAutoUpdate = false;
      if (mat === Mats.glass) mesh.renderOrder = 3;
      root.add(mesh);
    }
  }
}

// ---------------------------------------------------------------------------------------------

/**
 * The authored world around the opening route, built once at boot. Its root is moved each frame
 * so that track distance d sits at z = run.distance − d, like everything else on the course.
 */
export class Landscape {
  readonly root = new Group();

  constructor() {
    this.root.matrixAutoUpdate = true;
    const nearG = new Placer();
    const nearT = new Placer();
    const far = new Placer();
    const mNear = new Merger();
    const mFar = new Merger();

    // ---- Assets ---------------------------------------------------------------------------------
    const oaks = [oak(11), oak(12), oak(13)].map(plantAsset);
    const oaksLo = [oak(21, 1), oak(22, 1), oak(23, 1)].map(plantAsset);
    const pines = [stonePine(31), stonePine(32)].map(plantAsset);
    const pinesLo = [stonePine(33, 1)].map(plantAsset);
    const cyps = [cypress(41, 2), cypress(42, 2)].map(plantAsset);
    const cypsLo = [cypress(43, 1)].map(plantAsset);
    const shrubs = [shrub(51, 1), shrub(52, 1.2, 0.5), shrub(53, 0.9, 0.9), shrub(54, 1.4)].map(plantAsset);
    const hedgeA: Asset = [{ geo: hedge(10, 1.3, 1.2, 61), mat: Mats.foliage }];
    const hedgeB: Asset = [{ geo: hedge(6, 1.3, 1.2, 62), mat: Mats.foliage }];
    const boulders: Asset[] = [boulder(71, 1.2), boulder(72, 0.8), boulder(73, 1.8)].map((g) => [{ geo: g, mat: Mats.rock }]);
    const lampA = lamp();
    const lampAsset: Asset = [
      { geo: lampA.brass, mat: Mats.brass },
      { geo: lampA.glass, mat: Mats.world },
    ];
    const urnAsset: Asset = [{ geo: urn(), mat: Mats.stone }];
    const cliffs: RockAsset[] = [
      rockFormation(101, 26, 80, 22, { strata: 6, inset: 0.1, taper: 0.3, block: 0.5 }),
      rockFormation(102, 32, 82, 26, { strata: 5, inset: 0.14, taper: 0.22, block: 0.45 }),
      rockFormation(103, 22, 78, 20, { strata: 7, inset: 0.08, taper: 0.35, block: 0.55 }),
      rockFormation(104, 36, 90, 30, { strata: 6, inset: 0.12, taper: 0.4, block: 0.5 }),
    ];
    const spires: RockAsset[] = [
      rockFormation(111, 20, 92, 18, { strata: 7, inset: 0.16, taper: 0.45, block: 0.6, cap: 0.92 }),
      rockFormation(112, 26, 76, 24, { strata: 5, inset: 0.2, taper: 0.5, block: 0.5, cap: 0.85 }),
      rockFormation(113, 14, 50, 13, { strata: 4, inset: 0.18, taper: 0.5, block: 0.6 }),
    ];
    const ridges: RockAsset[] = [rockFormation(121, 160, 150, 90, { strata: 5, inset: 0.12, taper: 0.5, block: 0.6, detail: 3 }), rockFormation(122, 220, 120, 120, { strata: 4, inset: 0.15, taper: 0.6, block: 0.7, detail: 3 })];
    const rockAsset = (r: RockAsset): Asset => [{ geo: r.geo, mat: Mats.rock }];
    const cliffA = cliffs.map(rockAsset);
    const spireA = spires.map(rockAsset);
    const ridgeA: Asset[] = ridges.map((r) => [{ geo: r.geo, mat: Mats.far }]);

    // ---- Terrain ------------------------------------------------------------------------------
    const ground = new Mesh(terrain(), Mats.rock);
    ground.receiveShadow = true;
    ground.matrixAutoUpdate = false;
    this.root.add(ground);

    /** Plant on a rock's ledges (local ledge points through the placement transform). */
    const dressLedges = (r: RockAsset, x: number, y: number, d: number, s: number, ry: number, sy: number, seed: number, density = 0.55, trees = 0.3): void => {
      const rr = rand(seed);
      const c = Math.cos(ry);
      const sn = Math.sin(ry);
      for (const p of r.ledges) {
        if (rr() > density) continue;
        const lx = p.x * s;
        const lz = p.z * s;
        const wx = x + lx * c + lz * sn;
        const wz = -d + (-lx * sn + lz * c);
        const wy = y + p.y * sy;
        const big = rr() < trees;
        if (big) far.add(rr() < 0.5 ? oaksLo[Math.floor(rr() * 3)] : rr() < 0.5 ? pinesLo[0] : cypsLo[0], wx, wy - 0.3, -wz, 0.7 + rr() * 0.5, rr() * 6);
        else far.add(shrubs[Math.floor(rr() * shrubs.length)], wx, wy - 0.2, -wz, 1.2 + rr() * 1.6, rr() * 6);
      }
    };
    const placeRock = (P: Placer, set: Asset[], src: RockAsset[], i: number, x: number, y: number, d: number, s: number, ry: number, sy: number, seed: number, density?: number, trees?: number): void => {
      P.add(set[i], x, y, d, s, ry, sy);
      dressLedges(src[i], x, y, d, s, ry, sy, seed, density, trees);
    };

    // ---- Garden plateau edge and headland cliff -----------------------------------------------
    const V = ROUTE.valleyY - 4;
    // Plateau-edge formations: sunk so their tops sit just under the lawn, never poking through it.
    const topOf = (r: RockAsset): number => {
      r.geo.computeBoundingBox();
      return r.geo.boundingBox!.max.y;
    };
    const rim = (i: number, s: number, sy: number): number => -0.9 - topOf(cliffs[i]) * s * sy;
    const edgeG = [-10, -26, -44, -66, -92, -122, 11, 28, 48, 72, 100, 130];
    edgeG.forEach((x, i) => placeRock(far, cliffA, cliffs, i % 4, x, Math.min(V, rim(i % 4, 0.9 + (i % 3) * 0.12, 1.0)), ROUTE.gardenEnd + 7 + (i % 3) * 2.5, 0.9 + (i % 3) * 0.12, i * 1.7, 1.0, 300 + i, 0.5, 0.25));
    const edgeH = [-11, -30, -52, -78, -108, 12, 26, 56, 84, 114, 150];
    edgeH.forEach((x, i) => placeRock(far, cliffA, cliffs, (i + 2) % 4, x, Math.min(V, rim((i + 2) % 4, 0.95 + (i % 2) * 0.1, 0.98)), ROUTE.landing + 11 - (i % 3) * 1.5, 0.95 + (i % 2) * 0.1, i * 2.3 + 0.5, 0.98, 400 + i, 0.6, 0.3));

    // ---- Valley: spires, walls, boulders, forest, river ---------------------------------------
    placeRock(far, spireA, spires, 0, -50, V, 172, 1.0, 0.4, 1.0, 501, 0.7, 0.45);
    placeRock(far, spireA, spires, 1, 56, V, 236, 1.0, 1.9, 0.95, 502, 0.7, 0.5);
    placeRock(far, spireA, spires, 2, 30, V, 140, 1.0, 2.6, 1.0, 503, 0.8, 0.5);
    placeRock(far, spireA, spires, 1, -78, V, 286, 1.15, 3.3, 1.1, 504, 0.6, 0.4);
    placeRock(far, spireA, spires, 0, 96, V, 300, 1.2, 5.1, 1.12, 505, 0.6, 0.4);
    placeRock(far, spireA, spires, 2, -26, V, 228, 0.8, 4.0, 0.7, 506, 0.8, 0.5);
    // Valley walls.
    for (let i = 0; i < 7; i++) {
      const d = 108 + i * 38;
      placeRock(far, cliffA, cliffs, i % 4, -132 - (i % 2) * 22, V + 4, d, 1.5, i * 0.9, 1.25, 600 + i, 0.5, 0.4);
      placeRock(far, cliffA, cliffs, (i + 1) % 4, 138 + (i % 3) * 18, V + 4, d + 16, 1.45, i * 1.3 + 2, 1.15, 700 + i, 0.5, 0.4);
    }
    // Far ridges, layered into the haze.
    const ridgeSpots: [number, number, number, number, number][] = [
      [-300, 160, 1.4, 0, 0.9],
      [-360, 420, 1.6, 1, 1.0],
      [320, 120, 1.5, 1, 0.8],
      [380, 380, 1.4, 0, 1.0],
      [-160, 760, 1.8, 1, 1.1],
      [140, 820, 2.0, 0, 1.3],
      [-460, 700, 2.2, 0, 1.2],
      [470, 660, 2.0, 1, 1.0],
      [0, 1050, 2.6, 1, 1.4],
    ];
    ridgeSpots.forEach(([x, d, s, k, sy], i) => far.add(ridgeA[k], x, -90, d, s, i * 1.3, sy * s * 0.62));

    const rr = rand(808);
    for (let i = 0; i < 90; i++) {
      const b = boulders[i % 3];
      const d = 112 + rr() * 220;
      const x = (rr() - 0.5) * 190;
      if (Math.abs(x) < 6) continue;
      const y = groundAt(x, d);
      if (y > V + 20) continue;
      far.add(b, x, y - 0.3, d, 1 + rr() * 2.5, rr() * 6);
    }
    // Woodland on the valley floor: oaks and pines in clumps, cypress spears, kept off the river.
    for (let i = 0; i < 230; i++) {
      const d = 104 + rr() * 236;
      const x = (rr() - 0.5) * 240;
      const y = groundAt(x, d);
      if (Math.abs(x - riverX(d)) < 9 || y > V + 38) continue;
      if (fbm(x * 0.03, 0, d * 0.03, 2) < -0.12) continue;
      const k = rr();
      const s = 1.2 + rr() * 0.7;
      if (k < 0.5) far.add(oaksLo[Math.floor(rr() * 3)], x, y - 0.4, d, s, rr() * 6);
      else if (k < 0.75) far.add(pinesLo[0], x, y - 0.4, d, s * 0.9, rr() * 6);
      else far.add(cypsLo[0], x, y - 0.4, d, s * 0.8, rr() * 6);
    }
    // Trees along the rims of the plateaus and on the valley walls' tops.
    for (let i = 0; i < 70; i++) {
      const d = rr() < 0.5 ? 60 + rr() * 50 : 330 + rr() * 60;
      const x = (rr() < 0.5 ? -1 : 1) * (20 + rr() * 120);
      const y = groundAt(x, d);
      if (y < -6) continue;
      far.add(rr() < 0.6 ? oaksLo[i % 3] : pinesLo[0], x, y - 0.3, d, 1 + rr() * 0.5, rr() * 6);
    }
    for (let i = 0; i < 80; i++) {
      const d = 110 + rr() * 260;
      const x = (rr() < 0.5 ? -1 : 1) * (150 + rr() * 140);
      const y = groundAt(x, d);
      far.add(rr() < 0.5 ? oaksLo[i % 3] : rr() < 0.5 ? pinesLo[0] : cypsLo[0], x, y - 0.5, d, 1.4 + rr() * 0.6, rr() * 6);
    }
    // The river and the waterfall off the headland.
    mFar.add(Mats.pool, river(), 0, 0, 0);

    // ---- Garden -------------------------------------------------------------------------------
    const G = new Merger();
    // The gate.
    G.add(Mats.masonry, gateArch(1), 0, 0, 40);
    // Ruined walls, a colonnade's remains, fallen drums.
    G.add(Mats.masonry, ruinWall(2, 14, 4.6, 0.9, true), -10.5, 0, 26, Math.PI / 2);
    G.add(Mats.masonry, ruinWall(3, 8, 3.2), -16, 0, 33.5, 0.15);
    G.add(Mats.masonry, ruinWall(4, 16, 5.2, 0.9, true), 11.5, 0, 64, Math.PI / 2 + 0.04);
    G.add(Mats.masonry, ruinWall(5, 6, 2.2), 6.8, 0, 82, Math.PI / 2);
    G.add(Mats.masonry, ruinWall(6, 10, 3.6), -8, 0, -14, Math.PI / 2);
    G.add(Mats.masonry, ruinWall(7, 12, 5.8, 1, true), 13, 0, 4, Math.PI / 2 - 0.1);
    for (let i = 0; i < 4; i++) G.add(Mats.stone, column(10 + i, [5.6, 3.1, 4.4, 1.6][i]), 7.6, 0, 10 + i * 4.2);
    for (let i = 0; i < 3; i++) G.add(Mats.stone, column(20 + i, [2.4, 6.2, 3.8][i]), -7.4, 0, 52 + i * 4.6);
    G.add(Mats.stone, column(30, 7, true), -6.2, 0, 92);
    G.add(Mats.stone, column(31, 7, true), 6.2, 0, 92);
    G.add(Mats.stone, fallenDrums(41), 9.5, 0, 26.5, 0.4);
    G.add(Mats.stone, fallenDrums(42), -9, 0, 70.5, 2.1);
    // Bridge pylons where the garden ends.
    G.add(Mats.masonry, pylon(51), -4.7, 0, ROUTE.gardenEnd - 1);
    G.add(Mats.masonry, pylon(52), 4.7, 0, ROUTE.gardenEnd - 1);
    // A fountain in a side court.
    const f = fountain();
    G.add(Mats.stone, f.stone, 15, -0.05, 22);
    G.add(Mats.pool, f.water, 15, -0.05, 22);
    // Hedged beds along the walk, broken where the ruins come close.
    for (const [x, d, kind, ry] of [
      [-6.4, 6, 0, Math.PI / 2],
      [6.4, 30, 1, Math.PI / 2],
      [-6.4, 50, 1, Math.PI / 2],
      [6.4, 46, 1, Math.PI / 2],
      [-6.4, 76, 0, Math.PI / 2],
      [-6.4, -8, 0, Math.PI / 2],
      [6.4, -12, 0, Math.PI / 2],
    ] as const)
      nearG.add(kind === 0 ? hedgeA : hedgeB, x, -0.05, d, 1, ry);
    // Avenue: cypress pairs, oaks leaning over the walk, stone pines behind for silhouette.
    for (const d of [17, 33, 47, 58, 74])
      for (const sx of [-1, 1]) if (!(sx > 0 && d === 58)) nearG.add(cyps[(d + sx) & 1], sx * 9.4, -0.1, d, 0.85 + ((d * 7) % 5) * 0.04, d);
    nearG.add(oaks[0], -10.5, -0.1, 8, 1.15, 0.6);
    nearG.add(oaks[1], 11.5, -0.1, 44, 1.2, 2.2);
    nearG.add(oaks[2], -12, -0.1, 64, 1.1, 4.1);
    nearG.add(oaks[0], 10.5, -0.1, 84, 1.0, 1.4);
    nearG.add(oaks[1], -11, -0.1, -18, 1.15, 5.0);
    nearG.add(oaks[2], 10, -0.1, -26, 1.1, 3.0);
    nearG.add(pines[0], -24, groundAt(-24, 22), 22, 1.1, 0.4);
    nearG.add(pines[1], 27, groundAt(27, 6), 6, 1.2, 2.3);
    nearG.add(pines[0], 26, groundAt(26, 70), 70, 1.15, 4.4);
    nearG.add(pines[1], -30, groundAt(-30, 78), 78, 1.2, 1.1);
    nearG.add(pines[0], -20, groundAt(-20, -30), -30, 1.1, 2.2);
    for (let i = 0; i < 26; i++) {
      const d = -40 + rr() * 130;
      const sx = rr() < 0.5 ? -1 : 1;
      const x = sx * (18 + rr() * 30);
      nearG.add(rr() < 0.55 ? oaks[i % 3] : rr() < 0.5 ? pines[i & 1] : cyps[i & 1], x, groundAt(x, d) - 0.2, d, 0.9 + rr() * 0.35, rr() * 6);
    }
    // Flowering shrubs along the kerbs and around the ruins: the coral accent.
    for (let i = 0; i < 34; i++) {
      const d = -30 + i * 3.6 + rr() * 2;
      if (d > 90) break;
      if (Math.abs(d - 40) < 3) continue;
      const sx = i % 2 ? -1 : 1;
      if (rr() < 0.3) continue;
      nearG.add(shrubs[(i * 3) % 4], sx * (4.7 + rr() * 0.8), -0.05, d, 0.55 + rr() * 0.4, rr() * 6);
    }
    for (const [x, d] of [
      [-9.5, 22],
      [-11, 30],
      [10, 60],
      [12.5, 69],
      [8.6, 6],
      [-8.5, 60],
      [16, 18],
      [12, 26],
    ] as const)
      nearG.add(shrubs[(x * d) & 3], x, -0.05, d, 0.9 + ((x * d) % 3) * 0.2, d);
    for (const d of [36, 44]) for (const sx of [-1, 1]) nearG.add(urnAsset, sx * 5.5, -0.05, d, 1, 0);
    for (const d of [36, 44]) for (const sx of [-1, 1]) nearG.add(shrubs[2], sx * 5.5, 1.45, d, 0.55, d);
    for (const d of [10, 28, 54, 70, 88]) for (const sx of [-1, 1]) nearG.add(lampAsset, sx * 4.25, -0.05, d, 1, 0);
    for (let i = 0; i < 18; i++) {
      const d = -30 + rr() * 120;
      const x = (rr() < 0.5 ? -1 : 1) * (6.5 + rr() * 14);
      nearG.add(boulders[i % 3], x, groundAt(x, d) - 0.2, d, 0.35 + rr() * 0.4, rr() * 6);
    }

    // ---- The broken end and the terrace --------------------------------------------------------
    const T = new Merger();
    for (let i = 0; i < 9; i++) {
      const r = rand(900 + i);
      T.add(Mats.masonry, new BoxGeometry(1 + r() * 1.4, 0.5 + r() * 0.6, 0.8 + r() * 1.2), (r() - 0.5) * 7, -1.4 - r() * 3, ROUTE.lip - 0.4 + r() * 1.5, r() * 2, 1, r() * 0.8, r() * 0.6);
    }
    // Terrace front: balustrades either side of the landing, steps down to the plaza beyond.
    T.add(Mats.stone, balustrade(26, 7), 17, 0, ROUTE.landing + 1, Math.PI / 2);
    T.add(Mats.stone, balustrade(26, 8), -17, 0, ROUTE.landing + 1, Math.PI / 2);
    T.add(Mats.masonry, pylon(53, 2.4), -4.4, 0, ROUTE.landing + 0.5);
    T.add(Mats.masonry, pylon(54, 2.4), 4.4, 0, ROUTE.landing + 0.5);
    T.add(Mats.paving, plaza(ROUTE.landing + 0.5, 440, 3.65, 26, 81), 0, 0, 0);
    T.add(Mats.paving, plaza(ROUTE.landing + 0.5, 440, -26, -3.65, 82), 0, 0, 0);
    T.add(Mats.stone, balustrade(96, 9), 30, 0, 392);
    T.add(Mats.stone, balustrade(96, 10), -30, 0, 392);
    const f2 = fountain(4.2);
    T.add(Mats.stone, f2.stone, -15, 0, 384);
    T.add(Mats.pool, f2.water, -15, 0, 384);
    for (const d of [352, 372, 392, 412, 432]) for (const sx of [-1, 1]) nearT.add(urnAsset, sx * 6.2, 0, d, 1, 0);
    for (const d of [352, 372, 392, 412, 432]) for (const sx of [-1, 1]) nearT.add(shrubs[(d / 4 + sx) & 3], sx * 6.2, 1.45, d, 0.6, d);
    for (const d of [362, 382, 402, 422]) for (const sx of [-1, 1]) nearT.add(lampAsset, sx * 4.3, 0, d, 1, 0);
    for (let i = 0; i < 6; i++) for (const sx of [-1, 1]) nearT.add(cyps[i & 1], sx * 28, 0, 352 + i * 16, 0.8, i);
    // Parterre on the left: clipped hedge squares.
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 2; j++) {
        nearT.add(hedgeB, -10 - j * 8, 0, 398 + i * 9, 1, 0);
        nearT.add(hedgeB, -10 - j * 8, 0, 403 + i * 9, 1, 0);
      }
    // The grounds around the Conservatory.
    for (let i = 0; i < 30; i++) {
      const d = 360 + rr() * 260;
      const x = rr() < 0.4 ? -(36 + rr() * 60) : 100 + rr() * 60;
      nearT.add(rr() < 0.5 ? oaks[i % 3] : rr() < 0.5 ? pines[i & 1] : cyps[i & 1], x, groundAt(x, d) - 0.2, d, 0.9 + rr() * 0.4, rr() * 6);
    }
    for (let i = 0; i < 14; i++) {
      const d = 444 + i * 12;
      for (const sx of [-1, 1]) if (rr() < 0.8) nearT.add(i % 3 === 0 ? cyps[i & 1] : oaks[(i + sx) & 1 ? 1 : 2], sx * (10 + rr() * 6), groundAt(sx * 12, d) - 0.1, d, 0.85 + rr() * 0.3, rr() * 6);
    }

    // The Conservatory itself.
    const hall = conservatory();
    const H = ROUTE.hall;
    const C = new Merger();
    C.add(Mats.masonry, hall.stone, H.x, H.y, H.d, H.rot, H.scale);
    C.add(Mats.brass, hall.brass, H.x, H.y, H.d, H.rot, H.scale);
    C.add(Mats.foliage, hall.leaves, H.x, H.y, H.d, H.rot, H.scale);
    C.add(Mats.bark, hall.bark, H.x, H.y, H.d, H.rot, H.scale);
    C.add(Mats.glass, hall.glass, H.x, H.y, H.d, H.rot, H.scale);

    nearG.build(this.root, true);
    nearT.build(this.root, true);
    far.build(this.root, false);
    G.build(this.root, true);
    T.build(this.root, true);
    C.build(this.root, false);
    mNear.build(this.root, true);
    mFar.build(this.root, false);
  }

  /** Track distance d sits at z = D − d. */
  update(distance: number): void {
    void distance;
    this.root.rotation.y = Frame.th;
    this.root.position.set(-(Frame.x * Frame.cos + Frame.z * Frame.sin), 0, Frame.x * Frame.sin - Frame.z * Frame.cos);
    this.root.visible = distance < 1400;
  }
}

/** A ribbon of turquoise water following the river line along the valley floor. */
function river(): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c0 = new Color(0x3e9a90);
  const c1 = new Color(0x7cc7b8);
  let n = 0;
  for (let d = 96; d <= 350; d += 3) {
    const x = riverX(d);
    const y = ROUTE.valleyY - 1.6;
    for (const s of [-1, 0, 1]) {
      pos.push(x + s * 7.5, y, -d);
      const c = s === 0 ? c0 : c1;
      col.push(c.r, c.g, c.b);
    }
    if (n > 0) {
      const a = (n - 1) * 3;
      const b = n * 3;
      idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
    }
    n++;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.setAttribute('glow', new BufferAttribute(new Float32Array(pos.length / 3), 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

/** Large flagstones for the terrace plaza, from x0 to x1 (right side; mirror for the left). */
function plaza(d0: number, d1: number, x0: number, x1: number, seed: number): BufferGeometry {
  const r = rand(seed);
  const g = new Geo();
  g.add(new BoxGeometry(x1 - x0, 0.3, d1 - d0), STONE.mortar, { at: [(x0 + x1) / 2, -0.2, -(d0 + d1) / 2] });
  const s = 1.25;
  for (let d = d0; d < d1 - 0.1; d += s) {
    const off = (Math.floor((d - d0) / s) % 2) * 0.6;
    for (let x = x0 - off; x < x1 - 0.1; x += s * 1.4) {
      const xa = Math.max(x0, x);
      const xb = Math.min(x1, x + s * 1.4);
      if (xb - xa < 0.3) continue;
      const colr = STONE.pave[Math.floor(r() * STONE.pave.length)];
      const k = 0.9 + r() * 0.12;
      g.add(new BoxGeometry(xb - xa - 0.035, 0.14, s - 0.035), colr, {
        at: [(xa + xb) / 2, -0.07 + (r() - 0.5) * 0.01, -(d + s / 2)],
        paint: (x2, y2, z2, nx, ny, nz, out) => {
          weather(-0.2, 0.3, seed)(x2, y2, z2, nx, ny, nz, out);
          out.multiplyScalar(k * (ny > 0.5 ? 1 : 0.7));
        },
      });
    }
  }
  return g.build();
}
