import { Color, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, TorusGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { GameContext, RigId } from '../core/GameContext';
import { clamp, damp } from '../core/MathUtil';
import type { FrameTime, System } from '../core/System';
import { applyCurvedWorld } from '../render/CurvedWorld';
import { characterMaterial } from '../render/Materials';
import type { RunnerRig } from './RunnerRig';

const CYAN = new Color(0x3ff7ff);
const MAGENTA = new Color(0xff3fa4);
const GOLD = new Color(0xffc23a);

/** Unlit HDR glow whose colour this system animates (so not from the shared glow cache). */
const glow = (): MeshBasicMaterial => applyCurvedWorld(new MeshBasicMaterial({ color: 0xffffff }));

/**
 * The equipped Tech Rig, shown on the runner in the home diorama:
 * - Aegis Board hovers at the runner's side, bobbing, shield strip glowing;
 * - Phase Blink is a pair of wrist emitters pulsing cyan ↔ magenta;
 * - Pulse Magnet is a ringed core orbiting at chest height.
 * Swapping rigs cross-scales the props; a launch folds them away before control begins, so none of
 * this is ever drawn (or costs a draw call) during a run.
 */
export class RigShowcase implements System {
  readonly name = 'rigShowcase';
  private readonly board = new Group();
  private readonly orbit = new Group();
  private readonly cuffs: Mesh[] = [];
  private readonly core: Mesh;
  private readonly halo: Mesh;
  private readonly strip: MeshBasicMaterial;
  private readonly cuffMat: MeshBasicMaterial;
  private readonly coreMat: MeshBasicMaterial;
  private readonly haloMat: MeshBasicMaterial;
  private readonly show: Record<RigId, number> = { aegis: 0, blink: 0, pulse: 0 };
  private t = 0;

  constructor(ctx: GameContext, rig: RunnerRig) {
    // --- Aegis Board: deck, nose plate, glowing under-strip and a shield emblem.
    const deck = characterMaterial(0x1c2140, { roughness: 0.35, metalness: 0.6 });
    const trim = characterMaterial(0x3a4172, { roughness: 0.4, metalness: 0.5 });
    this.strip = glow();
    const d = new Mesh(new RoundedBoxGeometry(0.46, 0.07, 1.5, 3, 0.035), deck);
    const nose = new Mesh(new RoundedBoxGeometry(0.36, 0.05, 0.34, 2, 0.025), trim);
    nose.position.set(0, 0.035, -0.5);
    // Slightly wider than the deck, so it reads as a glowing edge from above as well as below.
    const under = new Mesh(new RoundedBoxGeometry(0.52, 0.03, 1.3, 2, 0.015), this.strip);
    under.position.y = -0.03;
    const emblem = new Mesh(new TorusGeometry(0.1, 0.022, 6, 6), this.strip);
    emblem.rotation.x = Math.PI / 2;
    emblem.position.set(0, 0.045, 0.2);
    this.board.add(d, nose, under, emblem);
    d.castShadow = true;
    ctx.rc.scene.add(this.board);

    // --- Phase Blink: a cuff on each forearm (children of the elbow joints, so they follow the idle).
    this.cuffMat = glow();
    const cuff = new TorusGeometry(0.085, 0.022, 8, 18);
    for (const el of [rig.lElbow, rig.rElbow]) {
      const m = new Mesh(cuff, this.cuffMat);
      m.rotation.x = Math.PI / 2;
      m.position.y = -0.2;
      m.userData.noBake = true;
      el.add(m);
      this.cuffs.push(m);
    }

    // --- Pulse Magnet: core + tilted halo, orbiting.
    this.coreMat = glow();
    this.haloMat = glow();
    this.core = new Mesh(new IcosahedronGeometry(0.1, 1), this.coreMat);
    this.halo = new Mesh(new TorusGeometry(0.19, 0.016, 6, 28), this.haloMat);
    this.orbit.add(this.core, this.halo);
    ctx.rc.scene.add(this.orbit);

    this.frameUpdate(ctx, { dt: 0, realDt: 0, simTime: 0, nowMs: 0, alpha: 1 });
  }

  /** Everything this system can draw (for the shader pre-warm). */
  get objects(): Group[] {
    return [this.board, this.orbit];
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const dt = t.realDt;
    this.t += dt;
    const run = ctx.run;
    // Props fold away in the first part of the launch arc.
    const on = clamp((run.menu - 0.5) / 0.4, 0, 1);
    const sh = this.show;
    for (const id of ['aegis', 'blink', 'pulse'] as const) {
      sh[id] = damp(sh[id], run.rig === id ? on : 0, 0.07, dt);
      if (sh[id] < 0.002) sh[id] = 0;
    }
    const p = ctx.player;
    const time = this.t;

    // Aegis Board
    const a = sh.aegis;
    this.board.visible = a > 0;
    if (a > 0) {
      const bob = Math.sin(time * 1.7) * 0.05;
      // Propped upright on its hover field at the runner's side, deck toward the lens.
      this.board.position.set(p.x + 0.92, p.y + 0.8 + bob, -0.1);
      this.board.rotation.set(-1.22 + Math.sin(time * 1.1) * 0.05, -0.55, 0.16 + Math.sin(time * 0.9) * 0.05);
      this.board.scale.setScalar(a * 0.8);
      const k = 2.4 + Math.sin(time * 3.1) * 0.6;
      this.strip.color.copy(CYAN).multiplyScalar(k);
    }

    // Phase Blink cuffs
    const b = sh.blink;
    for (let i = 0; i < this.cuffs.length; i++) {
      const c = this.cuffs[i];
      c.visible = b > 0;
      if (b > 0) c.scale.setScalar(b * (1 + Math.sin(time * 6 + i * Math.PI) * 0.12));
    }
    if (b > 0) {
      const k = 0.5 + 0.5 * Math.sin(time * 3.4);
      this.cuffMat.color.copy(CYAN).lerp(MAGENTA, k).multiplyScalar(3.2);
    }

    // Pulse Magnet
    const m = sh.pulse;
    this.orbit.visible = m > 0;
    if (m > 0) {
      const ang = time * 1.5;
      this.orbit.position.set(p.x + Math.sin(ang) * 0.78, p.y + 1.18 + Math.sin(time * 2.2) * 0.08, Math.cos(ang) * 0.78);
      this.orbit.scale.setScalar(m);
      this.halo.rotation.set(time * 1.9, time * 1.3, 0.6);
      const beat = 0.5 + 0.5 * Math.sin(time * 4.2);
      this.coreMat.color.copy(MAGENTA).lerp(GOLD, beat * 0.5).multiplyScalar(3 + beat);
      this.haloMat.color.copy(GOLD).multiplyScalar(2.2);
    }
  }
}
