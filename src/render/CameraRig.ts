import { Vector3 } from 'three';
import { Tuning } from '../config/Tuning';
import { clamp, damp, hash1 } from '../core/MathUtil';
import type { GameContext } from '../core/Types';
import { laneToFrame } from '../world/Path';
import type { Renderer } from './Renderer';

export type Showcase = 'none' | 'style';

const T = Tuning.camera;
const ease = (t: number): number => t * t * (3 - 2 * t);
const _f = { x: 0, z: 0, ry: 0 };
/** How far down the route the camera reads a bend, and how much of that turn it takes up. */
const LEAD = 46;
const LEAD_GAIN = 0.55;

/**
 * One camera, two poses, blended by `run.menu`:
 *
 *  - the **chase** pose: above and behind the runner, following the floor they stand on (so a jump
 *    reads as a jump, not as the world dropping), widening its lens with speed;
 *  - the **hero** pose of the home page: off the runner's shoulder on the cliffside bridge, looking
 *    out over the canyon to the Sky Conservatory. Opening the style drawer swings it round to face
 *    the explorer.
 *
 * Launching a run is just `run.menu` going 1 → 0 over 550 ms — the same scene, no cut.
 */
export class CameraRig {
  private readonly pos = new Vector3(0, T.height, T.distance);
  private readonly look = new Vector3(0, T.lookHeight, -T.lookAhead);
  private readonly heroPos = new Vector3();
  private readonly heroLook = new Vector3();
  private readonly outPos = new Vector3();
  private readonly outLook = new Vector3();
  private support = 0;
  private x = 0;
  private trauma = 0;
  private fovKick = 0;
  private dip = 0;
  private time = 0;
  private showcase: Showcase = 'none';
  private show = 0;
  /** Drag-to-orbit on the home page (radians), springing back when released. */
  private orbit = 0;
  private orbitHeld = false;
  shakeScale = 1;

  constructor(private readonly rc: Renderer) {}

  addTrauma(v: number): void {
    this.trauma = Math.min(1, this.trauma + v);
  }

  kickFov(deg: number): void {
    this.fovKick = Math.max(this.fovKick, deg);
  }

  addDip(v: number): void {
    this.dip = Math.min(0.5, this.dip + v);
  }

  setShowcase(s: Showcase): void {
    this.showcase = s;
  }

  drag(dx: number, held: boolean): void {
    this.orbitHeld = held;
    if (held) this.orbit = clamp(this.orbit + dx * 0.006, -0.7, 0.7);
  }

  reset(): void {
    this.support = 0;
    this.x = 0;
    this.trauma = this.fovKick = this.dip = 0;
  }

  update(ctx: GameContext, realDt: number): void {
    const rc = this.rc;
    const p = ctx.player;
    const run = ctx.run;
    const dt = Math.min(realDt, 0.05);
    this.time += dt;
    const portrait = rc.aspect < 1;

    // ---- Chase pose ---------------------------------------------------------------------------
    if (p.alive || run.deathCause !== 'fall') this.support = damp(this.support, p.supportY, 0.11, dt);
    this.x = damp(this.x, p.x * T.followX, 0.07, dt);
    const air = clamp(p.y - this.support, -3, 8);
    this.dip = damp(this.dip, 0, 0.09, dt);
    // A tall phone frame gets its own composition: a higher camera pitched down ~24°, so the horizon
    // sits in the top quarter, the explorer in the lower middle and the next 30 m of route fill the
    // rest. Landscape keeps the low, close chase. Aspects in between blend.
    const k = ease(clamp((1.15 - rc.aspect) / 0.6, 0, 1));
    const camH = T.height + (6.0 - T.height) * k;
    const back = T.distance + (6.2 - T.distance) * k;
    const lookH = T.lookHeight + (1.2 - T.lookHeight) * k;
    const lookA = T.lookAhead + (4.6 - T.lookAhead) * k;
    // Follow a jump with most of its height so the whole explorer and the landing stay in frame.
    // Both ends of the camera ride the route: on a bend it trails round behind the runner and looks
    // into the turn, so what is coming stays in the middle of the frame.
    laneToFrame(this.x, back, _f);
    this.pos.set(_f.x, this.support + camH + air * 0.55 - this.dip, _f.z);
    laneToFrame(p.x * 0.82, -lookA, _f);
    this.look.set(_f.x, this.support + lookH + air * 0.7, _f.z);
    laneToFrame(0, -LEAD, _f);
    this.look.x += (_f.x / LEAD) * LEAD_GAIN * (lookA + back);
    this.fovKick = damp(this.fovKick, 0, 0.18, dt);
    const chaseFov = T.fov + run.speedNorm * T.fovSpeed * (run.phase === 'ready' ? 0 : 1) + this.fovKick;

    // ---- Hero pose ----------------------------------------------------------------------------
    const s = (this.show = damp(this.show, this.showcase === 'style' ? 1 : 0, 0.13, dt));
    if (!this.orbitHeld) this.orbit = damp(this.orbit, 0, 0.35, dt);
    const sway = Math.sin(this.time * 0.25) * 0.12;
    // Vista: off the right shoulder, low, the bridge running away to the left of frame.
    // A phone held upright sees a narrow slice: stand further back and squarer behind the explorer,
    // looking a little right, so the explorer and the Conservatory both stay in frame.
    const a = (portrait ? 0.2 : 0.34) + this.orbit + sway * 0.25;
    const r = portrait ? 7.4 : 5.2;
    const vx = Math.sin(a) * r;
    const vz = Math.cos(a) * r;
    // Style: round in front of the explorer, close.
    const b = 2.55 + this.orbit;
    const fx = Math.sin(b) * 3.1;
    const fz = Math.cos(b) * 3.1;
    this.heroPos.set(vx + (fx - vx) * s, 1.75 + (1.25 - 1.75) * s + (portrait ? 0.5 : 0), vz + (fz - vz) * s);
    this.heroLook.set((portrait ? 0.7 : 0.9) * (1 - s), 1.55 + (0.9 - 1.55) * s, -16 * (1 - s));
    const heroFov = portrait ? 62 - s * 6 : 46 - s * 6;

    // ---- Blend --------------------------------------------------------------------------------
    const w = ease(clamp(run.menu, 0, 1));
    this.outPos.copy(this.pos).lerp(this.heroPos, w);
    this.outLook.copy(this.look).lerp(this.heroLook, w);
    // A small rise through the middle of the move gives the launch an arc instead of a slide.
    this.outPos.y += Math.sin(w * Math.PI) * 0.55;

    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    const sh = this.trauma * this.trauma * this.shakeScale * (1 - w);
    if (sh > 0.0005) {
      const n = this.time * 31;
      this.outPos.x += (hash1(Math.floor(n)) - 0.5) * 0.5 * sh;
      this.outPos.y += (hash1(Math.floor(n) + 71) - 0.5) * 0.4 * sh;
    }

    const cam = rc.camera;
    cam.position.copy(this.outPos);
    cam.lookAt(this.outLook);
    cam.rotateZ(-clamp(p.xs.velocity * 0.0035, -0.05, 0.05) * (1 - w));
    const fov = rc.verticalFovFor(chaseFov) * (1 - w) + heroFov * w;
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    // The style drawer covers the right of the screen: slide the picture left to keep the explorer clear.
    const off = s * w * (portrait ? 0 : 0.17);
    const offY = s * w * (portrait ? 0.2 : 0);
    if (off > 0.001 || offY > 0.001) {
      const W = rc.canvas.clientWidth || 1;
      const H = rc.canvas.clientHeight || 1;
      cam.setViewOffset(W, H, off * W, -offY * H, W, H);
    } else if (cam.view?.enabled) cam.clearViewOffset();
  }
}
