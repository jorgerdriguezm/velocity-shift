import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Group, Mesh, MeshBasicMaterial, Sphere, Vector3 } from 'three';
import { LANE, Tuning } from '../config/Tuning';
import { clamp, hash1, smoothstep } from '../core/MathUtil';
import type { EventBus } from '../core/EventBus';
import type { FrameTime, GameContext, System } from '../core/Types';
import type { Fx } from '../fx/Fx';
import type { KitNode, SunwaterKit } from '../graphics/SunwaterKit';
import { Batch } from '../render/Batch';
import { patch } from '../render/CurvedWorld';
import type { Renderer } from '../render/Renderer';
import { DeckWater } from './Atmos';
import { EDDIES, FORK, ForkLook, currentX, currentY, eddyX, eddyY } from './Fork';
import { trackToWorld, type WorldPoint } from './Path';

/** Where the leaf grows from (metres along, and right of the centre line), and how long it is along its rib. */
const ROOT = { d: 215, x: 4.54, y: 1.42 };
const LEN = 22;
/** The paddle's axle from the gate's origin (art/scripts/sunwater/fork.py: AXLE). */
const AXLE = { x: 5.86, y: 1.42 };
const PADDLE_RATE = 5.2;
/** Seconds from the water's arrival: the paddle takes up the turn, then the leaf runs out, then the air fills. */
const UNFURL_AT = 0.22;
const UNFURL = 1.15;
const AIR_AT = 0.55;
const AIR = 0.9;
/** Drawn while the runner is between these (m). */
const SHOW_FROM = 20;
const SHOW_TO = 300;
const SAMPLES = 72;
/** Spacing of the turns in the furled leaf (m). */
const PITCH = 0.13;
/** Bank of the open blade (rad). */
const BANK = -0.5;
/** How far the blade stays bowed once she has jumped (rad at the tip): low enough to pass under every line she can steer. */
const BOW = 0.5;

/** The eddies: leaves round a ring this wide (m), its middle this far over her feet's line, and their colour. */
const EDDY_RING = 1.2;
const EDDY_LIFT = 0.95;
const EDDY_LEAVES = 13;
/**
 * Refinement pass: the eddies are air, and are coloured as air. They were cream leaves round a warm light, and over the
 * gorge they read as one more gold thing beside the gold coins and the brass leaf (a coin of the weave often sits in
 * their middle). Now: pale aqua-white leaves outside, deep teal turning the other way inside (it holds against the
 * sky as well as the cliffs), and no light in the middle at all.
 */
const AIR_OUT: readonly [number, number, number] = [0.8, 1.0, 1.02];
const AIR_IN: readonly [number, number, number] = [0.12, 0.6, 0.64];
const AIR_BITS: readonly [number, number, number] = [0.78, 0.98, 1.0];
/** The brass leaf's own mark: a thin shaft of green light over it and leaves going round it, never a gold halo. */
const LEAF_BEAM: readonly [number, number, number] = [0.05, 0.16, 0.09];
const STAMP_LEAVES = 7;

const GREEN: readonly (readonly [number, number, number])[] = [
  [0.3, 0.52, 0.08],
  [0.46, 0.62, 0.12],
  [0.95, 0.62, 0.1],
  [0.95, 0.24, 0.13],
];

/** One leaf of the stream: a pointed blade, bent along its rib, seen from both sides. */
function windLeaf(): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const N = 4;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const w = 0.3 * Math.sin(Math.PI * Math.min(1, t * 0.95 + 0.04)) ** 0.8;
    const y = 0.16 * Math.sin(Math.PI * t);
    pos.push(-w, y + w * 0.35, 0.5 - t, 0, y, 0.5 - t, w, y + w * 0.35, 0.5 - t);
    if (i < N) {
      const a = i * 3;
      for (let j = 0; j < 2; j++) idx.push(a + j, a + 1 + j, a + 4 + j, a + j, a + 4 + j, a + 3 + j);
    }
  }
  const n = pos.length / 3;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.fill(i % 3 === 1 ? 0.78 : 1.06, i * 3, i * 3 + 3);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.setAttribute('glow', new BufferAttribute(new Float32Array(n), 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A leaf painted flat on the paving, pointing down the track (−Z). */
function leafMark(): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const N = 6;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const w = 0.42 * Math.sin(Math.PI * Math.min(1, t ** 0.75)) ** 0.9;
    // A split down the middle for the rib, so it reads as a leaf and not as a stain.
    for (const s of [-1, 1]) pos.push(s * Math.max(w, 0.03), 0, 0.75 - 1.5 * t, s * 0.035, 0, 0.75 - 1.5 * t);
    if (i < N) {
      const a = i * 4;
      idx.push(a, a + 1, a + 5, a, a + 5, a + 4, a + 3, a + 2, a + 6, a + 3, a + 6, a + 7);
    }
  }
  const n = pos.length / 3;
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  g.setAttribute('glow', new BufferAttribute(new Float32Array(n), 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** The leaf over the gorge: one flat model bent along a spine on the CPU, so it can be furled, open and flex. */
class LeafRamp {
  readonly mesh = new Group();
  private readonly parts: { flatP: Float32Array; flatN: Float32Array; pos: BufferAttribute; nrm: BufferAttribute }[] = [];
  /** Spine samples in world space: point, side, up. */
  private readonly sp = new Float32Array(SAMPLES * 9);
  private readonly open = new Float32Array(SAMPLES);
  private lastK = -1;
  private lastFlex = 0;

  constructor(node: KitNode) {
    const bound = new Sphere(new Vector3(), 26);
    const w = trackToWorld(ROOT.x + 2, ROOT.d + 9, { x: 0, z: 0, ry: 0 });
    bound.center.set(w.x, 2, w.z);
    for (const part of node.parts) {
      const geo = part.geo.clone();
      const pos = new BufferAttribute(Float32Array.from(geo.getAttribute('position').array), 3);
      const nrm = new BufferAttribute(Float32Array.from(geo.getAttribute('normal').array), 3);
      const flatP = Float32Array.from(pos.array);
      const flatN = Float32Array.from(nrm.array);
      pos.setUsage(DynamicDrawUsage);
      nrm.setUsage(DynamicDrawUsage);
      geo.setAttribute('position', pos);
      geo.setAttribute('normal', nrm);
      geo.boundingSphere = bound;
      const m = new Mesh(geo, part.mat);
      m.castShadow = part.matName !== 'FoliageJade';
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.name = `fork leaf:${part.matName}`;
      this.mesh.add(m);
      this.parts.push({ flatP, flatN, pos, nrm });
    }
  }

  /** Lay the spine out for `k` (0 furled … 1 open) and bend the model to it. `flex` dips the open blade (rad at the tip). */
  bend(k: number, flex: number): void {
    if (Math.abs(k - this.lastK) < 1e-4 && Math.abs(flex - this.lastFlex) < 5e-4) return;
    this.lastK = k;
    this.lastFlex = flex;
    const ds = LEN / (SAMPLES - 1);
    const sf = LEN * k;
    const R0 = Math.sqrt(((LEN - sf) * PITCH) / Math.PI + 0.035);
    let x: number = ROOT.x;
    let y: number = ROOT.y;
    let d: number = ROOT.d;
    let roll = 0;
    const p: WorldPoint = { x: 0, z: 0, ry: 0 };
    for (let i = 0; i < SAMPLES; i++) {
      const s = i * ds;
      const q = Math.min(s, sf);
      // The open curve: up out of its cup, out over the rail, level above the gorge, its tip hanging.
      const yaw = 0.75 * smoothstep(0, 2.5, q) - 0.5 * smoothstep(4, 16, q);
      let pitch = 0.85 - 0.66 * smoothstep(0, 1.3, q) + 0.06 * smoothstep(1.5, 5, q) - 0.75 * smoothstep(8, 21, q);
      pitch -= flex * (q / LEN) ** 1.2;
      if (s > sf) {
        // Still furled from here on: a coil that tightens toward the tip.
        const r = Math.sqrt(Math.max(0.02, R0 * R0 - ((s - sf) * PITCH) / Math.PI));
        roll += ds / r;
        pitch += roll;
      }
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      trackToWorld(x, d, p);
      const ct = Math.cos(p.ry);
      const st = Math.sin(p.ry);
      // Lane axes in world space: right = (ct, −st), ahead = (−st, −ct).
      const o = i * 9;
      const A = this.sp;
      A[o] = p.x;
      A[o + 1] = y;
      A[o + 2] = p.z;
      // Side: right of the spine; up: off the blade. The leaf leads off to the right, so its right side is the one nearest
      // the runner: open, that side hangs and the far one stands up, and she sees its face and not its back.
      const ro = BANK * smoothstep(0.5, 4, s) * (s > sf ? 0 : smoothstep(0, 4, sf - s));
      const cr = Math.cos(ro);
      const sr = Math.sin(ro);
      const bx = cy * cr - sp * sy * sr;
      const by = cp * sr;
      const bd = -sy * cr - sp * cy * sr;
      A[o + 3] = bx * ct - bd * st;
      A[o + 4] = by;
      A[o + 5] = -bx * st - bd * ct;
      const nx = -sp * sy * cr - cy * sr;
      const ny = cp * cr;
      const nd = -sp * cy * cr + sy * sr;
      A[o + 6] = nx * ct - nd * st;
      A[o + 7] = ny;
      A[o + 8] = -nx * st - nd * ct;
      // How far the blade has spread here: the last to come out of the coil are still narrow and folded up.
      this.open[i] = smoothstep(-0.4, 4.2, sf - s + 4.2 * k * k);
      x += cp * sy * ds;
      d += cp * cy * ds;
      y += sp * ds;
    }
    const A = this.sp;
    for (const part of this.parts) {
      const P = part.flatP;
      const N = part.flatN;
      const op = part.pos.array as Float32Array;
      const on = part.nrm.array as Float32Array;
      for (let j = 0; j < P.length; j += 3) {
        const across = P[j];
        const off = P[j + 1];
        const f = clamp(-P[j + 2] / ds, 0, SAMPLES - 1.001);
        const i = Math.floor(f);
        const t = f - i;
        const o = i * 9;
        const e = this.open[i] + (this.open[i + 1] - this.open[i]) * t;
        const fold = 1.25 * (1 - e) + 0.1;
        const c = Math.cos(fold);
        const sn = Math.sin(fold);
        const sg = across < 0 ? -1 : 1;
        const a = Math.abs(across) * (0.2 + 0.8 * e);
        const b = sg * a * c;
        const h = off * (0.5 + 0.5 * e) + a * sn;
        const nb = N[j] * c - sg * N[j + 1] * sn;
        const nh = sg * N[j] * sn + N[j + 1] * c;
        const g = (q: number): number => A[o + q] + (A[o + 9 + q] - A[o + q]) * t;
        const b0 = g(3);
        const b1 = g(4);
        const b2 = g(5);
        const n0 = g(6);
        const n1 = g(7);
        const n2 = g(8);
        op[j] = g(0) + b0 * b + n0 * h;
        op[j + 1] = g(1) + b1 * b + n1 * h;
        op[j + 2] = g(2) + b2 * b + n2 * h;
        // The part of the normal along the spine is small (the blade is nearly flat that way) and is folded into the other two.
        on[j] = b0 * nb + n0 * nh;
        on[j + 1] = b1 * nb + n1 * nh;
        on[j + 2] = b2 * nb + n2 * nh;
      }
      part.pos.needsUpdate = true;
      part.nrm.needsUpdate = true;
    }
  }
}

/**
 * The fork on the viaduct (Phase 5). The water the player let go runs down the walk's channel to a dry spout, turns a small brass
 * paddle, and the furled leaf beside it opens out over the gorge; leaves rise off it and show where the air goes.
 * Missed, it all stands there dry and furled, and the bridge is whole without it. Endless never draws any of it.
 */
export class ForkView implements System {
  readonly name = 'fork-view';
  private readonly root = new Group();
  private readonly paddle = new Group();
  private readonly pour: Mesh[] = [];
  private leaf: LeafRamp | null = null;
  /** (`SpillSigns` draws with these two once the crossing is behind her.) */
  readonly stream: Batch;
  readonly marks: Batch;
  private readonly stamps: Batch[] = [];
  /** Seconds since the water reached the spout: −1 dry, large when it had always been running. */
  private t = -1;
  private angle = 0.2;
  private rate = 0;
  private time = 0;
  private flex = 0;
  private flexV = 0;
  private bow = 0;
  /** How hard the air moves right now (a gust when it first arrives and when she joins it). */
  private gust = 0;
  /** Each eddy: 0 still ahead, 1 threaded, 2 missed; and seconds since it was. */
  private readonly eddy = EDDIES.map(() => ({ state: 0, t: 0 }));
  private dt = 0;

  private raised = false;

  constructor(
    private readonly rc: Renderer,
    private readonly fx: Fx,
    private readonly bus: EventBus,
    private readonly kit: SunwaterKit | null,
    world: Group,
  ) {
    const add = (b: Batch): Batch => {
      rc.scene.add(b.mesh);
      return rc.batches.add(b);
    };
    const leafMat = patch(new MeshBasicMaterial({ vertexColors: true, side: DoubleSide }), { lit: false });
    this.stream = add(new Batch(windLeaf(), leafMat, 120 + EDDIES.length * EDDY_LEAVES * 2, { tint: true, receive: false }));
    this.stream.mesh.name = 'wind leaves';
    const paint = patch(new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.86, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { lit: false });
    this.marks = add(new Batch(leafMark(), paint, 24, { tint: true, receive: false }));
    this.marks.mesh.name = 'fork marks';
    this.marks.mesh.renderOrder = 2;

    this.root.name = 'fork';
    world.add(this.root);
    this.raise();
    bus.on('takeoff', () => {
      // The blade gives under her, and stays bowed while she is over it.
      this.flexV = 5.2;
      this.bow = BOW;
      this.gust = 1;
    });
    // Threaded: the ring flies apart round her in a puff of its leaves. Missed: it lets go and thins away.
    bus.on('eddy', (e) => {
      const s = this.eddy[e.i];
      s.state = e.hit ? 1 : 2;
      s.t = 0;
      if (!e.hit) return;
      const y = e.y + EDDY_LIFT;
      this.fx.burst(e.x, y, 0, 18, AIR_BITS, 5.5, 0.09, 0.6, 1.5, true);
      this.fx.burst(e.x, y, 0.4, 8, GREEN[1], 3.5, 0.12, 0.7, 2);
      this.gust = Math.max(this.gust, 0.8);
    });
  }

  /** The gate, the roots, the paddle and the leaf, once their pack is in. */
  raise(): void {
    const kit = this.kit;
    if (this.raised || !kit?.here('ForkGate_LOD0')) return;
    this.raised = true;
    const p: WorldPoint = { x: 0, z: 0, ry: 0 };
    const stand = (name: string, d: number): Mesh[] => {
      trackToWorld(0, d, p);
      return (kit.get(name)?.parts ?? []).map((part) => {
        const m = new Mesh(part.geo, part.mat);
        m.position.set(p.x, 0, p.z);
        m.rotation.y = p.ry;
        m.castShadow = part.matName !== 'WaterFall';
        m.receiveShadow = part.matName !== 'WaterFall';
        if (part.matName === 'WaterFall') m.renderOrder = 3;
        m.updateMatrix();
        m.matrixAutoUpdate = false;
        m.name = `${name}:${part.matName}`;
        this.root.add(m);
        return m;
      });
    };
    stand('ForkGate_LOD0', FORK.gate);
    stand('ForkRoot_LOD0', ROOT.d);
    this.pour.push(...stand('ForkPour_LOD0', FORK.gate));
    trackToWorld(AXLE.x, FORK.gate, p);
    for (const part of kit.get('ForkPaddle_LOD0')?.parts ?? []) {
      const m = new Mesh(part.geo, part.mat);
      m.castShadow = m.receiveShadow = true;
      m.name = `fork paddle:${part.matName}`;
      this.paddle.add(m);
    }
    this.paddle.position.set(p.x, AXLE.y, p.z);
    this.paddle.rotation.set(0, p.ry, 0, 'YXZ');
    this.root.add(this.paddle);
    const leaf = kit.get('ForkLeaf_LOD0');
    if (leaf) {
      this.leaf = new LeafRamp(leaf);
      this.root.add(this.leaf.mesh);
    }
    for (const part of kit.get('LeafStamp_LOD0')?.parts ?? []) {
      const b = new Batch(part.geo, part.mat, 2, { receive: false });
      this.rc.scene.add(b.mesh);
      this.stamps.push(this.rc.batches.add(b));
    }
  }

  reset(): void {
    this.t = -1;
    this.rate = this.flex = this.flexV = this.bow = this.gust = 0;
    for (const s of this.eddy) s.state = s.t = 0;
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const D = run.distance;
    const on = run.mode === 'expedition' && D > SHOW_FROM - 60 && D < SHOW_TO;
    this.root.visible = on;
    if (!on) {
      ForkLook.air = 0;
      return;
    }
    const dt = t.dt;
    this.dt = dt;
    this.time += t.realDt;
    const time = this.time;

    if (!run.fork) this.t = -1;
    else if (this.t < 0) {
      if (DeckWater.front > 1e8) {
        this.t = 99;
        this.rate = PADDLE_RATE;
      } else if (DeckWater.front >= FORK.gate) {
        this.t = 0;
        this.gust = 1;
        this.bus.emit('windOpen');
        const z = D - FORK.gate;
        this.fx.burst(5.4, 2.3, z, 16, [0.78, 0.98, 0.95], 4, 0.1, 0.7, 9);
      }
    } else this.t += dt;
    const wet = this.t >= 0;

    this.rate += ((wet ? PADDLE_RATE : 0) - this.rate) * Math.min(1, dt * 2.6);
    this.angle += this.rate * dt;
    this.paddle.rotation.z = this.angle;
    for (const m of this.pour) m.visible = wet;

    // --- The leaf.
    const u = clamp((this.t - UNFURL_AT) / UNFURL, 0, 1);
    const k = wet ? 1 - (1 - u) ** 2.4 : 0;
    if (wet && u > 0.8 && u < 1 && this.flexV === 0) this.flexV = -1.6;
    this.flexV += (-95 * (this.flex - this.bow) - 5.2 * this.flexV) * Math.min(dt, 0.03);
    this.flex += this.flexV * Math.min(dt, 0.03);
    const sway = k >= 1 ? Math.round(Math.sin(time * 1.3) * 40) * 0.0004 : 0;
    this.leaf?.bend(k, clamp(this.flex, -0.4, 0.75) + (D > 120 ? sway : 0));
    if (u > 0 && u < 1 && dt > 0 && hash1(time * 51.3) < 0.7) this.fx.burst(4.8 + u * 3, 2.2, D - (ROOT.d + 18 * k), 1, GREEN[1], 2.6, 0.12, 0.8, 3);

    // --- The air.
    this.gust = Math.max(0, this.gust - dt * 0.6);
    const air = wet ? smoothstep(AIR_AT, AIR_AT + AIR, this.t) : 0;
    ForkLook.air = air;
    if (air > 0 && D > 110) this.drawAir(ctx, air, time, D);
  }

  /**
   * The three eddies: a ring of pale air-white leaves chasing round, a smaller teal one inside turning the other way,
   * and nothing in the middle but what is behind it; the next one to thread breathes. They stand up across the route where she is to pass through them.
   */
  private drawEddies(_ctx: GameContext, air: number, time: number, D: number): void {
    let next = true;
    for (let e = 0; e < EDDIES.length; e++) {
      const s = this.eddy[e];
      s.t += this.dt;
      const z = D - EDDIES[e].d;
      if (z < -75 || z > 3) continue;
      if (s.state === 1) continue;
      // Missed: it lets go over the next half second.
      const gone = s.state === 2 ? 1 - smoothstep(0, 0.45, s.t) : 1;
      // Out of the way as it comes up to the camera, and no speck far off.
      const near = 1 - smoothstep(1, 3, z);
      const k = air * gone * near;
      if (k < 0.02) continue;
      const lead = next && s.state === 0;
      if (s.state === 0) next = false;
      const breathe = lead ? 1 + 0.08 * Math.sin(time * 5.2) : 0.94;
      const cx = eddyX(e);
      const cy = eddyY(e) + EDDY_LIFT;
      const dir = e % 2 ? -1 : 1;
      for (const [ring, count, size, speed, col] of [
        [EDDY_RING * breathe, EDDY_LEAVES, 0.34, 2.3, AIR_OUT],
        [EDDY_RING * 0.55 * breathe, Math.round(EDDY_LEAVES * 0.55), 0.24, -3.4, AIR_IN],
      ] as const) {
        for (let i = 0; i < count; i++) {
          const th = (i / count) * 6.283 + dir * speed * time + e;
          // A loose ring: each leaf a little in or out, and a little ahead or behind.
          const r = ring * (1 + 0.08 * Math.sin(i * 2.3 + time * 3.1));
          const x = cx + Math.cos(th) * r;
          const y = cy + Math.sin(th) * r;
          const zz = z + 0.18 * Math.sin(i * 1.7 + time * 2);
          const sz = size * k * (0.85 + 0.3 * hash1(i * 7.1 + e));
          // Flat to her, its length along the turn, tumbling a little.
          this.stream.putR(x, y, zz, sz, sz, sz * 1.3, -Math.PI / 2 + 0.25 * Math.sin(time * 4 + i), -(th + (dir * Math.PI) / 2) + Math.PI / 2, 0.4 * Math.sin(time * 3 + i * 1.3));
          const lit = (lead ? 1.08 : 0.9) * (0.9 + 0.15 * Math.sin(th * 2));
          this.stream.tint(col[0] * lit, col[1] * lit, col[2] * lit);
        }
      }
    }
  }

  private drawAir(ctx: GameContext, air: number, time: number, D: number): void {
    const run = ctx.run;
    const s = ctx.save.data.settings;
    const few = s.quality === 'performance' || s.shake < 0.75 || ctx.rc.lean;
    const n = few ? 46 : 96;
    const from = FORK.from - 2;
    const length = 64;
    for (let i = 0; i < n; i++) {
      const h = hash1(i * 3.7);
      const h2 = hash1(i * 9.1 + 2);
      const h3 = hash1(i * 5.3 + 7);
      const q = (h + (time * (9 + 4 * h2)) / length) % 1;
      const d = from + q * length;
      const z = D - d;
      if (z > 2) continue;
      // One leaf in four leaves the easy line for the outside of the bend.
      const side = i % 4 === 0 ? FORK.stampU * smoothstep(234, FORK.stampD, d) * (1 - smoothstep(254, 266, d)) : 0;
      const a = h3 * 6.283 + d * 0.16 + time * 0.5;
      const r = 0.35 + 1.15 * h2;
      const rise = smoothstep(from, 226, d);
      const x = currentX(d) + side + Math.cos(a) * r;
      const y = 0.7 + (currentY(d, side) + 0.35) * rise + Math.sin(a) * r * 0.75 * (0.3 + 0.7 * rise);
      if (y < 0.15) continue;
      const ends = smoothstep(0, 0.07, q) * (1 - smoothstep(0.86, 1, q));
      // Nothing in her face: they shrink away as they come up to the camera.
      const near = smoothstep(-1.5, -7, z);
      // And large enough far off to be a stream of leaves and not a speckle.
      const size = (0.36 + 0.34 * h3) * (1 + 1.3 * smoothstep(-10, -48, z)) * ends * near * air;
      if (size < 0.02) continue;
      this.stream.putR(x, y, z, size, size, size * 1.25, Math.sin(time * 2.1 + i) * 0.9 - 0.35, Math.sin(time * 1.3 + i * 2) * 0.8, Math.sin(time * 2.7 + i * 1.7) * 1.1);
      const c = GREEN[i % 9 === 4 ? 3 : i % 4 === 0 ? 2 : i & 1];
      const lit = 1 + 0.35 * Math.sin(a);
      this.stream.tint(c[0] * lit, c[1] * lit, c[2] * lit);
    }

    if (run.crossing !== 'bridge') this.drawEddies(ctx, air, time, D);

    // --- On the paving: which lane, and from where to where.
    if (run.crossing === null) {
      for (let d = FORK.from + 1; d <= FORK.to - 1; d += 2.7) {
        if (d < D + 1) continue;
        const w = Math.max(0, Math.sin(time * 6 - d * 0.55));
        this.marks.put(FORK.lane * LANE, 0.035, D - d, 1.1, 1, 1.15, -0.42);
        this.marks.tint((0.4 + w * 0.5) * air, (0.62 + w * 0.36) * air, (0.1 + w * 0.12) * air);
      }
      for (let l = -1; l < FORK.lane; l++)
        for (const d of [FORK.from + 0.4, FORK.from + 5]) {
          if (d < D + 1) continue;
          const w = Math.max(0, Math.sin(time * 6 + l - d * 0.3));
          this.marks.put(l * LANE + 0.5, 0.035, D - d, 0.8, 1, 0.9, -1.25);
          this.marks.tint((0.34 + w * 0.4) * air, (0.54 + w * 0.3) * air, 0.1 * air);
        }
    }

    // --- The stamp.
    const K = ctx.course.picks.items;
    const glow = this.fx.glow;
    for (let i = 0, m = ctx.course.picks.n; i < m; i++) {
      const p = K[i];
      if (!p.stamp || p.d < D - Tuning.course.behind) continue;
      const z = D - p.d;
      // Missed, it is gone as it passes her: it never fills the picture behind.
      const seen = air * (1 - smoothstep(-0.6, 1.6, z));
      if (seen < 0.02) continue;
      const b = 1.12 * seen * (1 + Math.sin(time * 2.4) * 0.04);
      for (const q of this.stamps) q.putR(p.x, p.y, z, b, b, b, 0, Math.sin(time * 1.6) * 0.45, 0);
      // Refinement pass: what sets it apart from a coin is not more gold but a mark of its own. A thin green shaft from
      // it up into the sky, seen from the take-off on, and a few leaves going round it the way the eddies' do.
      const far = smoothstep(-4, -30, z);
      glow.put(p.x, p.y + 2.6, z - 0.15, (0.28 + 0.22 * far) * seen, 4.6 * seen, 1);
      glow.tint(LEAF_BEAM[0] * seen, LEAF_BEAM[1] * seen, LEAF_BEAM[2] * seen);
      for (let i = 0; i < STAMP_LEAVES; i++) {
        const th = (i / STAMP_LEAVES) * 6.283 + time * 1.9;
        const r = 0.95 + 0.06 * Math.sin(time * 3 + i);
        const sz = 0.26 * seen;
        this.stream.putR(p.x + Math.cos(th) * r, p.y + Math.sin(th) * r * 0.85, z + 0.1 * Math.sin(i * 1.3 + time), sz, sz, sz * 1.3, -Math.PI / 2, -th, 0.3 * Math.sin(time * 2 + i));
        const c = GREEN[i % 3 === 2 ? 0 : 1];
        this.stream.tint(c[0] * 1.15, c[1] * 1.15, c[2] * 1.15);
      }
    }
  }
}
