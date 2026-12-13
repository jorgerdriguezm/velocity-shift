import { ConeGeometry, Vector3, type BufferGeometry, type Material, type Object3D } from 'three';
import { blob, softenNormals } from '../art/Kit';
import { rockFormation } from '../art/Rocks';
import { cypress, oak, shrub, stonePine, type PlantAsset } from '../art/Trees';
import { hash1 } from '../core/MathUtil';
import type { FrameTime, GameContext, System } from '../core/Types';
import { Batch } from '../render/Batch';
import { WorldUniforms } from '../render/CurvedWorld';
import { Geo } from '../render/Geo';
import { Mats } from '../render/Materials';
import type { Renderer } from '../render/Renderer';
import type { SunwaterKit } from '../graphics/SunwaterKit';
import { PLAN } from './Plan';
import { World } from './World';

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
  private readonly spires: PropBatch[];
  private readonly crowns: PropBatch[];
  private readonly shrubs: PropBatch;
  private readonly mesas: PropBatch[];
  private readonly ridges: PropBatch;
  private readonly clouds: Batch;
  private readonly birds: Batch;
  private time = 0;

  constructor(rc: Renderer, kit: SunwaterKit | null, study: Object3D | null = null) {
    this.world = new World(kit, study);
    this.world.onRaise = () => rc.warm(this.world.root);
    rc.scene.add(this.world.root);
    this.spires = [rockFormation(201, 14, 52, 13, { strata: 5, inset: 0.16, taper: 0.5, block: 0.6, cap: 0.86 }), rockFormation(202, 18, 48, 16, { strata: 4, inset: 0.2, taper: 0.55, block: 0.5, cap: 0.84 })].map(
      (r) => new PropBatch(rc, [{ geo: r.geo, mat: Mats.rock }], 60),
    );
    this.crowns = [oak(211, 1), stonePine(212, 1), cypress(213, 1)].map((p) => new PropBatch(rc, plantParts(p), 60));
    this.shrubs = new PropBatch(rc, plantParts(shrub(221, 1.3, 0.4)), 120);
    this.mesas = [rockFormation(231, 40, 100, 34, { strata: 6, inset: 0.12, taper: 0.3, block: 0.5, detail: 3 }), rockFormation(232, 48, 110, 40, { strata: 5, inset: 0.15, taper: 0.4, block: 0.55, detail: 3 })].map(
      (r) => new PropBatch(rc, [{ geo: r.geo, mat: Mats.rock }], 40),
    );
    this.ridges = new PropBatch(rc, [{ geo: rockFormation(241, 180, 140, 110, { strata: 4, inset: 0.12, taper: 0.6, block: 0.7, detail: 3 }).geo, mat: Mats.far }], 16);
    this.clouds = rc.batches.add(new Batch(cloud(7), Mats.cloud, 18, { receive: false }));
    rc.scene.add(this.clouds.mesh);
    this.birds = rc.batches.add(new Batch(bird(), Mats.unlit, 12, { receive: false }));
    rc.scene.add(this.birds.mesh);
  }

  reset(): void {
    this.world.reset();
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
          const x = side * (11 + hash1(id * 5.3) * 16);
          const s = 0.8 + hash1(id * 3.3) * 0.5;
          const sy = 0.9 + hash1(id * 7.7) * 0.25;
          const ry = hash1(id * 4.1) * 6.283;
          const base = -44 * sy - 1.5 - hash1(id * 8.1) * 5;
          this.spires[id & 1].put(x, base, D - d, s, ry, sy);
          const top = base + (id & 1 ? 48 * 0.84 : 52 * 0.86) * sy - 2.2;
          this.crowns[Math.floor(hash1(id * 6.6) * 3)].put(x, top, D - d, 0.8 + hash1(id * 9.1) * 0.4, ry);
          if (hash1(id * 2.2) > 0.4) this.shrubs.put(x + 2.4 * s, top + 0.2, D - d + 1.5, 0.9, ry);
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
          this.mesas[id & 1].put(x, -82 + hash1(id * 8.9) * 14, D - d, s, hash1(id) * 6.283, s * (0.85 + hash1(id * 2.1) * 0.3));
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
    for (let i = 0; i < 12; i++) {
      const span = 3600;
      const x = ((((hash1(i * 3.3) * span + time * (2 + hash1(i * 1.7) * 3)) % span) + span) % span) - span / 2;
      const s = 30 + hash1(i * 5.9) * 42;
      this.clouds.put(x, 90 + hash1(i * 7.1) * 160, -900 - hash1(i * 9.7) * 1200, s, s * 0.7, s * 0.8, hash1(i) * 3);
    }
    for (let i = 0; i < 7; i++) {
      const a = time * 0.2 + i * 0.25 + hash1(i) * 0.3;
      const r = 50 + (i % 3) * 6;
      const flap = Math.sin(time * 7 + i * 1.9);
      this.birds.put(-30 + Math.cos(a) * r, 22 + Math.sin(a * 2 + i) * 2 + (i % 4), -140 + Math.sin(a) * r * 0.55, 1.3, 1.3 * (0.25 + flap * 0.9), 1.3, -a);
    }
  }
}
