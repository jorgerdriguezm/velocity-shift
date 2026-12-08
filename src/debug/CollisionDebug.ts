import { BufferAttribute, BufferGeometry, DynamicDrawUsage, LineBasicMaterial, LineSegments } from 'three';
import { Tuning } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import type { ObstacleSystem } from '../gameplay/ObstacleSystem';
import type { Obstacle } from '../gameplay/Obstacles';
import { applyCurvedWorld } from '../render/CurvedWorld';

const MAX_BOXES = 96;
const VERTS_PER_BOX = 24;

const COLORS: Record<Obstacle['kind'] | 'player' | 'hit', [number, number, number]> = {
  train: [0.25, 0.95, 1],
  ramp: [0.3, 1, 0.45],
  hurdle: [1, 0.85, 0.2],
  overhead: [1, 0.3, 0.85],
  wall: [0.4, 0.6, 1],
  rail: [0.9, 0.5, 1],
  player: [1, 1, 1],
  hit: [1, 0.15, 0.1],
};

/**
 * F4 / `?debug=collision`: draws every live hit-box (runtime inflation applied, curved like the
 * world) plus the runner's box, which flashes red on contact. Ramps are drawn as wedges.
 */
export class CollisionDebug implements System {
  readonly name = 'collisionDebug';
  private readonly lines: LineSegments;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private n = 0;

  constructor(
    ctx: GameContext,
    private readonly obstacles: ObstacleSystem,
  ) {
    const g = new BufferGeometry();
    this.pos = new Float32Array(MAX_BOXES * VERTS_PER_BOX * 3);
    this.col = new Float32Array(MAX_BOXES * VERTS_PER_BOX * 3);
    g.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    g.setAttribute('color', new BufferAttribute(this.col, 3).setUsage(DynamicDrawUsage));
    const m = applyCurvedWorld(new LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, fog: false }));
    this.lines = new LineSegments(g, m);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 100;
    this.lines.visible = ctx.debug.collision;
    ctx.rc.scene.add(this.lines);
  }

  toggle(ctx: GameContext): void {
    ctx.debug.collision = !ctx.debug.collision;
    this.lines.visible = ctx.debug.collision;
  }

  private seg(a: number[], b: number[], c: [number, number, number]): void {
    if (this.n >= MAX_BOXES * VERTS_PER_BOX - 2) return;
    for (const v of [a, b]) {
      const i = this.n++ * 3;
      this.pos[i] = v[0];
      this.pos[i + 1] = v[1];
      this.pos[i + 2] = v[2];
      this.col[i] = c[0];
      this.col[i + 1] = c[1];
      this.col[i + 2] = c[2];
    }
  }

  /** Box from x0..x1, y0..y1 and z0 (near) .. z1 (far); `y1far` lets the top slope (ramps). */
  private box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, c: [number, number, number], y1Near = y1): void {
    const P = (x: number, y: number, z: number): number[] => [x, y, z];
    const nb = [P(x0, y0, z0), P(x1, y0, z0), P(x1, y1Near, z0), P(x0, y1Near, z0)];
    const fb = [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)];
    for (let i = 0; i < 4; i++) {
      this.seg(nb[i], nb[(i + 1) % 4], c);
      this.seg(fb[i], fb[(i + 1) % 4], c);
      this.seg(nb[i], fb[i], c);
    }
  }

  frameUpdate(ctx: GameContext, _t: FrameTime): void {
    if (!ctx.debug.collision) return;
    this.n = 0;
    const D = ctx.run.distance;
    const inf = Tuning.obstacles.runtimeInflate;
    for (const o of this.obstacles.field.list) {
      const c = o.hit ? COLORS.hit : COLORS[o.kind];
      const z0 = -(o.d - inf - D);
      const z1 = -(o.d + o.len + inf - D);
      const hw = o.halfW + inf;
      if (o.kind === 'ramp') this.box(o.x - hw, o.x + hw, 0, o.top, z0, z1, c, 0);
      else this.box(o.x - hw, o.x + hw, o.bottom, o.top, z0, z1, c);
    }
    const p = ctx.player;
    const P = Tuning.player;
    const recent = this.obstacles.lastContact && ctx.run.simTime - this.obstacles.lastContact.at < 0.3;
    const hd = P.halfDepth;
    this.box(p.x - P.width / 2, p.x + P.width / 2, p.y, p.y + p.height, hd, -hd, recent ? COLORS.hit : COLORS.player);
    const g = this.lines.geometry;
    g.setDrawRange(0, this.n);
    (g.attributes.position as BufferAttribute).needsUpdate = true;
    (g.attributes.color as BufferAttribute).needsUpdate = true;
  }
}
