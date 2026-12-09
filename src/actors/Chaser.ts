import { AdditiveBlending, CapsuleGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, SphereGeometry, type Material, type Object3D } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Glow } from '../config/Palettes';
import type { GameContext } from '../core/GameContext';
import { TAU, clamp, damp } from '../core/MathUtil';
import type { FrameTime, System } from '../core/System';
import { RunRules } from '../gameplay/RunRules';
import { applyCurvedWorld } from '../render/CurvedWorld';
import { characterMaterial, glowMaterial } from '../render/Materials';
import { bakeSkinned } from '../render/SkinBake';

type ChaserState = 'intro' | 'away' | 'chase' | 'catch';

/** Z (behind the runner) for each state. Camera sits at +6.6, so "away" is out of shot. */
const Z_CHASE = 2.8;
const Z_CATCH = 1.05;
const Z_AWAY = 17;
/** Where it waits on the home page (the hero camera looks back up the track at it). */
const Z_MENU = 9.5;

function mesh(geo: ConstructorParameters<typeof Mesh>[0], mat: Material, x = 0, y = 0, z = 0, shadow = true): Mesh {
  const m = new Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.frustumCulled = false;
  return m;
}

/**
 * The Warden: a stocky yard-security robot that runs you down after a stumble.
 * Procedural rig (body, cyclops sensor, searchlight beam, pistoning legs). It sits just behind and
 * beside the runner while a stumble window is open, lunges in on a second stumble, and drops back out
 * of shot otherwise.
 */
export class Chaser implements System {
  readonly name = 'chaser';
  readonly root = new Group();
  private readonly body = new Group();
  private readonly legL = new Group();
  private readonly legR = new Group();
  private readonly armL = new Group();
  private readonly armR = new Group();
  private readonly beam: Mesh;
  private readonly beamMat: MeshBasicMaterial;
  private readonly eyeCalm: Mesh;
  private readonly eyeAlert: Mesh;
  private readonly tip: Mesh;
  state: ChaserState = 'intro';
  private z = Z_CHASE;
  private x = 0;
  private side = 1;
  private phase = 0;
  private stateT = 0;
  private time = 0;

  constructor(ctx: GameContext) {
    const hull = characterMaterial(0x262b52, { roughness: 0.45, metalness: 0.35 });
    const plate = characterMaterial(0x3a4172, { roughness: 0.5, metalness: 0.3 });
    const hazard = characterMaterial(0xff7a1a, { roughness: 0.5, emissive: 0xff5a00, emissiveIntensity: 0.25 });
    const joint = characterMaterial(0x14162a, { roughness: 0.6, metalness: 0.5 });
    const core = glowMaterial(0xff7a1a, 3.2);

    // --- torso: chunky rounded hull with a hazard band, back power-core vents (what the camera sees)
    const b = this.body;
    b.position.y = 1.0;
    b.add(mesh(new RoundedBoxGeometry(1.15, 0.95, 0.85, 3, 0.28), hull, 0, 0.42, 0));
    b.add(mesh(new RoundedBoxGeometry(1.2, 0.2, 0.9, 2, 0.08), hazard, 0, 0.2, 0));
    b.add(mesh(new RoundedBoxGeometry(0.8, 0.42, 0.12, 2, 0.06), plate, 0, 0.5, 0.44));
    for (const vx of [-0.22, 0, 0.22]) b.add(mesh(new RoundedBoxGeometry(0.1, 0.3, 0.06, 1, 0.03), core, vx, 0.5, 0.5, false));
    // Head dome + cyclops sensor (forward) and a rear status strip.
    b.add(mesh(new SphereGeometry(0.36, 18, 12, 0, TAU, 0, Math.PI / 2), plate, 0, 0.88, -0.05));
    this.eyeCalm = mesh(new RoundedBoxGeometry(0.5, 0.12, 0.1, 2, 0.04), glowMaterial(Glow.neonCyan, 3), 0, 1.0, -0.33, false);
    this.eyeAlert = mesh(new RoundedBoxGeometry(0.5, 0.12, 0.1, 2, 0.04), glowMaterial(Glow.signal, 4), 0, 1.0, -0.33, false);
    b.add(this.eyeCalm, this.eyeAlert);
    b.add(mesh(new RoundedBoxGeometry(0.46, 0.08, 0.06, 1, 0.03), glowMaterial(Glow.signal, 2.6), 0, 0.98, 0.3, false));
    // Antenna with a blinking tip.
    b.add(mesh(new CylinderGeometry(0.025, 0.025, 0.5, 6), joint, 0.24, 1.25, 0.05));
    this.tip = mesh(new SphereGeometry(0.06, 10, 8), glowMaterial(Glow.signal, 4), 0.24, 1.52, 0.05, false);
    b.add(this.tip);
    // Shoulder searchlight + its beam reaching toward the runner.
    b.add(mesh(new CylinderGeometry(0.16, 0.2, 0.28, 14).rotateX(Math.PI / 2), joint, -0.5, 0.82, -0.2));
    b.add(mesh(new SphereGeometry(0.13, 12, 8), glowMaterial(0xfff1d6, 3.5), -0.5, 0.82, -0.34, false));
    this.beamMat = applyCurvedWorld(
      new MeshBasicMaterial({ color: new Color(1.0, 0.25, 0.15), transparent: true, opacity: 0.22, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, forceSinglePass: true }),
    );
    const cone = new ConeGeometry(0.75, 3.2, 20, 1, true);
    cone.translate(0, -1.6, 0);
    cone.rotateX(Math.PI / 2); // apex at origin, opening toward −Z
    this.beam = mesh(cone, this.beamMat, -0.5, 0.82, -0.34, false);
    this.beam.renderOrder = 12;
    b.add(this.beam);

    // --- arms: shoulder ball, capsule, clamp hand
    for (const [arm, sx] of [
      [this.armL, -1],
      [this.armR, 1],
    ] as [Group, number][]) {
      arm.position.set(sx * 0.68, 0.7, 0);
      arm.add(mesh(new SphereGeometry(0.17, 12, 10), joint));
      arm.add(mesh(new CapsuleGeometry(0.12, 0.5, 4, 10), plate, 0, -0.38, 0));
      arm.add(mesh(new RoundedBoxGeometry(0.26, 0.22, 0.3, 2, 0.06), hazard, 0, -0.78, 0));
      b.add(arm);
    }

    // --- legs: hip at body origin, thick piston shin, big foot
    for (const [leg, sx] of [
      [this.legL, -1],
      [this.legR, 1],
    ] as [Group, number][]) {
      leg.position.set(sx * 0.3, 1.0, 0);
      leg.add(mesh(new SphereGeometry(0.16, 10, 8), joint));
      leg.add(mesh(new CapsuleGeometry(0.15, 0.45, 4, 10), plate, 0, -0.38, 0));
      leg.add(mesh(new CylinderGeometry(0.09, 0.09, 0.3, 8), joint, 0, -0.72, 0));
      leg.add(mesh(new RoundedBoxGeometry(0.34, 0.16, 0.52, 2, 0.06), hull, 0, -0.9, -0.06));
      this.root.add(leg);
    }
    this.root.add(this.body);
    // Parts that blink / swap stay separate; everything else becomes one skinned mesh.
    for (const m of [this.eyeCalm, this.eyeAlert, this.tip, this.beam]) m.userData.noBake = true;
    ctx.rc.scene.add(this.root);
    bakeSkinned(this.root, this.root, { roughness: 0.48, metalness: 0.3 });
    this.root.scale.setScalar(0.92);
    this.root.traverse((o: Object3D) => (o.frustumCulled = false));
  }

  reset(ctx: GameContext): void {
    this.state = 'intro';
    this.stateT = 0;
    this.z = Z_MENU;
    this.x = ctx.player.x + 1.3;
    this.side = 1;
    this.root.visible = true;
  }

  private setState(s: ChaserState): void {
    if (this.state === s) return;
    this.state = s;
    this.stateT = 0;
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const dt = t.dt;
    const run = ctx.run;
    const p = ctx.player;
    this.time += t.realDt;
    this.stateT += dt;

    // --- state
    if (run.deathCause === 'caught') this.setState('catch');
    else if (run.phase === 'running' && RunRules.chaseLeft(ctx) > 0) this.setState('chase');
    else if (this.state === 'intro' && run.phase === 'running' && this.stateT > 2.2) this.setState('away');
    else if (this.state === 'chase') this.setState('away');
    if (run.phase === 'ready') this.setState('intro');

    // Keep to the side the runner isn't heading toward, so it never hides them.
    if (p.lane === 0) this.side = 1;
    else if (p.lane === 2) this.side = -1;

    let tz = Z_AWAY;
    let tx = p.x + this.side * 1.35;
    let hl = 0.35;
    switch (this.state) {
      case 'intro':
        // Home diorama: the Warden lurks well back up the line. On launch it lunges after the
        // runner (the pursuit cue) and then loses ground.
        tz = run.phase === 'running' ? Z_CHASE + this.stateT * 6 : Z_MENU;
        hl = 0.25;
        break;
      case 'chase':
        tz = Z_CHASE - Math.min(0.5, this.stateT * 0.5) + Math.sin(this.time * 2.1) * 0.2;
        // Lunge in fast on the stumble, then hover menacingly.
        hl = this.z > 4 ? 0.07 : 0.2;
        break;
      case 'catch':
        tz = Z_CATCH;
        tx = p.x + this.side * 0.75;
        hl = 0.07;
        break;
      case 'away':
        tz = Z_AWAY;
        hl = 0.6;
        break;
    }
    this.z = damp(this.z, tz, hl, dt);
    this.x = damp(this.x, tx, 0.12, dt);
    const visible = this.z < Z_MENU + 3;
    this.root.visible = visible;
    if (!visible) return;

    // --- animation: stomp cycle, arm pump, body bob; arms up for the grab
    const speed = Math.max(run.speed, this.state === 'intro' && run.phase !== 'running' ? 0 : 6);
    this.phase = (this.phase + TAU * (1.1 + speed * 0.045) * dt) % TAU;
    const s = Math.sin(this.phase);
    const amp = clamp(speed / 14, 0, 1);
    this.legL.rotation.x = s * 0.85 * amp;
    this.legR.rotation.x = -s * 0.85 * amp;
    const grab = this.state === 'catch' ? clamp(this.stateT * 6, 0, 1) : 0;
    this.armL.rotation.x = -s * 0.7 * amp * (1 - grab) + grab * 2.5;
    this.armR.rotation.x = s * 0.7 * amp * (1 - grab) + grab * 2.5;
    this.armL.rotation.z = -0.15 - grab * 0.3;
    this.armR.rotation.z = 0.15 + grab * 0.3;
    this.body.position.y = 1.0 + Math.abs(Math.cos(this.phase)) * 0.09 * amp;
    this.body.rotation.x = -0.22 * amp - grab * 0.25;
    this.body.rotation.y = s * 0.08 * amp;

    const alert = this.state === 'chase' || this.state === 'catch';
    this.eyeAlert.visible = alert;
    this.eyeCalm.visible = !alert;
    this.beam.visible = alert;
    this.beamMat.opacity = 0.16 + Math.sin(this.time * 13) * 0.05;
    this.tip.visible = alert ? Math.sin(this.time * 18) > 0 : Math.sin(this.time * 4) > 0.6;
    // Aim the searchlight at the runner.
    const dx = p.x - this.x;
    this.beam.rotation.y = Math.atan2(-dx, this.z) * 0.9;

    this.root.position.set(this.x, 0, this.z);
    this.root.rotation.y = Math.atan2(-(p.x - this.x) * 0.25, 4) * 0.5;
  }
}
