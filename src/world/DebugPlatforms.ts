import { Group, Mesh } from 'three';
import { laneX } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { MultiBuilder } from './GeometryKit';
import type { SurfaceProvider } from './SurfaceQuery';

const RAMP = 7;
const TOP = 18;
const H = 1.6;
const HALF_W = 1.1;

interface Platform {
  lane: number;
  startD: number;
  mesh: Group;
}

/**
 * `?debug=platforms` — ramped raised blocks with a sheer drop at the end. Exercises ground following,
 * running off ledges (coyote time), landing and buffered jumps before Phase 2's real obstacles exist.
 */
export class DebugPlatforms implements System, SurfaceProvider {
  readonly name = 'debugPlatforms';
  private readonly items: Platform[] = [];
  private nextD = 60;

  constructor(ctx: GameContext) {
    const b = new MultiBuilder();
    const slope = Math.atan2(H, RAMP);
    const rampLen = Math.hypot(H, RAMP);
    b.box('stripes', 2.2, 0.2, rampLen, 0, H / 2 - 0.1, -RAMP / 2, { rx: slope, ao: 0, uv: { mode: 'world', su: 0.5, sv: 0.25 } });
    b.rbox('concrete', 2.2, H, TOP, 0.15, 0, H / 2, -(RAMP + TOP / 2), { ao: 0.4 });
    const built = b.build();
    const mats = built.keys.map((k) => ctx.gfx.materials[k]);
    for (let i = 0; i < 5; i++) {
      const g = new Group();
      const m = new Mesh(built.geometry, mats);
      m.frustumCulled = false;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
      g.visible = false;
      ctx.rc.scene.add(g);
      this.items.push({ lane: 1, startD: -1e9, mesh: g });
    }
    ctx.surfaces.add(this);
  }

  reset(): void {
    this.nextD = 60;
    for (const p of this.items) {
      p.startD = -1e9;
      p.mesh.visible = false;
    }
  }

  frameUpdate(ctx: GameContext, _t: FrameTime): void {
    const d = ctx.run.distance;
    for (const p of this.items) {
      if (p.startD + RAMP + TOP < d - 20 && this.nextD < d + 260) {
        p.startD = this.nextD;
        p.lane = ctx.rng.int(0, 2);
        this.nextD += ctx.rng.range(45, 70);
      }
      p.mesh.visible = p.startD > -1e8;
      p.mesh.position.set(laneX(p.lane), 0, -(p.startD - d));
    }
  }

  sampleGround(x: number, d: number, halfWidth: number, maxY: number): number {
    let best = -Infinity;
    for (const p of this.items) {
      const lx = laneX(p.lane);
      if (x + halfWidth < lx - HALF_W || x - halfWidth > lx + HALF_W) continue;
      const u = d - p.startD;
      if (u < 0 || u > RAMP + TOP) continue;
      const h = u < RAMP ? (H * u) / RAMP : H;
      if (h <= maxY && h > best) best = h;
    }
    return best;
  }
}
