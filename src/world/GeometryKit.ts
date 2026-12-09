import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Matrix4,
  Quaternion,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  type Curve,
  type Shape,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** Every world surface material. Order here = draw order of groups inside a merged mesh. */
export const MAT_KEYS = [
  'gravel',
  'trackbed',
  'wood',
  'steel',
  'concrete',
  'tiles',
  'stripes',
  'brick',
  'facadeA',
  'facadeB',
  'roof',
  'metal',
  'paint',
  'foliage',
  'bark',
  'graffiti',
  'water',
  'signs',
  'glass',
  'glow',
  'additive',
  'train',
  'flat',
  'gloss',
] as const;
export type MatKey = (typeof MAT_KEYS)[number];

/** Material slot of each vertex (`aMat` attribute) → row in the world-atlas material table. */
export const MAT_INDEX = Object.fromEntries(MAT_KEYS.map((k, i) => [k, i])) as Record<MatKey, number>;

/**
 * What a built mesh actually draws with. Every opaque surface shares the single atlas `world`
 * material (texture array + per-vertex material slot), so a mesh is one draw call plus, rarely,
 * one for see-through glass and one for additive light pools.
 */
export const DRAW_KEYS = ['world', 'glass', 'additive'] as const;
export type DrawKey = (typeof DRAW_KEYS)[number];
const drawKeyOf = (k: MatKey): DrawKey => (k === 'glass' ? 'glass' : k === 'additive' ? 'additive' : 'world');

/**
 * UV modes:
 * - `face`: keep the primitive's own 0..1 UVs (decals, ties, train sides).
 * - `world`: box-project from world position by dominant normal, `su/sv` tiles per metre → consistent
 *   texel density on any size of wall or floor.
 * - `rect`: squeeze the primitive's 0..1 UVs into an atlas sub-rectangle [u0,v0,u1,v1].
 */
export type UVMode = { mode: 'face' } | { mode: 'world'; su: number; sv: number; ou?: number; ov?: number } | { mode: 'rect'; rect: [number, number, number, number] };

export interface PartOpts {
  rx?: number;
  ry?: number;
  rz?: number;
  /** Vertex tint (multiplies the texture). Default white. */
  tint?: Color;
  /** Darken lowest vertices by this fraction — baked contact AO. */
  ao?: number;
  /** Colour multiplier (HDR intensity for glow/additive). */
  intensity?: number;
  uv?: UVMode;
}

const _m = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _p = new Vector3();
const _s = new Vector3(1, 1, 1);
const _c = new Color();
const WHITE = new Color(1, 1, 1);
const KEEP = new Set(['position', 'normal', 'uv', 'color']);

/** Default UV mode per material: tiles-per-metre tuned to each texture's painted scale. */
const DEFAULT_UV: Partial<Record<MatKey, UVMode>> = {
  gravel: { mode: 'world', su: 0.5, sv: 0.5 },
  steel: { mode: 'world', su: 1, sv: 0.25 },
  concrete: { mode: 'world', su: 0.25, sv: 0.25 },
  tiles: { mode: 'world', su: 0.5, sv: 0.5 },
  brick: { mode: 'world', su: 0.33, sv: 0.33 },
  facadeA: { mode: 'world', su: 1 / 12, sv: 1 / 12 },
  facadeB: { mode: 'world', su: 1 / 12, sv: 1 / 12 },
  roof: { mode: 'world', su: 0.25, sv: 0.25 },
  metal: { mode: 'world', su: 0.5, sv: 0.5 },
  paint: { mode: 'world', su: 0.5, sv: 0.5 },
  foliage: { mode: 'world', su: 0.6, sv: 0.6 },
  bark: { mode: 'world', su: 1, sv: 0.5 },
  water: { mode: 'world', su: 0.12, sv: 0.12 },
};

/**
 * Accumulates primitives per material slot and merges them into ONE BufferGeometry. All opaque
 * slots land in a single `world` group (the slot travels per vertex as `aMat`), so a mesh costs one
 * draw call (+1 each for glass / additive when present). Long parts are Z-subdivided so the
 * curved-world shader can bend them smoothly.
 */
export class MultiBuilder {
  private readonly parts = new Map<MatKey, BufferGeometry[]>();
  constructor(private readonly zStep = 2.5) {}

  // ------------------------------------------------------------ primitives
  box(key: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, o: PartOpts = {}): this {
    const zs = Math.max(1, Math.ceil(d / this.zStep));
    const xs = o.ry ? Math.max(1, Math.ceil(w / this.zStep)) : 1;
    const ys = o.rx ? Math.max(1, Math.ceil(h / this.zStep)) : 1;
    return this.add(key, new BoxGeometry(w, h, d, xs, ys, zs), x, y, z, o);
  }

  /** Bevelled box for hero props. Not subdivided — keep under ~4 m long. */
  rbox(key: MatKey, w: number, h: number, d: number, r: number, x: number, y: number, z: number, o: PartOpts = {}): this {
    const rr = Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3);
    return this.add(key, new RoundedBoxGeometry(w, h, d, 2, rr), x, y, z, o);
  }

  cyl(key: MatKey, rTop: number, rBot: number, h: number, x: number, y: number, z: number, radial = 10, o: PartOpts = {}): this {
    const hs = o.rx ? Math.max(1, Math.ceil(h / this.zStep)) : 1;
    return this.add(key, new CylinderGeometry(rTop, rBot, h, radial, hs), x, y, z, o);
  }

  capsule(key: MatKey, r: number, len: number, x: number, y: number, z: number, o: PartOpts = {}): this {
    return this.add(key, new CapsuleGeometry(r, len, 4, 10), x, y, z, o);
  }

  sphere(key: MatKey, r: number, x: number, y: number, z: number, o: PartOpts = {}, ws = 12, hs = 8): this {
    return this.add(key, new SphereGeometry(r, ws, hs), x, y, z, o);
  }

  /** Low-poly faceted blob (foliage clusters). */
  ico(key: MatKey, r: number, x: number, y: number, z: number, o: PartOpts & { sy?: number } = {}): this {
    const g = new IcosahedronGeometry(r, 1);
    if (o.sy) g.scale(1, o.sy, 1);
    return this.add(key, g, x, y, z, o);
  }

  /**
   * Extrude a 2D profile (in the X/Y plane) along −Z from z0 to z0 − depth.
   * `steps` subdivide the length for curvature.
   */
  extrude(key: MatKey, shape: Shape, depth: number, x: number, y: number, z0: number, o: PartOpts & { bevel?: number } = {}): this {
    const steps = Math.max(1, Math.ceil(depth / this.zStep));
    const bevel = o.bevel ?? 0;
    const g = new ExtrudeGeometry(shape, {
      depth,
      steps,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments: 10,
    });
    g.translate(0, 0, -depth); // extrude runs +Z; shift so it spans [z0 − depth, z0]
    return this.add(key, g, x, y, z0, { uv: { mode: 'world', su: 0.25, sv: 0.25 }, ...o });
  }

  /** Tube along a 3D curve (cables, arched gantries, lamp arms). Curve is in builder-local space. */
  tube(key: MatKey, curve: Curve<Vector3>, radius: number, segments: number, radial = 6, o: PartOpts = {}): this {
    return this.add(key, new TubeGeometry(curve, segments, radius, radial, false), 0, 0, 0, o);
  }

  /** Radial additive glow disc: bright centre fading to black (use with the additive material). Faces +Z. */
  glowDisc(r: number, x: number, y: number, z: number, color: Color, o: PartOpts = {}): this {
    const g = new CircleGeometry(r, 18);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    const k = o.intensity ?? 1;
    col[0] = color.r * k;
    col[1] = color.g * k;
    col[2] = color.b * k;
    g.setAttribute('color', new Float32BufferAttribute(col, 3));
    return this.place('additive', g, x, y, z, o);
  }

  /** Emissive shape (unlit, HDR vertex colour so bloom catches it). */
  glowBox(w: number, h: number, d: number, x: number, y: number, z: number, color: Color, intensity = 2.5, o: PartOpts = {}): this {
    return this.box('glow', w, h, d, x, y, z, { ...o, tint: color, intensity, ao: 0 });
  }

  // ------------------------------------------------------------ core
  add(key: MatKey, g: BufferGeometry, x: number, y: number, z: number, o: PartOpts): this {
    const pos = g.attributes.position;
    const n = pos.count;
    const col = new Float32Array(n * 3);
    const ao = o.ao ?? 0.25;
    const k = o.intensity ?? 1;
    const tint = o.tint ?? WHITE;
    g.computeBoundingBox();
    const bb = g.boundingBox!;
    const hRange = Math.max(1e-4, bb.max.y - bb.min.y);
    for (let i = 0; i < n; i++) {
      const t = (pos.getY(i) - bb.min.y) / hRange;
      _c.copy(tint).multiplyScalar(k * (1 - ao * (1 - t)));
      col[i * 3] = _c.r;
      col[i * 3 + 1] = _c.g;
      col[i * 3 + 2] = _c.b;
    }
    g.setAttribute('color', new Float32BufferAttribute(col, 3));
    return this.place(key, g, x, y, z, o);
  }

  private place(key: MatKey, g: BufferGeometry, x: number, y: number, z: number, o: PartOpts): this {
    _e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
    _q.setFromEuler(_e);
    _p.set(x, y, z);
    _m.compose(_p, _q, _s);
    g.applyMatrix4(_m);
    normalise(g);
    const uv = o.uv ?? DEFAULT_UV[key] ?? { mode: 'face' };
    applyUV(g, uv);
    let list = this.parts.get(key);
    if (!list) this.parts.set(key, (list = []));
    list.push(g);
    return this;
  }

  get empty(): boolean {
    return this.parts.size === 0;
  }

  /** Move another builder's parts (optionally only some material slots) into this one. */
  absorb(from: MultiBuilder, only?: (k: MatKey) => boolean): this {
    for (const [k, list] of from.parts) {
      if (only && !only(k)) continue;
      const mine = this.parts.get(k);
      if (mine) mine.push(...list);
      else this.parts.set(k, list);
      from.parts.delete(k);
    }
    return this;
  }

  /** Merge into one geometry with a group per draw key. Returns geometry + draw key of each group. */
  build(): { geometry: BufferGeometry; keys: DrawKey[] } {
    const buckets: Record<DrawKey, BufferGeometry[]> = { world: [], glass: [], additive: [] };
    for (const k of MAT_KEYS) {
      const list = this.parts.get(k);
      if (!list || !list.length) continue;
      const slot = MAT_INDEX[k];
      for (const g of list) {
        g.setAttribute('aMat', new Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(slot), 1));
        buckets[drawKeyOf(k)].push(g);
      }
    }
    this.parts.clear();
    const perKey: BufferGeometry[] = [];
    const keys: DrawKey[] = [];
    for (const k of DRAW_KEYS) {
      const list = buckets[k];
      if (!list.length) continue;
      const merged = mergeGeometries(list, false);
      if (!merged) throw new Error(`MultiBuilder: merge failed for ${k}`);
      for (const p of list) p.dispose();
      perKey.push(merged);
      keys.push(k);
    }
    if (!perKey.length) {
      const empty = new BufferGeometry();
      empty.setAttribute('position', new Float32BufferAttribute([], 3));
      return { geometry: empty, keys };
    }
    const geometry = mergeGeometries(perKey, true)!;
    for (const p of perKey) p.dispose();
    geometry.computeBoundingSphere();
    return { geometry, keys };
  }
}

/** Mirror a built geometry across X (flips winding + normals), for left-hand copies of sided props. */
export function mirrorX(src: BufferGeometry): BufferGeometry {
  const g = src.clone();
  const pos = g.attributes.position as BufferAttribute;
  const nor = g.attributes.normal as BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, -pos.getX(i));
    nor.setX(i, -nor.getX(i));
  }
  const idx = g.index!;
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i);
    idx.setX(i, idx.getX(i + 2));
    idx.setX(i + 2, a);
  }
  g.computeBoundingSphere();
  return g;
}

/** Indexed, and exactly position/normal/uv/color — so any primitive can merge with any other. */
function normalise(g: BufferGeometry): void {
  for (const name of Object.keys(g.attributes)) if (!KEEP.has(name)) g.deleteAttribute(name);
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  if (!g.index) {
    const n = g.attributes.position.count;
    const idx = n > 65535 ? new Uint32Array(n) : new Uint16Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    g.setIndex(new BufferAttribute(idx, 1));
  }
  // mergeGeometries needs matching index types; normalise all to 32-bit.
  if (!(g.index!.array instanceof Uint32Array)) g.setIndex(new BufferAttribute(Uint32Array.from(g.index!.array), 1));
  // Colour may be missing for primitives added via place() directly (glow disc sets its own).
  if (!g.attributes.color) {
    const c = new Float32Array(g.attributes.position.count * 3).fill(1);
    g.setAttribute('color', new Float32BufferAttribute(c, 3));
  }
}

function applyUV(g: BufferGeometry, uv: UVMode): void {
  if (uv.mode === 'face') return;
  const uvs = g.attributes.uv as BufferAttribute;
  if (uv.mode === 'rect') {
    const [u0, v0, u1, v1] = uv.rect;
    for (let i = 0; i < uvs.count; i++) uvs.setXY(i, u0 + uvs.getX(i) * (u1 - u0), v0 + uvs.getY(i) * (v1 - v0));
    return;
  }
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const ou = uv.ou ?? 0;
  const ov = uv.ov ?? 0;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const nz = Math.abs(nor.getZ(i));
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    let u: number;
    let v: number;
    if (ny >= nx && ny >= nz) {
      u = x;
      v = -z;
    } else if (nx >= nz) {
      u = -z * Math.sign(nor.getX(i) || 1);
      v = y;
    } else {
      u = x * Math.sign(nor.getZ(i) || 1);
      v = y;
    }
    uvs.setXY(i, u * uv.su + ou, v * uv.sv + ov);
  }
}

/** Utility: scale a colour copy. */
export const tint = (c: Color, k: number): Color => c.clone().multiplyScalar(k);
/** Utility: mix two colours. */
export const mix = (a: Color, b: Color, t: number): Color => a.clone().lerp(b, t);
