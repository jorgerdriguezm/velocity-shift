import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Camera,
  type Material,
} from 'three';
import { clamp, smoothstep } from '../core/MathUtil';
import type { GliderAsset, GliderPartName } from '../graphics/GliderLoader';
import { patch, patchHero } from '../render/CurvedWorld';
import { Mats } from '../render/Materials';
import { branchGeometry } from './Branch';

// ---- The wing's shape (art/scripts/sunwater/glider.py, in Blender's axes: +Y ahead, +Z up) ----------------------
const HALF = 1.3;
const EDGES = [-1, -0.84, -0.64, -0.42, -0.2, 0, 0.2, 0.42, 0.64, 0.84, 1];
const SLEEVE_R = 0.026;
const SLEEVE_TOP = (105 * Math.PI) / 180;
const arch = (s: number): number => 0.33 - 0.21 * s * s - 0.05 * s ** 4;
const lead = (s: number): number => 0.47 - 0.2 * s * s - 0.08 * s ** 4;
const chord0 = (s: number): number => 0.98 * Math.max(0, 1 - Math.min(1, Math.abs(s)) ** 2.4) ** 0.6 + 0.03;
function panel(s: number): [number, number, number] {
  const a = clamp(s, -1, 1);
  for (let i = 0; i < EDGES.length - 1; i++)
    if (a <= EDGES[i + 1] || i === EDGES.length - 2) {
      const w = EDGES[i + 1] - EDGES[i];
      return [i, (a - EDGES[i]) / w, w];
    }
  return [0, 0, 1];
}
const scallop = (s: number): number => {
  const [, f, w] = panel(s);
  return 0.055 * chord0(s) * Math.sin(Math.PI * f) ** 2 * Math.min(1, w / 0.2);
};
const frontY = (s: number): number => lead(s) + SLEEVE_R * Math.cos(SLEEVE_TOP);
const spanLen = (s: number): number => frontY(s) - (lead(s) - chord0(s) + scallop(s));
const camber = (s: number, v: number): number => 0.085 * chord0(s) * Math.sin(Math.PI * clamp(v, 0, 1) ** 0.8) * (1 - 0.35 * Math.abs(s));
/** A point on the top of the cloth, in the game's axes (+Y up, −Z ahead). */
export function onSail(s: number, v: number, out: Vector3): Vector3 {
  const y = frontY(s) - v * spanLen(s);
  const z = arch(s) + SLEEVE_R * Math.sin(SLEEVE_TOP) + camber(s, v) - 0.04 * v;
  return out.set(s * HALF, z, -y);
}

/** The clasp's hinge: metres out from the middle, and the height of the line the tips turn about. */
const HINGE = 0.7;
const FOLD = 1.85;
const HINGE_Y = arch(HINGE / HALF) + 0.03;
/** The old procedural wing's (the fallback). */
const OLD_HINGE_Y = 0.32 - (HINGE / 2.5) ** 2 * 0.9;
/** The keel the wings unfold about (height), and the saddle the bar swings up to. */
const KEEL_Y = arch(0);
const SADDLE = onSail(0, 0.3, new Vector3()).sub(new Vector3(0, 0.032, 0));

const enum Kind {
  /** The sail and its battens: billow, flutter, bank, fold, unfold. */
  Cloth = 0,
  /** Spar, keel, hub, finials, the clasp's hinges: bank, fold, unfold. */
  Frame = 1,
  /** Downtubes and bar: they only unfold. */
  Bar = 2,
}

interface Part {
  mesh: Mesh;
  kind: Kind;
  rest: Float32Array;
  nrm0: Float32Array;
  pos: BufferAttribute;
  nrm: BufferAttribute;
  s: Float32Array;
  v: Float32Array;
  /** sin(π × how far across its gore): 0 on every seam, where the battens hold the cloth. */
  pf: Float32Array;
  ph: Float32Array;
  /** Normals are worked out again from the moved cloth (true) or turned with the frame. */
  smooth: boolean;
  /** What of the cloth's motion does not change from frame to frame, vertex by vertex, worked out once (`shape`). */
  k: Shape;
}

/** The fixed factors of the billow and of the two flutters (their weight, and the sine and cosine of where each stands in the wave). */
interface Shape {
  bil: Float64Array;
  f1: Float64Array;
  s1: Float64Array;
  c1: Float64Array;
  f2: Float64Array;
  s2: Float64Array;
  c2: Float64Array;
  /** How far past the clasp's hinge (0 … 1), and the turn there for the fold it was last worked out for. */
  hinge: Float64Array;
  fold: number;
  fc: Float64Array;
  fs: Float64Array;
}

/** `BufferGeometry.computeVertexNormals`, the same sums straight on the arrays: the wing does this every frame she flies. */
function normals(g: BufferGeometry): void {
  const index = g.index;
  const na = g.getAttribute('normal') as BufferAttribute | undefined;
  if (!index || !na) return g.computeVertexNormals();
  const I = index.array;
  const P = g.getAttribute('position').array;
  const N = na.array as Float32Array;
  N.fill(0);
  for (let i = 0, il = index.count; i < il; i += 3) {
    const a = I[i] * 3;
    const b = I[i + 1] * 3;
    const c = I[i + 2] * 3;
    const bx = P[b];
    const by = P[b + 1];
    const bz = P[b + 2];
    const cx = P[c] - bx;
    const cy = P[c + 1] - by;
    const cz = P[c + 2] - bz;
    const ax = P[a] - bx;
    const ay = P[a + 1] - by;
    const az = P[a + 2] - bz;
    const x = cy * az - cz * ay;
    const y = cz * ax - cx * az;
    const z = cx * ay - cy * ax;
    N[a] += x;
    N[a + 1] += y;
    N[a + 2] += z;
    N[b] += x;
    N[b + 1] += y;
    N[b + 2] += z;
    N[c] += x;
    N[c + 1] += y;
    N[c + 2] += z;
  }
  for (let i = 0; i < N.length; i += 3) {
    const l = 1 / (Math.sqrt(N[i] * N[i] + N[i + 1] * N[i + 1] + N[i + 2] * N[i + 2]) || 1);
    N[i] *= l;
    N[i + 1] *= l;
    N[i + 2] *= l;
  }
  na.needsUpdate = true;
}

/** What moves the wing, read from the run each frame. */
export interface GliderDrive {
  /** Open (gliding) or folding away. */
  open: boolean;
  /** How far she leans into a turn (±1 an ordinary turn; the brooch's deep one goes to about ±2.2). */
  bank: number;
  steer: number;
  /** 0 … 1 over the game's speed range. */
  speed: number;
  /** Rising (+) or sinking (−), m/s. */
  vy: number;
  /** A gust through the cloth: 1 when it arrives, fading. */
  gust: number;
  /** Track speed (m/s), for the trails left in the air. */
  run: number;
  /** Draw the streaks off the tips. */
  trails: boolean;
}

const SEG = 9;
const RIBBON_L = 0.07;
const TRAIL_N = 30;
const TRAIL_LIFE = 0.42;

const _v = new Vector3();
const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();

/**
 * The Canopy Glide wing (Phase 5 glider round): the authored model (`public/models/glider.glb`, its sail's painted maps
 * in `public/textures/glider/`), or, if that is missing, the old procedural canopy.
 *
 * It springs out of her pack and unfolds over the keel when she glides, and folds back down into it when she lands. In
 * the air the cloth works: every gore billows between its battens, more as she rises and in a gust; the trailing edge
 * flutters, faster with speed; the wing flexes into a bank, its inside trailing edge lifting; the sail clasp turns the
 * tips in. Cords run from the bar to the wing, ribbons stream from the finials, and in a fast or deep turn the tips draw
 * thin streaks of air behind her.
 *
 * Everything here is drawn from numbers the simulation already has; nothing here changes it.
 */
export class Glider {
  readonly root = new Group();
  /** Set by the clasp each frame (0 … 1): the tips turned in. */
  fold = 0;
  /** The flowering branch of a three-leaf relay (Phase 6), stitched along the trailing panels. */
  private branch: Mesh | null = null;
  private branched = false;
  private readonly parts: Part[] = [];
  private readonly old: Mesh | null = null;
  private authored = false;
  private readonly sail: MeshStandardMaterial;
  private readonly uMain = { value: new Color(0x7fd24a) };
  private readonly uTrim = { value: new Color(0xe9ffb0) };
  private readonly main = new Color(0x7fd24a);
  private readonly trim = new Color(0xe9ffb0);
  private readonly fixed: Record<string, MeshStandardMaterial> = {};
  // The deploy spring.
  private k = 0;
  private kv = 0;
  private time = 0;
  private gust = 0;
  private billow = 0;
  private flutter = 0;
  private bank = 0;
  // Cords.
  private readonly cords: Mesh;
  private readonly cordPos: Float32Array;
  // Ribbons (scene space, like the scarf).
  readonly ribbons: Mesh;
  private readonly rib = { x: new Float32Array(SEG * 2), y: new Float32Array(SEG * 2), z: new Float32Array(SEG * 2) };
  private ribLive = false;
  private readonly ribPos: Float32Array;
  private readonly ribCol: Float32Array;
  // Tip streaks (scene space).
  readonly trails: Mesh;
  private readonly tr = { x: new Float32Array(TRAIL_N * 2), y: new Float32Array(TRAIL_N * 2), z: new Float32Array(TRAIL_N * 2), age: new Float32Array(TRAIL_N * 2), i: new Float32Array(TRAIL_N * 2) };
  private trHead = 0;
  private readonly trPos: Float32Array;
  private readonly trCol: Float32Array;

  constructor(fallback: BufferGeometry) {
    this.root.name = 'glider';
    this.root.position.set(0, 1.62, 0.05);
    this.root.visible = false;
    this.sail = this.sailMaterial();
    // The old wing, until (unless) the authored one arrives.
    const old = new Mesh(fallback, this.tinted());
    old.castShadow = true;
    old.name = 'glider (procedural)';
    this.old = old;
    this.addPart(old, null);

    // Four cords, five sides, eight lengths each.
    const cg = new BufferGeometry();
    const CS = 5;
    const CL = 8;
    this.cordPos = new Float32Array(4 * (CL + 1) * CS * 3);
    const cp = new BufferAttribute(this.cordPos, 3);
    cp.setUsage(DynamicDrawUsage);
    cg.setAttribute('position', cp);
    // Normals from the start (computeVertexNormals refills them): a mesh that gains normals later is another shader
    // variant, compiled the first time the wing opens, a 100 ms frame, instead of in the warm-up at boot.
    cg.setAttribute('normal', new BufferAttribute(new Float32Array(this.cordPos.length), 3));
    const ccol = new Float32Array(this.cordPos.length);
    const hemp = new Color(0x8a6f49);
    for (let i = 0; i < ccol.length; i += 3) ccol.set([hemp.r, hemp.g, hemp.b], i);
    cg.setAttribute('color', new BufferAttribute(ccol, 3));
    const ci: number[] = [];
    for (let c = 0; c < 4; c++)
      for (let i = 0; i < CL; i++)
        for (let j = 0; j < CS; j++) {
          const a = (c * (CL + 1) + i) * CS;
          const j2 = (j + 1) % CS;
          ci.push(a + j, a + CS + j, a + j2, a + j2, a + CS + j, a + CS + j2);
        }
    cg.setIndex(ci);
    this.cords = new Mesh(cg, this.fixedMat('GliderCord'));
    this.cords.frustumCulled = false;
    this.cords.visible = false;
    this.cords.name = 'glider cords';
    this.root.add(this.cords);

    // Two ribbons: a strip along each, trim colour, the tail in the main colour.
    const rg = new BufferGeometry();
    this.ribPos = new Float32Array(2 * SEG * 2 * 3);
    const rp = new BufferAttribute(this.ribPos, 3);
    rp.setUsage(DynamicDrawUsage);
    rg.setAttribute('position', rp);
    rg.setAttribute('normal', new BufferAttribute(new Float32Array(this.ribPos.length), 3));
    this.ribCol = new Float32Array(this.ribPos.length);
    rg.setAttribute('color', new BufferAttribute(this.ribCol, 3));
    rg.setAttribute('glow', new BufferAttribute(new Float32Array(2 * SEG * 2), 1));
    const ri: number[] = [];
    for (let r = 0; r < 2; r++)
      for (let i = 0; i < SEG - 1; i++) {
        const a = (r * SEG + i) * 2;
        ri.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    rg.setIndex(ri);
    this.ribbons = new Mesh(rg, Mats.clothDouble);
    this.ribbons.frustumCulled = false;
    this.ribbons.visible = false;
    this.ribbons.castShadow = true;
    this.ribbons.name = 'glider ribbons';

    // Two streaks.
    const tg = new BufferGeometry();
    this.trPos = new Float32Array(2 * TRAIL_N * 2 * 3);
    const tp = new BufferAttribute(this.trPos, 3);
    tp.setUsage(DynamicDrawUsage);
    tg.setAttribute('position', tp);
    this.trCol = new Float32Array(this.trPos.length);
    const tc = new BufferAttribute(this.trCol, 3);
    tc.setUsage(DynamicDrawUsage);
    tg.setAttribute('color', tc);
    const ti: number[] = [];
    for (let r = 0; r < 2; r++)
      for (let i = 0; i < TRAIL_N - 1; i++) {
        const a = (r * TRAIL_N + i) * 2;
        ti.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    tg.setIndex(ti);
    this.trails = new Mesh(tg, patch(new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: false }), { lit: false }));
    this.trails.frustumCulled = false;
    this.trails.visible = false;
    this.trails.renderOrder = 5;
    this.trails.name = 'glider streaks';
    this.tr.age.fill(99);
    this.setStyle(0x7fd24a, 0xe9ffb0);
  }

  get visible(): boolean {
    return this.root.visible;
  }

  /** True once the authored wing is in. */
  get crafted(): boolean {
    return this.authored;
  }

  /** The old wing, held (the authored character's glide clip): its bar goes through both fists. */
  setFallback(geo: BufferGeometry): void {
    if (!this.old || this.authored) return;
    const p = this.parts.find((x) => x.mesh === this.old);
    this.old.geometry.dispose();
    this.old.geometry = geo;
    if (p) this.parts.splice(this.parts.indexOf(p), 1);
    this.root.remove(this.old);
    this.addPart(this.old, null);
  }

  /** Swap the old wing for the authored one. */
  use(asset: GliderAsset): void {
    if (this.old) {
      this.root.remove(this.old);
      this.parts.length = 0;
    }
    const m = this.sail;
    m.map = asset.maps.c;
    m.normalMap = asset.maps.n;
    m.roughnessMap = asset.maps.m;
    m.needsUpdate = true;
    for (const name of ['GliderSail', 'GliderRibs', 'GliderFrame', 'GliderBar'] as GliderPartName[])
      for (const { geo, mat } of asset.parts[name]) {
        const mesh = new Mesh(geo, name === 'GliderSail' ? m : this.fixedMat(mat));
        mesh.castShadow = true;
        mesh.name = `${name}:${mat}`;
        this.addPart(mesh, name);
      }
    this.authored = true;
    this.cords.visible = true;
    const m2 = patchHero(new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, side: DoubleSide, envMapIntensity: 0.8 }), { tag: 'glider-thread' });
    m2.name = 'GliderThread';
    this.fixed.GliderThread = m2;
    this.branch = new Mesh(branchGeometry(), m2);
    this.branch.name = 'flowering branch';
    this.addPart(this.branch, 'GliderRibs');
    this.branch.visible = this.branched;
  }

  /** Hang something on the wing (the clasp's hinges): it banks and folds with the frame. Its own transform is baked in. */
  attach(mesh: Mesh): void {
    mesh.updateMatrix();
    mesh.geometry = mesh.geometry.clone();
    mesh.geometry.applyMatrix4(mesh.matrix);
    mesh.position.set(0, 0, 0);
    mesh.rotation.set(0, 0, 0);
    mesh.scale.set(1, 1, 1);
    this.addPart(mesh, 'GliderFrame');
  }

  /**
   * Where the clasp's hinge sits on this wing, `side` −1 left, 1 right: on the cloth over the fold line, lying with it
   * (the piece is modelled flat, its length along the chord), and how big.
   */
  hinge(side: number): { at: Vector3; turn: Quaternion; size: number } {
    if (!this.authored) return { at: new Vector3(side * HINGE, 0.335 - (HINGE / 2.5) ** 2 * 0.9, -0.16), turn: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -side * 0.45), size: 1.25 };
    const s = (side * HINGE) / HALF;
    const v = 0.3;
    const at = onSail(s, v, new Vector3());
    const span = onSail(s + 0.01, v, new Vector3()).sub(onSail(s - 0.01, v, _a)).normalize();
    const back = onSail(s, v + 0.02, new Vector3()).sub(onSail(s, v - 0.02, _a)).normalize();
    const up = new Vector3().crossVectors(back, span).normalize();
    back.crossVectors(span, up).normalize();
    at.addScaledVector(up, 0.006);
    return { at, turn: new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(span, up, back)), size: 0.95 };
  }

  setStyle(main: number, trim: number): void {
    this.main.set(main);
    this.trim.set(trim);
    this.uMain.value.copy(this.main);
    this.uTrim.value.copy(this.trim);
    if (this.old) (this.old.material as MeshStandardMaterial).color.set(main);
    const c = _v;
    for (let r = 0; r < 2; r++)
      for (let i = 0; i < SEG; i++) {
        const u = i / (SEG - 1);
        const col = u > 0.72 ? this.main : this.trim;
        c.set(col.r, col.g, col.b);
        for (let e = 0; e < 2; e++) {
          const o = ((r * SEG + i) * 2 + e) * 3;
          const k = e ? 0.82 : 1;
          this.ribCol[o] = c.x * k;
          this.ribCol[o + 1] = c.y * k;
          this.ribCol[o + 2] = c.z * k;
        }
      }
    (this.ribbons.geometry.getAttribute('color') as BufferAttribute).needsUpdate = true;
  }

  setBranch(on: boolean): void {
    this.branched = on;
    if (this.branch) this.branch.visible = on;
  }

  /** Fold everything away at once (a new run, the home page). */
  reset(): void {
    this.k = this.kv = this.gust = this.billow = this.flutter = this.bank = 0;
    this.fold = 0;
    this.root.visible = false;
    this.ribbons.visible = false;
    this.ribLive = false;
    this.tr.age.fill(99);
    this.trails.visible = false;
  }

  /** A gust through the cloth (a gate of wind, the take-off). */
  puff(k = 1): void {
    this.gust = Math.max(this.gust, k);
  }

  update(d: GliderDrive, dt: number, camera: Camera | null): void {
    this.time += dt;
    const t = this.time;
    // The deploy: a quick spring that overshoots a little opening (the cloth snaps full), and folds without one.
    const want = d.open ? 1 : 0;
    const om = d.open ? 15 : 13;
    const ze = d.open ? 0.6 : 1;
    const h = Math.min(dt, 1 / 30);
    this.kv += (om * om * (want - this.k) - 2 * ze * om * this.kv) * h;
    this.k += this.kv * h;
    if (!d.open && this.k < 0.015) {
      this.k = 0;
      this.kv = 0;
    }
    const k = this.k;
    const shown = k > 0.02;
    this.root.visible = shown;
    if (!shown) {
      this.cordsShown(false);
      this.ribbons.visible = false;
      this.ribLive = false;
      this.updateTrails(d, dt, camera, false);
      return;
    }
    this.gust = Math.max(0, this.gust - dt * 1.4);
    // How the cloth works: fuller as she rises and in a gust, and right after it snaps open.
    const pop = Math.max(0, this.kv) * 0.006;
    const billowTo = 0.012 + 0.012 * d.speed + 0.012 * clamp(d.vy / 6, 0, 1) + 0.03 * this.gust + pop;
    this.billow += (billowTo - this.billow) * Math.min(1, dt * 8);
    const flutTo = 0.004 + 0.01 * d.speed + 0.016 * this.gust + 0.006 * clamp(Math.abs(d.bank) - 1, 0, 1);
    this.flutter += (flutTo - this.flutter) * Math.min(1, dt * 6);
    this.bank += (d.bank - this.bank) * Math.min(1, dt * 7);

    const q = clamp(1 - k, -0.12, 1);
    const qp = Math.max(0, q);
    const sc = 0.28 + 0.72 * clamp(k, 0, 1.06);
    const unf = q * 1.45;
    const swp = q * 0.75;
    const barA = -q * 1.3;
    const cu = Math.cos(unf);
    const su = Math.sin(unf);
    const cw = Math.cos(swp);
    const sw = Math.sin(swp);
    const cb = Math.cos(barA);
    const sb = Math.sin(barA);
    const omega = 17 + 13 * d.speed;
    const flexA = 0.055 * Math.min(2.3, Math.abs(this.bank));
    const twistA = -0.05 * clamp(this.bank, -2.3, 2.3);
    const fold = this.fold;
    const hingeY = this.authored ? HINGE_Y : OLD_HINGE_Y;
    const keelY = this.authored ? KEEL_Y : 0.32;

    const w1s = Math.sin(omega * t);
    const w1c = Math.cos(omega * t);
    const w2s = Math.sin(1.9 * omega * t);
    const w2c = Math.cos(1.9 * omega * t);
    const billow = this.billow;
    const flutter = this.flutter;
    const authored = this.authored;
    for (const p of this.parts) {
      const { bil, f1, s1, c1, f2, s2, c2, hinge, fc, fs } = p.k;
      if (fold > 0.002 && p.k.fold !== fold) {
        // (The clasp's turn, only when the fold has moved.)
        p.k.fold = fold;
        for (let i = 0; i < hinge.length; i++) {
          const a = -Math.sign(p.rest[i * 3]) * FOLD * fold * hinge[i];
          fc[i] = Math.cos(a);
          fs[i] = Math.sin(a);
        }
      }
      const cloth = p.kind === Kind.Cloth;
      const bar = p.kind === Kind.Bar;
      const smooth = p.smooth;
      const R = p.rest;
      const N = p.nrm0;
      const P = p.pos.array as Float32Array;
      const Nn = p.nrm.array as Float32Array;
      const n = R.length / 3;
      for (let i = 0; i < n; i++) {
        const o = i * 3;
        let x = R[o];
        let y = R[o + 1];
        let z = R[o + 2];
        let nx = N[o];
        let ny = N[o + 1];
        let nz = N[o + 2];
        const s = p.s[i];
        const v = p.v[i];
        if (v < 0) {
          // (The old wing's bar.)
        } else if (!bar) {
          let dy = flexA * s * s + twistA * s * v * v;
          // (sin(ωt + φ) from the sines of each: no call per vertex.)
          if (cloth) dy += billow * bil[i] + flutter * (f1[i] * (w1s * c1[i] + w1c * s1[i]) + f2[i] * (w2s * c2[i] + w2c * s2[i]));
          y += dy;
          // The clasp: the tips turn in under the wing about the hinge line.
          const ax = Math.abs(x);
          if (fold > 0.002 && ax > HINGE - 0.02) {
            const sg = Math.sign(x);
            const c = fc[i];
            const sn = fs[i];
            const dx = x - sg * HINGE;
            const dyy = y - hingeY;
            x = sg * HINGE + dx * c - dyy * sn;
            y = hingeY + dx * sn + dyy * c;
            const tx = nx * c - ny * sn;
            ny = nx * sn + ny * c;
            nx = tx;
          }
          // Unfolding: each wing swings up about the keel and forward from behind her.
          if (q !== 0 && authored) {
            const sg = x < 0 ? -1 : 1;
            const c = cu;
            const sn = -sg * su;
            const yy = y - keelY;
            const x1 = x * c - yy * sn;
            y = keelY + x * sn + yy * c;
            x = x1;
            const tx = nx * c - ny * sn;
            ny = nx * sn + ny * c;
            nx = tx;
            const sn2 = -sg * sw;
            const x2 = x * cw + z * sn2;
            z = -x * sn2 + z * cw;
            x = x2;
            const tx2 = nx * cw + nz * sn2;
            nz = -nx * sn2 + nz * cw;
            nx = tx2;
          }
        } else if (q !== 0 && authored) {
          // The bar swings up and back under the keel.
          const yy = y - SADDLE.y;
          const zz = z - SADDLE.z;
          y = SADDLE.y + yy * cb - zz * sb;
          z = SADDLE.z + yy * sb + zz * cb;
          const ty = ny * cb - nz * sb;
          nz = ny * sb + nz * cb;
          ny = ty;
        }
        const lift = authored ? qp : 0;
        P[o] = x * sc;
        P[o + 1] = y * sc - 0.42 * lift;
        P[o + 2] = z * sc + 0.24 * lift;
        if (!smooth) {
          Nn[o] = nx;
          Nn[o + 1] = ny;
          Nn[o + 2] = nz;
        }
      }
      p.pos.needsUpdate = true;
      if (smooth) normals(p.mesh.geometry);
      else p.nrm.needsUpdate = true;
    }

    // Lean of the whole wing: nose up as she climbs, a breath of sway, a touch of yaw into a turn.
    this.root.rotation.set(0.15 + clamp(d.vy * 0.018, -0.12, 0.16), -d.steer * 0.06, Math.sin(t * 2.6) * 0.04);

    if (this.authored) this.updateCords(k, sc, qp, cu, su, cw, sw, cb, sb, fold, flexA);
    this.root.updateMatrixWorld(true);
    this.updateRibbons(d, dt, k);
    this.updateTrails(d, dt, camera, d.trails && k > 0.92);
  }

  // ---------------------------------------------------------------------------------------------

  /** One point of the frame or the bar, moved as `update` moves the parts (without the cloth's motion). */
  private place(x: number, y: number, z: number, kind: Kind, sc: number, qp: number, cu: number, su: number, cw: number, sw: number, cb: number, sb: number, fold: number, flexA: number, out: Vector3): Vector3 {
    const q = 1 - this.k;
    if (kind !== Kind.Bar) {
      const s = x / HALF;
      y += flexA * s * s;
      const ax = Math.abs(x);
      if (fold > 0.002 && ax > HINGE - 0.02) {
        const sg = Math.sign(x);
        const a = -sg * FOLD * fold * smoothstep(HINGE - 0.02, HINGE + 0.2, ax);
        const dx = x - sg * HINGE;
        const dy = y - HINGE_Y;
        x = sg * HINGE + dx * Math.cos(a) - dy * Math.sin(a);
        y = HINGE_Y + dx * Math.sin(a) + dy * Math.cos(a);
      }
      if (q !== 0) {
        const sg = x < 0 ? -1 : 1;
        const sn = -sg * su;
        const yy = y - KEEL_Y;
        const x1 = x * cu - yy * sn;
        y = KEEL_Y + x * sn + yy * cu;
        x = x1;
        const sn2 = -sg * sw;
        const x2 = x * cw + z * sn2;
        z = -x * sn2 + z * cw;
        x = x2;
      }
    } else if (q !== 0) {
      const yy = y - SADDLE.y;
      const zz = z - SADDLE.z;
      y = SADDLE.y + yy * cb - zz * sb;
      z = SADDLE.z + yy * sb + zz * cb;
    }
    return out.set(x * sc, y * sc - 0.42 * qp, z * sc + 0.24 * qp);
  }

  private cordsShown(on: boolean): void {
    this.cords.visible = on && this.authored;
  }

  private updateCords(k: number, sc: number, qp: number, cu: number, su: number, cw: number, sw: number, cb: number, sb: number, fold: number, flexA: number): void {
    this.cordsShown(true);
    const P = this.cordPos;
    const CS = 5;
    const CL = 8;
    const r = 0.0026 * sc;
    const ends: [number, number, number, Kind][][] = [
      [[-0.43, -0.255, -0.1, Kind.Bar], [-0.65, arch(0.5), -lead(0.5), Kind.Frame]],
      [[0.43, -0.255, -0.1, Kind.Bar], [0.65, arch(0.5), -lead(0.5), Kind.Frame]],
      [[-0.43, -0.255, -0.1, Kind.Bar], [0, 0.29, 0.5, Kind.Frame]],
      [[0.43, -0.255, -0.1, Kind.Bar], [0, 0.29, 0.5, Kind.Frame]],
    ];
    const sag = 0.012 + 0.05 * clamp(1 - k, 0, 1);
    for (let c = 0; c < 4; c++) {
      const [e0, e1] = ends[c];
      this.place(e0[0], e0[1], e0[2], e0[3], sc, qp, cu, su, cw, sw, cb, sb, fold, flexA, _a);
      this.place(e1[0], e1[1], e1[2], e1[3], sc, qp, cu, su, cw, sw, cb, sb, fold, flexA, _b);
      _c.subVectors(_b, _a).normalize();
      // A frame round the cord: any vector across it.
      const ux = Math.abs(_c.y) < 0.9 ? 0 : 1;
      const uy = ux ? 0 : 1;
      let px = uy * _c.z - 0;
      let py = 0 - ux * _c.z;
      let pz = ux * _c.y - uy * _c.x;
      const pl = Math.hypot(px, py, pz) || 1;
      px /= pl;
      py /= pl;
      pz /= pl;
      const qx = _c.y * pz - _c.z * py;
      const qy = _c.z * px - _c.x * pz;
      const qz = _c.x * py - _c.y * px;
      for (let i = 0; i <= CL; i++) {
        const u = i / CL;
        const sy = -sag * 4 * u * (1 - u);
        const cx = _a.x + (_b.x - _a.x) * u;
        const cy = _a.y + (_b.y - _a.y) * u + sy;
        const cz = _a.z + (_b.z - _a.z) * u;
        for (let j = 0; j < CS; j++) {
          const th = (j / CS) * Math.PI * 2;
          const ca = Math.cos(th) * r;
          const sa = Math.sin(th) * r;
          const o = ((c * (CL + 1) + i) * CS + j) * 3;
          P[o] = cx + px * ca + qx * sa;
          P[o + 1] = cy + py * ca + qy * sa;
          P[o + 2] = cz + pz * ca + qz * sa;
        }
      }
    }
    const g = this.cords.geometry;
    (g.getAttribute('position') as BufferAttribute).needsUpdate = true;
    normals(g);
  }

  /** The finial's ring (or the old wing's tip), in scene space. */
  private tip(side: number, out: Vector3): Vector3 {
    if (this.authored) {
      const q = clamp(1 - this.k, -0.12, 1);
      const sc = 0.28 + 0.72 * clamp(this.k, 0, 1.06);
      const unf = q * 1.45;
      const swp = q * 0.75;
      this.place(side * 1.37, 0.05, -0.17, Kind.Frame, sc, Math.max(0, q), Math.cos(unf), Math.sin(unf), Math.cos(swp), Math.sin(swp), 1, 0, this.fold, 0.055 * Math.min(2.3, Math.abs(this.bank)), out);
    } else out.set(side * 1.25 * Math.max(0.3, this.k), 0.1, 0.33);
    return this.root.localToWorld(out);
  }

  private updateRibbons(d: GliderDrive, dt: number, k: number): void {
    const show = this.authored && k > 0.35;
    this.ribbons.visible = show;
    if (!show) {
      this.ribLive = false;
      return;
    }
    const X = this.rib.x;
    const Y = this.rib.y;
    const Z = this.rib.z;
    const h = Math.min(dt, 1 / 30);
    const wind = (1.6 + d.run * 0.32) * h;
    for (let r = 0; r < 2; r++) {
      const side = r ? 1 : -1;
      this.tip(side, _v);
      const b = r * SEG;
      if (!this.ribLive)
        for (let i = 0; i < SEG; i++) {
          X[b + i] = _v.x;
          Y[b + i] = _v.y - i * 0.02;
          Z[b + i] = _v.z + i * RIBBON_L * 0.8;
        }
      X[b] = _v.x;
      Y[b] = _v.y;
      Z[b] = _v.z;
      for (let i = 1; i < SEG; i++) {
        const u = i / SEG;
        Z[b + i] += wind;
        Y[b + i] += (Math.sin(this.time * 10 - i * 0.9 + r) * (0.8 + 1.4 * this.gust) * u - 0.6) * h;
        X[b + i] += Math.sin(this.time * 7.1 - i * 0.7 + r * 2) * (0.45 + 0.8 * this.gust) * u * h + side * 0.12 * h;
        const dx = X[b + i] - X[b + i - 1];
        const dy = Y[b + i] - Y[b + i - 1];
        const dz = Z[b + i] - Z[b + i - 1];
        const len = Math.hypot(dx, dy, dz) || 1;
        const kk = RIBBON_L / len;
        X[b + i] = X[b + i - 1] + dx * kk;
        Y[b + i] = Y[b + i - 1] + dy * kk;
        Z[b + i] = Z[b + i - 1] + dz * kk;
      }
      // The strip: flat across the wind, turning over as it flutters, narrowing to its end.
      for (let i = 0; i < SEG; i++) {
        const u = i / (SEG - 1);
        const tw = Math.sin(this.time * 9 - i * 0.85 + r * 1.3) * (0.6 + 0.6 * u);
        const w = 0.036 * (1 - 0.4 * u);
        const ox = Math.cos(tw) * w;
        const oy = Math.sin(tw) * w;
        const o = (b + i) * 2 * 3;
        this.ribPos[o] = X[b + i] - ox;
        this.ribPos[o + 1] = Y[b + i] - oy;
        this.ribPos[o + 2] = Z[b + i];
        this.ribPos[o + 3] = X[b + i] + ox;
        this.ribPos[o + 4] = Y[b + i] + oy;
        this.ribPos[o + 5] = Z[b + i];
      }
    }
    this.ribLive = true;
    const g = this.ribbons.geometry;
    (g.getAttribute('position') as BufferAttribute).needsUpdate = true;
    normals(g);
  }

  private updateTrails(d: GliderDrive, dt: number, camera: Camera | null, emit: boolean): void {
    const T = this.tr;
    const n = TRAIL_N;
    let live = false;
    // What is already in the air stays where it was left: the world runs back past her.
    for (let i = 0; i < n * 2; i++) {
      T.age[i] += dt;
      T.z[i] += d.run * dt;
      if (T.age[i] < TRAIL_LIFE) live = true;
    }
    if (emit && dt > 0) {
      this.trHead = (this.trHead + 1) % n;
      const deep = smoothstep(0.7, 2, Math.abs(this.bank));
      const strength = clamp(0.18 + 0.35 * d.speed + 0.55 * deep + 0.7 * this.gust, 0, 1.2);
      for (let r = 0; r < 2; r++) {
        this.tip(r ? 1 : -1, _v);
        const j = r * n + this.trHead;
        T.x[j] = _v.x;
        T.y[j] = _v.y;
        T.z[j] = _v.z;
        T.age[j] = 0;
        // The wing on the inside of a deep turn draws the stronger line.
        const inside = (r ? 1 : -1) * this.bank > 0 ? 1.25 : 0.8;
        T.i[j] = strength * inside;
      }
      live = true;
    }
    this.trails.visible = live && camera !== null;
    if (!this.trails.visible || !camera) return;
    const cam = camera.position;
    for (let r = 0; r < 2; r++)
      for (let q = 0; q < n; q++) {
        // Newest first.
        const j = r * n + ((this.trHead - q + n) % n);
        const jp = r * n + ((this.trHead - q - 1 + n) % n);
        const jn = r * n + ((this.trHead - q + 1 + n) % n);
        const a = T.age[j];
        const fade = a < TRAIL_LIFE ? (1 - a / TRAIL_LIFE) ** 1.6 * smoothstep(0, 0.05, a + 0.02) : 0;
        _a.set(T.x[q === n - 1 ? j : jp] - T.x[q === 0 ? j : jn], T.y[q === n - 1 ? j : jp] - T.y[q === 0 ? j : jn], T.z[q === n - 1 ? j : jp] - T.z[q === 0 ? j : jn]);
        _b.set(cam.x - T.x[j], cam.y - T.y[j], cam.z - T.z[j]);
        _c.crossVectors(_a, _b);
        const l = _c.length() || 1;
        // Fine at the tip, spreading and thinning as it is left behind.
        const w = (0.008 + 0.03 * Math.min(1, a / TRAIL_LIFE)) / l;
        const o = (r * n + q) * 2 * 3;
        this.trPos[o] = T.x[j] - _c.x * w;
        this.trPos[o + 1] = T.y[j] - _c.y * w;
        this.trPos[o + 2] = T.z[j] - _c.z * w;
        this.trPos[o + 3] = T.x[j] + _c.x * w;
        this.trPos[o + 4] = T.y[j] + _c.y * w;
        this.trPos[o + 5] = T.z[j] + _c.z * w;
        const b = fade * T.i[j] * 0.32;
        for (let e = 0; e < 2; e++) {
          this.trCol[o + e * 3] = b * 0.9;
          this.trCol[o + e * 3 + 1] = b;
          this.trCol[o + e * 3 + 2] = b * 0.92;
        }
      }
    const g = this.trails.geometry;
    (g.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (g.getAttribute('color') as BufferAttribute).needsUpdate = true;
  }

  private addPart(mesh: Mesh, name: GliderPartName | null): void {
    const g = mesh.geometry;
    const pos = g.getAttribute('position') as BufferAttribute;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const nrm = g.getAttribute('normal') as BufferAttribute;
    pos.setUsage(DynamicDrawUsage);
    nrm.setUsage(DynamicDrawUsage);
    const n = pos.count;
    const s = new Float32Array(n);
    const v = new Float32Array(n);
    const pf = new Float32Array(n);
    const ph = new Float32Array(n);
    const uv = name === 'GliderSail' ? g.getAttribute('uv') : null;
    const kind = name === 'GliderSail' || name === 'GliderRibs' ? Kind.Cloth : name === 'GliderBar' ? Kind.Bar : Kind.Frame;
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      if (name === null) {
        // The old wing: its lines and bar hang below its origin and only unfold; above it is frame.
        s[i] = x / 1.25;
        v[i] = clamp(z / 0.95 + 0.5, 0, 1);
        continue;
      }
      const ss = uv ? uv.getX(i) * 2 - 1 : x / HALF;
      s[i] = ss;
      v[i] = uv ? clamp(uv.getY(i), 0, 1) : clamp((frontY(ss) + z) / spanLen(ss), 0, 1);
      const [pi, f] = panel(ss);
      pf[i] = Math.sin(Math.PI * f);
      ph[i] = pi;
    }
    const part: Part = {
      mesh,
      kind: name === null ? Kind.Frame : kind,
      rest: Float32Array.from(pos.array as Float32Array),
      nrm0: Float32Array.from(nrm.array as Float32Array),
      pos,
      nrm,
      s,
      v,
      pf,
      ph,
      smooth: name === 'GliderSail',
      k: this.shape(n, s, v, pf, ph, pos),
    };
    // The old wing: the bar she holds and its lines (below its origin) keep still; only the cloth flexes and folds.
    if (name === null) for (let i = 0; i < n; i++) if (part.rest[i * 3 + 1] < 0) part.v[i] = -1;
    mesh.frustumCulled = false;
    mesh.receiveShadow = false;
    this.parts.push(part);
    this.root.add(mesh);
  }

  private shape(n: number, s: Float32Array, v: Float32Array, pf: Float32Array, ph: Float32Array, pos: BufferAttribute): Shape {
    const of = (f: (i: number) => number): Float64Array => Float64Array.from({ length: n }, (_, i) => f(i));
    const a1 = (i: number): number => -8.5 * v[i] + 1.7 * ph[i] + 2 * s[i];
    const a2 = (i: number): number => 5 * v[i] + ph[i];
    return {
      bil: of((i) => pf[i] * Math.max(0, Math.sin(Math.PI * v[i])) ** 0.9 * (1 - 0.45 * Math.abs(s[i]))),
      f1: of((i) => smoothstep(0.04, 0.3, Math.abs(s[i])) * v[i] ** 2.2),
      s1: of((i) => Math.sin(a1(i))),
      c1: of((i) => Math.cos(a1(i))),
      f2: of((i) => 0.35 * pf[i] * v[i]),
      s2: of((i) => Math.sin(a2(i))),
      c2: of((i) => Math.cos(a2(i))),
      hinge: of((i) => smoothstep(HINGE - 0.02, HINGE + 0.2, Math.abs(pos.getX(i)))),
      fold: 0,
      fc: new Float64Array(n).fill(1),
      fs: new Float64Array(n),
    };
  }

  /** The sail: its painted maps, the style's two colours mixed in where the owner channel says (as on her cloth). */
  private sailMaterial(): MeshStandardMaterial {
    const m = patchHero(new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, side: DoubleSide, envMapIntensity: 0.8 }), { tag: 'glider-sail' });
    const world = m.onBeforeCompile;
    const uMain = this.uMain;
    const uTrim = this.uTrim;
    m.onBeforeCompile = (shader, renderer) => {
      world.call(m, shader, renderer);
      shader.uniforms.uGlideMain = uMain;
      shader.uniforms.uGlideTrim = uTrim;
      shader.fragmentShader =
        'uniform vec3 uGlideMain;\nuniform vec3 uGlideTrim;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
#if defined( USE_MAP ) && defined( USE_ROUGHNESSMAP )
{
  vec4 owner = texture2D( roughnessMap, vRoughnessMapUv );
  // The weave, as a multiplier round the painted neutral (sRGB 0.82).
  vec3 weave = sampledDiffuseColor.rgb / 0.637;
  diffuseColor.rgb = mix( diffuseColor.rgb, uGlideTrim * weave, smoothstep( 0.2, 0.4, owner.b ) );
  diffuseColor.rgb = mix( diffuseColor.rgb, uGlideMain * weave, smoothstep( 0.65, 0.85, owner.b ) );
  diffuseColor.rgb *= mix( 1.0, owner.r, 0.7 );
}
#endif`,
        );
    };
    m.customProgramCacheKey = () => 'glider-sail';
    m.name = 'glider-sail';
    return m;
  }

  private tinted(): MeshStandardMaterial {
    const base = Mats.clothDouble;
    const m = base.clone();
    m.envMapRotation = base.envMapRotation;
    m.onBeforeCompile = base.onBeforeCompile;
    m.customProgramCacheKey = base.customProgramCacheKey;
    return m;
  }

  /** The frame's finishes: their colour is in the vertices (with the model's occlusion). */
  private fixedMat(name: string): MeshStandardMaterial {
    let m = this.fixed[name];
    if (m) return m;
    const look: Record<string, [number, number, number]> = {
      GliderBamboo: [0.52, 0, 0.9],
      GliderWood: [0.42, 0, 0.9],
      GliderLeather: [0.6, 0, 1],
      GliderBrass: [0.3, 0.85, 1.25],
      GliderGem: [0.16, 0.1, 1.2],
      GliderCord: [0.85, 0, 0.7],
    };
    const [roughness, metalness, env] = look[name] ?? [0.7, 0, 0.8];
    m = patchHero(new MeshStandardMaterial({ vertexColors: true, roughness, metalness, envMapIntensity: env }), { tag: `glider-${name}` });
    m.name = name;
    this.fixed[name] = m;
    return m;
  }

  /** Every material the wing draws with (for warming up shaders). */
  materials(): Material[] {
    return [this.sail, ...Object.values(this.fixed), this.trails.material as Material];
  }
}
