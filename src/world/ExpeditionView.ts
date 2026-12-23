import { BoxGeometry, Color, CylinderGeometry, MeshBasicMaterial, TorusGeometry, type BufferGeometry } from 'three';
import { LANE, Tuning } from '../config/Tuning';
import type { EventBus } from '../core/EventBus';
import type { FrameTime, GameContext, System } from '../core/Types';
import type { Fx } from '../fx/Fx';
import { HANDLES, REPAIR_WHEEL } from '../meta/Expedition';
import { Batch } from '../render/Batch';
import { patch } from '../render/CurvedWorld';
import { Geo } from '../render/Geo';
import { Mats } from '../render/Materials';
import type { Renderer } from '../render/Renderer';
import { C } from './Obstacles';

/**
 * The valves of the Expedition and the handle that is missing from them.
 *
 * One shape carries the whole idea: a brass hand-wheel. It turns on a working valve beside the walk
 * in the garden; the valve stand by the lift wheel has a bare spindle where it should be; the same
 * hand-wheel hangs in the right lane a little before it. Run through that lane and it flies to the
 * spindle and seats. A second stand and handle on the terrace give a second chance.
 */
interface Valve {
  /** Track distance and lateral position of the stand, and the yaw that turns its face to the walk. */
  d: number;
  x: number;
  ry: number;
}

const GARDEN: Valve = { d: 46, x: 3.72, ry: -0.75 };
/** On the wheel's side of the viaduct, level with the machine. */
const BRIDGE: Valve = { d: 161, x: -3.5, ry: 0.75 };
const TERRACE: Valve = { d: 390, x: 5.25, ry: -0.75 };
/** Where the hand-wheel sits on a stand (stand-local: up the post, out on the spindle). */
const SEAT_Y = 1.56;
const SEAT_Z = 0.3;
const FLY_TIME = 0.62;

const lin = (hex: number): readonly [number, number, number] => {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
};
const BRASS = lin(C.brass);
const PALE = lin(C.goldPale);

/** The hand-wheel, in the XY plane, facing +Z. */
function handWheel(): BufferGeometry {
  const g = new Geo();
  g.add(new TorusGeometry(0.42, 0.062, 6, 22), C.brass, { glow: 0.22, top: C.gold });
  for (let i = 0; i < 3; i++) g.add(new BoxGeometry(0.8, 0.066, 0.05), C.brass, { rot: [0, 0, (i * Math.PI) / 3], glow: 0.2 });
  g.add(new CylinderGeometry(0.13, 0.13, 0.12, 10), C.goldPale, { rot: [Math.PI / 2, 0, 0], glow: 0.5 });
  g.add(new BoxGeometry(0.11, 0.11, 0.17), C.rust, {});
  return g.build();
}

/** A valve stand: stone foot, copper post, a brass body with its spindle on +Z and the pipe it controls behind. */
function valveStand(): BufferGeometry {
  const g = new Geo();
  const copper = 0xb5673a;
  const patina = 0x4fa59a;
  g.add(new BoxGeometry(0.56, 0.18, 0.56), C.limeMid, { at: [0, 0.09, 0], top: C.lime });
  g.add(new CylinderGeometry(0.1, 0.13, 1.34, 8), copper, { at: [0, 0.85, 0], top: patina });
  for (const y of [0.28, 1.26]) g.add(new CylinderGeometry(0.17, 0.17, 0.07, 8), C.brass, { at: [0, y, 0] });
  g.add(new BoxGeometry(0.36, 0.36, 0.36), C.brass, { at: [0, SEAT_Y, 0], top: C.gold });
  g.add(new CylinderGeometry(0.045, 0.045, SEAT_Z + 0.05, 6), C.ironDark, { at: [0, SEAT_Y, SEAT_Z / 2 + 0.05], rot: [Math.PI / 2, 0, 0] });
  // The pipe: out of the back of the body and down into the masonry.
  g.add(new CylinderGeometry(0.09, 0.09, 0.62, 8), patina, { at: [0, SEAT_Y, -0.46], rot: [Math.PI / 2, 0, 0] });
  g.add(new CylinderGeometry(0.09, 0.09, 1.5, 8), patina, { at: [0, SEAT_Y - 0.75, -0.77], top: copper });
  g.add(new CylinderGeometry(0.14, 0.14, 0.07, 8), C.brass, { at: [0, SEAT_Y, -0.22], rot: [Math.PI / 2, 0, 0] });
  return g.build();
}

/** A flat chevron on the paving, pointing down the track (−Z). */
function chevron(): BufferGeometry {
  const g = new Geo();
  g.add(new BoxGeometry(0.62, 0.02, 0.17), 0xffffff, { at: [-0.22, 0, 0], rot: [0, 0.585, 0] });
  g.add(new BoxGeometry(0.62, 0.02, 0.17), 0xffffff, { at: [0.22, 0, 0], rot: [0, -0.585, 0] });
  return g.build();
}

export class ExpeditionView implements System {
  readonly name = 'expedition-view';
  private readonly stands: Batch;
  private readonly wheels: Batch;
  private readonly marks: Batch;
  private time = 0;
  /** The handle on its way from where it was taken to the spindle it belongs on. */
  private fly: { x: number; y: number; d: number; t: number; to: Valve } | null = null;
  /** Seconds since the handle seated (drives the spin it lands with); large when long settled. */
  private seatT = 99;
  /** The stand whose wheel is still in the air. */
  private pending: Valve | null = null;

  constructor(
    rc: Renderer,
    private readonly fx: Fx,
    bus: EventBus,
  ) {
    const add = (b: Batch): Batch => {
      rc.scene.add(b.mesh);
      return rc.batches.add(b);
    };
    this.stands = add(new Batch(valveStand(), Mats.world, 4, { cast: true }));
    this.stands.mesh.name = 'valve stands';
    this.wheels = add(new Batch(handWheel(), Mats.world, 8, { receive: false }));
    this.wheels.mesh.name = 'valve handles';
    const paint = patch(new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { lit: false });
    this.marks = add(new Batch(chevron(), paint, 24, { tint: true, receive: false }));
    this.marks.mesh.name = 'lane marks';
    this.marks.mesh.renderOrder = 2;

    bus.on('repair', (e) => {
      const to = e.d < 300 ? BRIDGE : TERRACE;
      this.fly = { x: e.x, y: e.y, d: e.d, t: 0, to };
      this.pending = to;
    });
  }

  reset(): void {
    this.fly = null;
    this.pending = null;
    this.seatT = 99;
  }

  /** A hand-wheel on a stand, turned `spin` about its own spindle. */
  private mount(v: Valve, D: number, spin: number): void {
    const s = Math.sin(v.ry);
    const c = Math.cos(v.ry);
    this.wheels.putR(v.x + s * SEAT_Z, SEAT_Y, D - v.d + c * SEAT_Z, 1, 1, 1, 0, v.ry, spin);
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    // Endless is the island as it always was: nothing of the Expedition is drawn there.
    if (run.mode !== 'expedition') return;
    this.time += t.realDt;
    const time = this.time;
    const D = run.distance;
    const repaired = ctx.expedition.has(REPAIR_WHEEL);
    const glow = this.fx.glow;
    const near = D - Tuning.course.behind;
    const far = D + Tuning.course.ahead + 20;
    this.seatT += t.dt;

    for (const v of [GARDEN, BRIDGE, TERRACE]) {
      if (v.d < near || v.d > far) continue;
      const z = D - v.d;
      this.stands.put(v.x, 0, z, 1, 1, 1, v.ry);
      const sx = v.x + Math.sin(v.ry) * (SEAT_Z + 0.05);
      const sz = z + Math.cos(v.ry) * (SEAT_Z + 0.05);
      if (v === GARDEN) {
        // The working example: a valve with its handle, turning.
        this.mount(v, D, time * 0.9);
        glow.put(sx, SEAT_Y, sz, 1.1, 1.1, 1);
        glow.tint(0.2, 0.15, 0.04);
      } else if (repaired && v !== this.pending) {
        // Seated: it lands spinning and settles to the slow turn of a valve at work.
        const settle = Math.exp(-this.seatT * 1.3);
        this.mount(v, D, time * 0.9 + 9.2 * (1 - settle));
        // The flash stays the size of the wheel (Phase 4: on the crossing too; the water and the wheel are the reward).
        const big = 0.45;
        glow.put(sx, SEAT_Y, sz, 1.1 + settle * big, 1.1 + settle * big, 1);
        glow.tint(0.2 + settle * 0.15, 0.15 + settle * 0.11, 0.04 + settle * 0.03);
      } else if (v === this.pending && v === TERRACE) {
        // Its handle is in the air on the way: the handle's own light is enough.
      } else {
        // A bare spindle, and the ghost of what belongs on it.
        // Phase 4: a slower, quieter beckon (it was one of the brightest flashes on the crossing).
        const k = 0.5 + 0.5 * Math.sin(time * 3.0);
        glow.put(sx, SEAT_Y, sz, 1.0 + k * 0.3, 1.0 + k * 0.3, 1);
        glow.tint(0.24 + k * 0.1, 0.17 + k * 0.07, 0.04);
      }
    }

    // The handle in flight: from the lane it hung in, in an arc, onto the spindle.
    const f = this.fly;
    if (f) {
      f.t += t.dt;
      const u = Math.min(1, f.t / FLY_TIME);
      const e = u * u * (3 - 2 * u);
      const v = f.to;
      const tx = v.x + Math.sin(v.ry) * SEAT_Z;
      const td = v.d - Math.cos(v.ry) * SEAT_Z;
      const x = f.x + (tx - f.x) * e;
      const d = f.d + (td - f.d) * e;
      const y = f.y + (SEAT_Y - f.y) * e + Math.sin(u * Math.PI) * 1.5;
      const s = 1.25 - 0.25 * e;
      this.wheels.putR(x, y, D - d, s, s, s, 0, v.ry * e, time * 14);
      const lit = v === TERRACE ? 0.75 : 1;
      glow.put(x, y, D - d + 0.05, 1.7 * lit, 1.7 * lit, 1);
      glow.tint(0.46 * lit, 0.33 * lit, 0.08 * lit);
      if (u >= 1) {
        this.fly = null;
        this.pending = null;
        this.seatT = 0;
        this.fx.burst(tx, SEAT_Y, D - td, 18, BRASS, 5, 0.09, 0.7, 7);
        this.fx.burst(tx, SEAT_Y, D - td, 10, PALE, 3, 0.07, 0.9, 2);
      }
    }

    // Handles still hanging on the route, and the marks that lead to them.
    const K = ctx.course.picks.items;
    for (let i = 0, n = ctx.course.picks.n; i < n; i++) {
      const k = K[i];
      if (!k.handle || k.d < near || k.d > far) continue;
      const flower = !!k.gate; // (the water gate's own handle is a brass flower: GalleryView draws it)
      const z = D - k.d;
      const y = k.y + Math.sin(time * 2.2) * 0.1;
      if (!flower) this.wheels.putR(k.x, y, z, 1.25, 1.25, 1.25, 0, Math.sin(time * 1.7) * 0.55, time * 1.5);
      const pulse = 1 + Math.sin(time * 3.4) * 0.14;
      glow.put(k.x, y, z + 0.05, 1.9 * pulse, 1.9 * pulse, 1);
      glow.tint(0.42, 0.3, 0.07);
      // A column of light over its lane: which lane, from as far back as the stone before it.
      glow.put(k.x, y + 3.2, z + 0.1, 0.5, 5.6, 1);
      glow.tint(0.2, 0.155, 0.05);

      const lane = Math.round(k.x / LANE);
      // In its lane: chevrons running toward it.
      for (let j = 0; j < 5; j++) {
        const d = k.d - 4 - j * 3.4;
        if (d < D + 1.5) continue;
        const w = Math.max(0, Math.sin(time * 7 + j * 0.95));
        this.marks.put(k.x, 0.035, D - d, 1.55, 1, 1.55);
        this.marks.tint(0.02 + w * 0.1, 0.36 + w * 0.5, 0.4 + w * 0.42);
      }
      // In the other lanes: the same mark turned to point across.
      for (let l = -1; l <= 1; l++) {
        if (l === lane) continue;
        const dir = Math.sign(lane - l);
        for (let j = 0; j < 2; j++) {
          const d = k.d - 14.5 - j * 5.5;
          if (d < D + 1.5) continue;
          const w = Math.max(0, Math.sin(time * 7 + j * 1.4 + 1));
          this.marks.put(l * LANE + dir * 0.15, 0.035, D - d, 1.55, 1, 1.55, (-dir * Math.PI) / 2);
          this.marks.tint(0.02 + w * 0.1, 0.36 + w * 0.5, 0.4 + w * 0.42);
        }
      }
    }
  }
}

/** Where the valve stands are (tools and the HUD's cues read them). */
export const VALVES = { garden: GARDEN, bridge: BRIDGE, terrace: TERRACE } as const;
export { HANDLES };
