import { BoxGeometry, Color, LatheGeometry, Vector2, Vector3, type BufferGeometry } from 'three';
import { Geo } from '../render/Geo';
import { blob, displace, softenNormals, tube, welded } from './Kit';
import { fbm, noise3, rand } from './Noise';

/** A plant split by material: woody parts and leafy parts share one transform. */
export interface PlantAsset {
  bark: BufferGeometry | null;
  leaves: BufferGeometry;
  /** Approximate crown top and radius (placement and spacing). */
  height: number;
  radius: number;
}

const BARK_DARK = new Color(0x4a3a2c);
const BARK_LIGHT = new Color(0x8c7a62);

// Deep, slightly blue greens in shade; warm yellow-greens where the crown meets the sun.
const LEAF = {
  oak: [new Color(0x1f3f24), new Color(0x3d6a2e), new Color(0x8aa84a)],
  pine: [new Color(0x1c3a28), new Color(0x35603a), new Color(0x7a9a4a)],
  cypress: [new Color(0x14301f), new Color(0x264e30), new Color(0x557a3e)],
  shrub: [new Color(0x22442a), new Color(0x447234), new Color(0x93ae52)],
  /** Phase 4: flowering trees of the gorge, as in the concept: green in the crown's shade, pink in the sun. */
  blossom: [new Color(0x2c5530), new Color(0xd36f86), new Color(0xf6bfc8)],
} as const;
const CORAL = new Color(0xe9775f);
const CREAM = new Color(0xf1e2c2);

type Rnd = () => number;
const _t = new Color();

function barkPaint(seed: number) {
  return (x: number, y: number, z: number, _nx: number, ny: number, _nz: number, out: Color): void => {
    const n = fbm(x * 2.1 + seed, y * 0.6, z * 2.1, 3) * 0.5 + 0.5;
    out.copy(BARK_DARK).lerp(BARK_LIGHT, 0.25 + n * 0.55 + Math.max(0, ny) * 0.15);
    // Moss creeps up the shaded, lower trunk.
    const moss = Math.max(0, 1 - y / 2.2) * (0.5 + 0.5 * noise3(x * 3, y * 3, z * 3 + seed));
    out.lerp(_t.setHex(0x4c6b34), moss * 0.45);
  };
}

/** Foliage paint: dark inside and underneath, lit-green on top, broken up by noise; optional blossoms. */
function leafPaint(pal: readonly Color[], y0: number, y1: number, seed: number, bloom = 0) {
  return (x: number, y: number, z: number, _nx: number, ny: number, _nz: number, out: Color): void => {
    const h = Math.min(1, Math.max(0, (y - y0) / Math.max(0.01, y1 - y0)));
    const n = fbm(x * 0.9 + seed, y * 0.9, z * 0.9 - seed, 3);
    const t = h * 0.55 + ny * 0.3 + n * 0.5;
    if (t < 0.45) out.copy(pal[0]).lerp(pal[1], Math.max(0, t / 0.45));
    else out.copy(pal[1]).lerp(pal[2], Math.min(1, (t - 0.45) / 0.55));
    if (bloom > 0) {
      const b = noise3(x * 3.1 + seed * 2, y * 3.1, z * 3.1);
      if (b > 0.36 - bloom * 0.2 && ny > -0.2) out.copy(b > 0.5 ? CREAM : CORAL).multiplyScalar(0.9 + n * 0.2);
    }
  };
}

/** A limb: a polyline that bends toward `up` and wanders with noise. */
function limb(r: Rnd, start: Vector3, dir: Vector3, len: number, r0: number, r1: number, segs: number, lift: number, wobble: number): { pts: Vector3[]; radii: number[]; end: Vector3; dirEnd: Vector3 } {
  const pts = [start.clone()];
  const radii = [r0];
  const d = dir.clone().normalize();
  const p = start.clone();
  const step = len / segs;
  for (let i = 1; i <= segs; i++) {
    d.y += lift;
    d.x += (r() - 0.5) * wobble;
    d.z += (r() - 0.5) * wobble;
    d.normalize();
    p.addScaledVector(d, step);
    pts.push(p.clone());
    radii.push(r0 + (r1 - r0) * (i / segs));
  }
  return { pts, radii, end: p.clone(), dirEnd: d.clone() };
}

function finish(bark: Geo | null, leaves: Geo, crown: Vector3, squash: number, soften = 0.6): { bark: BufferGeometry | null; leaves: BufferGeometry } {
  const lg = leaves.build();
  softenNormals(lg, crown, soften, squash);
  return { bark: bark ? bark.build() : null, leaves: lg };
}

/**
 * Broad garden oak: a flared trunk that splits into three or four spreading limbs, each forking,
 * every tip carrying a cluster; filler clusters close the crown. ~10 m tall, ~10 m across.
 */
export function oak(seed: number, detail = 2, pal: readonly Color[] = LEAF.oak): PlantAsset {
  const r = rand(seed);
  const bark = new Geo();
  const leaves = new Geo();
  const bp = barkPaint(seed);
  const trunkH = 2.8 + r() * 0.9;
  const lean = new Vector3((r() - 0.5) * 0.3, 1, (r() - 0.5) * 0.3);
  const trunk = limb(r, new Vector3(0, -0.4, 0), lean, trunkH, 0.46, 0.32, 5, 0, 0.12);
  bark.add(tube(trunk.pts, trunk.radii, 9), 0xffffff, { paint: bp });
  // Root flare.
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + r();
    const root = [new Vector3(Math.cos(a) * 0.1, 0.9, Math.sin(a) * 0.1), new Vector3(Math.cos(a) * 0.45, 0.2, Math.sin(a) * 0.45), new Vector3(Math.cos(a) * 0.95, -0.25, Math.sin(a) * 0.95)];
    bark.add(tube(root, [0.22, 0.17, 0.05], 6), 0xffffff, { paint: bp });
  }
  const tips: { p: Vector3; s: number }[] = [];
  const nLimbs = 3 + Math.floor(r() * 2);
  for (let i = 0; i < nLimbs; i++) {
    const a = (i / nLimbs) * Math.PI * 2 + r() * 0.8;
    const el = 0.55 + r() * 0.45;
    const dir = new Vector3(Math.cos(a), el, Math.sin(a));
    const L = limb(r, trunk.end, dir, 3 + r() * 1.4, 0.27, 0.12, 5, 0.06, 0.25);
    bark.add(tube(L.pts, L.radii, 7), 0xffffff, { paint: bp });
    for (let k = 0; k < 2; k++) {
      const from = L.pts[2 + k * 2];
      const b = Math.atan2(L.dirEnd.z, L.dirEnd.x) + (k === 0 ? -0.9 : 0.9) * (0.6 + r() * 0.5);
      const S = limb(r, from, new Vector3(Math.cos(b), 0.6 + r() * 0.5, Math.sin(b)), 1.6 + r() * 1.2, 0.11, 0.04, 3, 0.08, 0.3);
      bark.add(tube(S.pts, S.radii, 5), 0xffffff, { paint: bp });
      tips.push({ p: S.end, s: 1.35 + r() * 0.6 });
    }
    tips.push({ p: L.end.clone().add(new Vector3(0, 0.4, 0)), s: 1.7 + r() * 0.6 });
  }
  // Fillers: close the crown over the fork and on top.
  const cy = trunk.end.y + 2.6;
  tips.push({ p: new Vector3(trunk.end.x, cy + 0.9, trunk.end.z), s: 2.1 });
  tips.push({ p: new Vector3(trunk.end.x + (r() - 0.5) * 2, cy - 0.4, trunk.end.z + (r() - 0.5) * 2), s: 1.9 });
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const t of tips) {
    y0 = Math.min(y0, t.p.y - t.s);
    y1 = Math.max(y1, t.p.y + t.s);
  }
  const lp = leafPaint(pal, y0, y1, seed);
  let k = 0;
  for (const t of tips) leaves.add(blob(t.s, detail, seed + k++ * 0.37, 0.26, 1.6), 0xffffff, { at: [t.p.x, t.p.y, t.p.z], scale: [1, 0.78, 1], paint: lp });
  const crown = new Vector3(trunk.end.x, (y0 + y1) / 2 - 0.5, trunk.end.z);
  const { bark: bg, leaves: lg } = finish(bark, leaves, crown, 1.2);
  lg.computeBoundingSphere();
  return { bark: bg, leaves: lg, height: y1, radius: lg.boundingSphere!.radius * 0.8 };
}

/** Phase 4: a flowering tree (an oak's frame, a crown of pink blossom over green). */
export const blossomTree = (seed: number, detail = 1): PlantAsset => oak(seed, detail, LEAF.blossom);

/**
 * Umbrella (stone) pine: a tall, leaning, slightly S-curved bare trunk with the whole crown spread
 * flat at the top — the silhouette of Mediterranean ruins. ~11 m tall.
 */
export function stonePine(seed: number, detail = 2): PlantAsset {
  const r = rand(seed);
  const bark = new Geo();
  const leaves = new Geo();
  const bp = barkPaint(seed + 5);
  const H = 7 + r() * 2.2;
  const a = r() * Math.PI * 2;
  const lean = 0.18 + r() * 0.16;
  const pts: Vector3[] = [];
  const radii: number[] = [];
  for (let i = 0; i <= 8; i++) {
    const u = i / 8;
    const off = Math.sin(u * Math.PI * 1.1) * 0.5 + u * u * lean * H;
    pts.push(new Vector3(Math.cos(a) * off, -0.3 + u * H, Math.sin(a) * off));
    radii.push(0.34 - u * 0.16);
  }
  bark.add(tube(pts, radii, 8), 0xffffff, { paint: bp });
  const top = pts[pts.length - 1];
  const pads: { p: Vector3; s: number }[] = [{ p: top.clone().add(new Vector3(0, 0.9, 0)), s: 2.5 }];
  const n = 5 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const b = (i / n) * Math.PI * 2 + r() * 0.6;
    const L = limb(r, pts[6], new Vector3(Math.cos(b), 0.45 + r() * 0.3, Math.sin(b)), 2.4 + r() * 1.4, 0.13, 0.05, 3, 0.05, 0.2);
    bark.add(tube(L.pts, L.radii, 5), 0xffffff, { paint: bp });
    pads.push({ p: L.end.clone().add(new Vector3(0, 0.35, 0)), s: 1.9 + r() * 0.7 });
  }
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const t of pads) {
    y0 = Math.min(y0, t.p.y - t.s * 0.45);
    y1 = Math.max(y1, t.p.y + t.s * 0.45);
  }
  const lp = leafPaint(LEAF.pine, y0, y1, seed);
  let k = 0;
  for (const t of pads) leaves.add(blob(t.s, detail, seed + k++ * 0.53, 0.3, 1.9), 0xffffff, { at: [t.p.x, t.p.y, t.p.z], scale: [1.1, 0.42, 1.1], paint: lp });
  const { bark: bg, leaves: lg } = finish(bark, leaves, new Vector3(top.x, (y0 + y1) / 2 - 0.8, top.z), 2.2, 0.65);
  return { bark: bg, leaves: lg, height: y1, radius: 4.5 };
}

/** Italian cypress: a dark green flame, densely lumpy, on a short trunk. 9–13 m. */
export function cypress(seed: number, detail = 1): PlantAsset {
  const r = rand(seed);
  const leaves = new Geo();
  const bark = new Geo();
  const H = 9 + r() * 4;
  const W = 1.05 + r() * 0.35;
  bark.add(tube([new Vector3(0, -0.3, 0), new Vector3(0, 1.4, 0)], [0.22, 0.18], 6, false), 0xffffff, { paint: barkPaint(seed) });
  const prof: Vector2[] = [];
  const rows = 9 + detail * 5;
  for (let i = 0; i <= rows; i++) {
    const u = i / rows;
    const rad = W * Math.pow(Math.sin(Math.PI * Math.min(1, 0.12 + u * 0.95)), 0.75) * (1 - u * 0.35);
    prof.push(new Vector2(Math.max(0.02, rad), 0.6 + u * H));
  }
  const g = welded(new LatheGeometry(prof, 10 + detail * 4));
  displace(g, (v) => {
    const h = (v.y - 0.6) / H;
    const n = fbm(v.x * 0.9 + seed, v.y * 0.45, v.z * 0.9, 3);
    const k = 1 + n * 0.55 + Math.sin(v.y * 2.3 + Math.atan2(v.z, v.x) * 3) * 0.06;
    v.x *= k;
    v.z *= k;
    v.x += Math.sin(h * 3 + seed) * 0.15 * h;
  });
  leaves.add(g, 0xffffff, { paint: leafPaint(LEAF.cypress, 0.6, H + 0.6, seed) });
  const lg = leaves.build();
  softenNormals(lg, new Vector3(0, H * 0.45, 0), 0.4, 0.35);
  return { bark: bark.build(), leaves: lg, height: H + 0.6, radius: W };
}

/** A rounded flowering shrub — the coral accents of the garden. */
export function shrub(seed: number, size = 1, bloom = 0, detail = 1): PlantAsset {
  const r = rand(seed);
  const leaves = new Geo();
  const n = 3 + Math.floor(r() * 3);
  const parts: { p: Vector3; s: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = i === 0 ? 0 : 0.4 + r() * 0.5;
    const s = (i === 0 ? 0.95 : 0.55 + r() * 0.35) * size;
    parts.push({ p: new Vector3(Math.cos(a) * d * size, s * 0.62, Math.sin(a) * d * size), s });
  }
  const lp = leafPaint(LEAF.shrub, 0, size * 1.6, seed, bloom);
  let k = 0;
  for (const t of parts) leaves.add(blob(t.s, detail, seed + k++ * 0.71, 0.3, 1.7), 0xffffff, { at: [t.p.x, t.p.y, t.p.z], scale: [1, 0.8, 1], paint: lp });
  const lg = leaves.build();
  softenNormals(lg, new Vector3(0, size * 0.2, 0), 0.6, 1.2);
  return { bark: null, leaves: lg, height: size * 1.4, radius: size * 1.2 };
}

/** A clipped box hedge, slightly soft and uneven. Length along X. */
export function hedge(len: number, h: number, w: number, seed: number): BufferGeometry {
  const g = welded(new BoxGeometry(len, h, w, Math.max(2, Math.round(len * 1.5)), 4, 3));
  displace(g, (v) => {
    // Round the edges, then roughen.
    const ex = Math.max(0, Math.abs(v.x) - (len / 2 - 0.3)) / 0.3;
    const ey = Math.max(0, v.y - (h / 2 - 0.25)) / 0.25;
    const ez = Math.max(0, Math.abs(v.z) - (w / 2 - 0.25)) / 0.25;
    const k = 1 - 0.12 * (ex * ex + ey * ey + ez * ez);
    v.x *= k > 0.6 ? 1 - 0.04 * ex : 0.96;
    v.z *= k;
    v.y *= ey > 0 ? 1 - 0.04 * ey : 1;
    const n = fbm(v.x * 1.7 + seed, v.y * 1.7, v.z * 1.7, 3) * 0.09;
    v.x += n;
    v.y += n * 0.6 + h / 2;
    v.z += n;
  });
  const geo = new Geo();
  geo.add(g, 0xffffff, { paint: leafPaint(LEAF.shrub, 0, h, seed) });
  return geo.build();
}
