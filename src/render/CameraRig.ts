import { Vector3, type PerspectiveCamera } from 'three';
import { Tuning } from '../config/Tuning';
import { clamp, damp } from '../core/MathUtil';
import type { RenderContext } from './RenderContext';

/**
 * Third-person chase camera.
 * - Follows only part of the player's lateral motion (parallax keeps lanes readable).
 * - Vertical follow is lagged so jumps read as jumps instead of the world bobbing.
 * - Trauma-based shake (offset + roll) with smooth multi-sine noise, FOV scales with speed + kicks.
 */
export class CameraRig {
  private readonly cam: PerspectiveCamera;
  private x = 0;
  private y: number = Tuning.camera.height;
  private roll = 0;
  private trauma = 0;
  private fovKick = 0;
  private t = 0;
  private dip = 0;
  /** Height of what the runner stands on (roofs), followed fully but smoothly. */
  private base = 0;
  private readonly look = new Vector3();
  /** Sustained FOV widening (Overdrive) and roll (wall-run), eased toward their targets. */
  private extraFov = 0;
  private extraRoll = 0;
  private fovTarget = 0;
  private rollTarget = 0;

  constructor(private readonly rc: RenderContext) {
    this.cam = rc.camera;
  }

  addTrauma(amount: number): void {
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  kickFov(deg: number): void {
    this.fovKick += deg;
  }

  /** Brief downward dip (landing / slam weight). */
  addDip(amount: number): void {
    this.dip += amount;
  }

  /** Sustained mode offsets: extra FOV (deg) and extra roll (rad). */
  setExtras(fovDeg: number, roll: number): void {
    this.fovTarget = fovDeg;
    this.rollTarget = roll;
  }

  reset(): void {
    this.extraFov = this.extraRoll = this.fovTarget = this.rollTarget = 0;
    this.x = 0;
    this.y = Tuning.camera.height;
    this.roll = 0;
    this.trauma = 0;
    this.fovKick = 0;
    this.dip = 0;
    this.base = 0;
  }

  update(realDt: number, playerX: number, playerY: number, supportY: number, bank: number, speedNorm: number): void {
    const c = Tuning.camera;
    this.t += realDt;

    this.x = damp(this.x, playerX * c.followX, c.followXHalfLife, realDt);
    // Standing height (train roofs) is followed fully; only a fraction of the jump height on top of
    // it, lagged — sells verticality without nausea.
    this.base = damp(this.base, supportY, 0.2, realDt);
    const targetY = c.height + this.base + Math.max(0, playerY - this.base) * 0.55;
    this.y = damp(this.y, targetY, c.followYHalfLife, realDt);
    this.extraRoll = damp(this.extraRoll, this.rollTarget, 0.12, realDt);
    this.extraFov = damp(this.extraFov, this.fovTarget, 0.3, realDt);
    this.roll = damp(this.roll, -bank * c.rollFromBank + this.extraRoll, 0.08, realDt);
    this.dip = damp(this.dip, 0, 0.09, realDt);

    // Shake
    this.trauma = Math.max(0, this.trauma - c.shakeDecay * realDt);
    const s = this.trauma * this.trauma;
    const n1 = Math.sin(this.t * 37.1) * 0.5 + Math.sin(this.t * 61.7 + 1.3) * 0.3 + Math.sin(this.t * 89.3 + 2.1) * 0.2;
    const n2 = Math.sin(this.t * 41.9 + 0.7) * 0.5 + Math.sin(this.t * 73.1 + 2.9) * 0.3 + Math.sin(this.t * 97.7 + 0.2) * 0.2;
    const n3 = Math.sin(this.t * 29.3 + 1.9) * 0.6 + Math.sin(this.t * 53.9 + 0.4) * 0.4;

    const px = this.x + n1 * s * c.shakeMaxOffset;
    const py = this.y + n2 * s * c.shakeMaxOffset - this.dip;
    this.cam.position.set(px, py, c.distance);
    this.look.set(this.x * 0.9 + playerX * 0.08, c.lookHeight + this.base + Math.max(0, playerY - this.base) * 0.35 - this.dip * 0.4, -c.lookAhead);
    this.cam.lookAt(this.look);
    this.cam.rotateZ(this.roll + n3 * s * c.shakeMaxRoll);

    this.fovKick = damp(this.fovKick, 0, 0.18, realDt);
    const fov = this.rc.verticalFovFor(c.fov + c.fovSpeedBonus * Math.min(1, speedNorm) + this.extraFov + this.fovKick);
    if (Math.abs(fov - this.cam.fov) > 0.01) {
      this.cam.fov = fov;
      this.cam.updateProjectionMatrix();
    }
  }
}
