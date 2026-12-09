import { Color, Vector3 } from 'three';
import type { GameContext } from '../core/GameContext';
import { TAU, clamp, damp, smoothstep } from '../core/MathUtil';
import type { FrameTime, System } from '../core/System';
import { GlbRunner } from './GlbRunner';
import { CurveUniforms } from '../render/CurvedWorld';
import { colorwayOf, trailOf } from '../meta/Cosmetics';
import { RunnerRig, RunnerRim } from './RunnerRig';

/** Joint channels of a pose. A pose is a flat Float32Array indexed by these. */
const enum J {
  PelvisY,
  TorsoX,
  TorsoY,
  TorsoZ,
  HeadX,
  LShX,
  LShZ,
  LElX,
  RShX,
  RShZ,
  RElX,
  LHipX,
  LKneeX,
  RHipX,
  RKneeX,
  /** Hip counter-rotation (yaw) and hip drop (roll) — only the run cycle drives these. */
  PelvisYaw,
  PelvisRoll,
  COUNT,
}

type Pose = Float32Array;
const newPose = (): Pose => new Float32Array(J.COUNT);

/**
 * Fully procedural animation: no clips. Each frame we evaluate a handful of parametric poses
 * (idle, run cycle, jump arc, slam, roll ball) and blend them with damped weights, then layer
 * bank lean, landing squash and the roll spin on top.
 */
export class RunnerAnimator implements System {
  readonly name = 'runnerAnimator';
  readonly rig: RunnerRig;
  /** Imported runner.glb (replaces the procedural body when present). */
  readonly glb: GlbRunner | null;

  private readonly idle = newPose();
  private readonly run = newPose();
  private readonly air = newPose();
  private readonly slam = newPose();
  private readonly ball = newPose();
  private readonly out = newPose();

  private wIdle = 1;
  private wRun = 0;
  private wAir = 0;
  private wSlam = 0;
  private wBall = 0;
  /** Grind stance layer (rails). */
  private wGrind = 0;

  private phase = 0;
  private time = 0;
  private spinAngle = 0;
  private squash = 0;
  private squashVel = 0;
  /** Stumble flinch clock (−1 = none). */
  private stumbleT = -1;
  /** Knock-down blend after death (0..1) and its direction (+1 backwards for a crash). */
  private down = 0;
  private downDir = 1;
  private readonly anchor = new Vector3();
  /** Lateral velocity (m/s, smoothed) → lean into lane switches, scarf whip. */
  private lastX = 0;
  private vx = 0;
  private lean = 0;
  /** Wall-run posture blend and which side the wall is on. */
  private wWall = 0;
  private wallSide = 1;
  /** Contact-shadow pulse on impacts / near misses (decays). */
  private shadowPulse = 0;
  /** Held squash after a slam landing (decays) — the "weight" beat before the roll. */
  private slamHold = 0;
  private readonly rimCol = new Color();
  /** Idle-only head yaw (glancing at the camera / down the line), blended by the idle weight. */
  private headYaw = 0;

  constructor(ctx: GameContext) {
    this.rig = new RunnerRig(ctx.rc.scene);
    this.glb = ctx.gfx.assets.runner ? new GlbRunner(ctx.gfx.assets.runner, ctx.rc.scene) : null;
    if (this.glb) this.rig.body.visible = false;
    // Unlockable look: outfit colourway + scarf / trail gradient, from the save.
    const restyle = (): void => {
      const c = colorwayOf(ctx.save);
      const t = trailOf(ctx.save);
      this.rig.applyColorway({ ...c.colors, scarfA: t.a, scarfB: t.b });
    };
    restyle();
    ctx.bus.on('cosmetic', restyle);
    ctx.bus.on('land', ({ impact }) => {
      this.kickSquash(impact * 0.014);
      if (impact > 8) this.shadowPulse = Math.max(this.shadowPulse, Math.min(1, impact * 0.04));
    });
    ctx.bus.on('slam', ({ impact }) => {
      // Slam landing: hard squash that holds for a beat, shadow slaps outward.
      this.kickSquash(0.3 + impact * 0.012);
      this.slamHold = 1;
      this.shadowPulse = 1;
    });
    // Launch: a snap of stretch (the spring then overshoots into a little squash at the apex).
    ctx.bus.on('jump', () => this.kickSquash(-0.3));
    ctx.bus.on('slamStart', () => this.kickSquash(-0.22));
    ctx.bus.on('closeCall', () => (this.shadowPulse = Math.max(this.shadowPulse, 0.8)));
    ctx.bus.on('smash', () => (this.shadowPulse = 1));
    ctx.bus.on('hit', () => {
      this.stumbleT = 0;
      this.kickSquash(0.25);
    });
    ctx.bus.on('death', ({ cause }) => (this.downDir = cause === 'crash' ? 1 : -0.45));
    // Launch from the home page: a dip of anticipation on the press, then the spring throws the
    // runner up and forward as control begins.
    ctx.bus.on('launch', () => this.kickSquash(0.34));
    ctx.bus.on('runStart', () => this.kickSquash(-0.26));
    this.reset(ctx);
  }

  reset(ctx: GameContext): void {
    this.spinAngle = 0;
    this.squash = 0;
    this.squashVel = 0;
    this.stumbleT = -1;
    this.down = 0;
    this.wIdle = 1;
    this.wRun = this.wAir = this.wSlam = this.wBall = this.wGrind = this.wWall = 0;
    this.lastX = ctx.player.x;
    this.vx = this.lean = this.shadowPulse = this.slamHold = 0;
    this.syncRoot(ctx);
    this.rig.root.updateMatrixWorld(true);
    this.rig.scarfAnchor.getWorldPosition(this.anchor);
    this.rig.scarf.reset(this.anchor);
  }

  private kickSquash(v: number): void {
    this.squashVel += clamp(v, -0.7, 0.7) * 9;
  }

  private syncRoot(ctx: GameContext): void {
    const p = ctx.player;
    const root = this.rig.root;
    root.position.set(p.x, p.y, 0);
    // Bank into lane switches (controller bank + velocity lean), tilt off the wall on a wall-run,
    // and yaw a touch toward the direction of travel.
    root.rotation.z = p.bank + this.lean * 0.55 + this.wallSide * this.wWall * 0.34;
    root.rotation.y = -this.lean * 0.5;
    if (this.glb) {
      this.glb.root.position.set(p.x, p.y, 0);
      this.glb.root.rotation.z = p.bank;
    }
  }

  /** GLB mode: pick a clip from controller state; procedural spin if the file lacks a Roll clip. */
  private updateGlb(ctx: GameContext, dt: number): void {
    const g = this.glb!;
    const p = ctx.player;
    if (p.rolling) g.play('Roll');
    else if (!p.grounded) g.play('Jump');
    else if (ctx.run.speed > 0.1) g.play('Run');
    else g.play('Idle');
    g.setRunRate(0.75 + ctx.run.speedNorm * 0.5);
    g.spin.rotation.x = g.has('Roll') ? 0 : this.spinAngle;
    g.update(dt);
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const dt = t.dt;
    const p = ctx.player;
    const run = ctx.run;
    this.time += dt;

    // --- Gait phase: cadence rises with speed (≈1.75 strides/s at base, ≈2.3 at max).
    const moving = run.speed > 0.1;
    const cadence = 1.3 + run.speed * 0.034;
    if (moving) this.phase = (this.phase + TAU * cadence * dt) % TAU;

    // --- Lateral velocity → lean (real time, so it eases even through hitstop).
    if (t.realDt > 0) {
      const raw = clamp((p.x - this.lastX) / t.realDt, -30, 30);
      this.lastX = p.x;
      this.vx = damp(this.vx, dt > 0 ? raw : 0, 0.035, t.realDt);
      this.lean = damp(this.lean, clamp(-this.vx * 0.045, -0.42, 0.42), 0.05, t.realDt);
    }
    if (p.air === 'wall') this.wallSide = p.wallSide;
    this.wWall = damp(this.wWall, p.air === 'wall' ? 1 : 0, 0.05, dt);
    this.shadowPulse = damp(this.shadowPulse, 0, 0.09, t.realDt);
    this.slamHold = damp(this.slamHold, 0, 0.07, dt);

    // --- Target weights
    const grounded = p.grounded;
    const tIdle = !moving && grounded && !p.rolling ? 1 : 0;
    const tBall = p.rolling ? 1 : 0;
    const tSlam = p.air === 'slam' ? 1 : 0;
    // Wall-running is running (the bank/roll sells the wall); only true flight uses the air pose.
    const walling = p.air === 'wall';
    const tAir = !grounded && p.air !== 'slam' && !walling ? 1 : 0;
    const tRun = moving && (grounded || walling) && !p.rolling ? 1 : 0;
    this.wIdle = damp(this.wIdle, tIdle, 0.12, dt);
    this.wRun = damp(this.wRun, tRun, 0.05, dt);
    this.wAir = damp(this.wAir, tAir, 0.045, dt);
    this.wSlam = damp(this.wSlam, tSlam, 0.02, dt);
    this.wBall = damp(this.wBall, tBall, 0.03, dt);

    // --- Evaluate poses
    this.poseIdle(this.idle);
    this.poseRun(this.run, this.phase, clamp(0.75 + run.speedNorm * 0.35, 0, 1.1));
    this.poseAir(this.air, clamp(p.vy / Math.max(p.jumpV0, 1), -1, 1), p.stateTime);
    this.poseSlam(this.slam);
    this.poseBall(this.ball);

    const ws = this.wIdle + this.wRun + this.wAir + this.wSlam + this.wBall || 1;
    const o = this.out;
    for (let i = 0; i < J.COUNT; i++) {
      o[i] =
        (this.idle[i] * this.wIdle + this.run[i] * this.wRun + this.air[i] * this.wAir + this.slam[i] * this.wSlam + this.ball[i] * this.wBall) / ws;
    }

    // --- Grind stance: side-on surf crouch, arms out for balance, a little wobble.
    this.wGrind = damp(this.wGrind, p.onRail && grounded && !p.rolling ? 1 : 0, 0.04, dt);
    if (this.wGrind > 0.001) {
      const w = this.wGrind;
      const wob = Math.sin(this.time * 7.3) * 0.08 + Math.sin(this.time * 12.1) * 0.04;
      const mix = (j: number, v: number): void => {
        o[j] += (v - o[j]) * w;
      };
      mix(J.PelvisY, -0.2);
      mix(J.TorsoX, -0.3);
      mix(J.TorsoY, 0.75);
      mix(J.TorsoZ, wob);
      mix(J.HeadX, 0.15);
      mix(J.LHipX, 0.8);
      mix(J.RHipX, 0.55);
      mix(J.LKneeX, -1.15);
      mix(J.RKneeX, -0.95);
      mix(J.LShX, 0.25);
      mix(J.RShX, 0.25);
      mix(J.LShZ, -1.25 + wob);
      mix(J.RShZ, 1.25 + wob);
      mix(J.LElX, 0.3);
      mix(J.RElX, 0.3);
    }

    // --- Wall-run posture: body tilted off the wall, inside hand trailing along it, outside arm
    // thrown wide for balance, knees driving high.
    if (this.wWall > 0.001) {
      const w = this.wWall;
      const sgn = this.wallSide;
      const mixW = (j: number, v: number): void => {
        o[j] += (v - o[j]) * w;
      };
      mixW(J.TorsoZ, -sgn * 0.22);
      mixW(J.TorsoX, -0.38);
      mixW(sgn > 0 ? J.RShZ : J.LShZ, sgn * 1.45);
      mixW(sgn > 0 ? J.RShX : J.LShX, 0.5);
      mixW(sgn > 0 ? J.RElX : J.LElX, 0.25);
      mixW(sgn > 0 ? J.LShZ : J.RShZ, -sgn * 0.9);
      o[J.PelvisY] -= 0.06 * w;
    }

    // --- Stumble flinch: pitch forward, arms flung out, head snaps down — layered over everything.
    if (this.stumbleT >= 0) {
      this.stumbleT += dt;
      const k = Math.sin(Math.PI * Math.min(1, this.stumbleT / 0.42));
      o[J.TorsoX] -= 0.55 * k;
      o[J.HeadX] += 0.35 * k;
      o[J.LShZ] -= 1.0 * k;
      o[J.RShZ] += 1.0 * k;
      o[J.LShX] += 0.8 * k;
      o[J.RShX] -= 0.4 * k;
      if (this.stumbleT > 0.42) this.stumbleT = -1;
    }
    if (p.dead) {
      this.down = Math.min(1, this.down + dt * 3.2);
      const k = smoothstep(0, 1, this.down);
      o[J.TorsoX] = o[J.TorsoX] * (1 - k) + -0.2 * this.downDir * k;
      o[J.LShZ] -= 0.9 * k;
      o[J.RShZ] += 0.9 * k;
      o[J.LShX] += 1.6 * k;
      o[J.RShX] += 1.3 * k;
      o[J.LHipX] = o[J.LHipX] * (1 - k) + 0.9 * k;
      o[J.LKneeX] = o[J.LKneeX] * (1 - k) - 0.4 * k;
    }

    // --- Roll spin: one full forward revolution over the roll; if cancelled, finish or unwind smoothly.
    if (p.rolling) {
      const pr = p.rollProgress;
      this.spinAngle = -TAU * smoothstep(0.0, 0.92, pr);
    } else if (this.spinAngle !== 0) {
      if (this.spinAngle > -Math.PI) {
        this.spinAngle = damp(this.spinAngle, 0, 0.04, dt);
        if (this.spinAngle > -0.01) this.spinAngle = 0;
      } else {
        this.spinAngle -= 16 * dt;
        if (this.spinAngle <= -TAU) this.spinAngle = 0;
      }
    }

    // --- Squash & stretch spring (landing weight, jump stretch)
    const k = 260;
    const c = 2 * Math.sqrt(k) * 0.5;
    this.squashVel += (-k * this.squash - c * this.squashVel) * dt;
    this.squash = clamp(this.squash + this.squashVel * dt, -0.42, 0.4);
    // Fast-fall slam stretches the whole body down the dive; rising jumps stretch a little too.
    const rising = !grounded && p.air !== 'wall' ? clamp(p.vy / Math.max(p.jumpV0, 1), 0, 1) : 0;
    const stretch = (p.air === 'slam' ? 0.2 : rising * 0.08) - this.slamHold * 0.16;

    if (p.dead) this.spinAngle = 1.35 * this.downDir * smoothstep(0, 1, this.down);
    this.apply(o, p.bank, stretch, this.wIdle / ws);
    this.syncRoot(ctx);

    // --- Scarf + shadow
    if (this.glb) this.updateGlb(ctx, dt);
    this.rig.root.updateMatrixWorld(true);
    if (this.glb) {
      this.glb.root.updateMatrixWorld(true);
      this.glb.anchor(this.anchor);
    } else {
      this.rig.scarfAnchor.getWorldPosition(this.anchor);
    }
    // Standing still there is still a breeze down the line, with slow gusts.
    const breeze = run.phase === 'ready' ? 1.5 + Math.sin(this.time * 0.9) * 0.8 + Math.sin(this.time * 2.3 + 1) * 0.4 : 0;
    this.rig.scarf.update(dt, this.anchor, Math.max(run.speed, breeze), p.vy, this.vx);
    // Contact shadow: shrinks with height, and slaps outward on impacts / near misses.
    const hAbove = Math.max(0, p.y - p.groundY);
    const sh = this.rig.shadow;
    sh.position.set(p.x, p.groundY + 0.02, 0.05);
    const s = clamp(1 - hAbove * 0.16, 0.35, 1);
    const pulse = 1 + this.shadowPulse * 0.6;
    sh.scale.set(s * (p.rolling ? 1.1 : 1) * pulse, s * pulse, 1);
    (sh.material as { opacity: number }).opacity = Math.min(1, s * (1 + this.shadowPulse * 0.35));

    // Rim light: the district's sky rim normally; in Overdrive a hot cyan ↔ magenta rim that keeps
    // the runner readable against anything.
    const od = run.overdrive > 0 && run.phase !== 'over' ? 1 : 0;
    const rim = RunnerRim.uRimStrength;
    // On the home page the district's rim light is pushed harder: a warm edge against the sky.
    rim.value = damp(rim.value, od ? 2.6 : CurveUniforms.uRimStrength.value * (1 + run.menu * 0.9), 0.08, t.realDt);
    if (od) {
      const k2 = 0.5 + 0.5 * Math.sin(this.time * 6.5);
      this.rimCol.setRGB(0.25 + 0.75 * k2, 0.97 - 0.72 * k2, 1.0 - 0.36 * k2);
    } else this.rimCol.copy(CurveUniforms.uRimColor.value);
    RunnerRim.uRimColor.value.lerp(this.rimCol, Math.min(1, t.realDt * 10));
  }

  private apply(o: Pose, bank: number, stretch: number, idle: number): void {
    const r = this.rig;
    const sq = this.squash;
    r.spin.rotation.x = this.spinAngle;
    r.spin.scale.set(1 + sq * 0.45 - stretch * 0.3, 1 - sq + stretch, 1 + sq * 0.45 - stretch * 0.3);
    r.pelvis.position.y = RunnerRig.PELVIS_Y - RunnerRig.SPIN_PIVOT + o[J.PelvisY];
    r.torso.rotation.set(o[J.TorsoX], o[J.TorsoY], o[J.TorsoZ] + bank * 0.6);
    r.head.rotation.set(o[J.HeadX], -o[J.TorsoY] * 0.6 + this.headYaw * idle, -bank * 0.5);
    r.lShoulder.rotation.set(o[J.LShX], 0, o[J.LShZ]);
    r.rShoulder.rotation.set(o[J.RShX], 0, o[J.RShZ]);
    r.lElbow.rotation.x = o[J.LElX];
    r.rElbow.rotation.x = o[J.RElX];
    r.lHip.rotation.x = o[J.LHipX];
    r.rHip.rotation.x = o[J.RHipX];
    r.lKnee.rotation.x = o[J.LKneeX];
    r.rKnee.rotation.x = o[J.RKneeX];
    // Hips counter-rotate against the shoulders and drop on the swing side.
    r.pelvis.rotation.y = -o[J.TorsoY] * 0.5 + o[J.PelvisYaw];
    r.pelvis.rotation.z = o[J.PelvisRoll];
  }

  // ---------------------------------------------------------------- poses
  // Conventions (runner faces −Z): +X rotation swings a limb forward; −X knee rotation bends it back.

  /**
   * Home-page idle: a relaxed, ready stance — weight shifting, a light bounce on the balls of the
   * feet, and two things on slow, unrelated clocks so the loop never looks like a loop: a glance at
   * the camera / down the line, and a hand up to the visor.
   */
  private poseIdle(o: Pose): void {
    const t = this.time;
    const b = Math.sin(t * 2.1);
    const bounce = Math.abs(Math.sin(t * 2.9));
    const shift = Math.sin(t * 0.55);
    // Glance cycle (11 s): the camera, back down the track, a quick look over the other shoulder.
    const g = (t % 11) / 11;
    const cam = smoothstep(0.02, 0.1, g) - smoothstep(0.38, 0.46, g);
    const away = smoothstep(0.62, 0.68, g) - smoothstep(0.78, 0.86, g);
    this.headYaw = -0.52 * cam + 0.42 * away + Math.sin(t * 0.7) * 0.03;
    // Visor check (every 7.5 s, ~1.5 s long): right hand up to the brow, head tips into it.
    const v = (t % 7.5) / 7.5;
    const visor = smoothstep(0.7, 0.76, v) - smoothstep(0.88, 0.96, v);

    o[J.PelvisY] = -0.035 + bounce * 0.016 + b * 0.004;
    o[J.PelvisYaw] = shift * 0.05;
    o[J.PelvisRoll] = shift * 0.03;
    o[J.TorsoX] = -0.09 + b * 0.018;
    o[J.TorsoY] = -0.12 * cam + shift * 0.04;
    o[J.TorsoZ] = -shift * 0.025;
    o[J.HeadX] = 0.04 + visor * 0.12 - away * 0.05;
    o[J.LShX] = 0.14 + b * 0.03;
    o[J.RShX] = 0.1 - b * 0.03 + visor * 2.05;
    o[J.LShZ] = -0.2 - b * 0.02;
    o[J.RShZ] = 0.2 + b * 0.02 - visor * 0.28;
    o[J.LElX] = 0.5 + bounce * 0.06;
    o[J.RElX] = 0.45 + bounce * 0.06 + visor * 1.75;
    // Staggered feet, knees soft.
    o[J.LHipX] = 0.16 + shift * 0.03;
    o[J.RHipX] = -0.12 - shift * 0.03;
    o[J.LKneeX] = -0.24 - bounce * 0.05;
    o[J.RKneeX] = -0.14 - bounce * 0.05;
  }

  private poseRun(o: Pose, ph: number, I: number): void {
    const s = Math.sin(ph);
    const c = Math.cos(ph);
    // Knee: big fold while the thigh swings forward (c > 0 for left), slight bend in stance.
    const lKnee = 0.2 + 1.45 * Math.pow(Math.max(0, c), 0.8) + 0.25 * Math.max(0, -s);
    const rKnee = 0.2 + 1.45 * Math.pow(Math.max(0, -c), 0.8) + 0.25 * Math.max(0, s);
    o[J.PelvisY] = (Math.abs(c) * 0.085 - 0.065) * I;
    o[J.TorsoX] = -0.28 * I;
    // Shoulders wind one way, hips the other (the torso is parented to the pelvis, so the pelvis
    // yaw is taken back out of the shoulders by the apply step's −TorsoY·0.5 plus this channel).
    o[J.TorsoY] = s * 0.34 * I;
    o[J.TorsoZ] = -s * 0.05 * I;
    o[J.PelvisYaw] = -s * 0.2 * I;
    o[J.PelvisRoll] = c * 0.07 * I;
    o[J.HeadX] = 0.16 * I;
    o[J.LHipX] = s * 0.95 * I;
    o[J.RHipX] = -s * 0.95 * I;
    o[J.LKneeX] = -lKnee * I;
    o[J.RKneeX] = -rKnee * I;
    o[J.LShX] = -s * 0.95 * I;
    o[J.RShX] = s * 0.95 * I;
    o[J.LShZ] = -0.14;
    o[J.RShZ] = 0.14;
    o[J.LElX] = 1.35 + Math.max(0, -s) * 0.35;
    o[J.RElX] = 1.35 + Math.max(0, s) * 0.35;
  }

  /** k: +1 launching, 0 apex, −1 falling fast. */
  private poseAir(o: Pose, k: number, tState: number): void {
    const rise = clamp((k + 1) / 2, 0, 1); // 1 rising → 0 falling
    const tuck = smoothstep(0, 0.12, tState);
    // Apex tuck: both knees pulled up and the chest folded over them at the top of the arc.
    const apex = (1 - Math.abs(k)) * tuck;
    o[J.PelvisY] = 0.02 + apex * 0.05;
    o[J.TorsoX] = -0.32 + (1 - rise) * 0.18 - apex * 0.22;
    o[J.TorsoY] = 0;
    o[J.TorsoZ] = 0;
    o[J.HeadX] = 0.22;
    // Leading leg tucks high on the way up, both legs reach down for landing on the way down.
    o[J.LHipX] = (0.4 + 0.9 * rise) * tuck + apex * 0.45;
    o[J.LKneeX] = -(0.5 + 1.3 * rise) * tuck - apex * 0.5;
    o[J.RHipX] = -0.45 * rise + (1 - rise) * 0.25 + apex * 0.85;
    o[J.RKneeX] = -(1.1 * rise + 0.35) - apex * 0.75;
    o[J.LShX] = -0.7 + (1 - rise) * 0.4;
    o[J.RShX] = 1.5 * rise + (1 - rise) * 0.6;
    o[J.LShZ] = -0.35 - (1 - rise) * 0.35;
    o[J.RShZ] = 0.25 + (1 - rise) * 0.4;
    o[J.LElX] = 0.9;
    o[J.RElX] = 0.6;
  }

  private poseSlam(o: Pose): void {
    o[J.PelvisY] = 0.04;
    o[J.TorsoX] = -0.1;
    o[J.TorsoY] = 0;
    o[J.TorsoZ] = 0;
    o[J.HeadX] = 0.35;
    o[J.LHipX] = 0.15;
    o[J.RHipX] = -0.1;
    o[J.LKneeX] = -0.2;
    o[J.RKneeX] = -0.3;
    o[J.LShX] = 2.85;
    o[J.RShX] = 2.85;
    o[J.LShZ] = -0.35;
    o[J.RShZ] = 0.35;
    o[J.LElX] = 0.25;
    o[J.RElX] = 0.25;
  }

  private poseBall(o: Pose): void {
    o[J.PelvisY] = -0.44;
    o[J.TorsoX] = -0.95;
    o[J.TorsoY] = 0;
    o[J.TorsoZ] = 0;
    o[J.HeadX] = -0.45;
    o[J.LHipX] = 2.1;
    o[J.RHipX] = 2.0;
    o[J.LKneeX] = -2.45;
    o[J.RKneeX] = -2.4;
    o[J.LShX] = 1.1;
    o[J.RShX] = 1.1;
    o[J.LShZ] = -0.25;
    o[J.RShZ] = 0.25;
    o[J.LElX] = 1.9;
    o[J.RElX] = 1.9;
  }
}
