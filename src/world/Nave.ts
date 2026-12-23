import { BufferGeometry, DoubleSide, Matrix4, Mesh, MeshBasicMaterial, type Group, type Material } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SunwaterKit } from '../graphics/SunwaterKit';
import { HOUSE } from './Terrain';
import { PLAN } from './Plan';

/** Drawn only into the sun's depth map. */
const CAST = new MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: DoubleSide });

interface Stand {
  piece: string;
  at: Matrix4;
  d: number;
}

/** One stretch of the gallery: everything in it of one material is one mesh, at each of three levels of detail. */
interface Stretch {
  d0: number;
  d1: number;
  levels: Mesh[][];
  shadow: Mesh | null;
  now: number;
}

/** Bays are 12 m; the first frame stands just inside the gate. */
const BAY = 12;
const FIRST = 487;
/** Where the stretches part (they change detail one by one as she nears them). */
const PARTS = [480, 510.5, 546, 612] as const;
/** The landmark frame: 489 m looks straight into it. */
const FEATURE = 511;
/** Where the roof opens. */
const OPEN = 535;
const NEAR = 24;
const MID = 62;

const turnOver = (g: BufferGeometry): void => {
  const ix = g.index!;
  for (let i = 0; i < ix.count; i += 3) {
    const a = ix.getX(i);
    ix.setX(i, ix.getX(i + 2));
    ix.setX(i + 2, a);
  }
};

/**
 * Phase 7: the long gallery of the Hanging Gardens, 487 to 607 m. It is a plan, not a model: this table says which frame,
 * which side and which plants stand where, and the pieces come from `house7.glb` and `flora7.glb`. Because all of it is
 * still, each stretch is laid together once and then costs one draw for each of its materials.
 */
export class Nave {
  private readonly list: Stand[] = [];
  private readonly parts: Stretch[] = [];

  constructor(
    private readonly root: Group,
    private readonly kit: SunwaterKit,
  ) {}

  /** `x` across from the walk's middle, `y` up, `d` along the route. A negative `sx` is a mirrored copy. */
  private put(piece: string, x: number, y: number, d: number, yaw = 0, s = 1, sx = s, sy = s): void {
    const m = new Matrix4().makeTranslation(HOUSE.x + x, y, HOUSE.z - (d - PLAN.gate)).multiply(new Matrix4().makeRotationY(yaw)).multiply(new Matrix4().makeScale(sx, sy, s));
    this.list.push({ piece, at: m, d });
  }

  /** The gallery's plan. */
  plan(): this {
    const put = this.put.bind(this);
    for (let i = 0; i <= 10; i++) {
      const d = FIRST + i * BAY;
      // One landmark, an enamelled frame every other bay, slim ribs between: rhythm, not a tunnel of hoops.
      // (Past the landmark only one more enamelled frame, half way: the tree beyond must have the middle of the view, and the
      // flower ring hangs clear in front of the dome's own arch.)
      put(d === FEATURE ? 'NaveFeature' : i === 0 || i === 6 ? 'NavePortal' : 'NaveLight', 0, 0, d);
      if (i === 10) break;
      const wheel = d === 583;
      // From the crest of the bank on the roof is a high window: nothing between the frames, so she flies and turns against the sky.
      put(wheel ? 'NaveVaultWheel' : d < OPEN ? 'NaveVault' : 'NaveVaultOpen', 0, 0, d);
      // Right: steps and full planting all the way, but for the bay the wheel stands in. Left: the feeder's ledge, then
      // open floor under the ride, then planting again.
      put(wheel ? 'NaveSideWheel' : 'NaveSide', 0, 0, d);
      put(d < 511 ? 'NaveSideFeed' : d < 571 ? 'NaveSideOpen' : 'NaveSideFeed', 0, 0, d, 0, 1, -1);
    }
    this.plant();
    return this;
  }

  private plant(): void {
    const put = this.put.bind(this);
    const BED = ['Bed_A', 'Bed_B', 'Bed_C'];
    // (A bed is modelled to be seen from its own +x: on the right-hand side it is turned round.)
    for (let i = 0; i < 10; i++) {
      const d = FIRST + i * BAY;
      if (d !== 583) {
        put(BED[i % 3], 7.0, 1.0, d + 3.9, Math.PI, 1);
        if (i % 3 !== 1) put(BED[(i + 1) % 3], 7.0, 1.0, d + 9.1, Math.PI, 1.16);
        // The tier behind: big leaves in twos and threes, never the same rhythm twice, with a gap for the view.
        const tall = i % 3;
        put(tall === 1 ? 'Monstera_Big' : 'Paddle_Tall', 8.5, 1.5, d + 2.6 + tall * 0.7, 2.4 + i, 1.05 + 0.12 * tall);
        if (i % 2 === 0) put(tall === 0 ? 'Monstera_Big' : 'Paddle_Tall', 8.7, 1.5, d + 7.4 + tall, 4.1 + i * 1.7, tall === 2 ? 1.5 : 1.25);
        put('Hibiscus_7', 6.5, 1.32, d + (i % 2 ? 6.3 : 1.55), i * 1.3, 0.95);
        put('Fern_7', 6.5, 1.3, d + (i % 2 ? 1.55 : 6.3), i * 2.1, 0.9);
      }
      else {
        // The wheel's yard: a garden along the top of its wall, more at the wall's foot, creepers between.
        for (let k = 0; k < 4; k++) {
          put(BED[(k + 1) % 3], 21.9, 7.5, d + 0.2 + k * 4.0, Math.PI, 1.05);
          put(k % 2 ? 'Monstera_Big' : 'Paddle_Tall', 22.3, 7.5, d - 1 + k * 4.4, k * 1.9, 1.25);
          put('Climber', 20.15, 7.2 - (k % 2) * 0.6, d - 0.6 + k * 4.3, -Math.PI / 2, 1.3);
        }
        for (const [x, dz, h] of [[19.4, 0.4, 1.3], [19.5, 11.4, 1.2]] as const) {
          put('Planter7', x, 0, d + dz);
          put('Paddle_Tall', x, 1.05, d + dz, dz, h);
        }
      }
      // Left.
      if (d < 511 || d >= 571) {
        put(BED[(i + 2) % 3], -8.7, 1.0, d + 5.1, 0, 1.05);
        put(BED[i % 3], -8.7, 1.0, d + 9.8, 0, 0.9);
        put('Paddle_Tall', -9.0, 0.95, d + 3.4, i * 2.2 + 0.7, 1.15);
        put('Monstera_Big', -9.1, 0.95, d + 8.4, i * 1.9 + 2, 1.0);
        put('Hibiscus_7', -8.1, 1.32, d + 2.6, i + 0.4, 1);
        put('Fern_7', -8.1, 1.3, d + 7.6, i * 1.4, 1);
        put('Fern_7', -8.7, 0.98, d + 1.45, i * 0.9, 0.9);
      } else {
        // (Kept small and against the glass: the ride's bank passes close in front of them.)
        put(BED[i % 3], -11.25, 0.66, d + 2.4, 0, 0.5);
        put(BED[(i + 1) % 3], -11.25, 0.66, d + 9.4, 0, 0.55);
        for (let k = 0; k < 6; k++) put(k % 3 === 1 ? 'Hibiscus_7' : 'Fern_7', -11.2, 0.72, d + 1 + k * 2, k * 1.7 + i, k % 3 === 1 ? 0.5 : 0.62);
      }
    }
    // Between the hall's last frame and the dome, outside the glass: planted ground, not a strip of lawn.
    for (const s of [-1, 1])
      for (let k = 0; k < 6; k++) {
        const x = s * (14.2 + (k % 3) * 3.4);
        const d = 602.6 + Math.floor(k / 3) * 5.2 - (k % 3) * 0.7;
        put(BED[k % 3], x, 0.1, d, s > 0 ? Math.PI : 0, 1.7);
        put(k % 2 ? 'Paddle_Tall' : 'Monstera_Big', x + s * 1.6, 0, d + 1.4, k * 1.3 + s, 1.5);
      }
    // Close by the water on the left, and leaning in from the right: the leaves and flowers the first look goes past.
    for (const [x, d, h] of [[-6.4, 494.6, 1.5], [-6.4, 507.2, 1.4], [-7.2, 574.5, 1.4]] as const) {
      put('Planter7', x, 0, d);
      put('Hibiscus_7', x, 1.12, d, d, h);
    }
    put('Monstera_Big', 7.2, 1.0, 493.6, 4.2, 1.35);
    put('Hibiscus_7', 6.55, 1.32, 495.2, 1.1, 1.35);
    put('Monstera_Big', -7.6, 0.9, 497.6, 1.2, 1.2);
    // Climbers on some of the piers only.
    for (const [x, d, y, s] of [[-10.75, 499, 1.42, 1.1], [10.75, 523, 1.42, 1.15], [7.95, 511, 1.42, 0.85], [-10.75, 535, 1.42, 1.1], [10.75, 547, 1.42, 1.2], [-10.75, 571, 1.42, 1.15], [10.75, 607, 1.42, 1.1]] as const) put('Climber', x, y, d, d, s);

    // Hanging gardens. High on the left and close, smaller on the right and farther: then nothing for a while.
    const hang = (b: 'A' | 'B', x: number, y: number, d: number, s: number, to: number): void => {
      put(`Basket_${b}`, x, y, d, d * 0.7, s);
      const top = y + (b === 'A' ? 8.9 : 9.4) * s;
      if (to > top) put('HangRod', x, top - 0.05, d, 0, 1, 1, to - top);
    };
    hang('A', -4.5, 7.5, 501.5, 1.12, 19.0);
    hang('B', 5.0, 8.1, 517.5, 1.2, 19.0);
    hang('A', 5.6, 9.2, 547, 1.05, 18.0);
    hang('B', -9.6, 11.6, 562, 1.1, 18.0);
    hang('B', 6.3, 9.0, 571, 1.0, 18.0);
    const vine = (v: 'A' | 'B', x: number, y: number, d: number, s = 1.2): void => put(`Vine_${v}`, x, y, d, d * 1.3 + x, s);
    // Vines off the frames' haunches, long and short, thick where an arch meets its pier.
    for (const [x, y, d, s] of [[-6.6, 9.1, 510.6, 1.0], [-5.5, 10.1, 510.7, 0.8], [6.9, 8.7, 511.3, 1.1], [-8.9, 13.8, 499, 1.5], [9.3, 13.0, 499, 1.6], [-9.4, 12.9, 523, 1.5], [9.0, 13.7, 523, 1.3], [-7.4, 16.0, 535, 1.6], [9.5, 12.6, 535, 1.5], [8.4, 14.6, 547, 1.4], [-9.3, 13.0, 547, 1.6], [-8.6, 14.2, 559, 1.4], [9.4, 12.9, 571, 1.6], [-9.0, 13.6, 583, 1.5], [9.0, 13.6, 595, 1.4], [-9.4, 12.8, 607, 1.5]] as const) vine(Math.round(d + x) % 2 ? 'A' : 'B', x, y, d, s);
    // Cloth: three, all slender, at different heights.
    put('Banner7', -4.4, 12.2, 526, 0.18, 0.95);
    put('Banner7', 7.6, 11.4, 503, -0.25, 0.9);
    // (None hangs over the bank: her camera rides through there at five metres.)
    put('Banner7', 9.4, 11.8, 537, 0.15, 1.1);
    put('Banner7', 8.2, 10.4, 565, -0.15, 1.1);
  }

  /** Joined a material at a time: all of it at once is a tenth of a second. */
  *build(): Generator<void> {
    for (let k = 0; k < PARTS.length - 1; k++) {
      const here = this.list.filter((s) => s.d >= PARTS[k] && s.d < PARTS[k + 1]);
      const levels: Mesh[][] = [];
      for (let lv = 0; lv < 3; lv++) {
        const by = new Map<Material, BufferGeometry[]>();
        for (const s of here) {
          const { lod } = this.kit.levels(s.piece);
          const node = lod[Math.min(lv, lod.length - 1)];
          for (const part of node?.parts ?? []) {
            const g = part.geo.clone().applyMatrix4(s.at);
            if (s.at.determinant() < 0) turnOver(g);
            let l = by.get(part.mat);
            if (!l) by.set(part.mat, (l = []));
            l.push(g);
          }
          yield;
        }
        const row: Mesh[] = [];
        for (const [mat, l] of by) {
          const g = mergeGeometries(l);
          if (!g) continue;
          const m = new Mesh(g, mat);
          m.matrixAutoUpdate = false;
          m.receiveShadow = true;
          m.visible = false;
          m.name = `nave${k}:${lv}:${mat.name || 'part'}`;
          if (mat.transparent) {
            m.renderOrder = 4;
            m.receiveShadow = false;
          }
          this.root.add(m);
          row.push(m);
          yield;
        }
        levels.push(row);
      }
      const casts: BufferGeometry[] = [];
      for (const s of here) {
        const node = this.kit.has(`${s.piece}_SHADOW`) ? this.kit.get(`${s.piece}_SHADOW`) : /Basket|Monstera|Paddle|Bed_|Vine|Banner/.test(s.piece) ? this.kit.levels(s.piece).lod[2] : null;
        for (const part of node?.parts ?? []) {
          const b = new BufferGeometry();
          b.setAttribute('position', part.geo.getAttribute('position').clone());
          b.setIndex(part.geo.index!.clone());
          casts.push(b.applyMatrix4(s.at));
        }
        yield;
      }
      const sg = casts.length ? mergeGeometries(casts) : null;
      let shadow: Mesh | null = null;
      if (sg) {
        shadow = new Mesh(sg, CAST);
        shadow.castShadow = true;
        shadow.matrixAutoUpdate = false;
        shadow.visible = false;
        shadow.name = `nave${k}:cast`;
        this.root.add(shadow);
      }
      this.parts.push({ d0: PARTS[k], d1: PARTS[k + 1], levels, shadow, now: -2 });
      yield;
    }
  }

  /** For a runner at track distance `D`: how much of each stretch to draw. */
  update(D: number, from: number): void {
    for (const p of this.parts) {
      const ahead = p.d0 - D;
      const lv = D < from || D > p.d1 + 14 ? -1 : ahead < NEAR ? 0 : ahead < MID ? 1 : 2;
      if (lv !== p.now) {
        if (p.now >= 0) for (const m of p.levels[p.now]) m.visible = false;
        if (lv >= 0) for (const m of p.levels[lv]) m.visible = true;
        p.now = lv;
      }
      if (p.shadow) p.shadow.visible = lv >= 0 && ahead < 60;
    }
  }
}
