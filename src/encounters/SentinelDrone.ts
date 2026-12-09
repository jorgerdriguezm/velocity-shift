import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  RepeatWrapping,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  type Object3D,
} from 'three';
import { encounterRange, speedTierAt, Tuning, laneX } from '../config/Tuning';
import type { GameContext, SentinelPhase } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import type { FluxSystem } from '../gameplay/FluxSystem';
import type { ObstacleSystem } from '../gameplay/ObstacleSystem';
import { isSolid } from '../gameplay/Obstacles';
import type { CoinSpec } from '../gameplay/PatternGenerator';
import type { Sparks } from '../graphics/Sparks';
import { applyCurvedWorld } from '../render/CurvedWorld';
import { characterMaterial, glowMaterial } from '../render/Materials';
import { bakeSkinned } from '../render/SkinBake';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type AttackKind = 'lanes' | 'low' | 'high';

interface Attack {
  kind: AttackKind;
  lanes: number[];
  t0: number;
  strikeAt: number;
  endAt: number;
  hit: boolean;
  /** The runner was standing in danger when the warning started (a dodge earns points). */
  threatened: boolean;
  fired: boolean;
}

interface LiveCell {
  spec: CoinSpec;
  d: number;
  x: number;
  y: number;
  taken: number;
  mesh: Mesh;
}

const RED = new Color(0xff2a4a);
const HOT = new Color(0xffd6e2);
/** EMP cells are MAGENTA (Overdrive / EMP / Flux Vault in the colour grammar). */
const CELL = new Color(0xff3fd0);
// Pre-multiplied spark colours (no per-event allocations).
const CELL_SPARK = CELL.clone().multiplyScalar(3);
const HOT_SPARK = HOT.clone().multiplyScalar(3);
const RED_SPARK = RED.clone().multiplyScalar(3);
/** Beacon height over a cell (m). */
const BEACON = 9;
const STRIPE_NEAR = 3;
const STRIPE_FAR = -36;
const STRIPE_LEN = STRIPE_NEAR - STRIPE_FAR;
/** Where the drone hovers, runner space. */
const HOVER_Z = -14;
const HOVER_Y = 6.4;
const WARN_AHEAD = 150;
const SWOOP = 34;

/** Chevron stripe texture for the lane lock-on telegraph (alpha via additive black). */
function stripeTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 64, 128);
  g.fillStyle = 'rgba(255,255,255,0.18)';
  g.fillRect(4, 0, 56, 128);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 5, 128);
  g.fillRect(59, 0, 5, 128);
  g.lineWidth = 9;
  g.strokeStyle = '#fff';
  for (const y0 of [20, 84]) {
    g.beginPath();
    g.moveTo(10, y0);
    g.lineTo(32, y0 + 22);
    g.lineTo(54, y0);
    g.stroke();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapT = RepeatWrapping;
  t.repeat.set(1, STRIPE_LEN / 4);
  return t;
}

/** Vertical gradient for plasma walls / sweep blades: hot edges, softer core with scanlines. */
function plasmaTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, 0, 64);
  grd.addColorStop(0, '#ffffff');
  grd.addColorStop(0.08, '#ff6a8a');
  grd.addColorStop(0.5, '#801030');
  grd.addColorStop(0.92, '#ff6a8a');
  grd.addColorStop(1, '#ffffff');
  g.fillStyle = grd;
  g.fillRect(0, 0, 4, 64);
  g.fillStyle = 'rgba(0,0,0,0.35)';
  for (let y = 2; y < 64; y += 6) g.fillRect(0, y, 4, 2);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

function additive(map: CanvasTexture | null, color: Color): MeshBasicMaterial {
  return applyCurvedWorld(
    new MeshBasicMaterial({ map, color, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, forceSinglePass: true, fog: false }),
  );
}

/** Procedural Sentinel: armoured hull, red lens, four ducted rotors, twin cannons. Faces +Z. */
function buildDrone(): { root: Group; rotors: Object3D[]; eye: Mesh; lens: Vector3 } {
  const root = new Group();
  const hull = characterMaterial(0x2a2e46, { roughness: 0.35, metalness: 0.55 });
  const plate = characterMaterial(0x4a5070, { roughness: 0.4, metalness: 0.45 });
  const accent = characterMaterial(0xff4a3a, { roughness: 0.45, metalness: 0.2, emissive: 0xff2a1a, emissiveIntensity: 0.6 });
  const dark = characterMaterial(0x14151f, { roughness: 0.6, metalness: 0.4 });
  const add = (g: Mesh): Mesh => {
    g.castShadow = true;
    root.add(g);
    return g;
  };
  const body = add(new Mesh(new SphereGeometry(1, 16, 10), hull));
  body.scale.set(1.45, 0.72, 1.25);
  const keel = add(new Mesh(new OctahedronGeometry(0.9, 0), plate));
  keel.scale.set(1.1, 0.7, 1.5);
  keel.position.set(0, -0.35, 0.1);
  const crown = add(new Mesh(new BoxGeometry(1.2, 0.25, 1.6), plate));
  crown.position.set(0, 0.68, -0.1);
  for (const s of [-1, 1]) {
    const wing = add(new Mesh(new BoxGeometry(1.6, 0.16, 1.1), plate));
    wing.position.set(s * 1.55, 0.05, 0);
    wing.rotation.z = s * -0.18;
    const stripe = add(new Mesh(new BoxGeometry(1.2, 0.05, 0.22), accent));
    stripe.position.set(s * 1.55, 0.16, 0.42);
    stripe.rotation.z = s * -0.18;
    const fin = add(new Mesh(new BoxGeometry(0.08, 0.6, 0.7), accent));
    fin.position.set(s * 0.45, 0.95, -0.45);
    fin.rotation.z = s * 0.25;
    // Twin cannons under the chin.
    const can = add(new Mesh(new CylinderGeometry(0.11, 0.14, 1.1, 10), dark));
    can.rotation.x = Math.PI / 2;
    can.position.set(s * 0.55, -0.6, 0.85);
    const muzzle = new Mesh(new SphereGeometry(0.08, 8, 6), glowMaterial(RED, 4));
    muzzle.position.set(s * 0.55, -0.6, 1.42);
    root.add(muzzle);
  }
  // Lens: dark bezel + glowing red eye looking at the runner.
  const bezel = add(new Mesh(new CylinderGeometry(0.5, 0.56, 0.3, 20), dark));
  bezel.rotation.x = Math.PI / 2;
  bezel.position.set(0, 0.05, 1.12);
  const eye = new Mesh(new SphereGeometry(0.34, 16, 12), glowMaterial(RED, 5));
  eye.position.set(0, 0.05, 1.22);
  root.add(eye);
  const ring = new Mesh(new TorusGeometry(0.46, 0.035, 6, 28), glowMaterial(HOT, 3));
  ring.position.set(0, 0.05, 1.29);
  root.add(ring);
  // Ducted rotors.
  const rotors: Object3D[] = [];
  for (const [x, z] of [
    [-1.75, 0.85],
    [1.75, 0.85],
    [-1.75, -0.95],
    [1.75, -0.95],
  ]) {
    const duct = add(new Mesh(new TorusGeometry(0.58, 0.1, 8, 24), hull));
    duct.rotation.x = Math.PI / 2;
    duct.position.set(x, 0.1, z);
    const glow = new Mesh(new TorusGeometry(0.5, 0.025, 6, 24), glowMaterial(RED, 2.4));
    glow.rotation.x = Math.PI / 2;
    glow.position.set(x, 0.02, z);
    root.add(glow);
    const rotor = new Group();
    for (let i = 0; i < 3; i++) {
      const blade = new Mesh(new BoxGeometry(0.95, 0.03, 0.12), dark);
      blade.rotation.y = (i * Math.PI * 2) / 3;
      rotor.add(blade);
    }
    rotor.position.set(x, 0.12, z);
    root.add(rotor);
    rotors.push(rotor);
  }
  const under = new Mesh(new PlaneGeometry(4.5, 3.4), additive(null, new Color(0xff2a4a).multiplyScalar(0.25)));
  under.rotation.x = Math.PI / 2;
  under.position.y = -0.7;
  root.add(under);
  // One skinned mesh for the whole airframe (rotors stay animated as joints); the pulsing eye and
  // the additive under-glow stay separate. ~35 draw calls → 3.
  eye.userData.noBake = true;
  under.userData.noBake = true;
  bakeSkinned(root, root, { roughness: 0.4, metalness: 0.5 }).mesh.frustumCulled = false;
  root.visible = false;
  return { root, rotors, eye, lens: new Vector3(0, 0.05, 1.3) };
}

/**
 * EMP cell: magenta core + gyro rings, with a thin beacon standing over it so it reads from far
 * down the track. One mesh (one draw call) per cell.
 */
function buildCell(): Mesh {
  const parts = [
    new IcosahedronGeometry(0.34, 0),
    new TorusGeometry(0.62, 0.045, 6, 28),
    new TorusGeometry(0.62, 0.045, 6, 28).rotateX(Math.PI / 2),
    new TorusGeometry(0.5, 0.03, 6, 24).rotateY(Math.PI / 2),
    new CylinderGeometry(0.03, 0.05, BEACON, 6).translate(0, 0.9 + BEACON / 2, 0),
    new OctahedronGeometry(0.22, 0).translate(0, 0.9 + BEACON, 0),
  ].map((g) => {
    const n = g.toNonIndexed();
    n.deleteAttribute('uv');
    return n;
  });
  const m = new Mesh(mergeGeometries(parts)!, glowMaterial(CELL, 2.6));
  m.frustumCulled = false;
  m.visible = false;
  return m;
}

/**
 * Sentinel Pursuit Drone — the set-piece every `Tuning.sentinel.every` metres.
 *
 * Schedule (pure distance, shared with the generator): the encounter starts as the warp tunnel at
 * k·1200 m ends and lasts `seconds` at that pace. The generator fills it with shock-barrier
 * patterns (jump/roll only — never lane-blocking) and three EMP cells on the solved line.
 *
 * The drone hovers ahead facing the runner and alternates attacks with a cooldown:
 * - LANE LOCK: 1–2 lanes (always including the runner's) get pulsing chevron stripes and laser
 *   lock lines, then a plasma wall fires down them — be in another lane (or above a roof);
 * - LOW / HIGH SWEEP: a red line across all lanes, then a blade sweeps from the drone through the
 *   runner — jump the low one, roll under the high one. Sweeps only fire into stretches with no
 *   solid obstacle near the strike point, so they never stack with a barrier.
 * A hit is a stumble (RunRules: Overdrive / ghost frames ignore it, a second one inside the chase
 * window ends the run). A clean dodge of an attack you were in is a DODGE stunt.
 * Three EMP cells blow the drone out of the sky (and fizzle its remaining barriers); otherwise it
 * gives up when the encounter ends. Either way: score burst + the permanent pace tier (built into
 * `speedForDistance`) + a breather stretch.
 */
export class SentinelDrone implements System {
  readonly name = 'sentinel';
  private readonly drone: ReturnType<typeof buildDrone>;
  private readonly stripes: Mesh[] = [];
  private readonly walls: Mesh[] = [];
  private readonly locks: Mesh[] = [];
  private readonly band: Mesh;
  private readonly blade: Mesh;
  private readonly stripeMat: MeshBasicMaterial[] = [];
  private readonly wallMat: MeshBasicMaterial[] = [];
  private readonly bandMat: MeshBasicMaterial;
  private readonly bladeMat: MeshBasicMaterial;
  private readonly cellPool: Mesh[] = [];
  private readonly cells: LiveCell[] = [];
  private readonly seen = new Set<CoinSpec>();

  private k = 0;
  private start = 0;
  private end = 0;
  private phase: SentinelPhase = 'idle';
  private attack: Attack | null = null;
  private nextAttackAt = 0;
  private outroT = -1;
  private outro: 'down' | 'evade' = 'down';
  private readonly pos = new Vector3(0, 20, 10);
  private readonly vel = new Vector3();
  private readonly target = new Vector3();
  private spin = 0;
  private time = 0;
  private wallFlash: number[] = [0, 0, 0];

  constructor(
    private readonly ctx: GameContext,
    private readonly obstacles: ObstacleSystem,
    private readonly flux: FluxSystem,
    private readonly sparks: Sparks,
  ) {
    const scene = ctx.rc.scene;
    this.drone = buildDrone();
    scene.add(this.drone.root);

    const stripeTex = stripeTexture();
    const plasma = plasmaTexture();
    // Lane-lock telegraph, diegetic: chevrons on the track bed between two raised crimson warning
    // rails (their UVs sit on the texture's solid edge columns, so they pulse with the stripes).
    const railBar = (x: number): BoxGeometry => {
      const g = new BoxGeometry(0.1, 0.16, STRIPE_LEN, 1, 1, 24).translate(x, 0.08, 0);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, 0.02);
      return g;
    };
    const stripeGeo = mergeGeometries([new PlaneGeometry(2.3, STRIPE_LEN, 1, 24).rotateX(-Math.PI / 2), railBar(-1.2), railBar(1.2)])!;
    const wallGeo = new BoxGeometry(2.2, Tuning.sentinel.wallTop, STRIPE_LEN, 1, 1, 24);
    const lockGeo = new CylinderGeometry(0.035, 0.035, 1, 6).translate(0, 0.5, 0);
    for (let i = 0; i < 3; i++) {
      const sm = additive(stripeTex, RED.clone().multiplyScalar(1.9));
      const s = new Mesh(stripeGeo, sm);
      s.position.set(laneX(i), 0.04, (STRIPE_NEAR + STRIPE_FAR) / 2);
      s.visible = false;
      s.frustumCulled = false;
      s.renderOrder = 13;
      this.stripeMat.push(sm);
      this.stripes.push(s);
      const wm = additive(plasma, new Color(1.6, 0.5, 0.8));
      const w = new Mesh(wallGeo, wm);
      w.position.set(laneX(i), Tuning.sentinel.wallTop / 2, (STRIPE_NEAR + STRIPE_FAR) / 2);
      w.visible = false;
      w.frustumCulled = false;
      w.renderOrder = 14;
      this.wallMat.push(wm);
      this.walls.push(w);
      const l = new Mesh(lockGeo, glowMaterial(RED, 4));
      l.visible = false;
      l.frustumCulled = false;
      this.locks.push(l);
      scene.add(s, w, l);
    }
    this.bandMat = additive(plasma, RED.clone().multiplyScalar(1.4));
    this.band = new Mesh(new BoxGeometry(9.2, 1, 0.12), this.bandMat);
    this.band.visible = false;
    this.band.frustumCulled = false;
    this.bladeMat = additive(plasma, new Color(2.2, 0.8, 1.2));
    this.blade = new Mesh(new BoxGeometry(9.6, 1, 0.5), this.bladeMat);
    this.blade.visible = false;
    this.blade.frustumCulled = false;
    scene.add(this.band, this.blade);
    for (let i = 0; i < 4; i++) {
      const c = buildCell();
      this.cellPool.push(c);
      scene.add(c);
    }
  }

  /** Everything drawable, for GPU pre-warming. */
  get objects(): Object3D[] {
    return [this.drone.root, ...this.stripes, ...this.walls, ...this.locks, this.band, this.blade, ...this.cellPool];
  }

  reset(ctx: GameContext): void {
    const D = ctx.run.distance;
    this.phase = 'idle';
    this.attack = null;
    this.outroT = -1;
    this.k = 0;
    this.cells.length = 0;
    this.seen.clear();
    for (const c of this.cellPool) c.visible = false;
    this.hideFx();
    this.drone.root.visible = false;
    this.pos.set(0, 20, 10);
    this.vel.set(0, 0, 0);
    const run = ctx.run;
    run.sentinel = 'idle';
    run.cells = 0;
    run.encounter = 0;
    run.speedTier = speedTierAt(D);
    this.pickEncounter(D);
  }

  /** Next encounter whose end is still ahead. */
  private pickEncounter(D: number): void {
    let k = 1;
    while (encounterRange(k).end <= D) k++;
    const r = encounterRange(k);
    this.k = k;
    this.start = r.start;
    this.end = r.end;
  }

  private hideFx(): void {
    for (let i = 0; i < 3; i++) {
      this.stripes[i].visible = this.walls[i].visible = this.locks[i].visible = false;
      this.wallFlash[i] = 0;
    }
    this.band.visible = this.blade.visible = false;
  }

  private setPhase(p: SentinelPhase): void {
    this.phase = p;
    this.ctx.run.sentinel = p;
  }

  // ------------------------------------------------------------------ simulation

  fixedUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const D = run.distance;
    // Permanent pace tier (the pace itself is in speedForDistance).
    const tier = speedTierAt(D);
    if (tier !== run.speedTier) {
      run.speedTier = tier;
      if (run.phase === 'running') ctx.bus.emit('speedTier', { tier });
    }
    if (run.phase !== 'running') return;

    if (this.phase === 'idle' || this.phase === 'down' || this.phase === 'evaded') {
      if (D >= this.end) this.pickEncounter(D);
      if (this.phase !== 'idle' && this.outroT < 0) this.setPhase('idle');
      if (this.phase === 'idle' && D >= this.start - WARN_AHEAD && D < this.start) {
        this.setPhase('warn');
        run.cells = 0;
        ctx.bus.emit('sentinel', { state: 'warn', k: this.k });
      }
    }
    if (this.phase === 'warn' && D >= this.start) {
      this.setPhase('engaged');
      this.nextAttackAt = t.simTime + 1.0;
      ctx.cameraRig.addTrauma(0.3);
      ctx.bus.emit('sentinel', { state: 'engage', k: this.k });
    }
    this.updateCells(ctx, t);
    if (this.phase !== 'engaged') {
      run.encounter = 0;
      return;
    }
    run.encounter = Math.min(1, (D - this.start) / (this.end - this.start));
    if (run.cells >= Tuning.sentinel.cellsToWin) return this.defeat(ctx);
    if (D >= this.end) return this.evaded(ctx);
    this.updateAttack(ctx, t);
  }

  private updateAttack(ctx: GameContext, t: FrameTime): void {
    const S = Tuning.sentinel;
    const run = ctx.run;
    const p = ctx.player;
    const now = t.simTime;
    const a = this.attack;
    if (!a) {
      if (now < this.nextAttackAt) return;
      const tele = Math.max(S.telegraphMin, S.telegraphLane - 0.06 * (this.k - 1) - 0.12 * run.encounter);
      // Don't start what can't finish before the drone has to leave.
      if (this.end - run.distance < run.speed * (tele + 0.8)) return;
      this.startAttack(ctx, now, tele);
      return;
    }
    if (now >= a.strikeAt && now <= a.endAt && !a.hit && run.simTime >= run.ghostUntil) {
      let hit = false;
      if (a.kind === 'lanes') {
        if (p.y < S.wallTop) for (const l of a.lanes) if (Math.abs(p.x - laneX(l)) < 1.05) hit = true;
      } else if (a.kind === 'low') {
        hit = p.y < S.lowTop;
      } else {
        hit = p.y + p.height > S.highBottom && p.y < S.highTop;
      }
      if (hit) {
        a.hit = true;
        ctx.bus.emit('sentinelStrike', { kind: a.kind, lanes: a.lanes, hit: true });
        ctx.bus.emit('hit', { kind: 'clip', obstacle: 'sentinel', overlap: 0, face: run.distance });
      }
    }
    if (now >= a.strikeAt && !a.fired) {
      a.fired = true;
      if (a.kind === 'lanes') for (const l of a.lanes) this.wallFlash[l] = 1;
      ctx.cameraRig.addTrauma(a.kind === 'lanes' ? 0.18 : 0.12);
      if (!a.hit) ctx.bus.emit('sentinelStrike', { kind: a.kind, lanes: a.lanes, hit: false });
    }
    if (now > a.endAt) {
      if (!a.hit && a.threatened) run.scoreBoss += this.flux.stunt('DODGE', S.dodgePoints, 0.04);
      this.attack = null;
      this.nextAttackAt = now + ctx.rng.range(S.cooldown[0], S.cooldown[1]) * (this.k > 1 ? 0.85 : 1);
    }
  }

  private startAttack(ctx: GameContext, now: number, tele: number): void {
    const S = Tuning.sentinel;
    const run = ctx.run;
    const p = ctx.player;
    const rng = ctx.rng;
    const strikeD = run.distance + run.speed * tele;
    // Sweeps need a clean stretch across all lanes around the strike point.
    let kind: AttackKind = 'lanes';
    if (rng.chance(0.45) && !this.solidNear(strikeD - 12, strikeD + 9, -1)) kind = rng.chance(0.5) ? 'low' : 'high';
    const myLane = this.nearestLane(p.x);
    let lanes: number[] = [];
    if (kind === 'lanes') {
      lanes = [myLane];
      if ((this.k > 1 || run.encounter > 0.45) && rng.chance(0.55)) {
        // Second lock: leave the escape lane that is cleanest at the strike point.
        const others = [0, 1, 2].filter((l) => l !== myLane);
        const clean = others.filter((l) => !this.solidNear(strikeD - 6, strikeD + 6, l));
        const escape = clean.length ? rng.pick(clean) : rng.pick(others);
        lanes.push(others.find((l) => l !== escape)!);
      }
    }
    const teleK = kind === 'lanes' ? tele : Math.max(S.telegraphMin, tele - (S.telegraphLane - S.telegraphSweep));
    this.attack = {
      kind,
      lanes,
      t0: now,
      strikeAt: now + teleK,
      endAt: now + teleK + S.strike,
      hit: false,
      threatened: kind !== 'lanes' || lanes.includes(myLane),
      fired: false,
    };
    ctx.bus.emit('sentinelAttack', { kind, lanes, telegraph: teleK });
  }

  private nearestLane(x: number): number {
    let best = 0;
    for (let l = 1; l < 3; l++) if (Math.abs(laneX(l) - x) < Math.abs(laneX(best) - x)) best = l;
    return best;
  }

  /** Any standing solid obstacle overlapping [d0, d1] (in `lane`, or any lane if −1)? */
  private solidNear(d0: number, d1: number, lane: number): boolean {
    for (const o of this.obstacles.field.list) {
      if (o.hit || !isSolid(o.kind) || (lane >= 0 && o.lane !== lane)) continue;
      if (o.d < d1 && o.d + o.len > d0) return true;
    }
    for (const c of this.obstacles.chunks) {
      if (c.startD > d1 || c.endD < d0) continue;
      for (const o of c.obstacles) {
        if (o.spawned || !isSolid(o.kind) || (lane >= 0 && o.lane !== lane)) continue;
        if (o.d0 < d1 && o.d0 + o.len > d0) return true;
      }
    }
    return false;
  }

  private defeat(ctx: GameContext): void {
    const S = Tuning.sentinel;
    this.setPhase('down');
    this.attack = null;
    this.hideFx();
    this.outroT = 0;
    this.outro = 'down';
    for (const c of this.cells) if (c.taken < 0) c.taken = 0;
    const n = this.obstacles.clearShock(ctx.run.distance);
    // 3 / 3 cells: EMP OVERLOAD — a flow-multiplied burst, and Overdrive fires on the spot.
    this.flux.award('EMP OVERLOAD', S.overloadPoints, { flow: true, chain: true, boss: true });
    this.flux.forceOverdrive();
    ctx.hitstop(0.12, 0.1);
    ctx.cameraRig.addTrauma(0.55);
    ctx.cameraRig.kickFov(5);
    const p = ctx.player;
    this.sparks.ring(72, p.x, p.y + 0.8, 18, CELL_SPARK);
    this.sparks.burst(60, this.pos.x, this.pos.y, this.pos.z, 0, 4, -6, 7, HOT_SPARK, 0.9, 1.2);
    this.sparks.burst(40, this.pos.x, this.pos.y, this.pos.z, 0, 2, -4, 5, RED_SPARK, 1.1, 1);
    this.vel.set(ctx.rng.range(-3, 3), 6, -6);
    ctx.bus.emit('sentinel', { state: 'down', k: this.k });
    if (n > 0) console.debug(`[sentinel] EMP cleared ${n} shock barriers`);
  }

  private evaded(ctx: GameContext): void {
    this.setPhase('evaded');
    this.attack = null;
    this.hideFx();
    this.outroT = 0;
    this.outro = 'evade';
    // Passive survival pays a flat bonus: never multiplied by Flow, and it doesn't extend the chain.
    this.flux.award('SENTINEL EVADED', Tuning.sentinel.evadePoints, { boss: true, flux: 0.2 });
    this.vel.set(0, 9, -24);
    ctx.bus.emit('sentinel', { state: 'evaded', k: this.k });
  }

  // ------------------------------------------------------------------ EMP cells

  private updateCells(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const D = run.distance;
    // Register cells entering view.
    const horizon = D + Tuning.obstacles.spawnAhead;
    for (const c of this.obstacles.chunks) {
      if (c.startD > horizon) break;
      for (const spec of c.cells) {
        if (this.seen.has(spec) || spec.d > horizon || spec.d < D - 2) continue;
        this.seen.add(spec);
        const mesh = this.cellPool.find((m) => !m.visible);
        if (!mesh) continue;
        mesh.visible = true;
        this.cells.push({ spec, d: spec.d, x: spec.x, y: spec.y, taken: -1, mesh });
      }
    }
    if (run.phase !== 'running') return;
    const p = ctx.player;
    const S = Tuning.sentinel;
    const cy = p.y + p.height * 0.5;
    const magnet = run.magnet > 0;
    const pull = magnet ? 1 - Math.exp(-t.dt * 8) : 0;
    for (const c of this.cells) {
      if (c.taken >= 0) continue;
      if (magnet && c.d - D < ctx.gear.magnetRadius && c.d > D - 1.5) {
        c.d += (D - c.d) * pull;
        c.x += (p.x - c.x) * pull;
        c.y += (cy - c.y) * pull;
      }
      if (Math.abs(c.d - D) > 1.2 || Math.abs(c.x - p.x) > S.cellRadius || Math.abs(c.y - cy) > 1.4) continue;
      c.taken = 0;
      if (this.phase === 'engaged' || this.phase === 'warn') {
        run.cells++;
        run.scoreBoss += this.flux.stunt('EMP CELL', S.cellPoints, 0.08);
      }
      this.sparks.burst(30, c.x, c.y, 0, 0, 2.5, 3, 4, CELL_SPARK, 0.5);
      ctx.bus.emit('empCell', { count: run.cells, x: c.x, y: c.y });
    }
  }

  // ------------------------------------------------------------------ visuals

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const dt = t.dt;
    this.time += t.realDt;
    const D = ctx.run.distance;
    this.updateDrone(ctx, t.realDt);
    this.updateTelegraphs(ctx, t);

    // Cells: spin, bob, pop on pickup, recycle behind.
    for (let i = this.cells.length - 1; i >= 0; i--) {
      const c = this.cells[i];
      const m = c.mesh;
      if (c.taken >= 0) c.taken += dt;
      if (c.d < D - Tuning.camera.distance - 1 || c.taken > 0.3) {
        m.visible = false;
        this.cells.splice(i, 1);
        continue;
      }
      const k = c.taken >= 0 ? c.taken / 0.3 : 0;
      m.position.set(c.x, c.y + Math.sin(this.time * 3 + c.d) * 0.12 + k * 1.2, -(c.d - D));
      m.rotation.y = this.time * 2.2;
      // The beacon grows to full height by the time the cell is `cellVisible` seconds away, so
      // there are always at least 2.2 s to read it and line up.
      const eta = (c.d - D) / Math.max(8, ctx.run.speed);
      const lit = Math.min(1, Math.max(0.12, (Tuning.sentinel.cellVisible + 1.6 - eta) / 1.6));
      const sxz = Math.max(0.01, 1 + k * 0.8 - k * k * 1.6 + Math.sin(this.time * 8) * 0.05);
      m.scale.set(sxz, sxz * (c.taken >= 0 ? 1 : 0.35 + 0.65 * lit), sxz);
    }
  }

  private updateDrone(ctx: GameContext, realDt: number): void {
    const run = ctx.run;
    const D = run.distance;
    const p = ctx.player;
    const root = this.drone.root;
    const a = this.attack;
    const ph = this.phase;

    if (this.outroT >= 0) {
      // Shot down: tumble and fall into the void / evaded: pull up and away.
      this.outroT += realDt;
      const down = this.outro === 'down';
      this.vel.y -= (down ? 14 : -4) * realDt;
      this.pos.addScaledVector(this.vel, realDt);
      root.rotation.x += realDt * (down ? 3.2 : -0.6);
      root.rotation.z += realDt * (down ? 2.1 : 0);
      if (down && ctx.rng.chance(0.5)) this.sparks.burst(2, this.pos.x, this.pos.y, this.pos.z, 0, 1, 0, 1.5, RED_SPARK, 0.6, 1);
      if (this.outroT > 2.6) {
        this.outroT = -1;
        root.visible = false;
      }
    } else if (ph === 'warn' || ph === 'engaged') {
      // Swoop in over the camera, then hover ahead tracking the runner (and the lanes it locks).
      const swoop = Math.min(1, Math.max(0, (D - (this.start - SWOOP)) / SWOOP));
      let tx = p.x * 0.55 + Math.sin(this.time * 0.9) * 0.9;
      if (a && a.kind === 'lanes') {
        tx = 0;
        for (let i = 0; i < a.lanes.length; i++) tx += laneX(a.lanes[i]);
        tx /= a.lanes.length;
      }
      const ty = HOVER_Y + Math.sin(this.time * 2.1) * 0.25 + (a && a.kind !== 'lanes' ? (a.kind === 'low' ? -1.2 : -0.3) : 0);
      this.target.set(tx, ty + (1 - swoop) * 9, HOVER_Z + (1 - swoop) * (Tuning.camera.distance + 12));
      root.visible = swoop > 0;
      if (swoop <= 0) this.pos.copy(this.target);
      const k = 1 - Math.exp(-realDt * (swoop < 1 ? 6 : 3.2));
      const prevX = this.pos.x;
      this.pos.lerp(this.target, k);
      const vx = realDt > 0 ? (this.pos.x - prevX) / realDt : 0;
      root.rotation.set(-0.12 + (1 - swoop) * 0.5, 0, -vx * 0.06);
      if (a && ctx.run.simTime < a.strikeAt) {
        // Charging: a little recoil wobble.
        root.rotation.x -= 0.08 * Math.sin(this.time * 30);
      }
    } else {
      root.visible = false;
    }
    root.position.copy(this.pos);
    this.spin += realDt * 40;
    for (const r of this.drone.rotors) r.rotation.y = this.spin;
    const eyePulse = a ? 1 + Math.sin(this.time * 24) * 0.25 : 1;
    this.drone.eye.scale.setScalar(eyePulse);
  }

  private updateTelegraphs(ctx: GameContext, t: FrameTime): void {
    const S = Tuning.sentinel;
    const a = this.attack;
    const now = ctx.run.simTime;
    const p = ctx.player;
    // Plasma wall flash fades after the strike.
    for (let i = 0; i < 3; i++) {
      const f = this.wallFlash[i];
      const w = this.walls[i];
      w.visible = f > 0.01;
      if (w.visible) {
        this.wallMat[i].opacity = Math.min(1, f * 1.4);
        w.scale.set(1 + (1 - f) * 0.3, 1, 1);
        this.wallFlash[i] = Math.max(0, f - t.realDt * 3.2);
      } else this.wallFlash[i] = 0;
    }
    for (const s of this.stripes) s.visible = false;
    for (const l of this.locks) l.visible = false;
    this.band.visible = false;
    this.blade.visible = false;
    if (!a) return;
    const tele = a.strikeAt - a.t0;
    const prog = Math.min(1, Math.max(0, (now - a.t0) / tele));
    const freq = 6 + prog * 18;
    const pulse = 0.55 + 0.45 * Math.sin(now * freq * Math.PI);
    if (a.kind === 'lanes') {
      if (now < a.strikeAt) {
        const eye = _v.copy(this.drone.lens).applyQuaternion(this.drone.root.quaternion).add(this.pos);
        for (const l of a.lanes) {
          const s = this.stripes[l];
          s.visible = true;
          this.stripeMat[l].opacity = 0.4 + 0.6 * pulse * (0.45 + prog * 0.55);
          this.stripeMat[l].map!.offset.y = -now * 2.5;
          const lk = this.locks[l];
          lk.visible = pulse > 0.35;
          _w.set(laneX(l), 0.05, -6 - (1 - prog) * 14);
          _d.subVectors(_w, eye);
          const len = _d.length();
          lk.position.copy(eye);
          lk.quaternion.setFromUnitVectors(UP, _d.multiplyScalar(1 / len));
          lk.scale.set(1 + prog * 1.5, len, 1 + prog * 1.5);
        }
      }
      return;
    }
    const lo = a.kind === 'low';
    const y0 = lo ? 0 : S.highBottom;
    const y1 = lo ? S.lowTop : S.highTop;
    if (now < a.strikeAt) {
      // Warning line hovering just ahead of the runner at the beam's height.
      this.band.visible = true;
      this.band.position.set(p.x * 0.3, (y0 + y1) / 2, -3.2);
      this.band.scale.set(1, (y1 - y0) * (0.25 + 0.75 * prog), 1);
      this.bandMat.opacity = 0.3 + 0.7 * pulse;
    }
    const bt = (now - (a.strikeAt - 0.12)) / (S.strike + 0.12);
    if (bt >= 0 && bt <= 1.2) {
      this.blade.visible = true;
      this.blade.position.set(0, (y0 + y1) / 2, HOVER_Z + (5 - HOVER_Z) * Math.min(1, bt));
      this.blade.scale.set(1, y1 - y0, 1);
      this.bladeMat.opacity = bt > 1 ? 1 - (bt - 1) * 5 : 1;
    }
  }
}

const UP = new Vector3(0, 1, 0);
const _v = new Vector3();
const _w = new Vector3();
const _d = new Vector3();
