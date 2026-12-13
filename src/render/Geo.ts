import { BufferAttribute, BufferGeometry, Color, Euler, Matrix4, Quaternion, Vector3 } from 'three';

export interface Part {
  at?: readonly [number, number, number];
  rot?: readonly [number, number, number];
  scale?: number | readonly [number, number, number];
  /** Self-lit fraction of the colour (0..1+). */
  glow?: number;
  /** Second colour: vertical gradient from `color` (bottom of the part) to this (top). */
  top?: number;
  /** Random vertex displacement (m) — hewn rock, organic shapes. Coincident vertices move together. */
  jitter?: number;
  /**
   * Per-vertex colour (linear RGB written into `out`), given the transformed position and normal.
   * Runs after `color` / `top`, so it can also just darken what is there (baked occlusion, moss).
   */
  paint?: (x: number, y: number, z: number, nx: number, ny: number, nz: number, out: Color) => void;
  /** Use the source's own `color` (and `glow`) attributes instead of `color` / `top`. */
  keep?: boolean;
}

const _m = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _p = new Vector3();
const _s = new Vector3();
const _a = new Color();
const _b = new Color();
const _c = new Color();

const h3 = (x: number, y: number, z: number, k: number): number => {
  const s = Math.sin(Math.round(x * 50) * 12.9898 + Math.round(y * 50) * 78.233 + Math.round(z * 50) * 37.719 + k * 17.17) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * Builds one static mesh out of coloured primitives: position, normal, vertex colour and `glow`.
 * Every prop in the game is authored this way — flat, hand-picked colours instead of textures, so
 * nothing shimmers or needs filtering at a distance, and any shape is a single draw call.
 */
export class Geo {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly glw: number[] = [];

  /** Append `src` (consumed and disposed) in `color` (sRGB hex). */
  add(src: BufferGeometry, color: number, o: Part = {}): this {
    const g = src.index ? src.toNonIndexed() : src;
    const sc = o.scale ?? 1;
    if (typeof sc === 'number') _s.set(sc, sc, sc);
    else _s.set(sc[0], sc[1], sc[2]);
    _e.set(o.rot?.[0] ?? 0, o.rot?.[1] ?? 0, o.rot?.[2] ?? 0);
    _p.set(o.at?.[0] ?? 0, o.at?.[1] ?? 0, o.at?.[2] ?? 0);
    g.applyMatrix4(_m.compose(_p, _q.setFromEuler(_e), _s));
    const P = g.getAttribute('position');
    const N = g.getAttribute('normal');
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < P.count; i++) {
      const y = P.getY(i);
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    _a.setHex(color);
    const grad = o.top !== undefined;
    if (grad) _b.setHex(o.top!);
    const j = o.jitter ?? 0;
    const glow = o.glow ?? 0;
    const SC = o.keep ? g.getAttribute('color') : undefined;
    const SG = o.keep ? g.getAttribute('glow') : undefined;
    for (let i = 0; i < P.count; i++) {
      let x = P.getX(i);
      let y = P.getY(i);
      let z = P.getZ(i);
      const t = grad && y1 > y0 ? (y - y0) / (y1 - y0) : 0;
      if (j > 0) {
        const jx = (h3(x, y, z, 1) - 0.5) * 2 * j;
        const jy = (h3(x, y, z, 2) - 0.5) * 2 * j;
        const jz = (h3(x, y, z, 3) - 0.5) * 2 * j;
        x += jx;
        y += jy;
        z += jz;
      }
      this.pos.push(x, y, z);
      const nx = N ? N.getX(i) : 0;
      const ny = N ? N.getY(i) : 1;
      const nz = N ? N.getZ(i) : 0;
      this.nor.push(nx, ny, nz);
      if (SC) _c.setRGB(SC.getX(i), SC.getY(i), SC.getZ(i));
      else _c.setRGB(_a.r + (_b.r - _a.r) * t, _a.g + (_b.g - _a.g) * t, _a.b + (_b.b - _a.b) * t);
      if (o.paint) o.paint(x, y, z, nx, ny, nz, _c);
      this.col.push(_c.r, _c.g, _c.b);
      this.glw.push(SG ? SG.getX(i) : glow);
    }
    if (g !== src) g.dispose();
    src.dispose();
    return this;
  }

  /** Number of vertices so far. */
  get count(): number {
    return this.pos.length / 3;
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('glow', new BufferAttribute(new Float32Array(this.glw), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}
