import { Group, Mesh, type Material, type Object3D } from 'three';
import { Tuning } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import { ObjectPool } from '../core/ObjectPool';
import type { FrameTime, System } from '../core/System';
import { CAR_GAP, CAR_LENGTH } from '../graphics/TrainFactory';
import type { WorldMaterials } from '../render/Materials';
import type { BiomeDirector } from './BiomeDirector';
import type { BuiltMesh, SegmentTemplate } from './SegmentTemplates';

const MAX_CARS_PER_SEGMENT = 6;

function materialsFor(b: BuiltMesh, mats: WorldMaterials): Material[] {
  return b.keys.map((k) => mats[k]);
}

class Segment {
  readonly group = new Group();
  readonly near: Mesh;
  readonly far: Mesh;
  readonly fx: Mesh;
  readonly cars: Object3D[] = [];
  startD = 0;
  template: SegmentTemplate | null = null;

  constructor(
    t: SegmentTemplate,
    private readonly mats: WorldMaterials,
    createCar: () => Object3D,
  ) {
    this.near = new Mesh(t.near.geometry, materialsFor(t.near, mats));
    this.far = new Mesh(t.far.geometry, materialsFor(t.far, mats));
    this.fx = new Mesh(t.fx.geometry, materialsFor(t.fx, mats));
    this.near.receiveShadow = true;
    this.far.receiveShadow = true;
    this.fx.renderOrder = 10;
    // Curved-world displacement happens on the GPU, so CPU bounds are wrong far away.
    for (const m of [this.near, this.far, this.fx]) {
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      this.group.add(m);
    }
    for (let i = 0; i < MAX_CARS_PER_SEGMENT; i++) {
      const c = createCar();
      c.visible = false;
      this.cars.push(c);
      this.group.add(c);
    }
    this.group.visible = false;
  }

  setTemplate(t: SegmentTemplate): void {
    this.template = t;
    this.near.geometry = t.near.geometry;
    this.near.material = materialsFor(t.near, this.mats);
    this.far.geometry = t.far.geometry;
    this.far.material = materialsFor(t.far, this.mats);
    this.fx.geometry = t.fx.geometry;
    this.fx.material = materialsFor(t.fx, this.mats);
    let ci = 0;
    for (const slot of t.trains) {
      for (let k = 0; k < slot.cars && ci < this.cars.length; k++, ci++) {
        const car = this.cars[ci];
        car.visible = true;
        car.position.set(slot.x, 0, -(slot.z + k * (CAR_LENGTH + CAR_GAP) + CAR_LENGTH / 2));
      }
    }
    for (; ci < this.cars.length; ci++) this.cars[ci].visible = false;
  }

  private shadowState: boolean | null = null;

  setCastShadow(on: boolean): void {
    if (this.shadowState === on) return;
    this.shadowState = on;
    this.near.castShadow = on;
    for (const c of this.cars) {
      c.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh) return;
        if (m.userData.castsShadow === undefined) m.userData.castsShadow = m.castShadow;
        m.castShadow = on && m.userData.castsShadow;
      });
    }
  }
}

/**
 * Endless scrolling track. Segments are pooled; a recycled segment swaps to the template the
 * BiomeDirector picks for its distance (district look, or a warp-tunnel half; never the same variant
 * twice in a row). Only segments inside the sun's shadow frustum cast shadows.
 */
export class TrackSystem implements System {
  readonly name = 'track';
  private readonly pool: ObjectPool<Segment>;
  private nextStartD = 0;
  private lastVariant = '';

  constructor(
    private readonly ctx: GameContext,
    private readonly director: BiomeDirector,
  ) {
    const first = director.templates[0][0];
    const cap = Tuning.world.segmentsAhead + Tuning.world.segmentsBehind + 2;
    const createCar = (): Object3D => ctx.gfx.trains.createCar();
    this.pool = new ObjectPool<Segment>(
      () => {
        const s = new Segment(first, ctx.gfx.materials, createCar);
        ctx.rc.scene.add(s.group);
        return s;
      },
      cap,
      (s) => (s.group.visible = true),
      (s) => (s.group.visible = false),
    );
    this.reset(ctx);
  }

  reset(ctx: GameContext): void {
    this.pool.releaseAll();
    const L = Tuning.world.segmentLength;
    const D = ctx.run.distance;
    this.nextStartD = Math.floor(D / L) * L - L * Tuning.world.segmentsBehind;
    this.lastVariant = '';
    this.fill(D);
    this.place(D);
  }

  private pickTemplate(startD: number): SegmentTemplate {
    const t = this.director.templateFor(startD, this.ctx.rng, this.lastVariant);
    this.lastVariant = t.variant;
    return t;
  }

  private fill(distance: number): void {
    const L = Tuning.world.segmentLength;
    const horizon = distance + L * Tuning.world.segmentsAhead;
    const active = this.pool.active;
    for (let i = active.length - 1; i >= 0; i--) {
      const s = active[i];
      if (s.startD + L < distance - L * Tuning.world.segmentsBehind) this.pool.release(s);
    }
    while (this.nextStartD < horizon) {
      const s = this.pool.acquire();
      if (!s) break;
      s.setTemplate(this.pickTemplate(this.nextStartD));
      s.startD = this.nextStartD;
      this.nextStartD += L;
    }
  }

  private place(distance: number): void {
    const L = Tuning.world.segmentLength;
    const active = this.pool.active;
    for (let i = 0; i < active.length; i++) {
      const s = active[i];
      s.group.position.z = -(s.startD - distance);
      // Fully behind the camera → skip drawing (kept pooled for the recycle margin).
      s.group.visible = s.startD + L > distance - Tuning.camera.distance - 2;
      // Shadow frustum spans roughly 20 m behind to 35 m ahead of the runner.
      s.setCastShadow(s.startD < distance + 38 && s.startD + L > distance - 22);
    }
  }

  frameUpdate(ctx: GameContext, _t: FrameTime): void {
    const d = ctx.run.distance;
    this.fill(d);
    this.place(d);
  }
}
