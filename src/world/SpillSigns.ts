import { LANE } from '../config/Tuning';
import type { FrameTime, GameContext, System } from '../core/Types';
import { clamp, hash1, smoothstep } from '../core/MathUtil';
import { CANOPY_AIR, Flight } from '../player/Flight';
import type { Batch } from '../render/Batch';
import { CROWN, SPILL, SpillWater, canopyX, canopyY, surfaceAt, wallTop, type SurfacePoint } from './Spillway';

/** The leaves of the stream: the pale aqua-white of the crossing's eddies (green is lost here, before all that planting). */
const LEAVES = 76;
const AIR: readonly (readonly [number, number, number])[] = [
  [0.8, 1.0, 1.02],
  [0.66, 0.96, 0.94],
  [0.5, 0.78, 0.2],
];
/** Where the stream begins on the water, where it leaves it, and where it ends. */
const FROM = 540;
const LEAVE = 551;
const TO = 610;
/** Seconds before she comes down at which her landing begins to show on the ground, and the leaves of its ring. */
const SOON = 2.1;
const RING = 8;
const STEP = 1 / 40;

/**
 * What the course says for itself along the spillway (Phase 6), in the words the crossing has already taught: green leaves
 * on the paving pulse the way to go, and leaves in the air show where a jump will be carried.
 *
 *   in      leaves on the paving run across to the sluice while its water does
 *   crest   leaves lift off the water at the brass ribs and stream to the crown; one in four goes on to the walkway
 *   down    while she glides, a ring of leaves closes on the spot where letting go would set her down
 *
 * It draws with the crossing's own two batches (idle by then), reads the game and changes nothing in it.
 */
export class SpillSigns implements System {
  readonly name = 'spill-signs';
  private readonly s: SurfacePoint = { x: 0, y: 0, tilt: 0 };
  /** Her flight, flown on ahead of her. */
  private readonly ahead = new Flight();
  private readonly at = { x: 0, y: 0, d: -1, t: 9 };
  private ring = 0;
  private time = 0;

  constructor(
    private readonly leaves: Batch,
    private readonly marks: Batch,
  ) {}

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const D = run.distance;
    const time = (this.time += t.dt);
    if (run.mode !== 'expedition' || D < SPILL.gate - 60 || D > 660) {
      this.ring = 0;
      return;
    }
    if (run.spill) {
      if (D < SPILL.arch) this.drawIn(D, time);
      if (D > SPILL.arch - 14 && D < TO) this.drawStream(ctx, D, time);
    }
    this.drawDown(ctx, D, time, t.dt);
  }

  /** Across the paving from wherever she runs, and up to the sluice. */
  private drawIn(D: number, time: number): void {
    const wet = smoothstep(SPILL.gate, SPILL.gate + 14, SpillWater.front);
    if (wet < 0.02) return;
    const put = (x: number, d: number, s: number, ry: number): void => {
      if (d < D + 1) return;
      const w = Math.max(0, Math.sin(time * 6 - d * 0.55)) * wet;
      this.marks.put(x, 0.035, D - d, s, 1, s * 1.05, ry);
      this.marks.tint(0.36 * wet + w * 0.5, 0.6 * wet + w * 0.38, 0.1 * wet + w * 0.14);
    };
    for (let l = 1; l > SPILL.lane; l--) for (const d of [471, 477.5, 484]) put(l * LANE - 0.75, d, 0.85, 1.05);
    for (let d = 469; d < 491; d += 2.9) put(SPILL.lane * LANE, d, 1.1, 0);
  }

  private drawStream(ctx: GameContext, D: number, time: number): void {
    const S = ctx.save.data.settings;
    const few = S.quality === 'performance' || S.shake < 0.75 || ctx.rc.lean;
    const n = few ? LEAVES >> 1 : LEAVES;
    const on = smoothstep(SPILL.arch, SPILL.arch + 16, SpillWater.front) * smoothstep(SPILL.arch - 14, SPILL.arch - 4, D);
    if (on < 0.02) return;
    for (let i = 0; i < n; i++) {
      const h = hash1(i * 3.7 + 11);
      const h2 = hash1(i * 9.1 + 5);
      const h3 = hash1(i * 5.3 + 3);
      // (Two in three turn back halfway: it is thickest where the jump is made.)
      const length = i % 3 ? 34 : TO - FROM;
      const q = (h + (time * (10 + 4 * h2)) / length) % 1;
      const d = FROM + q * length;
      const z = D - d;
      if (z > 1) continue;
      // Up the wall to the lip while there is a wall; then with the air over it.
      const top = wallTop(Math.min(d, SPILL.lift1));
      surfaceAt(Math.min(d, SPILL.lift1), top * (0.35 + 0.6 * smoothstep(FROM, LEAVE, d)), this.s);
      const up = smoothstep(LEAVE - 3, LEAVE + 17, d);
      const across = i % 4 === 0 ? 0 : CROWN.x * smoothstep(576, CROWN.d - 2, d);
      const a = h3 * 6.283 + d * 0.18 + time * 0.6;
      const r = (0.25 + 0.75 * h2) * (0.4 + 0.6 * up);
      const x = this.s.x + (canopyX(d) + across - this.s.x) * up + Math.cos(a) * r;
      const y = this.s.y + 0.25 + (canopyY(d, across) + 0.9 - this.s.y - 0.25) * up + Math.sin(a) * r * 0.7;
      const ends = smoothstep(0, 0.09, q) * (1 - smoothstep(0.88, 1, q));
      const near = smoothstep(-1, -6, z);
      const size = (0.4 + 0.34 * h3) * (1 + 1.1 * smoothstep(-10, -48, z)) * ends * near * on;
      if (size < 0.02) continue;
      this.leaves.putR(x, y, z, size, size, size * 1.25, Math.sin(time * 2.1 + i) * 0.9 - 0.35, Math.sin(time * 1.3 + i * 2) * 0.8, Math.sin(time * 2.7 + i * 1.7) * 1.1);
      const c = AIR[i % 7 === 4 ? 2 : i & 1];
      const lit = 1.1 + 0.35 * Math.sin(a);
      this.leaves.tint(c[0] * lit, c[1] * lit, c[2] * lit);
    }
  }

  /** Flies her on from where she is with nothing held, and marks where that comes down. */
  private drawDown(ctx: GameContext, D: number, time: number, dt: number): void {
    const p = ctx.player;
    const f = p.flight;
    const at = this.at;
    const air = f.active && f.air === CANOPY_AIR && ctx.run.phase === 'running';
    if (air && dt > 0) {
      const g = Object.assign(this.ahead, f);
      let d = D;
      let s = 0;
      at.d = -1;
      while (s < SOON + 0.4) {
        s += STEP;
        d += ctx.run.speed * STEP;
        g.step(0, d, ctx.run.speed, ctx.gear, STEP);
        if (g.vy >= 0) continue;
        const y = ctx.course.floorAt(g.x, d, g.y);
        if (y < g.y) continue;
        at.x = g.x;
        at.y = y;
        at.d = d;
        at.t = s;
        break;
      }
    }
    const show = air && at.d > 0 ? smoothstep(SOON, SOON - 0.6, at.t) : 0;
    this.ring += (show - this.ring) * Math.min(1, dt * (show > this.ring ? 9 : 14));
    if (this.ring < 0.02 || at.d < D - 2) return;
    const far = clamp(at.t / SOON, 0, 1);
    const r = 0.8 + 0.8 * far;
    for (let i = 0; i < RING; i++) {
      const th = (i / RING) * 6.283 + time * 1.4;
      const k = this.ring * (0.7 + 0.12 * Math.sin(time * 7));
      // (Every leaf points in, at the middle.)
      this.marks.put(at.x + Math.sin(th) * r, at.y + 0.05, D - at.d + Math.cos(th) * r, k * 1.15, 1, k, th);
      this.marks.tint(0.34 + 0.3 * (1 - far), 0.78 + 0.2 * (1 - far), 0.08 + 0.1 * (1 - far));
    }
  }
}
