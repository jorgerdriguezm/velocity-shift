import { BufferAttribute, BufferGeometry as BG, Color, ConeGeometry, Vector3, type BufferGeometry, type Material, type Object3D } from 'three';
import { blob, softenNormals } from '../art/Kit';
import { fbm } from '../art/Noise';
import { rockFormation, type RockAsset } from '../art/Rocks';
import { blossomTree, cypress, oak, shrub, stonePine, type PlantAsset } from '../art/Trees';
import { hash1 } from '../core/MathUtil';
import type { FrameTime, GameContext, System } from '../core/Types';
import { Batch } from '../render/Batch';
import { WorldUniforms } from '../render/CurvedWorld';
import { Geo } from '../render/Geo';
import { Mats } from '../render/Materials';
import type { Renderer } from '../render/Renderer';
import type { SunwaterKit } from '../graphics/SunwaterKit';
import { PLAN } from './Plan';
import { CloudMap } from './Sky';
import { FAR_AQ, World } from './World';

/** The procedural scenery takes over from the authored landscape here. */
const WILD = PLAN.wild;
const SLOT = 13;
const MESA_STEP = 52;
const RIDGE_STEP = 190;
const VIEW = 560;

/** Several instanced parts that always share one transform (bark + leaves, …). */
class PropBatch {
  private readonly parts: Batch[];

  constructor(rc: Renderer, parts: { geo: BufferGeometry; mat: Material }[], capacity: number, cast = false) {
    this.parts = parts.map((p) => {
      const b = new Batch(p.geo, p.mat, capacity, { cast, receive: true });
      rc.scene.add(b.mesh);
      return rc.batches.add(b);
    });
  }

  put(x: number, y: number, z: number, s: number, ry: number, sy = s): void {
    for (const b of this.parts) b.put(x, y, z, s, sy, s, ry);
  }
}

const plantParts = (p: PlantAsset): { geo: BufferGeometry; mat: Material }[] =>
  p.bark ? [{ geo: p.bark, mat: Mats.bark }, { geo: p.leaves, mat: Mats.foliage }] : [{ geo: p.leaves, mat: Mats.foliage }];

/** Soft cumulus: lobes of white, shaded cooler underneath and warmer on the sun side. */
function cloud(seed: number): BufferGeometry {
  const g = new Geo();
  const lobes = 7;
  for (let i = 0; i < lobes; i++) {
    const u = i / (lobes - 1) - 0.5;
    const r = 0.55 + (1 - Math.abs(u) * 1.6) * 0.5 + hash1(seed + i) * 0.2;
    g.add(blob(r, 2, seed + i * 0.3, 0.12, 1.2), 0xffffff, {
      at: [u * 3.2, r * 0.35 + hash1(seed * 3 + i) * 0.3, (hash1(seed * 7 + i) - 0.5) * 0.8],
      scale: [1.15, 0.8, 1],
      paint: (_x, y, _z, nx, ny, _nz, out) => {
        const lit = 0.84 + Math.max(0, ny) * 0.12 + Math.max(0, -nx) * 0.06;
        out.setRGB(lit, lit * 0.99, lit * 0.97);
        if (y < 0.25) out.multiplyScalar(0.86 + y * 0.4);
      },
    });
  }
  const b = g.build();
  softenNormals(b, new Vector3(0, 0.3, 0), 0.5, 1.4);
  return b;
}

/**
 * Phase 4: a towering cumulus for the horizon (the concept's): a broad flat-bottomed base and stacked,
 * narrowing heads, sunlit on top and on the sun side, blue-grey underneath. Unit-ish size, ~3 wide, ~3 tall.
 */
function cumulus(seed: number): BufferGeometry {
  const g = new Geo();
  const tiers = [
    { y: 0.35, w: 3.0, n: 6, r: 0.62 },
    { y: 1.05, w: 2.2, n: 5, r: 0.66 },
    { y: 1.75, w: 1.4, n: 3, r: 0.62 },
    { y: 2.35, w: 0.7, n: 2, r: 0.5 },
  ];
  let k = 0;
  for (const t of tiers)
    for (let i = 0; i < t.n; i++) {
      const u = t.n === 1 ? 0 : i / (t.n - 1) - 0.5;
      const r = t.r * (0.85 + hash1(seed + k * 1.3) * 0.35);
      g.add(blob(r, 2, seed + k * 0.37, 0.14, 1.2), 0xffffff, {
        at: [u * t.w + (hash1(seed * 5 + k) - 0.5) * 0.3, t.y + hash1(seed * 3 + k) * 0.2, (hash1(seed * 7 + k) - 0.5) * 0.6],
        scale: [1.1, 0.95, 1],
        paint: (x, y, _z, nx, ny, _nz, out) => {
          const lit = 0.8 + Math.max(0, ny) * 0.16 + Math.max(0, -nx) * 0.07 + Math.min(1, y / 2.6) * 0.06;
          out.setRGB(lit, lit * 0.99, lit * 0.97);
          if (y < 0.3) out.setRGB(0.74 + y * 0.3, 0.78 + y * 0.3, 0.86 + y * 0.2);
          void x;
        },
      });
      k++;
    }
  const b = g.build();
  softenNormals(b, new Vector3(0, 1.2, 0), 0.5, 1.6);
  return b;
}

/**
 * Phase 4: a far range of mountains for the horizon: one long silhouette (x −1 … 1, y 0 … ~1), its slopes
 * lighter toward the sun (left) and paler toward the peaks, blue-green as the concept's distant hills.
 */
function mountainRange(seed: number, base: number, peak: number): BufferGeometry {
  const N = 220;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const lo = new Color(base);
  const hi = new Color(peak);
  const c = new Color();
  const h = (x: number): number => {
    const ridge = 1 - Math.abs(fbm(x * 3.1 + seed, seed * 0.7, 0.3, 4));
    return 0.18 + 0.55 * ridge * ridge * (0.6 + 0.4 * Math.sin(x * 2.2 + seed)) + 0.12 * fbm(x * 11 + seed, 1.3, seed, 2);
  };
  for (let i = 0; i <= N; i++) {
    const x = -1 + (2 * i) / N;
    const y = Math.max(0.06, h(x));
    const dy = h(x + 0.004) - h(x - 0.004);
    const sun = Math.max(-1, Math.min(1, -dy * 40));
    for (const [yy, t] of [[-0.25, 0], [y * 0.55, 0.45], [y, 1]] as const) {
      pos.push(x, yy, 0);
      c.copy(lo).lerp(hi, t * 0.8).multiplyScalar(1 + sun * 0.08 * t);
      col.push(c.r, c.g, c.b);
    }
    if (i < N) {
      const a = i * 3;
      for (let j = 0; j < 2; j++) idx.push(a + j, a + 3 + j, a + 4 + j, a + j, a + 4 + j, a + 1 + j);
    }
  }
  const g = new BG();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.setAttribute('glow', new BufferAttribute(new Float32Array(pos.length / 3), 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

function bird(): BufferGeometry {
  const g = new Geo();
  for (const s of [-1, 1]) g.add(new ConeGeometry(0.16, 0.9, 3), 0x2a3a3a, { at: [s * 0.42, 0.14, 0], rot: [0, 0, s * (Math.PI / 2 - 0.32)], scale: [1, 1, 2.2] });
  g.add(new ConeGeometry(0.09, 0.5, 4), 0x2a3a3a, { rot: [-Math.PI / 2, 0, 0] });
  return g.build();
}

/**
 * Everything beyond the course: the authored landscape of the opening (built once, moved as one
 * group), and past it an endless procedural canyon made from the same trees, rocks and spires —
 * each prop's place a pure function of its slot along the track, so nothing is stored.
 */
export class Scenery implements System {
  readonly name = 'scenery';
  readonly world: World;
  /** (Null while the piece is on its way: the canyon begins 740 m out.) */
  private readonly spires: (PropBatch | null)[];
  /** Where plants can grow on each spire and mesa (Phase 4 refinement: the canyon's walls are planted, not bare). */
  private readonly spireLedges: Vector3[][];
  private readonly mesaLedges: Vector3[][];
  private readonly crowns: PropBatch[];
  private readonly shrubs: PropBatch;
  private readonly mesas: (PropBatch | null)[];
  private readonly ridges: PropBatch;
  private readonly clouds: Batch;
  private readonly towers: Batch;
  private readonly ranges: Batch[];
  private readonly birds: Batch;
  private time = 0;

  constructor(
    private readonly rc: Renderer,
    private readonly kit: SunwaterKit | null,
    study: Object3D | null = null,
  ) {
    this.world = new World(kit, study);
    rc.scene.add(this.world.root);
    // Phase 7: the canyon's spires, mesas, trees and hills are the valley's own models; what is built in code stands in
    // only if that file did not load.
    const of = (name: string, lod = ''): { geo: BufferGeometry; mat: Material }[] | null => (kit?.here(name + lod) ? kit.get(name + lod)!.parts : null);
    const grown = (name: string, make: () => PlantAsset): PropBatch => new PropBatch(rc, of(name, '_LOD1') ?? plantParts(make()), 260);
    const rock = (name: string, make: () => RockAsset, n: number): { batch: PropBatch | null; ledges: Vector3[] } => {
      if (kit?.has(name) && !kit.here(name)) return { batch: null, ledges: [] };
      const parts = of(name);
      const r = parts ? null : make();
      return { batch: new PropBatch(rc, parts ?? [{ geo: r!.geo, mat: Mats.rock }], n), ledges: r?.ledges ?? [] };
    };
    const spires = [
      rock('Spire7_A', () => rockFormation(201, 14, 52, 13, { strata: 5, inset: 0.16, taper: 0.5, block: 0.6, cap: 0.86 }), 60),
      rock('Spire7_B', () => rockFormation(202, 18, 48, 16, { strata: 4, inset: 0.2, taper: 0.55, block: 0.5, cap: 0.84 }), 60),
    ];
    this.spires = spires.map((r) => r.batch);
    this.spireLedges = spires.map((r) => r.ledges);
    this.crowns = [grown('Oak7_A', () => oak(211, 1)), grown('Pine7', () => stonePine(212, 1)), grown('Cypress7', () => cypress(213, 1)), grown('Bloom7_A', () => blossomTree(214, 1))];
    this.shrubs = new PropBatch(rc, of('Shrub7_B', '_LOD1') ?? plantParts(shrub(221, 1.3, 0.4)), 420);
    const mesas = [
      rock('Mesa7_A', () => rockFormation(231, 40, 100, 34, { strata: 6, inset: 0.12, taper: 0.3, block: 0.5, detail: 3 }), 40),
      rock('Mesa7_B', () => rockFormation(232, 48, 110, 40, { strata: 5, inset: 0.15, taper: 0.4, block: 0.55, detail: 3 }), 40),
    ];
    this.mesas = mesas.map((r) => r.batch);
    this.mesaLedges = mesas.map((r) => r.ledges);
    const hill = of('Ridge7_A')?.[0].geo ?? rockFormation(241, 180, 140, 110, { strata: 4, inset: 0.12, taper: 0.6, block: 0.7, detail: 3 }).geo;
    this.ridges = new PropBatch(rc, [{ geo: hill, mat: Mats.far }], 16);
    this.clouds = rc.batches.add(new Batch(cloud(7), Mats.cloud, 18, { receive: false }));
    rc.scene.add(this.clouds.mesh);
    // Phase 4: towering cumulus over a far blue range, behind everything (the concept's horizon).
    this.towers = rc.batches.add(new Batch(cumulus(11), Mats.cloud, 8, { receive: false, free: true }));
    rc.scene.add(this.towers.mesh);
    this.ranges = [mountainRange(3.1, 0x4f7f8c, 0x9dbccb), mountainRange(7.7, 0x6f97a6, 0xb4cbd8)].map((geo) => {
      const b = rc.batches.add(new Batch(geo, Mats.range, 4, { receive: false, free: true }));
      rc.scene.add(b.mesh);
      return b;
    });
    this.birds = rc.batches.add(new Batch(bird(), Mats.unlit, 12, { receive: false }));
    rc.scene.add(this.birds.mesh);
  }

  /** A pack of models has landed: whatever was laid out for them stands up. */
  *arrive(): Generator<void> {
    yield* this.world.arrive();
    const stand = (into: (PropBatch | null)[], base: string, n: number): void =>
      into.forEach((b, i) => {
        const name = `${base}_${'AB'[i]}`;
        if (!b && this.kit?.here(name)) into[i] = new PropBatch(this.rc, this.kit.get(name)!.parts, n);
      });
    stand(this.spires, 'Spire7', 60);
    stand(this.mesas, 'Mesa7', 40);
  }

  reset(): void {
    this.world.reset();
  }

  /** Up to `n` plants on a rock's ledges (rock placed at x, y, z, scale s / sy, turned ry), none below `minY`. */
  private plant(ledges: Vector3[], id: number, x: number, y: number, z: number, s: number, sy: number, ry: number, n: number, minY: number): void {
    if (!ledges.length) return;
    const c = Math.cos(ry);
    const sn = Math.sin(ry);
    for (let i = 0; i < n; i++) {
      const p = ledges[Math.floor(hash1(id * 3.17 + i * 1.31) * ledges.length)];
      const wy = y + p.y * sy;
      if (wy < minY) continue;
      const wx = x + (p.x * c + p.z * sn) * s;
      const wz = z + (-p.x * sn + p.z * c) * s;
      const h = hash1(id * 5.1 + i * 2.7);
      if (h < 0.45) this.shrubs.put(wx, wy - 0.2, wz, 1.1 + h * 2, h * 40);
      else this.crowns[h < 0.62 ? 3 : h < 0.82 ? 0 : 1].put(wx, wy - 0.3, wz, 0.65 + (h - 0.45) * 0.8, h * 30);
    }
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    this.time += t.realDt;
    const time = this.time;
    WorldUniforms.uTime.value = time % 1000;
    const D = ctx.run.distance;
    this.world.update(D, time, t.dt);

    // ---- Procedural canyon ---------------------------------------------------------------------
    if (D + VIEW > WILD) {
      const p0 = Math.max(Math.floor(WILD / SLOT), Math.floor((D - 40) / SLOT));
      const p1 = Math.floor((D + 340) / SLOT);
      for (let k = p0; k <= p1; k++)
        for (let side = -1; side <= 1; side += 2) {
          const id = k * 2 + (side > 0 ? 1 : 0);
          if (hash1(id * 1.37) < 0.32) continue;
          const d = k * SLOT + hash1(id * 2.9) * 6;
          // Clear of the far aqueduct's run, east of the route (World.FAR_AQ).
          if (side > 0 && Math.abs(d - FAR_AQ.d) < 14) continue;
          const x = side * (11 + hash1(id * 5.3) * 16);
          const s = 0.8 + hash1(id * 3.3) * 0.5;
          const sy = 0.9 + hash1(id * 7.7) * 0.25;
          const ry = hash1(id * 4.1) * 6.283;
          const base = -44 * sy - 1.5 - hash1(id * 8.1) * 5;
          this.spires[id & 1]?.put(x, base, D - d, s, ry, sy);
          // (Where the rock's own turf lies: the valley's models are not as tall as the ones built in code.)
          const top = base + (this.spireLedges[0].length ? (id & 1 ? 48 * 0.84 : 52 * 0.86) * sy - 2.2 : (id & 1 ? 40.6 : 45.2) * sy);
          this.crowns[Math.floor(hash1(id * 6.6) * 3)].put(x, top, D - d, 0.8 + hash1(id * 9.1) * 0.4, ry);
          if (hash1(id * 2.2) > 0.4) this.shrubs.put(x + 2.4 * s, top + 0.2, D - d + 1.5, 0.9, ry);
          // Phase 4 refinement: green on the spire's own ledges, thickest on its upper half, a flowering tree
          // now and then, so the walls of the canyon are planted rather than bare.
          this.plant(this.spireLedges[id & 1], id, x, base, D - d, s, sy, ry, 5, base + 14 * sy);
        }
      // The first mesas stand back from the court and well out to the sides, so none rises behind the dome.
      const m0 = Math.max(Math.ceil((WILD + 40) / MESA_STEP), Math.floor((D - 80) / MESA_STEP));
      const m1 = Math.floor((D + VIEW) / MESA_STEP);
      for (let k = m0; k <= m1; k++)
        for (let j = 0; j < 2; j++) {
          const id = k * 2 + j;
          const side = j ? 1 : -1;
          const d = k * MESA_STEP + hash1(id * 4.7) * 26;
          const x = side * (60 + hash1(id * 3.1) * 70 + Math.max(0, 1 - (d - WILD) / 320) * 60);
          const s = 0.9 + hash1(id * 6.1) * 0.6;
          const my = -82 + hash1(id * 8.9) * 14;
          const msy = s * (0.85 + hash1(id * 2.1) * 0.3);
          this.mesas[id & 1]?.put(x, my, D - d, s, hash1(id) * 6.283, msy);
          this.plant(this.mesaLedges[id & 1], id + 7, x, my, D - d, s, msy, hash1(id) * 6.283, 9, -30);
        }
      const r0 = Math.floor((D + 200) / RIDGE_STEP);
      for (let k = r0; k <= r0 + 4; k++)
        for (const side of [-1, 1]) {
          const id = k * 2 + (side > 0 ? 1 : 0);
          const s = 1.4 + hash1(id * 3.7) * 0.8;
          this.ridges.put(side * (260 + hash1(id * 5.9) * 200), -95, D - k * RIDGE_STEP - 300, s, hash1(id) * 6.283, s * 0.8);
        }
    }

    // ---- Sky -------------------------------------------------------------------------------------
    // (Phase 7 paints its clouds on the sky itself; these stand in only if that picture did not load.)
    const painted = ((CloudMap.value.image as { width?: number } | null)?.width ?? 0) > 8;
    for (let i = 0; i < 12; i++) {
      const span = 3600;
      const x = ((((hash1(i * 3.3) * span + time * (2 + hash1(i * 1.7) * 3)) % span) + span) % span) - span / 2;
      const s = 30 + hash1(i * 5.9) * 42;
      if (!painted) this.clouds.put(x, 90 + hash1(i * 7.1) * 160, -900 - hash1(i * 9.7) * 1200, s, s * 0.7, s * 0.8, hash1(i) * 3);
    }
    // The far range: a nearer, darker one and a paler one behind it; the towers stand behind both.
    // (Inside the camera's 2600 m far plane.)
    this.ranges[0].put(-500, -20, -1850, 2200, 430, 1);
    this.ranges[1].put(700, -20, -2300, 2800, 600, 1);
    for (let i = 0; i < 5; i++) {
      const x = -1700 + i * 850 + (hash1(i * 4.1) - 0.5) * 300 + Math.sin(time * 0.01 + i) * 40;
      const s = 70 + hash1(i * 2.3) * 50;
      if (!painted) this.towers.put(x, 70 + hash1(i * 6.1) * 40, -2380 - hash1(i * 8.3) * 120, s, s * (0.9 + hash1(i) * 0.3), s * 0.7, 0);
    }
    for (let i = 0; i < 7; i++) {
      const a = time * 0.2 + i * 0.25 + hash1(i) * 0.3;
      const r = 50 + (i % 3) * 6;
      const flap = Math.sin(time * 7 + i * 1.9);
      this.birds.put(-30 + Math.cos(a) * r, 22 + Math.sin(a * 2 + i) * 2 + (i % 4), -140 + Math.sin(a) * r * 0.55, 1.3, 1.3 * (0.25 + flap * 0.9), 1.3, -a);
    }
  }
}
