import { AdditiveBlending, ConeGeometry, CylinderGeometry, IcosahedronGeometry, Mesh, MeshBasicMaterial, SphereGeometry, TorusGeometry, Vector3, type BufferGeometry } from 'three';
import { clamp, damp } from '../core/MathUtil';
import type { FrameTime, GameContext, System } from '../core/Types';
import type { Fx } from '../fx/Fx';
import { patch } from '../render/CurvedWorld';
import { Geo } from '../render/Geo';
import { Mats } from '../render/Materials';
import type { Renderer } from '../render/Renderer';
import { C, OB_BOXES } from '../world/Obstacles';

/**
 * Where it hovers when it has closed in: beside and above the runner's shoulder.
 *
 * The band it occupies is chosen so it can never touch the level: its body and ring span
 * 2.68–3.92 m above the runner's floor — over the tallest ground obstacle (bramble, 2.5 m) and
 * under the truss of a High Canopy walkway (4.2 m) — one whole lane to the side of the runner (so a
 * walkway the runner is on never crosses it), and inside |x| ≤ 3, clear of the trackside groves.
 */
export const GUARDIAN = { side: 2.0, up: 3.3, z: 1.5, halfH: 0.62, halfW: 0.92, maxX: 3.0 };

const DOWN = new Vector3(0, -1, 0);

function bodyGeometry(): BufferGeometry {
  const g = new Geo();
  // A weathered stone mask crowned and jawed in brass.
  g.add(new IcosahedronGeometry(0.5, 1), C.limeDark, { scale: [0.95, 1.0, 0.85], jitter: 0.035, top: C.lime });
  g.add(new CylinderGeometry(0.36, 0.46, 0.16, 8), C.brass, { at: [0, 0.46, 0], top: C.goldPale, glow: 0.15 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    g.add(new ConeGeometry(0.07, 0.14, 4), C.brass, { at: [Math.cos(a) * 0.36, 0.55, Math.sin(a) * 0.36], glow: 0.15 });
  }
  g.add(new CylinderGeometry(0.4, 0.26, 0.2, 6), C.brass, { at: [0, -0.4, 0] });
  g.add(new ConeGeometry(0.16, 0.24, 5), C.limeDark, { at: [0, -0.5, 0], rot: [Math.PI, 0, 0] });
  // The eye looks down the path, toward the runner's back.
  g.add(new SphereGeometry(0.17, 10, 8), 0xffb347, { at: [0, 0.02, -0.4], glow: 1.5 });
  g.add(new TorusGeometry(0.2, 0.04, 5, 10), C.brass, { at: [0, 0.02, -0.4] });
  return g.build();
}

function ringGeometry(): BufferGeometry {
  const g = new Geo();
  g.add(new TorusGeometry(0.82, 0.055, 5, 22), C.gold, { rot: [Math.PI / 2, 0, 0], glow: 0.5 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    g.add(new IcosahedronGeometry(0.075, 0), C.goldPale, { at: [Math.cos(a) * 0.82, 0, Math.sin(a) * 0.82], glow: 1.0 });
  }
  return g.build();
}

/**
 * The Relic Sentinel: a brass-and-stone guardian that patrols high over the causeway ahead and,
 * when the runner stumbles, swoops down over their shoulder with its gold ring spinning and an
 * amber beam on their back. Stay clean and it lifts away; stumble again while it is there and it
 * takes the run.
 */
export class Guardian implements System {
  readonly name = 'guardian';
  private readonly body: Mesh;
  private readonly ring: Mesh;
  private readonly beam: Mesh;
  private readonly beamMat: MeshBasicMaterial;
  /** World position this frame (also read by the clearance audit). */
  x = 0;
  y = 12;
  z = -40;
  private time = 0;
  private support = 0;
  // The band of heights clear of whatever is passing (see `clearance`).
  private lo = 0;
  private hi = 0;
  private hardLo = 0;
  private hardHi = 0;
  private readonly dir = new Vector3();

  constructor(
    rc: Renderer,
    private readonly fx: Fx,
  ) {
    this.body = new Mesh(bodyGeometry(), Mats.world);
    this.ring = new Mesh(ringGeometry(), Mats.world);
    this.body.frustumCulled = this.ring.frustumCulled = false;
    this.body.receiveShadow = this.ring.receiveShadow = false;
    this.beamMat = patch(new MeshBasicMaterial({ color: 0xffa530, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, fog: false }), { lit: false });
    // A cone with its apex at the origin, opening along −Y (scaled each frame to reach the runner).
    const cone = new ConeGeometry(0.42, 1, 12, 1, true);
    cone.translate(0, -0.5, 0);
    this.beam = new Mesh(cone, this.beamMat);
    this.beam.frustumCulled = false;
    this.beam.renderOrder = 4;
    this.beam.visible = false;
    rc.scene.add(this.body, this.ring, this.beam);
  }

  reset(): void {
    this.x = 0;
    this.y = 12;
    this.z = -40;
    this.support = 0;
  }

  /**
   * It never touches the level. Its resting band is clear by construction, but on the way down from
   * patrol — or when a boost ring or a walkway sweeps past at its height — something can cross its
   * path. This finds the band of heights that is clear of everything overlapping its body and ring
   * in plan: `lo`/`hi` look a third of a second up the track (so it eases round things), and
   * `hardLo`/`hardHi` cover what is beside it this instant (a limit it is never allowed to cross).
   * It passes over a thing it is above, and under one it is below when there is room.
   */
  private clearance(ctx: GameContext, tx: number): void {
    const c = ctx.course;
    const run = ctx.run;
    const hw = GUARDIAN.halfW + 0.1;
    const x0 = Math.min(this.x, tx) - hw;
    const x1 = Math.max(this.x, tx) + hw;
    const d = run.distance - this.z;
    const look = run.speed * 0.34;
    const floor = this.support + 2.4 + GUARDIAN.halfH;
    this.lo = this.hardLo = -1e9;
    this.hi = this.hardHi = 1e9;
    const O = c.obs.items;
    for (let i = 0; i < c.obs.n; i++) {
      const o = O[i];
      if (o.hit) continue;
      const boxes = OB_BOXES[o.kind];
      for (let k = 0; k < boxes.length; k++) {
        const b = boxes[k];
        const cx = o.x + b[0];
        if (cx + b[3] < x0 || cx - b[3] > x1) continue;
        this.limit(o.d + b[2] - d, b[5], o.y + b[1], b[4], look, floor);
      }
    }
    const S = c.spans.items;
    for (let i = 0; i < c.spans.n; i++) {
      const s = S[i];
      if (s.x1 < x0 || s.x0 > x1) continue;
      // Deck top to the bottom of its truss.
      const half = (s.d1 - s.d0) / 2;
      this.limit(s.d0 + half - d, half, s.y - 0.22, 0.22, look, floor);
    }
  }

  /** Fold one box (centre `dz` up-track, `cy` high; half extents `hz`, `hy`) into the clear band. */
  private limit(dz: number, hz: number, cy: number, hy: number, look: number, floor: number): void {
    const reach = hz + GUARDIAN.halfW;
    if (dz > reach + 0.1 + look || dz < -(reach + 0.5)) return;
    const pad = hy + GUARDIAN.halfH;
    const over = this.y >= cy || cy - pad - 0.14 < floor;
    if (over) this.lo = Math.max(this.lo, cy + pad + 0.14);
    else this.hi = Math.min(this.hi, cy - pad - 0.14);
    if (Math.abs(dz) > reach + 0.06) return;
    if (over) this.hardLo = Math.max(this.hardLo, cy + pad + 0.03);
    else this.hardHi = Math.min(this.hardHi, cy - pad - 0.03);
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const p = ctx.player;
    const dt = t.dt;
    this.time += t.realDt;
    const time = this.time;
    // Follow the floor the runner stands on, never the arc of a jump.
    this.support = damp(this.support, p.supportY, 0.12, dt);

    const th = run.threat;
    const k = th * th * (3 - 2 * th);
    // Away: a slow patrol in the sky ahead.
    const awayX = Math.sin(time * 0.31) * 2.6;
    const awayY = this.support + 9.4 + Math.sin(time * 0.52) * 0.4;
    const awayZ = -34 + Math.sin(time * 0.23) * 4;
    // Near: over the shoulder on the side with more room.
    const side = p.x > 0.5 ? -1 : 1;
    const nearX = clamp(p.x + side * GUARDIAN.side, -GUARDIAN.maxX, GUARDIAN.maxX);
    const nearY = this.support + GUARDIAN.up + Math.sin(time * 3.1) * 0.03 * k;
    const tx = awayX + (nearX - awayX) * k;
    const ty = awayY + (nearY - awayY) * k;
    const tz = awayZ + (GUARDIAN.z - awayZ) * k;
    this.x = damp(this.x, tx, 0.08, dt);
    this.z = damp(this.z, tz, 0.05, dt);
    this.clearance(ctx, tx);
    let y = damp(this.y, this.lo > this.hi ? this.lo : clamp(ty, this.lo, this.hi), 0.06, dt);
    if (y < this.hardLo) y = this.hardLo;
    else if (y > this.hardHi) y = this.hardHi;
    this.y = y;

    this.body.position.set(this.x, this.y, this.z);
    // Away it faces back down the path; as it swoops it turns to stare down at the runner.
    this.body.rotation.set(-0.85 * k, Math.PI * (1 - k) - Math.atan2(p.x - this.x, 1.5) * k, 0, 'YXZ');
    this.ring.position.copy(this.body.position);
    this.ring.rotation.set(Math.sin(time * 1.7) * 0.1, time * (1.4 + k * 5), Math.cos(time * 1.3) * 0.1);

    // Eye glow, and the warning beam down onto the runner's back.
    const eye = 0.55 + k * 0.6 + Math.sin(time * 9) * 0.12 * k;
    this.fx.glow.put(this.x, this.y, this.z - 0.05, eye, eye, 1);
    this.fx.glow.tint(0.6, 0.33, 0.06);
    const show = k > 0.04 && run.phase !== 'ready';
    this.beam.visible = show;
    if (show) {
      const dx = p.x - this.x;
      const dy = p.y + 0.5 - (this.y - 0.4);
      const dz = 0 - this.z;
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      this.beam.position.set(this.x, this.y - 0.4, this.z);
      this.beam.scale.set(1.3, len, 1.3);
      this.beam.quaternion.setFromUnitVectors(DOWN, this.dir.set(dx / len, dy / len, dz / len));
      this.beamMat.opacity = k * (0.2 + Math.sin(time * 11) * 0.06) * (run.deathCause === 'caught' ? 2.2 : 1);
    }
  }
}
