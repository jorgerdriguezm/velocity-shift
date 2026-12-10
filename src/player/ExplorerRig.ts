import {
  AnimationMixer,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type AnimationAction,
  type Object3D,
} from 'three';
import { Tuning } from '../config/Tuning';
import { clamp, damp } from '../core/MathUtil';
import type { FrameTime, GameContext, System } from '../core/Types';
import type { Fx } from '../fx/Fx';
import type { ExplorerAsset } from '../graphics/AssetManager';
import { CLOAKS, GLIDERS, styleById } from '../meta/Styles';
import { Geo } from '../render/Geo';
import { Mats } from '../render/Materials';
import type { Renderer } from '../render/Renderer';

/** Height of the somersault pivot above the feet. */
const PIV = 0.56;
const RINGS = 5;
const SEG = 12;
const RING_Y = [1.03, 0.93, 0.81, 0.69, 0.57];
const RING_R = [0.115, 0.2, 0.27, 0.33, 0.39];
const SCARF_N = 14;
const SCARF_L = 0.1;

const SKIN = 0xf4c9a0;
const CLOTH = 0x2c4a5a;
const STRAW = 0xe9c57c;

function bodyGeometry(): BufferGeometry {
  const g = new Geo();
  g.add(new CylinderGeometry(0.15, 0.17, 0.42, 8), CLOTH, { at: [0, 0.73, 0] });
  g.add(new CylinderGeometry(0.176, 0.176, 0.06, 8), 0x8a5a36, { at: [0, 0.56, 0] });
  g.add(new TorusGeometry(0.125, 0.05, 5, 10), 0xfff0c0, { at: [0, 1.0, 0], rot: [Math.PI / 2, 0, 0], glow: 0.25 });
  g.add(new SphereGeometry(0.2, 12, 9), SKIN, { at: [0, 1.17, 0] });
  for (const s of [-1, 1]) g.add(new SphereGeometry(0.03, 6, 5), 0x1d1430, { at: [s * 0.075, 1.185, -0.182] });
  // Brimmed explorer's hat with a glowing band and a feather.
  g.add(new CylinderGeometry(0.37, 0.4, 0.035, 14), STRAW, { at: [0, 1.31, 0.01], rot: [-0.09, 0, 0], top: 0xf6dc9c });
  g.add(new CylinderGeometry(0.14, 0.2, 0.2, 10), STRAW, { at: [0, 1.42, 0.02], top: 0xf6dc9c });
  g.add(new CylinderGeometry(0.205, 0.212, 0.05, 10), 0x7ff5e6, { at: [0, 1.35, 0.02], glow: 1.0 });
  g.add(new ConeGeometry(0.035, 0.26, 4), 0xffffff, { at: [0.17, 1.5, 0.08], rot: [0.3, 0, -0.5], glow: 0.2 });
  const geo = g.build();
  geo.translate(0, -PIV, 0);
  return geo;
}

function legGeometry(): BufferGeometry {
  const g = new Geo();
  g.add(new CylinderGeometry(0.078, 0.06, 0.4, 6), CLOTH, { at: [0, -0.2, 0] });
  g.add(new CylinderGeometry(0.082, 0.082, 0.05, 6), 0xfff0d0, { at: [0, -0.37, 0] });
  g.add(new BoxGeometry(0.135, 0.14, 0.25), 0x9a6238, { at: [0, -0.45, -0.045], top: 0xb87a48 });
  return g.build();
}

function armGeometry(): BufferGeometry {
  const g = new Geo();
  g.add(new CylinderGeometry(0.056, 0.046, 0.3, 6), 0xf3e8cc, { at: [0, -0.15, 0] });
  g.add(new SphereGeometry(0.06, 7, 5), SKIN, { at: [0, -0.34, 0] });
  return g.build();
}

/** The Canopy Glide wing: two leaf halves on a spine. White, tinted by the glider style. */
function gliderGeometry(): BufferGeometry {
  const g = new Geo();
  for (const s of [-1, 1]) {
    g.add(new ConeGeometry(0.46, 1.35, 6), 0xffffff, { at: [s * 0.72, 0.05, 0], rot: [0, 0, s * (-Math.PI / 2 + 0.16)], scale: [0.1, 1, 1], top: 0xd8d8d8 });
    g.add(new CylinderGeometry(0.016, 0.016, 0.5, 4), 0x8a5a36, { at: [s * 0.3, -0.24, 0], rot: [0, 0, s * 0.35] });
  }
  g.add(new CylinderGeometry(0.03, 0.03, 1.0, 5), 0x8a5a36, { rot: [Math.PI / 2, 0, 0] });
  return g.build();
}

function blobGeometry(): BufferGeometry {
  const g = new CircleGeometry(0.46, 18);
  g.rotateX(-Math.PI / 2);
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getZ(i)) / 0.46;
    col[i * 4] = col[i * 4 + 1] = col[i * 4 + 2] = 1;
    col[i * 4 + 3] = 0.55 * (1 - r * r);
  }
  g.setAttribute('color', new BufferAttribute(col, 4));
  return g;
}

/**
 * The explorer, built from flat-coloured primitives and animated procedurally.
 *
 * Nothing here is a keyframe: stride, lean, bank, squash-and-stretch, the tucked somersault, the
 * arms-out glide and the slam are all functions of the simulation state, smoothed so every change of
 * state blends. The poncho is a five-ring cone whose rings hang from each other on springs, so it
 * swings out in a lane change, billows as the runner falls and streams back in a glide; the
 * Wind-Scarf is a fourteen-point rope dragged behind the neck in world space.
 *
 * Drop a rigged `public/models/explorer.glb` in and `useModel()` swaps the body for it while the
 * scarf, glider, shadow and all of the motion above keep working.
 */
export class ExplorerRig implements System {
  readonly name = 'explorer';
  readonly root = new Group();
  private readonly pose = new Group();
  private readonly spin = new Group();
  private readonly body: Mesh;
  private readonly poncho: Mesh;
  private readonly legs: InstancedMesh;
  private readonly arms: InstancedMesh;
  private readonly glider: Mesh;
  private readonly scarf: Mesh;
  private readonly blob: Mesh;
  private readonly ponchoPos: Float32Array;
  private readonly scarfPos: Float32Array;
  // Poncho ring springs.
  private readonly ox = new Float32Array(RINGS);
  private readonly oy = new Float32Array(RINGS);
  private readonly oz = new Float32Array(RINGS);
  private readonly wx = new Float32Array(RINGS);
  private readonly wy = new Float32Array(RINGS);
  private readonly wz = new Float32Array(RINGS);
  // Scarf rope (world space).
  private readonly sx = new Float32Array(SCARF_N);
  private readonly sy = new Float32Array(SCARF_N);
  private readonly sz = new Float32Array(SCARF_N);
  private scarfLive = false;
  // Smoothed pose channels.
  private pitch = 0;
  private bank = 0;
  private yaw = 0;
  private stretch = 1;
  private size = 1;
  private legL = 0;
  private legR = 0;
  private tuckL = 1;
  private tuckR = 1;
  private armLx = 0;
  private armRx = 0;
  private armZ = 0.15;
  private wing = 0;
  private phase = 0;
  private time = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly v = new Vector3();
  private readonly s = new Vector3(1, 1, 1);
  private readonly scarfTint = new Color();
  // Optional GLB.
  private mixer: AnimationMixer | null = null;
  private readonly actions = new Map<string, AnimationAction>();
  private current = '';

  constructor(
    rc: Renderer,
    private readonly fx: Fx,
  ) {
    this.body = new Mesh(bodyGeometry(), Mats.toon);
    this.body.castShadow = true;

    // Poncho: RINGS × (SEG + 1) vertices, rewritten every frame.
    const pg = new BufferGeometry();
    const count = RINGS * (SEG + 1);
    this.ponchoPos = new Float32Array(count * 3);
    const posAttr = new BufferAttribute(this.ponchoPos, 3);
    posAttr.setUsage(DynamicDrawUsage);
    pg.setAttribute('position', posAttr);
    pg.setAttribute('color', new BufferAttribute(new Float32Array(count * 3), 3));
    pg.setAttribute('glow', new BufferAttribute(new Float32Array(count), 1));
    const idx: number[] = [];
    for (let k = 0; k < RINGS - 1; k++)
      for (let j = 0; j < SEG; j++) {
        const a = k * (SEG + 1) + j;
        const b = a + SEG + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    pg.setIndex(idx);
    this.poncho = new Mesh(pg, Mats.toonDouble);
    this.poncho.castShadow = true;
    this.poncho.frustumCulled = false;
    this.writePoncho(0);
    pg.computeVertexNormals();

    this.legs = new InstancedMesh(legGeometry(), Mats.toon, 2);
    this.arms = new InstancedMesh(armGeometry(), Mats.toon, 2);
    for (const im of [this.legs, this.arms]) {
      im.castShadow = true;
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(DynamicDrawUsage);
    }

    this.glider = new Mesh(gliderGeometry(), this.tinted(Mats.toonDouble));
    this.glider.castShadow = true;
    this.glider.position.set(0, 1.42, 0.02);
    this.glider.visible = false;

    this.spin.position.y = PIV;
    this.spin.add(this.body, this.poncho, this.legs, this.arms);
    this.pose.add(this.spin, this.glider);
    this.root.add(this.pose);

    // Wind-Scarf ribbon.
    const sg = new BufferGeometry();
    this.scarfPos = new Float32Array(SCARF_N * 2 * 3);
    const sAttr = new BufferAttribute(this.scarfPos, 3);
    sAttr.setUsage(DynamicDrawUsage);
    sg.setAttribute('position', sAttr);
    sg.setAttribute('color', new BufferAttribute(new Float32Array(SCARF_N * 2 * 3), 3));
    const si: number[] = [];
    for (let i = 0; i < SCARF_N - 1; i++) si.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    sg.setIndex(si);
    this.scarf = new Mesh(sg, Mats.unlit);
    this.scarf.frustumCulled = false;

    this.blob = new Mesh(blobGeometry(), Mats.blob);
    this.blob.frustumCulled = false;
    this.blob.renderOrder = 2;

    rc.scene.add(this.root, this.scarf, this.blob);
    this.setStyle(CLOAKS[0].id, GLIDERS[0].id);
  }

  /** A material sharing `base`'s program whose colour can be set per style. */
  private tinted<T extends typeof Mats.toonDouble>(base: T): T {
    const m = base.clone() as T;
    m.onBeforeCompile = base.onBeforeCompile;
    m.customProgramCacheKey = base.customProgramCacheKey;
    return m;
  }

  setStyle(cloakId: string, gliderId: string): void {
    const cloak = styleById(CLOAKS, cloakId);
    const main = new Color(cloak.color);
    const trim = new Color(cloak.trim);
    const col = this.poncho.geometry.getAttribute('color') as BufferAttribute;
    const c = new Color();
    for (let k = 0; k < RINGS; k++) {
      // Trim at the collar and the hem; the body of the cloak shades slightly toward the hem.
      if (k === 0 || k === RINGS - 1) c.copy(trim);
      else c.copy(main).multiplyScalar(1 - (k - 1) * 0.07);
      for (let j = 0; j <= SEG; j++) col.setXYZ(k * (SEG + 1) + j, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    const sc = this.scarf.geometry.getAttribute('color') as BufferAttribute;
    for (let i = 0; i < SCARF_N; i++) {
      c.copy(trim).lerp(main, Math.min(1, i / 5)).multiplyScalar(1.25);
      sc.setXYZ(i * 2, c.r, c.g, c.b);
      sc.setXYZ(i * 2 + 1, c.r, c.g, c.b);
    }
    sc.needsUpdate = true;
    this.scarfTint.copy(main);
    (this.glider.material as typeof Mats.toonDouble).color.set(styleById(GLIDERS, gliderId).color);
  }

  /** Swap the procedural body for a rigged GLB (clips matched by name: idle, run, jump, roll, glide). */
  useModel(asset: ExplorerAsset): void {
    const model: Object3D = asset.scene;
    model.position.y = -PIV;
    model.traverse((o) => {
      o.castShadow = true;
      o.frustumCulled = false;
    });
    this.body.visible = this.poncho.visible = this.legs.visible = this.arms.visible = false;
    this.spin.add(model);
    this.mixer = new AnimationMixer(model);
    for (const clip of asset.clips) {
      const n = clip.name.toLowerCase();
      for (const key of ['idle', 'run', 'jump', 'roll', 'glide', 'fall'])
        if (n.includes(key) && !this.actions.has(key)) this.actions.set(key, this.mixer.clipAction(clip));
    }
  }

  private play(name: string): void {
    const next = this.actions.get(name) ?? this.actions.get(name === 'glide' || name === 'fall' ? 'jump' : 'run');
    if (!next || this.current === name) return;
    const prev = this.actions.get(this.current);
    this.current = name;
    next.reset().fadeIn(0.12).play();
    if (prev && prev !== next) prev.fadeOut(0.12);
  }

  reset(ctx: GameContext): void {
    this.scarfLive = false;
    this.wx.fill(0);
    this.wy.fill(0);
    this.wz.fill(0);
    this.ox.fill(0);
    this.oy.fill(0);
    this.oz.fill(0);
    this.pitch = this.bank = 0;
    this.stretch = this.size = 1;
    this.wing = 0;
    this.setStyle(ctx.save.data.cloak, ctx.save.data.glider);
  }

  private writePoncho(time: number): void {
    const P = this.ponchoPos;
    let n = 0;
    for (let k = 0; k < RINGS; k++) {
      const u = k / (RINGS - 1);
      const flare = 1 + this.oy[k] * 1.4;
      for (let j = 0; j <= SEG; j++) {
        const a = (j / SEG) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const r = RING_R[k] * flare;
        // Raised at the sides (so the arms are free), pointed front and back; the hem ripples.
        const lift = 0.1 * Math.abs(ca) * u + Math.sin(time * 9 + j * 1.9 + k) * 0.012 * u * k;
        P[n++] = ca * r + this.ox[k];
        P[n++] = RING_Y[k] - PIV + lift + this.oy[k];
        P[n++] = sa * r + this.oz[k];
      }
    }
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const p = ctx.player;
    const run = ctx.run;
    const dt = Math.min(t.dt, 1 / 30);
    this.time += dt;
    const time = this.time;
    const running = run.phase === 'running';
    const speed = running || run.phase === 'dead' ? run.speed : 0;
    const latV = running ? p.xs.velocity : 0;
    const P = Tuning.player;

    // ---- Targets ------------------------------------------------------------------------------
    let pitch = 0;
    let bank = clamp(-latV * 0.03, -0.42, 0.42);
    let yaw = clamp(-latV * 0.02, -0.3, 0.3);
    let stretch = 1;
    let size = 1;
    let legL = 0;
    let legR = 0;
    let tuckL = 1;
    let tuckR = 1;
    let armLx = 0;
    let armRx = 0;
    let armZ = 0.14;
    let wing = 0;
    let bob = 0;
    let somersault = 0;
    let clip = 'run';

    if (run.phase === 'ready') {
      clip = 'idle';
      stretch = 1 + Math.sin(time * 1.7) * 0.012;
      yaw = -0.32 + Math.sin(time * 0.45) * 0.12;
      armLx = Math.sin(time * 0.9) * 0.05;
      armRx = -armLx;
    } else if (!p.alive) {
      clip = 'fall';
      const cause = run.deathCause;
      if (cause === 'fall') {
        armZ = 2.5 + Math.sin(time * 16) * 0.3;
        legL = Math.sin(time * 14) * 0.7;
        legR = -legL;
        pitch = -0.25;
      } else if (cause === 'caught') {
        pitch = 0.25;
        armZ = 0.5;
        legL = 0.25;
        legR = -0.1;
        yaw = time * 1.6;
      } else {
        pitch = 1.35;
        armZ = 1.3;
        legL = 0.9;
        legR = 0.5;
      }
    } else if (p.grounded && p.rollT > 0) {
      clip = 'roll';
      const u = 1 - p.rollT / P.rollTime;
      somersault = -Math.min(1, Math.max(0, u)) * Math.PI * 2;
      size = 0.74;
      legL = legR = 1.45;
      tuckL = tuckR = 0.62;
      armLx = armRx = 1.2;
      armZ = 0.2;
    } else if (!p.grounded) {
      clip = 'jump';
      if (p.gliding) {
        clip = 'glide';
        pitch = -1.02;
        legL = -0.25 + Math.sin(time * 3) * 0.06;
        legR = -0.33 - Math.sin(time * 3) * 0.06;
        armZ = 1.5;
        wing = 1;
        bank = bank * 1.6 + Math.sin(time * 2.1) * 0.06;
      } else if (p.slamming) {
        stretch = 1.2;
        armZ = 2.85;
        pitch = 0.08;
      } else {
        pitch = clamp(-p.vy * 0.012, -0.2, 0.2) - 0.1;
        stretch = 1 + clamp(p.vy * 0.011, -0.1, 0.17);
        legL = 0.75;
        legR = -0.5;
        tuckL = 0.82;
        armLx = -0.5;
        armRx = 0.9;
        armZ = 0.75;
      }
    } else {
      this.phase += dt * (8.5 + speed * 0.42);
      const s = Math.sin(this.phase);
      const c = Math.cos(this.phase);
      legL = s * 0.95;
      legR = -s * 0.95;
      tuckL = 1 - 0.26 * Math.max(0, c);
      tuckR = 1 - 0.26 * Math.max(0, -c);
      armLx = -s * 0.85;
      armRx = s * 0.85;
      armZ = 0.22;
      bob = Math.abs(s) * 0.055;
      pitch = -0.2 - run.speedNorm * 0.1;
      yaw += s * 0.05;
    }
    if (p.alive && running) {
      if (p.dashT > 0) {
        pitch = Math.min(pitch, -0.55);
        armLx = armRx = -1.3;
        armZ = 0.4;
      }
      if (p.stumbleT > 0) {
        const k = p.stumbleT / 0.55;
        bank += Math.sin(p.stumbleT * 30) * 0.35 * k;
        pitch += 0.3 * k;
        armZ = 1.2;
      }
      if (p.bumpT > 0) bank -= p.bumpDir * 0.3 * (p.bumpT / 0.22);
      if (p.landT < 0.2 && p.grounded) stretch -= 0.32 * (1 - p.landT / 0.2) * p.landImpact;
      if (p.jumpT < 0.1) stretch += 0.16 * (1 - p.jumpT / 0.1);
    }

    // ---- Smooth and apply ---------------------------------------------------------------------
    const fast = 0.035;
    this.pitch = damp(this.pitch, pitch, 0.05, dt);
    this.bank = damp(this.bank, bank, 0.05, dt);
    this.yaw = run.deathCause === 'caught' && !p.alive ? yaw : damp(this.yaw, yaw, 0.07, dt);
    this.stretch = damp(this.stretch, stretch, 0.03, dt);
    this.size = damp(this.size, size, 0.04, dt);
    this.legL = damp(this.legL, legL, fast, dt);
    this.legR = damp(this.legR, legR, fast, dt);
    this.tuckL = damp(this.tuckL, tuckL, fast, dt);
    this.tuckR = damp(this.tuckR, tuckR, fast, dt);
    this.armLx = damp(this.armLx, armLx, fast, dt);
    this.armRx = damp(this.armRx, armRx, fast, dt);
    this.armZ = damp(this.armZ, armZ, 0.05, dt);
    this.wing = damp(this.wing, wing, 0.06, dt);

    this.root.position.set(p.x, p.y, 0);
    const sy = this.stretch * this.size;
    const sxz = this.size / Math.sqrt(Math.max(0.5, this.stretch));
    this.pose.scale.set(sxz, sy, sxz);
    this.pose.position.y = bob;
    this.pose.rotation.set(0, this.yaw, this.bank);
    this.spin.rotation.x = this.pitch + somersault;

    const hipY = 0.52 - PIV;
    this.limb(this.legs, 0, -0.105, hipY, 0, this.legL, 0, this.tuckL);
    this.limb(this.legs, 1, 0.105, hipY, 0, this.legR, 0, this.tuckR);
    this.legs.instanceMatrix.needsUpdate = true;
    const shY = 0.94 - PIV;
    this.limb(this.arms, 0, -0.2, shY, 0, this.armLx, -this.armZ, 1);
    this.limb(this.arms, 1, 0.2, shY, 0, this.armRx, this.armZ, 1);
    this.arms.instanceMatrix.needsUpdate = true;

    this.glider.visible = this.wing > 0.03;
    if (this.glider.visible) {
      const w = this.wing;
      this.glider.scale.set(w, w, w);
      this.glider.rotation.z = Math.sin(time * 2.6) * 0.05;
    }

    // ---- Poncho springs -----------------------------------------------------------------------
    const lift = clamp(-p.vy * 0.011, -0.04, 0.15);
    const back = running ? 0.03 + run.speedNorm * 0.045 + (p.gliding ? 0.05 : 0) + (p.dashT > 0 ? 0.07 : 0) : 0.012;
    for (let k = 1; k < RINGS; k++) {
      const w = 17 - k * 2.2;
      const tx = this.ox[k - 1] * 0.7 - latV * 0.012 * k * 0.5;
      const ty = this.oy[k - 1] * 0.7 + lift * 0.35 * k;
      const tz = this.oz[k - 1] * 0.7 + back * k * 0.6 + Math.sin(time * 7.5 + k * 1.3) * 0.006 * k;
      this.wx[k] += (w * w * (tx - this.ox[k]) - 0.9 * w * this.wx[k]) * dt;
      this.wy[k] += (w * w * (ty - this.oy[k]) - 0.9 * w * this.wy[k]) * dt;
      this.wz[k] += (w * w * (tz - this.oz[k]) - 0.9 * w * this.wz[k]) * dt;
      this.ox[k] = clamp(this.ox[k] + this.wx[k] * dt, -0.3, 0.3);
      this.oy[k] = clamp(this.oy[k] + this.wy[k] * dt, -0.08, 0.3);
      this.oz[k] = clamp(this.oz[k] + this.wz[k] * dt, -0.2, 0.45);
    }
    if (this.poncho.visible) {
      this.writePoncho(time);
      this.poncho.geometry.getAttribute('position').needsUpdate = true;
    }

    // ---- Wind-Scarf ---------------------------------------------------------------------------
    const ax = p.x - Math.sin(this.bank) * 0.5;
    const ay = p.y + bob + (somersault !== 0 ? 0.5 : 1.0 * sy + Math.sin(this.pitch) * 0.1);
    const az = 0.14 - Math.sin(this.pitch) * 0.45;
    if (!this.scarfLive) {
      this.scarfLive = true;
      for (let i = 0; i < SCARF_N; i++) {
        this.sx[i] = ax;
        this.sy[i] = ay - i * 0.02;
        this.sz[i] = az + i * SCARF_L * 0.9;
      }
    }
    this.sx[0] = ax;
    this.sy[0] = ay;
    this.sz[0] = az;
    const wind = (2.4 + speed * 0.3) * dt;
    for (let i = 1; i < SCARF_N; i++) {
      const u = i / SCARF_N;
      this.sz[i] += wind;
      this.sy[i] += (Math.sin(time * 9 - i * 0.9) * 0.9 * u - 0.5) * dt;
      this.sx[i] += Math.sin(time * 6.3 - i * 0.7) * 0.5 * u * dt;
      const dx = this.sx[i] - this.sx[i - 1];
      const dy = this.sy[i] - this.sy[i - 1];
      const dz = this.sz[i] - this.sz[i - 1];
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const k = SCARF_L / len;
      this.sx[i] = this.sx[i - 1] + dx * k;
      this.sy[i] = this.sy[i - 1] + dy * k;
      this.sz[i] = this.sz[i - 1] + dz * k;
    }
    const SP = this.scarfPos;
    for (let i = 0; i < SCARF_N; i++) {
      const u = i / (SCARF_N - 1);
      const w = 0.062 * (1 - u * u * 0.85) + 0.006;
      const th = 0.55 + Math.sin(time * 5 - i * 0.6) * 0.55;
      const cx = Math.cos(th) * w;
      const cy = Math.sin(th) * w;
      const o = i * 6;
      SP[o] = this.sx[i] - cx;
      SP[o + 1] = this.sy[i] - cy;
      SP[o + 2] = this.sz[i];
      SP[o + 3] = this.sx[i] + cx;
      SP[o + 4] = this.sy[i] + cy;
      SP[o + 5] = this.sz[i];
    }
    this.scarf.geometry.getAttribute('position').needsUpdate = true;
    // The scarf's own light: a soft glow at its tail.
    const tail = SCARF_N - 3;
    this.fx.glow.put(this.sx[tail], this.sy[tail], this.sz[tail], 0.2, 0.2, 1);
    this.fx.glow.tint(this.scarfTint.r * 0.22, this.scarfTint.g * 0.22, this.scarfTint.b * 0.22);

    // ---- Contact shadow -----------------------------------------------------------------------
    const floor = ctx.course.floorAt(p.x, run.distance, p.y + 0.2);
    this.blob.visible = floor > -Infinity && p.y - floor < 9;
    if (this.blob.visible) {
      const h = Math.max(0, p.y - floor);
      const k = clamp(1 - h / 7, 0.3, 1) * (1 + (1 - this.stretch) * 0.8);
      this.blob.position.set(p.x, floor + 0.025, 0.02);
      this.blob.scale.set(k, 1, k);
    }

    if (this.mixer) {
      this.play(clip);
      this.mixer.update(dt);
    }
  }

  /** Write one limb instance: shoulder / hip position, swing about X, spread about Z, length scale. */
  private limb(im: InstancedMesh, i: number, x: number, y: number, z: number, rx: number, rz: number, len: number): void {
    this.e.set(rx, 0, rz, 'ZXY');
    this.q.setFromEuler(this.e);
    this.v.set(x, y, z);
    this.s.set(1, len, 1);
    im.setMatrixAt(i, this.m.compose(this.v, this.q, this.s));
  }
}
