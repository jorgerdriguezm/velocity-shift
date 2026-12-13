import { BoxGeometry, ConeGeometry, CylinderGeometry, IcosahedronGeometry, SphereGeometry, TorusGeometry, Vector3, type BufferGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { tube } from '../art/Kit';
import { Geo } from '../render/Geo';

/** The island's colour grammar (sRGB). Stone & iron = safe to run on; coral = bounce / boost; gold = collect; violet & obsidian = lethal. */
export const C = {
  lime: 0xf3e2ba,
  limeMid: 0xd6bf90,
  limeDark: 0xa48c68,
  moss: 0x86c452,
  mossDark: 0x4f9a44,
  iron: 0x55777a,
  ironDark: 0x34494f,
  rust: 0xb0663c,
  brass: 0xd8a23e,
  gold: 0xffc533,
  goldPale: 0xffe9a0,
  coral: 0xff6a5c,
  magenta: 0xff4fa3,
  cream: 0xfff2da,
  violet: 0x7a33c0,
  violetDark: 0x40206a,
  obsidian: 0x1d1430,
  pine: 0x3dbd78,
  pineDark: 0x1f8a66,
  trunk: 0x8c5b3a,
  rock: 0x86958c,
  rockDark: 0x5e6d6c,
} as const;

export const Ob = {
  /** Low ruin block — jump it. */
  Hurdle: 0,
  /** Thorned archway — roll under it. */
  Arch: 1,
  /** Bramble wall — change lane. */
  Bramble: 2,
  /** Cracked ancient barrier — dash or slam through it. */
  Cracked: 3,
  /** Hovering brass drone — roll under, or slice it with a dash. */
  Drone: 4,
  /** Stone roller coming up the lane — jump it. */
  Roller: 5,
  /** Poison mist pool — jump or glide over. */
  Pool: 6,
  /** Bounce-Mushroom. */
  Mushroom: 7,
  /** Boost ring: speed, lift and a fresh glider. */
  Ring: 8,
} as const;
export type ObKind = (typeof Ob)[keyof typeof Ob];
export const OB_COUNT = 9;
export const OB_NAMES = ['hurdle', 'arch', 'bramble', 'cracked', 'drone', 'roller', 'pool', 'mushroom', 'ring'] as const;

/**
 * Collision boxes per kind, local to the obstacle's origin (centre of its footprint, at its base):
 * [cx, cy, cz, hx, hy, hz] each. An obstacle's world box is its pooled (x, y, d) plus these numbers —
 * the same (x, y, d) its instance matrix is written from — and the meshes below are modelled to
 * fill exactly these extents, so what you see is what you hit.
 */
export const OB_BOXES: readonly (readonly number[])[][] = [
  [[0, 0.425, 0, 0.85, 0.425, 0.45]],
  [
    [0, 1.75, 0, 1.0, 0.45, 0.4],
    [-0.93, 0.65, 0, 0.07, 0.65, 0.4],
    [0.93, 0.65, 0, 0.07, 0.65, 0.4],
  ],
  [[0, 1.25, 0, 0.9, 1.25, 0.6]],
  [[0, 1.2, 0, 0.9, 1.2, 0.3]],
  [[0, 1.6, 0, 0.5, 0.4, 0.5]],
  [[0, 0.62, 0, 0.9, 0.62, 0.62]],
  [[0, 0.09, 0, 0.85, 0.09, 1.6]],
  [[0, 0.45, 0, 0.7, 0.45, 0.7]],
  [[0, 0, 0, 0.95, 0.95, 0.13]],
];

/** Kinds that end the run on a square hit (the rest are helpers). */
export const OB_SOLID: readonly boolean[] = [true, true, true, true, true, true, true, false, false];
/** Kinds a dash / slam breaks. */
export const OB_BREAKS: readonly boolean[] = [false, false, false, true, true, false, false, false, false];

export function buildObstacleGeometry(kind: ObKind): BufferGeometry {
  const g = new Geo();
  switch (kind) {
    case Ob.Hurdle: {
      // A fallen lintel, chamfered and weathered, wound with a thorn vine: stone = the part you
      // clear, the dark vine and its violet thorns along the top = the part that kills.
      g.add(new RoundedBoxGeometry(1.7, 0.7, 0.9, 2, 0.07), C.limeDark, { at: [0, 0.35, 0], top: C.lime });
      g.add(new BoxGeometry(1.72, 0.06, 0.92), C.limeMid, { at: [0, 0.5, 0] });
      thornVine(g, 0.72, 0.85, 0.34, 0);
      break;
    }
    case Ob.Arch: {
      // Two weathered posts and a heavy lintel; the thorn vine hangs in a band beneath it.
      for (const x of [-0.93, 0.93]) {
        g.add(new RoundedBoxGeometry(0.16, 1.3, 0.8, 1, 0.04), C.limeDark, { at: [x, 0.65, 0], top: C.limeMid });
        g.add(new BoxGeometry(0.2, 0.08, 0.84), C.limeMid, { at: [x, 1.27, 0] });
      }
      g.add(new RoundedBoxGeometry(2.0, 0.66, 0.8, 2, 0.06), C.limeMid, { at: [0, 1.87, 0], top: C.lime });
      g.add(new BoxGeometry(0.34, 0.72, 0.84), C.lime, { at: [0, 1.88, 0] });
      g.add(new BoxGeometry(2.04, 0.07, 0.84), C.limeDark, { at: [0, 1.55, 0] });
      thornVine(g, 1.41, 0.93, 0.36, 1);
      break;
    }
    case Ob.Bramble: {
      g.add(new BoxGeometry(1.5, 0.3, 1.0), C.obsidian, { at: [0, 0.15, 0] });
      g.add(new IcosahedronGeometry(1, 1), C.violetDark, { at: [0, 1.22, 0], scale: [0.72, 1.02, 0.44], top: C.violet, jitter: 0.045 });
      // Spikes reach exactly to the faces of the collision box.
      const spike = (x: number, y: number, z: number, rx: number, rz: number, len: number): void => {
        g.add(new ConeGeometry(0.11, len, 5), C.obsidian, { at: [x, y, z], rot: [rx, 0, rz], top: C.violet });
      };
      spike(0, 2.25, 0, 0, 0, 0.5);
      spike(-0.3, 2.1, 0.1, 0, 0.35, 0.5);
      spike(0.32, 2.05, -0.1, 0, -0.4, 0.5);
      for (const y of [0.7, 1.3, 1.85]) {
        spike(-0.72, y, 0, 0, Math.PI / 2, 0.36);
        spike(0.72, y, 0, 0, -Math.PI / 2, 0.36);
        spike(y * 0.2 - 0.25, y, 0.46, Math.PI / 2, 0, 0.28);
        spike(0.25 - y * 0.2, y, -0.46, -Math.PI / 2, 0, 0.28);
      }
      break;
    }
    case Ob.Cracked: {
      // Stone blocks over a glowing core: the gaps read as golden cracks ("break me").
      g.add(new BoxGeometry(1.72, 2.32, 0.42), C.gold, { at: [0, 1.2, 0], glow: 1.1 });
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 2; c++) {
          const off = r === 1 ? 0.16 : 0;
          const w = c === 0 ? 0.865 + off : 0.865 - off;
          const x = c === 0 ? -0.9 + w / 2 : 0.9 - w / 2;
          g.add(new BoxGeometry(w, 0.76, 0.6), C.limeMid, { at: [x, 0.38 + r * 0.82, 0], top: C.lime });
        }
      break;
    }
    case Ob.Drone:
      g.add(new SphereGeometry(0.31, 10, 7), C.brass, { at: [0, 1.6, 0], top: C.goldPale });
      g.add(new TorusGeometry(0.43, 0.07, 5, 14), C.brass, { at: [0, 1.6, 0], rot: [Math.PI / 2, 0, 0] });
      g.add(new ConeGeometry(0.13, 0.27, 5), C.obsidian, { at: [0, 1.335, 0], rot: [Math.PI, 0, 0] });
      g.add(new ConeGeometry(0.1, 0.22, 5), C.brass, { at: [0, 1.89, 0] });
      g.add(new SphereGeometry(0.12, 8, 6), C.violet, { at: [0, 1.6, -0.27], glow: 1.2 });
      g.add(new SphereGeometry(0.12, 8, 6), C.violet, { at: [0, 1.6, 0.27], glow: 1.2 });
      break;
    case Ob.Roller:
      // Modelled around its axle (the view lifts it by its radius and spins it).
      for (let i = 0; i < 5; i++) {
        const stone = i % 2 === 0;
        g.add(new CylinderGeometry(stone ? 0.62 : 0.55, stone ? 0.62 : 0.55, 0.36, 10), stone ? C.limeDark : C.violet, {
          at: [-0.72 + i * 0.36, 0, 0],
          rot: [0, 0, Math.PI / 2],
          glow: stone ? 0 : 0.25,
        });
      }
      break;
    case Ob.Pool:
      g.add(new CylinderGeometry(1, 1, 0.12, 12), C.obsidian, { at: [0, 0.06, 0], scale: [0.85, 1, 1.6] });
      g.add(new CylinderGeometry(1, 1, 0.18, 12), C.violet, { at: [0, 0.09, 0], scale: [0.7, 1, 1.42], glow: 0.7 });
      break;
    case Ob.Mushroom:
      g.add(new CylinderGeometry(0.2, 0.3, 0.5, 8), C.cream, { at: [0, 0.25, 0] });
      g.add(new SphereGeometry(0.7, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0xc9452f, { at: [0, 0.46, 0], scale: [1, 0.628, 1], top: C.coral, glow: 0.12 });
      g.add(new CylinderGeometry(0.7, 0.62, 0.08, 12), C.cream, { at: [0, 0.44, 0] });
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + 0.4;
        g.add(new SphereGeometry(0.1, 6, 4), C.cream, { at: [Math.cos(a) * 0.4, 0.81, Math.sin(a) * 0.4], scale: [1, 0.5, 1], glow: 0.6 });
      }
      break;
    case Ob.Ring:
      g.add(new TorusGeometry(0.82, 0.13, 6, 18), C.coral, { glow: 0.8, top: C.magenta });
      break;
  }
  return g.build();
}

/**
 * A thorn vine run across a lethal edge: a twisted stem centred at height `y`, `hx` half-wide,
 * `hz` half-deep, with violet thorns pointing out. Stays inside the obstacle's collision box.
 */
function thornVine(g: Geo, y: number, hx: number, hz: number, seed: number): void {
  for (let strand = 0; strand < 2; strand++) {
    const pts: Vector3[] = [];
    const radii: number[] = [];
    const N = 22;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const a = u * Math.PI * 7 + strand * Math.PI + seed;
      pts.push(new Vector3((u - 0.5) * 2 * hx, y + Math.sin(a) * 0.05, Math.cos(a) * hz * 0.8));
      radii.push(0.062 - Math.abs(u - 0.5) * 0.04);
    }
    g.add(tube(pts, radii, 6, true), C.violetDark, {});
  }
  for (let i = 0; i < 22; i++) {
    const u = (i + 0.5) / 22;
    const a = u * Math.PI * 7 + seed + i * 1.7;
    const x = (u - 0.5) * 2 * hx * 0.95;
    const up = i % 2 === 0;
    g.add(new ConeGeometry(0.045, 0.13, 4), C.violet, {
      at: [x, y + (up ? 0.07 : -0.07), Math.cos(a) * hz * 0.85],
      rot: [up ? Math.sin(a) * 0.5 : Math.PI + Math.sin(a) * 0.5, 0, Math.cos(a) * 0.5],
      glow: 0.25,
    });
  }
}
