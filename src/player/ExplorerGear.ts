import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Object3D,
  type SkinnedMesh,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Tuning } from '../config/Tuning';
import { clamp, damp, smoothstep } from '../core/MathUtil';
import type { GameContext } from '../core/Types';
import type { Fx } from '../fx/Fx';
import type { KitNode, SunwaterKit } from '../graphics/SunwaterKit';
import type { WearId } from '../meta/Wearables';
import { SPILL } from '../world/Spillway';
import type { Glider } from './Glider';
import { patch, patchHero } from '../render/CurvedWorld';

/** The gear's colours by the model's material names (art/scripts/sunwater/common.py: PALETTE), a little brighter: they are small. */
const TINT: Record<string, number> = { Brass: 0xf0b850, Gold: 0xffcb3d, TileTurquoise: 0x2fc4b4, FoliageLight: 0x8fc255, FoliageJade: 0x3f8a55, Wicker: 0xf0dba6, CoralFabric: 0xf2604a, Enamel: 0x2f86ff };
const METAL = new Set(['Brass', 'Gold']);
/** The foot of the brooch's leaves in her bind pose (gear.py: BROOCH). */
const BROOCH = new Vector3(0, 1.142, 0.256);
const PETALS = 5;
/** Where the sash is tied and how long each half of its tail is; where the pin sits and which way it faces (gear.py). */
const KNOT = new Vector3(-0.168, 0.905, 0.075);
const TAIL = 0.17;
const PIN = new Vector3(0.12, 1.445, 0.0465);
const BARBS = 3;
/** Seconds a piece shows what it does when it is put on in Style. */
const SHOW = 1.5;

const _m = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _p = new Vector3();
const _s = new Vector3();

/** A kit node as one geometry per finish (metal, matte), its palette colours in its vertices. */
function merged(node: KitNode): { metal: BufferGeometry | null; matte: BufferGeometry | null } {
  const sets: { metal: BufferGeometry[]; matte: BufferGeometry[] } = { metal: [], matte: [] };
  const c = new Color();
  for (const part of node.parts) {
    const g = new BufferGeometry();
    const pos = part.geo.getAttribute('position');
    const n = pos.count;
    const nrm = part.geo.getAttribute('normal');
    const col = part.geo.getAttribute('color');
    const P = new Float32Array(n * 3);
    const N = new Float32Array(n * 3);
    const K = new Float32Array(n * 3);
    c.set(TINT[part.matName] ?? 0xffffff);
    for (let i = 0; i < n; i++) {
      P.set([pos.getX(i), pos.getY(i), pos.getZ(i)], i * 3);
      N.set([nrm.getX(i), nrm.getY(i), nrm.getZ(i)], i * 3);
      K.set([c.r * (col ? col.getX(i) : 1), c.g * (col ? col.getY(i) : 1), c.b * (col ? col.getZ(i) : 1)], i * 3);
    }
    g.setAttribute('position', new BufferAttribute(P, 3));
    g.setAttribute('normal', new BufferAttribute(N, 3));
    g.setAttribute('color', new BufferAttribute(K, 3));
    g.setAttribute('glow', new BufferAttribute(new Float32Array(n), 1));
    g.setIndex(Array.from(part.geo.index?.array ?? Array.from({ length: n }, (_, i) => i)));
    sets[METAL.has(part.matName) ? 'metal' : 'matte'].push(g);
  }
  const join = (l: BufferGeometry[]): BufferGeometry | null => (l.length === 0 ? null : l.length === 1 ? l[0] : mergeGeometries(l));
  return { metal: join(sets.metal), matte: join(sets.matte) };
}

/** The vine arc of the cuffs: most of a hoop of radius 1 ahead of her (−Z), thin, with leaves along it. */
function vineArc(): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const SPAN = 1.95;
  const N = 64;
  const S = 5;
  const green = new Color(0x9fd65a);
  const gold = new Color(0xffd45e);
  const c = new Color();
  const at = (t: number): [number, number, number, number] => {
    const a = (t - 0.5) * 2 * SPAN;
    const r = 1 + 0.02 * Math.sin(t * 46);
    return [Math.sin(a) * r, 0.02 * Math.sin(t * 31), -Math.cos(a) * r, a];
  };
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const [x, y, z, a] = at(t);
    const r = 0.0105 * Math.sin(Math.PI * Math.min(1, Math.max(0, t * 0.96 + 0.02))) ** 0.5;
    c.copy(green).lerp(gold, 0.5 + 0.5 * Math.sin(t * 46));
    for (let k = 0; k < S; k++) {
      const b = (k / S) * 6.283;
      pos.push(x + Math.sin(a) * Math.cos(b) * r, y + Math.sin(b) * r, z - Math.cos(a) * Math.cos(b) * r);
      col.push(c.r, c.g, c.b);
    }
    if (i < N) for (let k = 0; k < S; k++) {
      const p = i * S + k;
      const q = i * S + ((k + 1) % S);
      idx.push(p, q, q + S, p, q + S, p + S);
    }
  }
  for (let i = 1; i < 22; i++) {
    const t = i / 22;
    const [x, y, z, a] = at(t);
    const L = 0.085 * (0.7 + 0.5 * Math.sin(Math.PI * t));
    const out = i & 1 ? 1 : -1;
    // Along the hoop and out of it.
    const dx = Math.cos(a) * 0.75 + Math.sin(a) * 0.5 * out;
    const dz = Math.sin(a) * 0.75 - Math.cos(a) * 0.5 * out;
    const o = pos.length / 3;
    pos.push(x, y, z, x + dx * L * 0.5 - dz * L * 0.24, y + 0.02, z + dz * L * 0.5 + dx * L * 0.24, x + dx * L, y + 0.012, z + dz * L, x + dx * L * 0.5 + dz * L * 0.24, y + 0.02, z + dz * L * 0.5 - dx * L * 0.24);
    c.copy(i % 3 ? green : gold);
    for (let k = 0; k < 4; k++) col.push(c.r * (k === 2 ? 1.1 : 0.85), c.g * (k === 2 ? 1.1 : 0.85), c.b * 0.8);
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.setAttribute('glow', new BufferAttribute(new Float32Array(pos.length / 3), 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * The wearables on the explorer (Phases 5 and 6), and what each of them shows while it works:
 *
 *   brooch  five brass leaves on the crown of her pack; they fan open as a held turn deepens
 *   clasp   leaf clasps on the rolled sail, and on the open one, whose tips fold in when she lets a turn go
 *   boots   brass heels that flash when a dash waits for the ground, and when it goes off
 *   cuffs   vines at her wrists; a thin vine hoop runs out ahead of her while a sweep is on
 *   sash    its tail streams from her left hip; a held carve lifts it straight, the cut snaps it taut to the other side
 *   pin     a blue feather lying along her hat; it lifts over the white water and three of them spread in the rebound
 *
 * The pieces are modelled in her bind pose and hang from her own bones, so they move as she does. They read the
 * simulation and never touch it. Nothing here is drawn in Endless.
 */
export class ExplorerGear {
  private readonly metal = this.finish(0.32, 0.82);
  private readonly heels = this.finish(0.3, 0.82);
  private readonly petalMat = this.finish(0.34, 0.78);
  /** The sash's brass tip: it catches the light when the cut is made. */
  private readonly heelsLike = this.finish(0.3, 0.7);
  private readonly matte = this.finish(0.62, 0);
  private readonly sets: Record<WearId, Object3D[]> = { brooch: [], clasp: [], boots: [], cuffs: [], sash: [], pin: [] };
  private petals: InstancedMesh | null = null;
  private barbs: InstancedMesh | null = null;
  private readonly barbMat = this.finish(0.3, 0.12);
  private readonly tail = { a: new Group(), b: new Group(), ax: 0, az: 0, vx: 0, vz: 0, bx: 0, bz: 0, taut: 0, snap: 0, dir: 0 };
  private crest = 0;
  private readonly arc: Mesh;
  private readonly arcMat = patch(new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, transparent: true, opacity: 0, depthWrite: false }), { lit: false });
  private readonly feet: Object3D[] = [];
  private readonly demo: Record<WearId, number> = { brooch: 0, clasp: 0, boots: 0, cuffs: 0, sash: 0, pin: 0 };
  private open = 0;
  private fold = 0;
  private turned = false;
  private sweep = 0;
  private flash = 0;

  constructor(
    private readonly fx: Fx,
    root: Object3D,
    private readonly glider: Glider,
  ) {
    this.arc = new Mesh(vineArc(), this.arcMat);
    this.arc.frustumCulled = false;
    this.arc.visible = false;
    this.arc.renderOrder = 4;
    this.arc.name = 'vine arc';
    root.add(this.arc);
  }

  private finish(roughness: number, metalness: number): MeshStandardMaterial {
    const m = patchHero(new MeshStandardMaterial({ vertexColors: true, roughness, metalness, side: DoubleSide }));
    m.emissive.set(0xffb52e);
    m.emissiveIntensity = 0;
    return m;
  }

  /** Hang the pieces on her bones. */
  fit(kit: SunwaterKit | null, skin: SkinnedMesh | undefined): void {
    // (The open sail folds whether or not its clasps could be drawn: the wing does that itself, from `foldK`.)
    if (!kit?.has('GearBrooch') || !skin) return;
    const { bones, boneInverses } = skin.skeleton;
    const hang = (id: WearId, name: string, bone: string, metal = this.metal): Object3D | null => {
      const i = bones.findIndex((b) => b.name === bone);
      const node = kit.get(name);
      if (i < 0 || !node) return null;
      const group = new Group();
      group.name = name;
      group.matrixAutoUpdate = false;
      group.matrix.copy(boneInverses[i]);
      const m = merged(node);
      if (m.metal) group.add(this.mesh(m.metal, metal));
      if (m.matte) group.add(this.mesh(m.matte, this.matte));
      bones[i].add(group);
      this.sets[id].push(group);
      return group;
    };
    const seat = hang('brooch', 'GearBrooch', 'Pack');
    const leaf = kit.get('GearPetal');
    if (seat && leaf) {
      const p = (this.petals = new InstancedMesh(merged(leaf).metal!, this.petalMat, PETALS));
      p.frustumCulled = false;
      p.instanceMatrix.setUsage(DynamicDrawUsage);
      p.name = 'brooch leaves';
      seat.add(p);
    }
    hang('clasp', 'GearClasp', 'Pack');
    const band = hang('sash', 'GearSash', 'Hips');
    if (band) {
      const T = this.tail;
      for (const [g, name] of [[T.a, 'GearTailA'], [T.b, 'GearTailB']] as const) {
        const node = kit.get(name);
        if (!node) continue;
        const m = merged(node);
        if (m.metal) g.add(this.mesh(m.metal, this.heelsLike));
        if (m.matte) g.add(this.mesh(m.matte, this.matte));
      }
      T.a.position.copy(KNOT);
      T.b.position.set(0, -TAIL, 0);
      T.a.add(T.b);
      band.add(T.a);
    }
    const seatP = hang('pin', 'GearPin', 'Head');
    const barb = kit.get('GearBarb');
    if (seatP && barb) {
      // (One finish for the whole feather: enamel and its brass vane together.)
      const m = merged(barb);
      const all = m.metal && m.matte ? mergeGeometries([m.matte, m.metal]) : (m.matte ?? m.metal);
      if (all) {
        const p = (this.barbs = new InstancedMesh(all, this.barbMat, BARBS));
        p.frustumCulled = false;
        p.instanceMatrix.setUsage(DynamicDrawUsage);
        p.name = 'kingfisher feathers';
        seatP.add(p);
      }
    }
    const hinge = kit.get('GearHinge');
    if (hinge) {
      const m = merged(hinge);
      // On the cloth at the fold line, lying with it: they bank, flex, fold and unfold with the wing.
      for (const s of [-1, 1]) {
        const { at, turn, size } = this.glider.hinge(s);
        for (const [g, mat] of [
          [m.metal, this.metal],
          [m.matte, this.matte],
        ] as const) {
          if (!g) continue;
          const h = this.mesh(g, mat);
          h.position.copy(at);
          h.quaternion.copy(turn);
          h.scale.setScalar(size);
          this.glider.attach(h);
          this.sets.clasp.push(h);
        }
      }
    }
    for (const s of ['L', 'R']) {
      const h = hang('boots', `GearHeel${s}`, `Foot_${s}`, this.heels);
      if (h) this.feet.push(h);
      hang('cuffs', `GearCuff${s}`, `LowerArm_${s}`);
    }
  }

  private mesh(g: BufferGeometry, m: MeshStandardMaterial): Mesh {
    const o = new Mesh(g, m);
    o.frustumCulled = false;
    o.receiveShadow = true;
    return o;
  }

  /** How far the clasp has the sail's tips turned in (0 … 1). */
  get foldK(): number {
    return this.fold;
  }

  /** The relay's flowering branch on the wing's trailing panels. */
  setBranch(on: boolean): void {
    this.glider.setBranch(on);
  }

  /** Show what a piece does, once (Style, when it is put on). */
  show(id: WearId): void {
    this.demo[id] = SHOW;
  }

  reset(): void {
    this.open = this.sweep = this.flash = this.crest = 0;
    Object.assign(this.tail, { ax: 0, az: 0, vx: 0, vz: 0, bx: 0, bz: 0, taut: 0, snap: 0, dir: 0 });
    this.turned = false;
    this.fold = 0;
  }

  /** `home`: she is standing on the home page, where the slots decide; in a run the attempt's own switches do. */
  update(ctx: GameContext, dt: number, time: number): void {
    const run = ctx.run;
    const p = ctx.player;
    const f = p.flight;
    const G = Tuning.gear;
    const home = run.phase === 'ready';
    const on = (id: WearId): boolean => (home ? ctx.wear.worn.includes(id) : ctx.gear[id]);
    for (const id of Object.keys(this.sets) as WearId[]) {
      const v = on(id);
      for (const o of this.sets[id]) o.visible = v;
      if (this.demo[id] > 0) this.demo[id] = home && v ? Math.max(0, this.demo[id] - dt) : 0;
    }
    /** 0 → 1 → 0 over a demonstration. */
    const played = (id: WearId): number => (this.demo[id] > 0 ? Math.sin((1 - this.demo[id] / SHOW) * Math.PI) ** 0.7 : 0);

    // --- Brooch: shut on the ground, ajar in the air, wide in a deep bank.
    if (on('brooch') && this.petals) {
      const want = f.active ? 0.22 + 0.78 * smoothstep(0.75, G.bankGain * 0.94, Math.abs(f.bank)) : home ? Math.max(0.12, played('brooch')) : 0.12;
      this.open = damp(this.open, want, want > this.open ? 0.05 : 0.11, dt);
      const o = this.open;
      for (let k = 0; k < PETALS; k++) {
        const i = k - (PETALS - 1) / 2;
        const a = -i * (0.1 + 0.56 * o);
        const size = 0.72 + 0.62 * o - Math.abs(i) * 0.05;
        _e.set(0.06 + 0.16 * o, 0, a, 'ZXY');
        this.petals.setMatrixAt(k, _m.compose(_p.set(BROOCH.x, BROOCH.y, BROOCH.z + 0.003 * Math.abs(i)), _q.setFromEuler(_e), _s.setScalar(size)));
      }
      this.petals.instanceMatrix.needsUpdate = true;
      this.petalMat.emissiveIntensity = 0.1 + 0.55 * smoothstep(0.4, 1, o);
    }

    // --- Clasp: let go of a turn and the tips come in; they stay in, ready for the landing, until she turns again.
    if (!f.active) this.turned = false;
    else if (Math.abs(f.steer) > 0.05) this.turned = true;
    const shut = on('clasp') && f.active && this.turned && Math.abs(f.steer) <= 0.05 ? 1 : 0;
    this.fold = damp(this.fold, shut, shut ? 0.045 : 0.06, dt);
    if (this.fold < 0.002) this.fold = 0;

    // --- Sash: streams behind her; straightens as a carve arms it; the cut snaps it across, taut, and lets it fall.
    if (on('sash')) {
      const T = this.tail;
      const r = p.ride;
      if (r.active && r.cutT > 0 && T.snap <= 0) {
        T.snap = 0.55;
        T.dir = Math.sign(r.w) || 1;
      }
      T.snap = Math.max(0, T.snap - dt);
      const show = home ? played('sash') : 0;
      const armed = r.active && r.sash === 1 ? 1 : 0;
      const taut = T.snap > 0.12 ? 1 : armed ? 0.75 : show;
      T.taut = damp(T.taut, taut, taut > T.taut ? 0.025 : 0.12, dt);
      const pace = home ? 0 : 0.35 + 0.55 * run.speedNorm;
      // Back (about x) and to the side (about z): she leaves it behind, sideways as well.
      const side = T.snap > 0.12 ? T.dir * 1.25 : home ? -1.1 * show : clamp(-p.xs.velocity * 0.05 - (f.active ? f.w * 0.05 : 0) - r.vx * (r.active ? 0.07 : 0), -0.9, 0.9);
      const wantX = -(pace + 0.75 * T.taut * (T.snap > 0.12 ? 0.35 : 1)) + (1 - T.taut) * 0.12 * Math.sin(time * (home ? 1.7 : 11));
      const wantZ = side - 0.12 + (1 - T.taut) * 0.08 * Math.sin(time * (home ? 1.3 : 7.3));
      const k = 90 + 700 * T.taut;
      const c = 2 * Math.sqrt(k) * (0.5 + 0.35 * T.taut);
      T.vx += ((wantX - T.ax) * k - T.vx * c) * dt;
      T.vz += ((wantZ - T.az) * k - T.vz * c) * dt;
      T.ax += T.vx * dt;
      T.az += T.vz * dt;
      // The lower half trails the upper one, unless it is pulled straight.
      T.bx = damp(T.bx, clamp(-T.vx * 0.05 - 0.18 * (1 - T.taut), -0.9, 0.9) * (1 - T.taut), 0.05, dt);
      T.bz = damp(T.bz, clamp(-T.vz * 0.06, -0.9, 0.9) * (1 - T.taut), 0.05, dt);
      T.a.rotation.set(T.ax, 0, T.az);
      T.b.rotation.set(T.bx, 0, T.bz);
      const long = 1 + 0.35 * T.taut;
      T.a.scale.set(1, long, 1);
      this.heelsLike.emissiveIntensity = 0.08 + 1.4 * Math.max(T.snap > 0 ? 1 : 0, 0.5 * armed, show);
    }

    // --- Pin: lies along the hat; lifts while a slam into the pool would throw her; spreads in the rebound.
    if (on('pin') && this.barbs) {
      const near = run.spill && !p.poolUsed && run.distance > SPILL.pool0 - 22 && run.distance < SPILL.pool1 && !f.active;
      const flown = p.poolUsed && f.active && f.t < 1.1;
      const want = flown ? 1 : home ? played('pin') : near ? 0.42 : p.poolUsed && f.active ? 0.3 : 0;
      this.crest = damp(this.crest, want, want > this.crest ? 0.05 : 0.14, dt);
      const o = this.crest;
      for (let k = 0; k < BARBS; k++) {
        const i = k - 1;
        // Shut they lie one on another, back along the band; open they stand up and fan.
        const back = 1.02 - 0.72 * o + 0.04 * Math.sin(time * 9) * (home ? 0.3 : 1);
        _e.set(back + i * 0.42 * o, 0.55, -0.34 - 0.3 * o + i * 0.16 * o, 'YXZ');
        const s = (k === 1 ? 0.86 : 0.6 + 0.2 * o) * (1 + 0.42 * o);
        this.barbs.setMatrixAt(k, _m.compose(_p.set(PIN.x + 0.002 * i, PIN.y, PIN.z), _q.setFromEuler(_e), _s.setScalar(k === 1 || o > 0.03 ? s : 0.001)));
      }
      this.barbs.instanceMatrix.needsUpdate = true;
      this.barbMat.emissive.set(0x1e6bff);
      this.barbMat.emissiveIntensity = 0.12 + 0.75 * o;
    }

    // --- Boots.
    const armed = on('boots') && p.heelT > 0 ? 0.45 : 0;
    const lit = on('boots') ? Math.max(armed, clamp(p.heelFlash / 0.28, 0, 1), played('boots')) : 0;
    this.flash = lit > this.flash ? lit : damp(this.flash, lit, 0.05, dt);
    this.heels.emissiveIntensity = 0.06 + 2.2 * this.flash;
    if (this.flash > 0.05)
      for (const h of this.feet) {
        // (Where the heel is on her: the piece's bind-pose place, carried by its bone.)
        _p.set(h.name.endsWith('L') ? -0.085 : 0.085, 0.07, 0.1).applyMatrix4(h.matrixWorld);
        const s = 0.34 * this.flash;
        if (!home) this.fx.glow.put(_p.x, _p.y, _p.z, s, s, 1);
        if (!home) this.fx.glow.tint(0.75 * this.flash, 0.5 * this.flash, 0.14 * this.flash);
      }

    // --- Cuffs.
    const live = on('cuffs') && (p.sweepT > 0 || this.demo.cuffs > 0.35);
    this.sweep = damp(this.sweep, live ? 1 : 0, live ? 0.07 : 0.1, dt);
    this.arc.visible = this.sweep > 0.02;
    if (this.arc.visible) {
      const r = home ? 0.75 : G.sweepSide * 0.92;
      const k = this.sweep;
      this.arc.scale.set(r * k, home ? 1 : 2.2, r * k);
      this.arc.position.set(0, home ? 0.75 + 0.3 * Math.sin(time * 5) : 0.42, home ? 0 : -0.6);
      this.arc.rotation.set(0, (home ? time * 3.4 : Math.sin(time * 7.5) * 0.5), 0);
      // Its last moments show: it thins out before it lets go. A dash carries it on at full strength.
      const left = home ? 1 : p.sweepDash && p.dashT > 0 ? 1 : smoothstep(0, 0.4, p.sweepT);
      this.arcMat.opacity = k * (0.35 + 0.65 * left);
    }
  }

}
