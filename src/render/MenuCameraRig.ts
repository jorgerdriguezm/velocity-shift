import { Vector3, type PerspectiveCamera } from 'three';
import { clamp, damp } from '../core/MathUtil';
import type { CameraRig } from './CameraRig';

/** Where the open drawer leaves room for the runner. */
export type Showcase = 'none' | 'side' | 'top';

const easeInOutCubic = (x: number): number => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

/** RUN → chase camera. */
export const LAUNCH_ARC = 0.55;
/** Game over → Home: the same arc in reverse, a touch slower. */
const HOME_ARC = 0.8;

/**
 * The home page's camera. The menu lives in the running Three.js scene, so this is not a second
 * camera but a pose layered over the chase camera: `weight` 1 is the hero shot (low, three-quarter
 * front, long lens), 0 is the gameplay camera, and RUN sweeps between them on an orbit around the
 * runner — azimuth, radius and height are interpolated, so the move is an arc and never a cut.
 *
 * On top of the pose:
 * - a slow handheld breathing sway;
 * - "showcase" framing while a drawer is open: the projection is shifted (not the camera) so the
 *   runner sits in the free half of the screen, and a horizontal drag orbits for inspection.
 */
export class MenuCameraRig {
  /** 1 = hero pose, 0 = chase camera. */
  weight = 1;
  private from = 1;
  private to = 1;
  private arcT = 0;
  private arcDur = 0;
  private t = 0;
  /** Drag-to-rotate (radians), eased back to 0 when the drawer closes. */
  private yaw = 0;
  private yawTarget = 0;
  private showcase: Showcase = 'none';
  private offX = 0;
  private offY = 0;
  private zoom = 0;
  private viewOn = false;
  private readonly pos = new Vector3();
  private readonly look = new Vector3();

  /** Hero pose, relative to the runner (who faces −Z): azimuth is measured from straight behind. */
  private static readonly AZIMUTH = 2.56;
  private static readonly RADIUS = 5.9;
  private static readonly HEIGHT = 0.78;
  private static readonly LOOK_Y = 0.84;
  private static readonly FOV = 43;
  /** Farthest the camera may sit from the runner sideways (m). */
  private static readonly MAX_SIDE = 3.5;

  constructor(
    private readonly cam: PerspectiveCamera,
    private readonly chase: CameraRig,
  ) {}

  /** True while the camera is anywhere but the plain chase pose. */
  get active(): boolean {
    return this.weight > 0.0005 || this.viewOn;
  }

  /** Sit in the hero pose (boot, or straight after a reset). */
  snapHome(): void {
    this.weight = this.from = this.to = 1;
    this.arcDur = 0;
  }

  /** RUN: arc from wherever the camera is to the chase pose. */
  launch(): void {
    this.arc(0, LAUNCH_ARC);
    this.setShowcase('none');
  }

  /** Back to the diorama from the chase camera (game over → Home). */
  comeHome(): void {
    this.weight = 0;
    this.arc(1, HOME_ARC);
  }

  /** Plain chase camera right now (instant restart). */
  release(): void {
    this.weight = this.from = this.to = 0;
    this.arcDur = 0;
    this.setShowcase('none');
  }

  private arc(to: number, dur: number): void {
    this.from = this.weight;
    this.to = to;
    this.arcT = 0;
    this.arcDur = dur;
  }

  setShowcase(mode: Showcase): void {
    this.showcase = mode;
    if (mode === 'none') this.yawTarget = 0;
  }

  /** Horizontal drag while a drawer is open: orbit the runner a little. */
  drag(dxPixels: number, viewportWidth: number): void {
    if (this.showcase === 'none') return;
    this.yawTarget = clamp(this.yawTarget - (dxPixels / Math.max(320, viewportWidth)) * 3.2, -0.95, 1.1);
  }

  /**
   * Call after `CameraRig.update` (which has just written the chase pose into the camera).
   * `ax, ay` is the runner's standing position.
   */
  update(realDt: number, ax: number, ay: number): void {
    this.t += realDt;
    if (this.arcDur > 0) {
      this.arcT += realDt;
      const u = Math.min(1, this.arcT / this.arcDur);
      this.weight = this.from + (this.to - this.from) * easeInOutCubic(u);
      if (u >= 1) this.arcDur = 0;
    }
    const w = this.weight;
    const side = this.showcase === 'side' ? 1 : 0;
    const top = this.showcase === 'top' ? 1 : 0;
    this.offX = damp(this.offX, side * 0.19 * w, 0.11, realDt);
    this.offY = damp(this.offY, top * 0.2 * w, 0.11, realDt);
    this.zoom = damp(this.zoom, top * 0.3 + side * 0.06, 0.11, realDt);
    this.yaw = damp(this.yaw, this.yawTarget, 0.07, realDt);

    const cam = this.cam;
    const useView = Math.abs(this.offX) > 0.0008 || Math.abs(this.offY) > 0.0008;
    if (useView) {
      // Normalised view window: shifts the whole picture without moving or distorting the camera.
      cam.setViewOffset(1, 1, this.offX, this.offY, 1, 1);
      this.viewOn = true;
    } else if (this.viewOn) {
      cam.clearViewOffset();
      this.viewOn = false;
    }
    if (w <= 0.0005) return;

    const M = MenuCameraRig;
    const c = this.chase;
    // Handheld breathing: two slow, unrelated sines per axis.
    const b1 = Math.sin(this.t * 0.61) + Math.sin(this.t * 1.07 + 1.3) * 0.5;
    const b2 = Math.sin(this.t * 0.47 + 2.1) + Math.sin(this.t * 0.93 + 0.4) * 0.5;
    const az = (M.AZIMUTH + this.yaw + b1 * 0.012) * w;
    // Chase pose in the same orbit terms (straight behind, at its own distance and height).
    const cr = Math.hypot(c.chasePos.x - ax, c.chasePos.z);
    // Mid-sweep the orbit tightens, so the camera cuts inside trackside pillars and walls instead
    // of swinging out through them.
    let r = (cr + (M.RADIUS * (1 + this.zoom) - cr) * w) * (1 - 0.36 * Math.sin(Math.PI * w));
    // Never leave the track bed sideways (platforms, walls and parked trains start just beyond it):
    // an orbit toward the side closes in on the runner instead of pushing through scenery.
    const sx = Math.abs(Math.sin(az));
    let widen = 1;
    if (sx * r > M.MAX_SIDE) {
      // …and the lens opens by the same factor, so the runner stays the same size in frame.
      widen = (sx * r) / M.MAX_SIDE;
      r = M.MAX_SIDE / sx;
    }
    const h = c.chasePos.y + (ay + M.HEIGHT + b2 * 0.018 - c.chasePos.y) * w;
    // Lateral offsets of the chase camera (follow lag, avoidance, shake) fade out with the blend.
    const lateral = (c.chasePos.x - ax) * (1 - w);
    this.pos.set(ax + Math.sin(az) * r + lateral, h, Math.cos(az) * r);
    // The aim stays on the runner for most of the sweep and only late lets go to look down the line.
    const away = (1 - w) * (1 - w);
    this.look.set(ax + b1 * 0.01, ay + M.LOOK_Y + b2 * 0.008, 0).lerp(c.chaseLook, away);
    cam.position.copy(this.pos);
    cam.lookAt(this.look);
    cam.rotateZ(c.chaseRoll * (1 - w));
    const hero = widen === 1 ? M.FOV : (2 * Math.atan(Math.tan((M.FOV * Math.PI) / 360) * widen) * 180) / Math.PI;
    const fov = c.chaseFov + (hero - c.chaseFov) * w;
    if (Math.abs(fov - cam.fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  }
}
