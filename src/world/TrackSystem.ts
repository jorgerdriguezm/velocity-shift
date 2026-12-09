import { Group, Mesh, type Material } from 'three';
import { Tuning } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import { ObjectPool } from '../core/ObjectPool';
import type { FrameTime, System } from '../core/System';
import { CAR_GAP, CAR_LENGTH } from '../graphics/TrainFactory';
import type { WorldMaterials } from '../render/Materials';
import type { BiomeDirector } from './BiomeDirector';
import type { BuiltMesh, SegmentTemplate } from './SegmentTemplates';

/** Glass / additive light pools are only drawn this far ahead (bloom carries the glow beyond). */
const FX_RANGE = 130;

function materialsFor(b: BuiltMesh, mats: WorldMaterials): Material[] {
  return b.keys.map((k) => mats[k]);
}

/** One pooled stretch of track: a single atlas mesh (+ a small see-through fx mesh up close). */
class Segment {
  readonly group = new Group();
  readonly main: Mesh;
  readonly fx: Mesh;
  startD = 0;
  template: SegmentTemplate;
  hasFx = false;

  constructor(
    t: SegmentTemplate,
    private readonly mats: WorldMaterials,
  ) {
    this.template = t;
    this.main = new Mesh(t.main.geometry, mats.world);
    this.fx = new Mesh(t.fx.geometry, materialsFor(t.fx, mats));
    this.main.receiveShadow = true;
    this.fx.renderOrder = 10;
    // Curved-world displacement happens on the GPU, so CPU bounds are wrong far away.
    for (const m of [this.main, this.fx]) {
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      this.group.add(m);
    }
    this.group.visible = false;
    this.setTemplate(t);
  }

  setTemplate(t: SegmentTemplate): void {
    this.template = t;
    this.main.geometry = t.main.geometry;
    this.fx.geometry = t.fx.geometry;
    this.fx.material = materialsFor(t.fx, this.mats);
    this.hasFx = t.fx.keys.length > 0;
  }
}

/**
 * Endless scrolling track. Segments are pooled; a recycled segment swaps to the template the
 * BiomeDirector picks for its distance (district look, or a warp-tunnel half; never the same variant
 * twice in a row). Only segments inside the sun's shadow frustum cast shadows. Parked trains are
 * pushed into the shared instanced car batch every frame.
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
    this.pool = new ObjectPool<Segment>(
      () => {
        const s = new Segment(first, ctx.gfx.materials);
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
    const trains = this.ctx.gfx.trains;
    for (let i = 0; i < active.length; i++) {
      const s = active[i];
      const z = -(s.startD - distance);
      s.group.position.z = z;
      // Fully behind the camera → skip drawing (kept pooled for the recycle margin).
      // (The home camera looks back up the line, so nothing is "behind" it there.)
      const visible = this.ctx.run.menu > 0 || s.startD + L > distance - Tuning.camera.distance - 2;
      s.group.visible = visible;
      if (!visible) continue;
      // Shadow frustum spans roughly 20 m behind to 35 m ahead of the runner.
      const shadow = s.startD < distance + 38 && s.startD + L > distance - 22;
      s.main.castShadow = shadow;
      s.fx.visible = s.hasFx && s.startD < distance + FX_RANGE;
      const slots = s.template.trains;
      for (let j = 0; j < slots.length; j++) {
        const slot = slots[j];
        for (let k = 0; k < slot.cars; k++) {
          trains.pushCar(slot.x, 0, z - (slot.z + k * (CAR_LENGTH + CAR_GAP) + CAR_LENGTH / 2), 0, 0, 0, shadow);
        }
      }
    }
  }

  frameUpdate(ctx: GameContext, _t: FrameTime): void {
    const d = ctx.run.distance;
    this.fill(d);
    this.place(d);
  }
}
