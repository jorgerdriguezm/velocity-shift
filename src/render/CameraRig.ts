import { Vector3 } from 'three';
import { Tuning } from '../config/Tuning';
import { clamp, damp, hash1 } from '../core/MathUtil';
import { type CameraMode, reviewCamera, reviewTune } from '../config/Review';
import { CriticalSpring } from '../core/Spring';
import type { GameContext } from '../core/Types';
import { laneToFrame } from '../world/Path';
import type { Renderer } from './Renderer';

export type Showcase = 'none' | 'style';
/** How much of the picture the open menu covers, as shares of its height (top, bottom) or width (right). */
export interface Cover {
  top: number;
  bottom: number;
  right: number;
}
/** The Style picture above a panel that comes up from the bottom (phones): her height with the hat and a little air (m), and the lens. */
const SHEET = { figure: 1.74, middle: 0.79, fov: 34, near: 3.1, far: 9, yaw: 2.8, side: 3 };

/** Where the chase camera sits and looks: metres behind and above the runner, and its aim point. */
interface Framing {
  distance: number;
  height: number;
  lookAhead: number;
  lookHeight: number;
  /** Share of the runner's height above the floor that the camera, and its aim point, rise by. */
  airCam: number;
  airLook: number;
  /**
   * Looking into a bend turns the view about the camera, which pushes the runner toward the outside
   * edge of the picture. With bendHold the whole camera also slides to the outside of the bend by
   * that amount (× bendHold), so the view turns about the runner instead: same look into the turn,
   * runner where they would be on a straight. It matters on a narrow screen framed close.
   */
  bendHold: number;
}

const T = Tuning.camera;
const ease = (t: number): number => t * t * (3 - 2 * t);
const _f = { x: 0, z: 0, ry: 0 };
/** How far down the route the camera reads a bend, and how much of that turn it takes up. */
const LEAD = 46;
const LEAD_GAIN = 0.55;
/** ω·t of a critically damped spring at its 95 % point: ω = SETTLE_95 / seconds. */
const SETTLE_95 = CriticalSpring.omegaForSettle(1);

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
  /**
   * Which rig is live. `steady` (Camera B) pans both ends of the camera with one spring and keeps
   * the horizon level. `close` (Camera C, the default) is the same rig framed nearer the explorer.
   * `baseline` is the original camera and `noroll` the original with only its roll removed; anything
   * but the default is reachable only through the review switch.
   */
  mode: CameraMode = reviewCamera();
  /**
   * Steady rig: the share of the runner's lane offset the camera takes up, and the 95 % settle time
   * of the pan for a held target, on a wide screen and on a tall phone (blended by composition).
   */
  readonly steady: { follow: number; settle: number; tallFollow: number; tallSettle: number } = { ...T.steady, ...reviewTune() };
  /** Camera C's framing, wide screen and tall phone (blended by composition like the standard one). */
  readonly close: { wide: Framing; tall: Framing; follow: number; tallFollow: number } = { wide: { ...T.close.wide }, tall: { ...T.close.tall }, follow: T.close.follow, tallFollow: T.close.tallFollow };
  /** The steady rig's one lateral state, in lane space: camera origin and aim point share it. */
  private readonly lateral = new CriticalSpring(0, SETTLE_95 / T.steady.settle);
  /** 0 on the ground … 1 carried by the wind route (Phase 5): only then does the camera go out over the gorge with her. */
  private aloft = 0;
  private skim = 0;
  /** 0 … 1: gone under the high walkway with her (Phase 6). */
  private below = 0;
  /** Seconds since she looked up at the opening tree (Phase 6; huge: not looking). */
  private gazeT = 1e9;
  gazeScale = 1;
  private trauma = 0;
  private fovKick = 0;
  private dip = 0;
  private time = 0;
  private showcase: Showcase = 'none';
  private show = 0;
  /** What the Style panel leaves of the picture; `null` until a panel has said so (framed for its usual size). */
  private cover: Cover | null = null;
  /** Drag-to-orbit on the home page (radians), springing back when released. */
  private orbit = 0;
  private orbitHeld = false;
  shakeScale = 1;
  /** Phase 6: how far the picture leans with the wall of the spillway (rad). Still for whoever has turned camera movement off. */
  private lean = 0;
  /** How far she has drawn away from the camera by gathering pace on the water, m. */
  private pull = 0;

  constructor(private readonly rc: Renderer) {}

  addTrauma(v: number): void {
    this.trauma = Math.min(1, this.trauma + v);
  }

  kickFov(deg: number): void {
    this.fovKick = Math.max(this.fovKick, deg);
  }

  /** Phase 6: the tree opens; look up for a moment. */
  lookUp(): void {
    this.gazeT = 0;
  }

  addDip(v: number): void {
    this.dip = Math.min(0.5, this.dip + v);
  }

  /** Style: her wing is open over her, and has to be in the picture. */
  wing = false;
  private wingK = 0;
  /** How far the camera is round to the Style portrait: 0 on the route, 1 in front of her. */
  get showing(): number {
    return this.show;
  }

  setShowcase(s: Showcase, cover?: Cover): void {
    this.showcase = s;
    // Kept while the camera swings back, so that closing the panel does not jerk the picture.
    if (cover) this.cover = cover;
  }

  drag(dx: number, held: boolean): void {
    this.orbitHeld = held;
    if (held) this.orbit = clamp(this.orbit + dx * 0.006, -0.7, 0.7);
  }

  reset(): void {
    this.support = 0;
    this.x = 0;
    this.lateral.snap(0);
    this.aloft = this.skim = this.below = 0;
    this.gazeT = 1e9;
    this.trauma = this.fovKick = this.dip = this.lean = this.pull = 0;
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
    const air = clamp(p.y - this.support, -3, 8);
    this.dip = damp(this.dip, 0, 0.09, dt);
    // A tall phone frame gets its own composition: a higher camera pitched down ~24°, so the horizon
    // sits in the top quarter, the explorer in the lower middle and the next 30 m of route fill the
    // rest. Landscape keeps the low, close chase. Aspects in between blend.
    const k = ease(clamp((1.15 - rc.aspect) / 0.6, 0, 1));
    const near = this.mode === 'close';
    const W: Framing = near ? this.close.wide : T;
    const N: Framing = near ? this.close.tall : T.tall;
    if (run.phase !== 'paused') this.aloft = damp(this.aloft, p.flight.active ? 1 : 0, p.flight.active ? 0.16 : 0.2, dt);
    if (run.phase !== 'paused') this.skim = damp(this.skim, p.ride.active ? 1 : 0, 0.2, dt);
    const up = this.aloft;
    const A = T.aloft;
    // (Off the crest the two hand over to each other: together they are never more than one.)
    const wet = this.skim * (1 - up);
    const B = T.skim;
    const camH = W.height + (N.height - W.height) * k + up * (A.height + (A.tallHeight - A.height) * k) + wet * (B.height + (B.tallHeight - B.height) * k);
    if (run.phase !== 'paused') this.pull = clamp(this.pull + p.ride.surge * B.pull * dt, -B.pullMax, B.pullMax) * Math.exp(-dt / B.pullTau);
    const back = this.pull * Math.min(1, this.shakeScale) + W.distance + (N.distance - W.distance) * k + up * (A.distance + (A.tallDistance - A.distance) * k) + wet * (B.distance + (B.tallDistance - B.distance) * k);
    const lookH = W.lookHeight + (N.lookHeight - W.lookHeight) * k;
    const lookA = W.lookAhead + (N.lookAhead - W.lookAhead) * k;
    const airCam = (W.airCam + (N.airCam - W.airCam) * k) * (1 - up - wet) + A.airCam * up + B.airCam * wet;
    const airLook = (W.airLook + (N.airLook - W.airLook) * k) * (1 - up - wet) + A.airLook * up + B.airLook * wet;
    const bendHold = W.bendHold + (N.bendHold - W.bendHold) * k;
    // Follow a jump with most of its height so the whole explorer and the landing stay in frame.
    // Both ends of the camera ride the route: on a bend it trails round behind the runner and looks
    // into the turn, so what is coming stays in the middle of the frame.
    //
    // Sideways, the original rig trails 62 % of the runner's offset and aims at 82 % of it at once:
    // the two ends move differently, so every lane change swings the view (yaw) and then swings it
    // back. The steady rig moves both ends by the same amount, from one spring in lane space: a lane
    // change slides the picture and never turns it. The explorer's own bank carries the dodge.
    let pan: number;
    let aim: number;
    if (this.mode === 'steady' || near) {
      const S = this.steady;
      const sp = this.lateral;
      // A paused run holds its picture: the spring neither settles under the pause card nor jumps on resume.
      if (run.phase !== 'paused') {
        // (In the air she can slide twice as fast as a lane change: the picture has to keep up or lose her.)
        sp.omega = (SETTLE_95 / (S.settle + (S.tallSettle - S.settle) * k)) * (1 + A.quick * up + B.quick * wet);
        const F = near ? this.close : S;
        const share = F.follow + (F.tallFollow - F.follow) * k;
        sp.target = p.x * (share + (A.follow - share) * up + (B.follow + (B.tallFollow - B.follow) * k - share) * wet);
        sp.step(dt);
      }
      pan = aim = sp.value;
    } else {
      pan = this.x = damp(this.x, p.x * T.followX, 0.07, dt);
      aim = p.x * 0.82;
    }
    laneToFrame(pan, back, _f);
    this.pos.set(_f.x, this.support + camH + air * airCam - this.dip, _f.z);
    laneToFrame(aim, -lookA, _f);
    this.look.set(_f.x, this.support + lookH + air * airLook, _f.z);
    if (this.gazeT < 9) {
      const G = T.gaze;
      if (run.phase !== 'paused') this.gazeT += dt;
      const g = ease(clamp(this.gazeT / G.into, 0, 1)) * (1 - ease(clamp((this.gazeT - G.into - G.hold) / G.out, 0, 1)));
      this.look.y += g * this.gazeScale * (G.up + (G.tallUp - G.up) * k);
    }
    if (run.mode === 'expedition') {
      const at = run.distance - back;
      const u = clamp((at - T.duck.from) / 8, 0, 1) * clamp((T.duck.until - at) / 8, 0, 1);
      if (u > 0) this.pos.y -= ease(u) * Math.max(0, this.pos.y - T.duck.y);
      const U = T.under;
      // (Not for whoever has just been thrown up by the mushroom, or is still on the wing: they are on their way over it.)
      const low = run.distance > U.from && at < U.until && !p.flight.active && p.y < 2.8 && p.vy < Tuning.player.jumpV + 1;
      if (run.phase !== 'paused') this.below = damp(this.below, low ? 1 : 0, U.ease, dt);
      this.pos.y -= this.below * Math.max(0, this.pos.y - U.y);
    }
    laneToFrame(0, -LEAD, _f);
    const lead = (_f.x / LEAD) * LEAD_GAIN * (lookA + back);
    this.look.x += lead;
    if (bendHold > 0) {
      const slide = (lead * back * bendHold) / (lookA + back);
      this.pos.x -= slide;
      this.look.x -= slide;
    }
    this.fovKick = damp(this.fovKick, 0, 0.18, dt);
    const chaseFov = T.fov + run.speedNorm * T.fovSpeed * (run.phase === 'ready' ? 0 : 1) + this.fovKick + p.ride.surge * (B.open + (B.tallOpen - B.open) * k) * Math.min(1, this.shakeScale);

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
    // On a phone held upright the panel comes up from the bottom: she is stood in the middle of what it leaves
    // free, whole, from the distance at which she fits there.
    const sheet = this.cover ? this.cover.bottom > 0.2 : portrait;
    const top = sheet ? (this.cover?.top ?? 0.08) : 0;
    const free = sheet ? Math.max(0.16, 1 - top - (this.cover?.bottom ?? 0.52)) : 1;
    const fr = sheet ? clamp(SHEET.figure / (2 * free * Math.tan((SHEET.fov * Math.PI) / 360)), SHEET.near, SHEET.far) : 3.1;
    // From that far off a full drag would carry the camera over the railing: it stops `side` metres off the middle.
    const room = Math.asin(Math.min(1, SHEET.side / fr));
    const b = sheet ? clamp(SHEET.yaw + this.orbit, Math.PI - room, Math.PI + room) : 2.55 + this.orbit;
    const fx = Math.sin(b) * fr;
    const fz = Math.cos(b) * fr;
    const fy = sheet ? SHEET.middle + 0.09 * fr : 1.25;
    const vy = portrait ? 2.25 : 1.75;
    this.heroPos.set(vx + (fx - vx) * s, vy + (fy - vy) * s, vz + (fz - vz) * s);
    this.heroLook.set((portrait ? 0.7 : 0.9) * (1 - s), 1.55 + ((sheet ? SHEET.middle : 0.9) - 1.55) * s, -16 * (1 - s));
    const vistaFov = portrait ? 62 : 46;
    // (Her wing opened over her takes nearly twice the room she does.)
    const open = (this.wingK = damp(this.wingK, this.wing ? 1 : 0, 0.16, dt));
    const closeFov = (Math.atan(Math.tan(((sheet ? SHEET.fov : 40) * Math.PI) / 360) * (1 + (sheet ? 0.95 : 0.6) * open)) * 360) / Math.PI;
    this.heroLook.y += 0.62 * open * s;
    const heroFov = vistaFov + (closeFov - vistaFov) * s;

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
    // Original rig only: roll the horizon with the runner's sideways speed.
    if (this.mode === 'baseline') cam.rotateZ(-clamp(p.xs.velocity * 0.0035, -0.05, 0.05) * (1 - w));
    const over = p.ride.active ? clamp(p.ride.tilt / 1.2, -1, 1) * (B.roll + (B.tallRoll - B.roll) * k) * Math.min(1, this.shakeScale) : 0;
    if (run.phase !== 'paused') this.lean = damp(this.lean, over, p.ride.active ? 0.16 : 0.22, dt);
    if (Math.abs(this.lean) > 1e-4) cam.rotateZ(-this.lean * (1 - w));
    const fov = rc.verticalFovFor(chaseFov) * (1 - w) + heroFov * w;
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    // The style drawer covers the right of the screen: slide the picture left to keep the explorer clear. On a
    // phone held upright it covers the bottom: slide the picture up by as much as its free part is above the middle.
    const off = s * w * (sheet ? 0 : Math.max(0.17, (this.cover?.right ?? 0) / 2));
    const offY = s * w * (sheet ? 0.5 - (top + free / 2) : 0);
    if (off > 0.001 || Math.abs(offY) > 0.001) {
      const W = rc.canvas.clientWidth || 1;
      const H = rc.canvas.clientHeight || 1;
      cam.setViewOffset(W, H, off * W, offY * H, W, H);
    } else if (cam.view?.enabled) cam.clearViewOffset();
  }
}
