import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  type Material,
  type Scene,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyCurvedWorld } from '../render/CurvedWorld';
import { characterMaterial, glowMaterial } from '../render/Materials';

/** Vibrant, high-contrast against the violet dusk: hot orange hoodie, teal cap, white kicks. */
export const RigColors = {
  skin: 0xb5764f,
  hoodie: 0xff5a2e,
  hoodieDark: 0xd9431f,
  trim: 0x19c3b1,
  pants: 0x2b2f6e,
  cap: 0x19c3b1,
  capBrim: 0x10827a,
  phones: 0xff3fa4,
  phonesBand: 0x26243a,
  glove: 0x26243a,
  shoeUpper: 0xe9e7f4,
  shoeAccent: 0xff3fa4,
  sole: 0x19c3b1,
  sock: 0xf0eef8,
  pack: 0x34386a,
  glowCyan: 0x3ff7ff,
  scarfA: 0xff3fa4,
  scarfB: 0xffb347,
};

function mesh(geo: BufferGeometry, mat: Material, x = 0, y = 0, z = 0): Mesh {
  const m = new Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.frustumCulled = false;
  return m;
}

/**
 * Bake every direct Mesh child of a joint into one mesh per material (transforms baked into
 * geometry). Joints stay separate so animation is unchanged; draw calls drop ~2×.
 */
function mergeStaticChildren(group: Group): void {
  const byMat = new Map<Material, BufferGeometry[]>();
  const meshes = group.children.filter((c): c is Mesh => (c as Mesh).isMesh);
  for (const m of meshes) {
    m.updateMatrix();
    let g = m.geometry.clone();
    if (g.index) g = g.toNonIndexed();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    g.applyMatrix4(m.matrix);
    const mat = m.material as Material;
    let list = byMat.get(mat);
    if (!list) byMat.set(mat, (list = []));
    list.push(g);
    group.remove(m);
  }
  for (const [mat, list] of byMat) {
    const merged = mergeGeometries(list, false);
    if (!merged) continue;
    group.add(mesh(merged, mat));
  }
}

const rbox = (w: number, h: number, d: number, r: number): RoundedBoxGeometry => new RoundedBoxGeometry(w, h, d, 3, r);

/** Tapered hoodie torso: lathe profile (radius by height), squashed front-to-back. */
function torsoGeometry(): BufferGeometry {
  const pts = [
    new Vector2(0.0, -0.02),
    new Vector2(0.17, 0.0),
    new Vector2(0.2, 0.08),
    new Vector2(0.235, 0.26),
    new Vector2(0.255, 0.4),
    new Vector2(0.245, 0.48),
    new Vector2(0.19, 0.55),
    new Vector2(0.09, 0.59),
    new Vector2(0.0, 0.6),
  ];
  const g = new LatheGeometry(pts, 18);
  g.scale(1, 1, 0.68);
  return g;
}

/**
 * Chunky stylised runner (procedural fallback until a GLB is dropped in):
 * rounded head with a backwards cap and headphones, tapered hoodie with hood, capsule limbs,
 * oversized sneakers with glowing heels, a tech backpack and a flowing neon scarf.
 * Every joint is a Group pivot so the animator only writes rotations.
 */
export class RunnerRig {
  readonly root = new Group();
  /** Holds every procedural part (hidden when a GLB runner is in use). */
  readonly body = new Group();
  /** Roll / flip pivot at ball-centre height. */
  readonly spin = new Group();
  readonly pelvis = new Group();
  readonly torso = new Group();
  readonly head = new Group();
  readonly lShoulder = new Group();
  readonly rShoulder = new Group();
  readonly lElbow = new Group();
  readonly rElbow = new Group();
  readonly lHip = new Group();
  readonly rHip = new Group();
  readonly lKnee = new Group();
  readonly rKnee = new Group();
  readonly scarfAnchor = new Group();
  readonly scarf: Scarf;
  readonly shadow: Mesh;

  static readonly SPIN_PIVOT = 0.5;
  static readonly PELVIS_Y = 0.98;

  constructor(scene: Scene) {
    const C = RigColors;
    const skin = characterMaterial(C.skin, { roughness: 0.6 });
    const hoodie = characterMaterial(C.hoodie, { roughness: 0.7 });
    const hoodieDark = characterMaterial(C.hoodieDark, { roughness: 0.75 });
    const trim = characterMaterial(C.trim, { roughness: 0.5 });
    const pants = characterMaterial(C.pants, { roughness: 0.75 });
    const cap = characterMaterial(C.cap, { roughness: 0.5 });
    const capBrim = characterMaterial(C.capBrim, { roughness: 0.5 });
    const phones = characterMaterial(C.phones, { roughness: 0.3, metalness: 0.2 });
    const band = characterMaterial(C.phonesBand, { roughness: 0.4, metalness: 0.4 });
    const glove = characterMaterial(C.glove, { roughness: 0.6 });
    const shoe = characterMaterial(C.shoeUpper, { roughness: 0.45 });
    const shoeAccent = characterMaterial(C.shoeAccent, { roughness: 0.4 });
    const sole = characterMaterial(C.sole, { roughness: 0.6 });
    const sock = characterMaterial(C.sock, { roughness: 0.8 });
    const pack = characterMaterial(C.pack, { roughness: 0.45, metalness: 0.3 });
    const glow = glowMaterial(C.glowCyan, 3);
    const visor = glowMaterial(C.glowCyan, 2.2);

    this.root.add(this.body);
    this.body.add(this.spin);
    this.spin.position.y = RunnerRig.SPIN_PIVOT;
    this.spin.add(this.pelvis);
    this.pelvis.position.y = RunnerRig.PELVIS_Y - RunnerRig.SPIN_PIVOT;

    // Pelvis + belt
    this.pelvis.add(mesh(rbox(0.38, 0.22, 0.26, 0.09), pants));
    this.pelvis.add(mesh(rbox(0.4, 0.055, 0.28, 0.025), trim, 0, 0.09, 0));

    // Torso (pivot at lower spine)
    this.pelvis.add(this.torso);
    this.torso.position.y = 0.06;
    this.torso.add(mesh(torsoGeometry(), hoodie));
    const hood = mesh(new SphereGeometry(1, 16, 10), hoodieDark, 0, 0.52, 0.11);
    hood.scale.set(0.19, 0.11, 0.12);
    this.torso.add(hood);
    this.torso.add(mesh(rbox(0.3, 0.13, 0.06, 0.03), hoodieDark, 0, 0.13, -0.155)); // kangaroo pocket
    this.torso.add(mesh(rbox(0.42, 0.05, 0.34, 0.02), trim, 0, 0.02, 0)); // hem band
    // Tech backpack (faces the camera): body, glow strips, straps
    this.torso.add(mesh(rbox(0.34, 0.4, 0.17, 0.07), pack, 0, 0.3, 0.2));
    this.torso.add(mesh(rbox(0.045, 0.28, 0.03, 0.015), glow, -0.085, 0.3, 0.29));
    this.torso.add(mesh(rbox(0.045, 0.28, 0.03, 0.015), glow, 0.085, 0.3, 0.29));
    this.torso.add(mesh(new TorusGeometry(0.06, 0.016, 6, 16), glow, 0, 0.42, 0.29));
    for (const sx of [-0.13, 0.13]) this.torso.add(mesh(rbox(0.05, 0.4, 0.04, 0.015), band, sx, 0.33, -0.165));

    // Head: neck, rounded head, backwards cap, headphones, visor
    this.torso.add(this.head);
    this.head.position.y = 0.56;
    this.head.add(mesh(new CylinderGeometry(0.07, 0.08, 0.1, 10), skin, 0, 0.03, 0));
    this.head.add(mesh(new SphereGeometry(0.2, 20, 14), skin, 0, 0.2, 0));
    const dome = mesh(new SphereGeometry(0.212, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), cap, 0, 0.23, 0);
    this.head.add(dome);
    const brim = mesh(new CylinderGeometry(0.17, 0.17, 0.028, 20), capBrim, 0, 0.24, 0.2);
    brim.scale.set(1, 1, 0.75);
    brim.rotation.x = -0.18;
    this.head.add(brim);
    this.head.add(mesh(new CylinderGeometry(0.035, 0.035, 0.02, 10), capBrim, 0, 0.44, 0)); // cap button
    const bandM = mesh(new TorusGeometry(0.222, 0.022, 8, 24, Math.PI), band, 0, 0.21, -0.01);
    this.head.add(bandM);
    for (const sx of [-1, 1]) {
      const cup = mesh(new CylinderGeometry(0.085, 0.085, 0.075, 16), phones, sx * 0.215, 0.19, 0);
      cup.rotation.z = Math.PI / 2;
      this.head.add(cup);
      const ring = mesh(new TorusGeometry(0.06, 0.012, 6, 16), glow, sx * 0.255, 0.19, 0);
      ring.rotation.y = Math.PI / 2;
      this.head.add(ring);
    }
    const vis = mesh(new TorusGeometry(0.2, 0.03, 6, 20, Math.PI * 0.7), visor, 0, 0.22, 0);
    vis.rotation.set(Math.PI / 2, 0, Math.PI * 1.15);
    this.head.add(vis);
    this.head.add(this.scarfAnchor);
    this.scarfAnchor.position.set(0, -0.02, 0.12);

    // Arms: capsule sleeves, cuffs, gloves
    const upper = new CapsuleGeometry(0.078, 0.17, 4, 12);
    const fore = new CapsuleGeometry(0.068, 0.15, 4, 12);
    const hand = new SphereGeometry(0.078, 14, 10);
    const cuff = new CylinderGeometry(0.075, 0.075, 0.06, 12);
    for (const [sh, el, sx] of [
      [this.lShoulder, this.lElbow, -1],
      [this.rShoulder, this.rElbow, 1],
    ] as const) {
      this.torso.add(sh);
      sh.position.set(sx * 0.27, 0.47, 0);
      sh.add(mesh(new SphereGeometry(0.1, 14, 10), hoodie)); // shoulder ball
      sh.add(mesh(upper, hoodie, 0, -0.15, 0));
      sh.add(el);
      el.position.y = -0.3;
      el.add(mesh(fore, hoodie, 0, -0.12, 0));
      el.add(mesh(cuff, trim, 0, -0.23, 0));
      el.add(mesh(hand, glove, 0, -0.3, 0));
    }

    // Legs: capsule thighs/shins, socks, oversized sneakers with glowing heels
    const thigh = new CapsuleGeometry(0.1, 0.25, 4, 12);
    const shin = new CapsuleGeometry(0.082, 0.25, 4, 12);
    const sockG = new CylinderGeometry(0.075, 0.08, 0.08, 12);
    const upperShoe = rbox(0.21, 0.15, 0.37, 0.07);
    const soleG = rbox(0.23, 0.07, 0.41, 0.03);
    const toe = rbox(0.2, 0.08, 0.1, 0.04);
    const heel = rbox(0.17, 0.035, 0.04, 0.015);
    const heelCap = rbox(0.215, 0.13, 0.12, 0.05);
    const glowSoft = glowMaterial(C.glowCyan, 1.8);
    const lace = rbox(0.11, 0.03, 0.16, 0.012);
    for (const [hip, knee, sx] of [
      [this.lHip, this.lKnee, -1],
      [this.rHip, this.rKnee, 1],
    ] as const) {
      this.pelvis.add(hip);
      hip.position.set(sx * 0.11, -0.05, 0);
      hip.add(mesh(thigh, pants, 0, -0.22, 0));
      hip.add(knee);
      knee.position.y = -0.44;
      knee.add(mesh(shin, pants, 0, -0.2, 0));
      knee.add(mesh(sockG, sock, 0, -0.35, 0));
      knee.add(mesh(upperShoe, shoe, 0, -0.41, -0.06));
      knee.add(mesh(soleG, sole, 0, -0.465, -0.065));
      knee.add(mesh(toe, shoeAccent, 0, -0.43, -0.215));
      knee.add(mesh(lace, shoeAccent, 0, -0.34, -0.09));
      knee.add(mesh(heelCap, shoeAccent, 0, -0.405, 0.1));
      knee.add(mesh(heel, glowSoft, 0, -0.44, 0.155));
    }

    for (const g of [this.pelvis, this.torso, this.head, this.lShoulder, this.rShoulder, this.lElbow, this.rElbow, this.lHip, this.rHip, this.lKnee, this.rKnee]) {
      mergeStaticChildren(g);
    }
    scene.add(this.root);
    this.scarf = new Scarf(scene);
    this.shadow = makeBlobShadow();
    scene.add(this.shadow);
  }
}

/** Grounded contact shadow — radial-gradient canvas texture, scales/fades with jump height. */
function makeBlobShadow(): Mesh {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, 'rgba(30,10,50,0.85)');
  grad.addColorStop(0.5, 'rgba(30,10,50,0.5)');
  grad.addColorStop(1, 'rgba(30,10,50,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new CanvasTexture(c);
  const m = new Mesh(
    new CircleGeometry(0.62, 24),
    applyCurvedWorld(new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, toneMapped: false })),
  );
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 5;
  m.frustumCulled = false;
  return m;
}

const N = 18;
const SEG = 0.1;

/**
 * Neon scarf: a verlet rope in world space rendered as a tapered, double-sided ribbon.
 * Relative airflow (the run speed) streams it back and up; flutter is procedural.
 */
export class Scarf {
  private readonly pts: Vector3[] = [];
  private readonly prev: Vector3[] = [];
  private readonly geo: BufferGeometry;
  private readonly pos: Float32Array;
  private t = 0;
  readonly mesh: Mesh;

  constructor(scene: Scene) {
    for (let i = 0; i < N; i++) {
      this.pts.push(new Vector3(0, 1.5, i * SEG));
      this.prev.push(new Vector3(0, 1.5, i * SEG));
    }
    this.geo = new BufferGeometry();
    this.pos = new Float32Array(N * 2 * 3);
    const posAttr = new BufferAttribute(this.pos, 3);
    posAttr.setUsage(DynamicDrawUsage);
    this.geo.setAttribute('position', posAttr);
    const col = new Float32Array(N * 2 * 3);
    const a = new Color(RigColors.scarfA).multiplyScalar(1.25);
    const b = new Color(RigColors.scarfB).multiplyScalar(1.1);
    const c = new Color();
    for (let i = 0; i < N; i++) {
      c.copy(a).lerp(b, i / (N - 1));
      for (let k = 0; k < 2; k++) col.set([c.r, c.g, c.b], (i * 2 + k) * 3);
    }
    this.geo.setAttribute('color', new BufferAttribute(col, 3));
    const idx: number[] = [];
    for (let i = 0; i < N - 1; i++) {
      const v = i * 2;
      idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
    this.geo.setIndex(idx);
    this.mesh = new Mesh(this.geo, applyCurvedWorld(new MeshBasicMaterial({ vertexColors: true, side: DoubleSide })));
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    scene.add(this.mesh);
  }

  setVisible(v: boolean): void {
    this.mesh.visible = v;
  }

  reset(anchor: Vector3): void {
    for (let i = 0; i < N; i++) {
      this.pts[i].set(anchor.x, anchor.y + i * 0.02, anchor.z + i * SEG);
      this.prev[i].copy(this.pts[i]);
    }
  }

  update(dt: number, anchor: Vector3, airSpeed: number, vy: number): void {
    if (dt <= 0) return;
    this.t += dt;
    const h = Math.min(dt, 1 / 30);
    const wind = 8 + airSpeed * 2.2;
    const lift = 1 + airSpeed * 0.25;
    const p = this.pts;
    const q = this.prev;
    p[0].copy(anchor);
    q[0].copy(anchor);
    for (let i = 1; i < N; i++) {
      const u = i / (N - 1);
      const vx = (p[i].x - q[i].x) * 0.9;
      const vyy = (p[i].y - q[i].y) * 0.9;
      const vz = (p[i].z - q[i].z) * 0.9;
      q[i].copy(p[i]);
      const flutter = Math.sin(this.t * 15 - i * 0.85) * (0.5 + airSpeed * 0.1) * u;
      p[i].x += vx + flutter * h * h * 16;
      p[i].y += vyy + (-6 + lift - vy * 0.6 + Math.cos(this.t * 11 - i * 0.7) * 7 * u) * h * h;
      p[i].z += vz + wind * h * h;
    }
    for (let it = 0; it < 2; it++) {
      for (let i = 1; i < N; i++) {
        const a = p[i - 1];
        const b = p[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-5;
        const k = SEG / len;
        b.set(a.x + dx * k, a.y + dy * k, a.z + dz * k);
      }
    }
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      const w = 0.09 * (1 - u * 0.6);
      const tw = Math.sin(this.t * 8 - i * 0.55) * 0.7 * u;
      const ox = Math.cos(tw) * w;
      const oy = Math.sin(tw) * w;
      const o = i * 6;
      this.pos[o] = p[i].x - ox;
      this.pos[o + 1] = p[i].y - oy;
      this.pos[o + 2] = p[i].z;
      this.pos[o + 3] = p[i].x + ox;
      this.pos[o + 4] = p[i].y + oy;
      this.pos[o + 5] = p[i].z;
    }
    (this.geo.attributes.position as BufferAttribute).needsUpdate = true;
  }
}
