import { Euler, Object3D, Quaternion, Vector3 } from 'three';
import type { GameContext } from '../core/Types';
import { clamp, damp, smoothstep } from '../core/MathUtil';
import { SPILL, WALL_R, KERB_R, wallTop } from '../world/Spillway';
import { Skim } from '../world/Spray';

const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _t = new Vector3();
const _p = new Vector3();
const _d = new Vector3();
const _q = new Quaternion();
const _r = new Quaternion();
const _w = new Quaternion();
const _e = new Euler();
const _s = new Vector3();

interface Limb {
  a: Object3D;
  b: Object3D;
  c: Object3D;
  l1: number;
  l2: number;
}

/**
 * How she stands on the water (Phase 6), laid over whatever her clips are doing: side-on, one foot well ahead of the other,
 * both flat on the curved bed; knees that take up the chop and the pull of the bend, and stand her up where the climb runs
 * out of weight; hips and shoulders leaned into the turn she is making, arms along the line of her shoulders and lagging
 * behind it; the hand on the inside of the turn lying in the water once she is up the wall; her head level and on the way
 * ahead. It lets go slowly: she leaves the lip still crouched and still banked, and opens out in the air. Everything is read from the ride (`Ride`): the tilt under her, the steering, how high she is, the
 * cut of the sash, the crest coming. Nothing is keyed, so it is interrupted the moment the ride is.
 */
export class Stance {
  /** How much of it is on (0 … 1). */
  k = 0;
  /** Lean into the turn: + to the left, up the wall. Sprung, so that a reversal shows her weight going across. */
  lean = 0;
  private leanV = 0;
  private low = 0;
  /** The bank she carries off the water (rad): the body's roll outlives the pose, and unwinds. */
  private roll = 0;
  /** Where her arms hang behind her lean, and how heavy the bend makes her (1 = standing still). */
  private lag = 0;
  private lagV = 0;
  private weight = 1;
  /** How far she stands off square to the water, toward the wall (rad): on a steep bank her weight keeps her nearer upright. */
  private off = 0;
  /** How near the reaching hand is to the water (0 … 1): the spray and the sound read it. */
  touch = 0;
  private readonly legL: Limb | null;
  private readonly legR: Limb | null;
  private readonly armL: Limb | null;
  private readonly armR: Limb | null;
  private readonly hips: Object3D | null;
  private readonly spine: Object3D | null;
  private readonly chest: Object3D | null;
  private readonly head: Object3D | null;
  private readonly footL = new Quaternion();
  private readonly footR = new Quaternion();
  private readonly hipY: number;
  private readonly fingers: Object3D[] = [];

  /** `size`: metres of the world to one of the model's (bone lengths and hip height are in the model's). */
  constructor(bone: (name: string) => Object3D | null, wrap: Object3D, private readonly size: number) {
    const limb = (a: string, b: string, c: string): Limb | null => {
      const A = bone(a);
      const B = bone(b);
      const C = bone(c);
      return A && B && C ? { a: A, b: B, c: C, l1: B.position.length(), l2: C.position.length() } : null;
    };
    this.legL = limb('UpperLeg_L', 'LowerLeg_L', 'Foot_L');
    this.legR = limb('UpperLeg_R', 'LowerLeg_R', 'Foot_R');
    this.armL = limb('UpperArm_L', 'LowerArm_L', 'Hand_L');
    this.armR = limb('UpperArm_R', 'LowerArm_R', 'Hand_R');
    this.hips = bone('Hips');
    this.spine = bone('Spine');
    this.chest = bone('Chest');
    this.head = bone('Head');
    this.hipY = this.hips?.position.y ?? 0.86;
    for (const s of ['L', 'R']) for (const n of ['01', '02', '03']) {
      const f = bone(`Fingers_${n}_${s}`);
      if (f) this.fingers.push(f);
    }
    // The feet as they stand in the bind pose: flat.
    wrap.updateMatrixWorld(true);
    wrap.getWorldQuaternion(_w).invert();
    if (this.legL) this.footL.copy(this.legL.c.getWorldQuaternion(_q)).premultiply(_w);
    if (this.legR) this.footR.copy(this.legR.c.getWorldQuaternion(_q)).premultiply(_w);
  }

  get ok(): boolean {
    return !!(this.legL && this.legR && this.armL && this.armR && this.hips && this.spine && this.chest && this.head);
  }

  reset(): void {
    this.k = this.lean = this.leanV = this.low = this.touch = this.roll = this.lag = this.lagV = 0;
    this.weight = 1;
  }

  /** The state for this frame, before the body is placed: returns how far (rad) to roll it about its feet, + = to the left. */
  read(ctx: GameContext, dt: number): number {
    const p = ctx.player;
    const r = p.ride;
    const on = p.alive && r.active && p.rollT <= 0.07;
    // (Her feet come under her as the roll ends, not after it; off the lip it lets go more slowly. A roll or a fall drops it at once.)
    this.k = damp(this.k, on ? 1 : 0, on ? 0.036 : p.alive && p.rollT <= 0 && !p.grounded ? 0.075 : 0.035, dt);
    if (this.k < 1e-3) {
      if (!r.active && Math.abs(this.roll) < 1e-3) this.reset();
      if (!r.active) this.roll = damp(this.roll, 0, 0.11, dt);
      return this.roll;
    }
    if (r.active) {
      const D = ctx.run.distance;
      const cut = r.cutT > 0 ? 1 : 0;
      // Into the turn; and a little into the wall whenever she is up on it. The cut throws everything across.
      const want = cut ? clamp(r.w * 0.2, -1.15, 1.15) : clamp(-r.steer * 0.85 + 0.3 * smoothstep(0.8, 3, r.u) - 0.2 * smoothstep(0.3, 1.4, -r.u), -1, 1);
      const n = Math.max(1, Math.ceil(dt * 240));
      const h = dt / n;
      const om = cut ? 26 : 13;
      for (let i = 0; i < n; i++) {
        this.leanV += (om * om * (want - this.lean) - 2 * 0.62 * om * this.leanV) * h;
        this.lean += this.leanV * h;
        this.lagV += (81 * (this.lean - this.lag) - 2 * 0.45 * 9 * this.lagV) * h;
        this.lag += this.lagV * h;
      }
      // What the curve makes her weigh: the slope takes some of it, the speed of the climb round the bend adds to it.
      const R = r.u >= 0 ? WALL_R : KERB_R;
      const pull = clamp(Math.cos(r.tilt) * 0.75 + 0.25 + (r.w * r.w) / (R * 9.8), 0.3, 2.2);
      this.weight = damp(this.weight, pull, 0.05, dt);
      // Down into the inlet, deeper the harder she turns, and gathered under the crest until she lets go.
      const inlet = 1 - smoothstep(0.35, 0.95, r.t);
      const crest = smoothstep(SPILL.lift0 - 9, SPILL.lift0 - 1, D) * (1 - smoothstep(SPILL.lift1 + 1, SPILL.lift1 + 5, D));
      const chop = 0.075 * Math.sin(D * 0.83) + 0.05 * Math.sin(D * 1.97 + 1.3);
      const legs = 0.36 + 0.2 * Math.abs(this.lean) + 0.42 * (this.weight - 1) + chop;
      this.low = damp(this.low, clamp(Math.max(legs, inlet, crest * 0.95), 0.05, 1), 0.05, dt);
    }
    const steep = Math.sign(r.tilt) * smoothstep(0.15, 1.2, Math.abs(r.tilt));
    this.off = steep * 0.34 + this.lean * (0.34 - 0.14 * Math.abs(steep));
    if (r.active) this.roll = (-r.tilt + this.off) * this.k;
    else this.roll = damp(this.roll, 0, 0.11, dt);
    return this.roll;
  }

  /** Over the clips' pose, after the mixer. `frame`: the group whose origin is under her feet and whose up is hers. */
  apply(ctx: GameContext, frame: Object3D, time: number): void {
    const k = this.k;
    if (k < 1e-3 || !this.ok) {
      Skim.k = 0;
      return;
    }
    const r = ctx.player.ride;
    const L = this.lean;
    const low = this.low;
    const hips = this.hips!;
    const ripple = Math.sin(time * 13) * 0.012 + Math.sin(time * 7.7) * 0.012;
    const blend = (o: Object3D, x: number, y: number, z: number): void => {
      o.quaternion.slerp(_q.setFromEuler(_e.set(x, y, z, 'YXZ')), k);
    };
    // Which way she is turned: the left shoulder leads on the wall, and it comes round as she drops across.
    // (Left foot forward throughout: on the wall she stands across it, and squares up to drop down and cut back.)
    const side = 1 - 0.5 * smoothstep(0.3, 1.1, Math.abs(r.tilt));
    const turn = -0.98 * clamp(0.72 + L * 0.42, 0.22, 1.06);
    // Her shoulders start a turn before her hips do, and swing past it.
    const wind = clamp((L - this.lag) * 0.5, -0.4, 0.4);
    const H = this.hipY * (0.77 - 0.3 * low + ripple);
    const hx = 0.1 * L * low;
    hips.position.lerp(_t.set(hx - 0.05, H, 0.03), k);
    blend(hips, -0.16 - 0.26 * low, turn, 0.12 * L * side);
    blend(this.spine!, -0.14 - 0.2 * low, -turn * 0.12 + wind * 0.5, 0.26 * L * side);
    blend(this.chest!, -0.08 - 0.06 * low, -turn * 0.2 + wind * 0.5, 0.24 * L * side);
    const square = turn * 0.68 + wind;

    frame.updateMatrixWorld(true);
    frame.getWorldQuaternion(_w);
    const sc = frame.getWorldScale(_s).y;
    // --- Feet: one ahead, one behind, on the curve of the bed (which rises away from her on both sides).
    const R = r.u >= 0 ? WALL_R : KERB_R;
    const co = Math.cos(this.off);
    const si = Math.sin(this.off);
    /** A point `s` along the bed to her right of where she stands and `lift` off it, in her own frame. */
    const at = (s: number, lift: number, z: number, out: Vector3): Vector3 => {
      const h = (s * s) / (2 * R) + lift;
      return out.set(s * co + h * si, h * co - s * si, z);
    };
    const foot = (limb: Limb, rest: Quaternion, x: number, z: number, out: number, toe: number): void => {
      // Knees over the toes, and a little apart.
      const face = turn * toe - out * 0.3;
      this.solve(limb, frame.localToWorld(at(x, 0.075, z, _t)), _p.set(-Math.sin(face), 0.15, -Math.cos(face)).applyQuaternion(_w), k, sc);
      _q.copy(_w).multiply(_r.setFromEuler(_e.set(0, turn * toe + out * -0.12, x / R - this.off, 'ZYX'))).multiply(rest);
      limb.c.parent!.getWorldQuaternion(_r).invert();
      limb.c.quaternion.slerp(_r.multiply(_q), k);
      limb.c.updateMatrixWorld(true);
    };
    foot(this.legL!, this.footL, -0.09 - 0.03 * low, -0.33 - 0.07 * low, -1, 0.62);
    foot(this.legR!, this.footR, 0.11 + 0.04 * low, 0.29 + 0.07 * low, 1, 0.98);

    // Open hands: flat on the water, spread for balance.
    for (const f of this.fingers) f.quaternion.slerp(_q.setFromEuler(_e.set(0, 0, 0)), 0.85 * k);

    // --- Hands: the inside one goes down to the water, the other out and up for balance.
    const reach = smoothstep(0.35, 0.95, Math.abs(L)) * (L > 0 ? smoothstep(0.5, 1.6, r.u) : 1);
    const arm = (limb: Limb, side: number, inside: number): void => {
      const s = inside * reach;
      const o = limb.a.getWorldPosition(_b);
      frame.worldToLocal(o);
      // Free: along the line of her shoulders, elbow soft, rising and falling against her weight. Inside: in the water, at arm's length.
      // (However hard she lets go, an arm is thrown out for balance and never straight up.)
      const swing = clamp((this.lag - L) * side, -0.34, 0.5);
      const fx = o.x + side * 0.4 * Math.cos(square);
      const fy = o.y - 0.04 + 0.22 * (1 - inside) * Math.abs(L) - 0.5 * swing - 0.16 * (this.weight - 1) + Math.sin(time * 5 + side) * 0.02;
      const fz = o.z - side * 0.4 * Math.sin(square);
      const oz = o.z;
      // (Never past the rim: up there it runs along the last of the wall, just over her shoulder.)
      const reachTo = o.x * co - o.y * si + side * 0.34;
      const rim = side < 0 ? Math.max(reachTo, r.u - wallTop(ctx.run.distance) + 0.16) : reachTo;
      at(rim, 0.05 + 0.02 * Math.sin(time * 21), oz + 0.12, _t);
      _t.set(fx + (_t.x - fx) * s, fy + (_t.y - fy) * s, fz + (_t.z - fz) * s);
      frame.localToWorld(_t);
      this.solve(limb, _t, _p.set(side * 0.5, 0.25 - 0.6 * (1 - s), 0.9).applyQuaternion(_w), k, sc);
      if (s > 0.05) {
        limb.c.getWorldPosition(_t);
        this.touch = s * k;
        Skim.x = _t.x;
        Skim.y = _t.y;
        Skim.z = _t.z;
      }
    };
    this.touch = 0;
    arm(this.armL!, -1, L > 0 ? 1 : 0);
    arm(this.armR!, 1, L > 0 ? 0 : 1);

    Skim.k = this.touch;
    Skim.lean = L;

    // --- Head: level, and looking where she is going (across the water, when she turns).
    const head = this.head!;
    head.parent!.getWorldQuaternion(_r).invert();
    _q.setFromEuler(_e.set(-0.06, 0.28 * L, 0.35 * frame.rotation.z, 'YXZ'));
    head.quaternion.slerp(_r.multiply(_q), 0.85 * k);
  }

  /** Two bones to a point, bending toward `pole`; a target out of reach is reached for. */
  private solve(m: Limb, target: Vector3, pole: Vector3, k: number, scale: number): void {
    const l1 = m.l1 * scale * this.size;
    const l2 = m.l2 * scale * this.size;
    m.a.getWorldPosition(_a);
    _d.copy(target).sub(_a);
    const dist = clamp(_d.length(), Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.995);
    _d.normalize();
    const cos = clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
    pole.addScaledVector(_d, -pole.dot(_d)).normalize();
    _c.copy(_a).addScaledVector(_d, l1 * cos).addScaledVector(pole, l1 * Math.sqrt(1 - cos * cos));
    const end = _s.copy(_a).addScaledVector(_d, dist);
    this.aim(m.a, m.b, _c, k);
    this.aim(m.b, m.c, end, k);
  }

  private aim(bone: Object3D, child: Object3D, to: Vector3, k: number): void {
    bone.getWorldPosition(_a);
    child.getWorldPosition(_b).sub(_a).normalize();
    _d.copy(to).sub(_a).normalize();
    bone.getWorldQuaternion(_q).premultiply(_r.setFromUnitVectors(_b, _d));
    bone.parent!.getWorldQuaternion(_r).invert();
    bone.quaternion.slerp(_r.multiply(_q), k);
    bone.updateMatrixWorld(true);
  }
}
