import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, DynamicDrawUsage, Mesh, MeshBasicMaterial, PlaneGeometry, RepeatWrapping, SRGBColorSpace } from 'three';
import { hash1 } from '../core/MathUtil';
import { patch } from '../render/CurvedWorld';

/** Where her reaching hand meets the water (runner space: x across, y up, z ahead of her negative), and how firmly. Written by `Stance`. */
export const Skim = { x: 0, y: 0, z: 0, k: 0, lean: 0 };

function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Thrown water: solid at the foot, tearing into threads and drops toward the edge. Tiles along its length. */
const sheetMap = (): CanvasTexture => {
  const W = 256;
  const H = 128;
  const t = canvas(W, H, (g) => {
    g.fillStyle = '#fff';
    const wrap = (f: (dx: number) => void): void => [-W, 0, W].forEach(f);
    for (let i = 0; i < 110; i++) {
      const x = hash1(i * 3.1) * W;
      const tall = H * (0.25 + 0.7 * hash1(i * 5.3) ** 1.6);
      const w = 5 + 13 * hash1(i * 7.7);
      const lean = 26 * (hash1(i * 1.9) - 0.2);
      g.globalAlpha = 0.16 + 0.3 * hash1(i * 2.3);
      wrap((dx) => {
        g.beginPath();
        g.moveTo(x + dx - w, H);
        g.quadraticCurveTo(x + dx - w * 0.2 + lean * 0.4, H - tall * 0.6, x + dx + lean, H - tall);
        g.quadraticCurveTo(x + dx + w * 0.4 + lean * 0.4, H - tall * 0.55, x + dx + w, H);
        g.fill();
      });
    }
    for (let i = 0; i < 120; i++) {
      const y = H * hash1(i * 4.9) ** 1.2;
      const r = 1 + 2.6 * hash1(i * 8.3) * (0.4 + y / H);
      g.globalAlpha = 0.5 + 0.5 * hash1(i * 6.1);
      wrap((dx) => {
        g.beginPath();
        g.ellipse(hash1(i * 9.7) * W + dx, y, r, r * 1.5, 0.3, 0, 7);
        g.fill();
      });
    }
  });
  t.wrapS = RepeatWrapping;
  return t;
};

/** Broken water, seen from above: threads of foam round torn holes, drawn out along the current. Tiles along its length. */
const laceMap = (): CanvasTexture => {
  const W = 128;
  const H = 256;
  // (Value noise on a lattice `n` by `m` cells that closes on itself.)
  const noise = (x: number, y: number, n: number, m: number, k: number): number => {
    const gx = (x / W) * n;
    const gy = (y / H) * m;
    const i = Math.floor(gx);
    const j = Math.floor(gy);
    const u = (gx - i) ** 2 * (3 - 2 * (gx - i));
    const v = (gy - j) ** 2 * (3 - 2 * (gy - j));
    const at = (a: number, b: number): number => hash1((((a % n) + n) % n) * 7.13 + (((b % m) + m) % m) * 31.7 + k);
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  };
  const t = canvas(W, H, (g) => {
    const im = g.createImageData(W, H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const bend = 9 * noise(x, y, 5, 6, 71);
        const a = noise(x + bend, y, 9, 9, 3) * 0.6 + noise(x, y + bend, 19, 20, 17) * 0.4;
        const c = noise(x + bend, y, 30, 26, 29);
        // Bright where two layers cross their middle (threads), and solid in between where the water is most broken.
        const thread = Math.max(0, 1 - Math.abs(a - 0.5) * 9);
        const solid = Math.min(1, Math.max(0, (a - 0.56) * 7));
        const o = Math.min(1, thread * 0.75 + solid * 0.9) * (0.62 + 0.55 * c);
        const p = (y * W + x) * 4;
        im.data[p] = im.data[p + 1] = im.data[p + 2] = 255;
        im.data[p + 3] = Math.round(255 * Math.min(1, o));
      }
    g.putImageData(im, 0, 0);
  });
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
};

/** A plume in the shape of the kingfisher's feather: a bright shaft, barbs swept up from it, a few drops off the tip. */
const featherMap = (): CanvasTexture =>
  canvas(160, 256, (g) => {
    const shaft = (t: number): [number, number] => [58 + 46 * t * t, 250 - 236 * t];
    g.lineCap = 'round';
    for (let i = 0; i < 74; i++) {
      const t = 0.1 + 0.88 * (i / 74);
      const [x, y] = shaft(t);
      const w = 58 * Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.08)) ** 0.75 * (0.86 + 0.14 * hash1(i * 3.7));
      for (const s of [-1, 1]) {
        g.strokeStyle = i % 5 ? '#eaffff' : '#8fd8ff';
        g.globalAlpha = 0.5 + 0.35 * hash1(i * 5.1 + s);
        g.lineWidth = 3.4;
        g.beginPath();
        g.moveTo(x, y);
        g.quadraticCurveTo(x + s * w * 0.55, y - 8, x + s * w + 8 * t, y - 34 - 10 * hash1(i + s));
        g.stroke();
      }
    }
    g.globalAlpha = 1;
    g.strokeStyle = '#ffffff';
    g.lineWidth = 6;
    g.beginPath();
    for (let i = 0; i <= 20; i++) {
      const [x, y] = shaft(i / 20);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
  });

const N = 30;
const ROWS = 4;

/**
 * A sheet of water peeling off a point that slides along it: off her hand on the wall, off her heels in a turn. Each
 * sample is thrown once, up and out, and falls where it was thrown while she goes on. Built in place, nothing allocated.
 */
export class SprayFan {
  readonly mesh: Mesh;
  private readonly pos = new Float32Array(N * ROWS * 3);
  private readonly col = new Float32Array(N * ROWS * 4);
  private readonly uv = new Float32Array(N * ROWS * 2);
  private readonly s = Array.from({ length: N }, () => ({ d: -1e9, x: 0, y: 0, vx: 0, vy: 0, k: 0, t: 0 }));
  private readonly geo = new BufferGeometry();

  constructor(private readonly origin: number, map: CanvasTexture) {
    const g = this.geo;
    const attr = (a: Float32Array, n: number): BufferAttribute => {
      const b = new BufferAttribute(a, n);
      b.setUsage(DynamicDrawUsage);
      return b;
    };
    g.setAttribute('position', attr(this.pos, 3));
    g.setAttribute('color', attr(this.col, 4));
    g.setAttribute('uv', attr(this.uv, 2));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(N * ROWS * 3).fill(0.577), 3));
    g.setAttribute('glow', new BufferAttribute(new Float32Array(N * ROWS), 1));
    const idx: number[] = [];
    for (let i = 1; i < N; i++)
      for (let j = 1; j < ROWS; j++) {
        const a = (i - 1) * ROWS + j - 1;
        const b = i * ROWS + j - 1;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    g.setIndex(idx);
    this.mesh = new Mesh(g, patch(new MeshBasicMaterial({ map, vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide }), { lit: false }));
    this.mesh.name = 'spill:spray';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 4;
  }

  reset(): void {
    for (const q of this.s) q.d = -1e9;
    this.mesh.visible = false;
  }

  /** `d, x, y`: where it leaves the water; `vx, vy`: how it is thrown (m/s); `k`: how much (0 none). */
  update(dt: number, d: number, x: number, y: number, vx: number, vy: number, k: number): void {
    const S = this.s;
    if (dt > 0) {
      for (const q of S) q.t += dt;
      if (k > 0.02 || S[0].k > 0.02) {
        // (The first sample goes with her; a new one is left behind every third of a metre.)
        if (S[0].d < -1e8 || d - S[1].d > 0.32) S.unshift(S.pop()!);
        const q = S[0];
        q.d = d;
        q.x = x;
        q.y = y;
        q.vx = vx;
        q.vy = vy;
        q.k = k;
        q.t = 0;
      }
    }
    let any = false;
    for (let i = 0; i < N; i++) {
      const q = S[i].d < -1e8 ? S[Math.max(0, i - 1)] : S[i];
      const live = S[i].d > -1e8 && q.t < 0.62 && d - q.d < 14;
      any ||= live && q.k > 0.02;
      const fade = live ? q.k * (1 - q.t / 0.62) ** 0.8 : 0;
      for (let j = 0; j < ROWS; j++) {
        const e = j / (ROWS - 1);
        const t = q.t + 0.09;
        const o = i * ROWS + j;
        this.pos[o * 3] = q.x + q.vx * t * e;
        this.pos[o * 3 + 1] = q.y + q.vy * t * e - 6.5 * q.t * q.t * e;
        this.pos[o * 3 + 2] = -(q.d - this.origin) + 0.5 * e * q.t;
        this.uv[o * 2] = q.d * 0.42;
        this.uv[o * 2 + 1] = 0.02 + 0.96 * e;
        this.col[o * 4] = 0.94;
        this.col[o * 4 + 1] = this.col[o * 4 + 2] = 1;
        this.col[o * 4 + 3] = fade * (j === 0 ? 0.25 : 1 - 0.3 * e);
      }
    }
    this.mesh.visible = any;
    if (!any) return;
    this.geo.getAttribute('position').needsUpdate = this.geo.getAttribute('color').needsUpdate = this.geo.getAttribute('uv').needsUpdate = true;
  }
}

export const sprayMap = sheetMap;
export const foamMap = laceMap;

/** The feather plume standing over the plunge pool, `w` wide and `h` tall, curling to one side. Its foot is its origin. */
export function featherPlume(w: number, h: number, side: number, map: CanvasTexture): Mesh {
  const g = new PlaneGeometry(w, h, 1, 8);
  g.translate(0, h / 2, 0);
  const p = g.getAttribute('position');
  const u = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / h;
    p.setX(i, side * p.getX(i) + side * 0.12 * t * t * h);
    p.setZ(i, 0.35 * t * t);
    if (side < 0) u.setX(i, u.getX(i));
  }
  g.setAttribute('color', new BufferAttribute(new Float32Array(p.count * 3).fill(1), 3));
  g.setAttribute('glow', new BufferAttribute(new Float32Array(p.count), 1));
  const m = new Mesh(g, patch(new MeshBasicMaterial({ map, vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide }), { lit: false }));
  m.renderOrder = 4;
  m.name = 'spill:feather plume';
  return m;
}
export const plumeMap = featherMap;
