import { Quaternion, Vector3, type Object3D } from 'three';
import { clamp } from '../core/MathUtil';

/**
 * Follow-through for what she wears: hair, hat brim, cape and pack.
 *
 * Each piece is one bone that lags behind the air it moves through. The point where it hangs is measured in the
 * world every frame; its speed sets how far the piece wants to trail, and a lightly damped spring takes it
 * there, so it arrives late, swings a little past and settles. Added on top of whatever the clips give the bone,
 * within hard limits that keep it out of the face, the neck and the shoulders. Looks only: nothing reads it back.
 */
interface Piece {
  name: string;
  /** Spring: natural frequency (rad/s) and damping ratio. */
  omega: number;
  zeta: number;
  /** Turn about x (+ swings a hanging piece forward) per unit of trail: up, back. */
  xUp: number;
  xBack: number;
  /** Turn about z (+ swings a hanging piece to her right) per unit of trail: right, up. */
  zRight: number;
  zUp: number;
  x: readonly [number, number];
  z: readonly [number, number];
}

const PIECES: readonly Piece[] = [
  { name: 'Hair_L', omega: 17, zeta: 0.34, xUp: -0.05, xBack: -0.1, zRight: 0.2, zUp: -0.26, x: [-0.16, 0.07], z: [-0.24, 0.05] },
  { name: 'Hair_R', omega: 18, zeta: 0.34, xUp: -0.05, xBack: -0.1, zRight: 0.2, zUp: 0.26, x: [-0.16, 0.07], z: [-0.05, 0.24] },
  { name: 'Hair_B', omega: 15, zeta: 0.32, xUp: -0.3, xBack: -0.12, zRight: 0.18, zUp: 0, x: [-0.28, 0.04], z: [-0.16, 0.16] },
  { name: 'Brim', omega: 26, zeta: 0.3, xUp: 0.07, xBack: 0.02, zRight: -0.05, zUp: 0, x: [-0.05, 0.07], z: [-0.05, 0.05] },
  { name: 'Mantle_Back', omega: 14, zeta: 0.36, xUp: -0.3, xBack: -0.1, zRight: 0.16, zUp: 0, x: [-0.32, 0.05], z: [-0.16, 0.16] },
  { name: 'Mantle_L', omega: 16, zeta: 0.36, xUp: -0.06, xBack: -0.08, zRight: 0.14, zUp: -0.22, x: [-0.12, 0.05], z: [-0.24, 0.05] },
  { name: 'Mantle_R', omega: 16, zeta: 0.36, xUp: -0.06, xBack: -0.08, zRight: 0.14, zUp: 0.22, x: [-0.12, 0.05], z: [-0.05, 0.24] },
  { name: 'Pack', omega: 22, zeta: 0.4, xUp: -0.08, xBack: 0, zRight: 0.05, zUp: 0, x: [-0.09, 0.02], z: [-0.05, 0.05] },
];
/** Speeds (m/s) at which the trail is about three quarters of its full amount: sideways, vertical, along the route. */
const V_SIDE = 7;
const V_UP = 5;
const V_BACK = 24;

interface Follower {
  p: Piece;
  bone: Object3D;
  parent: Object3D;
  /** What the clips (or the rest pose) gave the bone, before this is added. */
  base: Quaternion;
  at: Vector3;
  trail: Vector3;
  vel: Vector3;
}

const _q = new Quaternion();
const _qp = new Quaternion();
const _v = new Vector3();
const _t = new Vector3();
const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);

export class FollowThrough {
  private readonly list: Follower[] = [];
  private live = false;

  constructor(find: (name: string) => Object3D | null) {
    for (const p of PIECES) {
      const bone = find(p.name);
      if (!bone?.parent) continue;
      this.list.push({ p, bone, parent: bone.parent, base: bone.quaternion.clone(), at: new Vector3(), trail: new Vector3(), vel: new Vector3() });
    }
  }

  get pieces(): number {
    return this.list.length;
  }

  /** Everything hangs still again (a new run, a restart). */
  reset(): void {
    this.live = false;
    for (const f of this.list) {
      f.trail.set(0, 0, 0);
      f.vel.set(0, 0, 0);
    }
  }

  /** Take this off the bones again. Call before the clips are applied: a bone no clip moves would add up otherwise. */
  clear(): void {
    for (const f of this.list) f.bone.quaternion.copy(f.base);
  }

  /** `amount` 0..1 calms everything down (a tuck on the ground has no room for it). World matrices must be current. */
  apply(speed: number, amount: number, dt: number): void {
    for (const f of this.list) {
      f.base.copy(f.bone.quaternion);
      f.bone.getWorldPosition(_v);
      const still = !this.live || dt <= 0 || _v.distanceToSquared(f.at) > 4;
      // The trail it wants, in the world: against its own motion, and back with the wind of the run.
      if (still) _t.set(0, 0, Math.tanh(speed / V_BACK));
      else {
        _t.copy(_v).sub(f.at).divideScalar(dt);
        _t.set(-Math.tanh(_t.x / V_SIDE), -Math.tanh(_t.y / V_UP), Math.tanh((speed - _t.z) / V_BACK));
      }
      f.at.copy(_v);
      if (!this.live) f.trail.copy(_t);
      const { omega, zeta } = f.p;
      const n = Math.max(1, Math.ceil(dt * 120));
      const h = dt / n;
      for (let i = 0; i < n; i++) {
        f.vel.x += (omega * omega * (_t.x - f.trail.x) - 2 * zeta * omega * f.vel.x) * h;
        f.vel.y += (omega * omega * (_t.y - f.trail.y) - 2 * zeta * omega * f.vel.y) * h;
        f.vel.z += (omega * omega * (_t.z - f.trail.z) - 2 * zeta * omega * f.vel.z) * h;
        f.trail.addScaledVector(f.vel, h);
      }
      // Into the frame it hangs in: upside down in a roll, "up" is toward her feet.
      _v.copy(f.trail).applyQuaternion(f.parent.getWorldQuaternion(_qp).invert());
      const p = f.p;
      const rx = clamp(p.xUp * _v.y + p.xBack * _v.z, p.x[0], p.x[1]) * amount;
      const rz = clamp(p.zRight * _v.x + p.zUp * _v.y, p.z[0], p.z[1]) * amount;
      f.bone.quaternion.premultiply(_q.setFromAxisAngle(X, rx)).premultiply(_q.setFromAxisAngle(Z, rz));
    }
    this.live = true;
  }

  inspect(): Record<string, number[]> {
    return Object.fromEntries(this.list.map((f) => [f.p.name, f.trail.toArray().map((v) => Math.round(v * 1e3) / 1e3)]));
  }
}
