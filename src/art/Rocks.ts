import { BufferAttribute, Color, IcosahedronGeometry, Vector3, type BufferGeometry } from 'three';
import { Geo } from '../render/Geo';
import { blob, creased, displace, welded } from './Kit';
import { fbm, noise3 } from './Noise';

const LIME_DARK = new Color(0x6a5640);
const LIME = new Color(0xb39a72);
const LIME_LIGHT = new Color(0xdcc59c);
const MOSS_DARK = new Color(0x3f5f2c);
const MOSS = new Color(0x6a8c3c);
const _t = new Color();

export interface RockOptions {
  /** Number of sediment bands (ledges). */
  strata?: number;
  /** How far each band steps in (0..0.3). */
  inset?: number;
  /** Wider at the base (0..1). */
  taper?: number;
  /** Squareness: 1 = sphere, 0.3 = very blocky. */
  block?: number;
  /** Grass / moss on upward faces (0..1). */
  moss?: number;
  /** Icosphere subdivision. */
  detail?: number;
  /** Flat top at this fraction of the height (1 = no cut). */
  cap?: number;
}

export interface RockAsset {
  geo: BufferGeometry;
  /** Upward-facing spots on ledges and tops, spaced apart: where plants can believably grow. */
  ledges: Vector3[];
}

/** Limestone colouring: sediment banding, darker crevices and underhangs, moss on what faces up. */
export function rockPaint(seed: number, moss: number, baseY: number, h: number) {
  return (x: number, y: number, z: number, _nx: number, ny: number, _nz: number, out: Color): void => {
    const band = Math.sin(y * 1.7 + fbm(x * 0.08, y * 0.3, z * 0.08 + seed, 2) * 5) * 0.5 + 0.5;
    const n = fbm(x * 0.35 + seed, y * 0.35, z * 0.35, 3);
    out.copy(LIME).lerp(LIME_LIGHT, band * 0.6 + Math.max(0, n) * 0.6);
    if (band < 0.25) out.lerp(LIME_DARK, (0.25 - band) * 1.6);
    if (n < -0.1) out.lerp(LIME_DARK, Math.min(1, (-0.1 - n) * 2.6));
    // Underhangs and the foot of the rock sit in shadow and damp.
    if (ny < -0.2) out.lerp(LIME_DARK, Math.min(0.7, -ny * 0.8));
    const foot = Math.max(0, 1 - (y - baseY) / (h * 0.25));
    out.multiplyScalar(1 - foot * 0.28);
    if (moss > 0) {
      const g = (ny - 0.62) * 4 + noise3(x * 0.4, y * 0.4, z * 0.4 + seed) * 1.2;
      if (g > 0) out.lerp(_t.copy(MOSS_DARK).lerp(MOSS, Math.min(1, 0.4 + n + band * 0.3)), Math.min(1, g) * moss);
    }
  };
}

/**
 * A limestone formation: a squarish lump given sediment bands that step inward as they rise (so it
 * grows ledges), carved by stretched noise, its top cut flat. Sized w × h × d with its base at y = 0.
 */
export function rockFormation(seed: number, w: number, h: number, d: number, o: RockOptions = {}): RockAsset {
  const strata = o.strata ?? 4;
  const inset = o.inset ?? 0.12;
  const taper = o.taper ?? 0.25;
  const block = o.block ?? 0.55;
  const cap = o.cap ?? 0.9;
  const g = welded(new IcosahedronGeometry(1, o.detail ?? 4));
  const size = Math.max(w, h, d);
  displace(g, (v) => {
    // Squarer than a sphere.
    const sx = Math.sign(v.x) * Math.pow(Math.abs(v.x), block);
    const sy = Math.sign(v.y) * Math.pow(Math.abs(v.y), block);
    const sz = Math.sign(v.z) * Math.pow(Math.abs(v.z), block);
    const yn = sy * 0.5 + 0.5; // 0 bottom .. 1 top
    const band = yn * strata;
    const step = Math.floor(band) + Math.max(0, (band % 1) - 0.8) / 0.2;
    const k = (1 + (0.5 - yn) * taper) * (1 - inset * step * (1 / Math.max(1, strata - 1)) * 1.4);
    let x = sx * (w / 2) * k;
    let z = sz * (d / 2) * k;
    let y = yn * h;
    // Horizontal grooves and vertical fissures, scaled to the rock.
    const f = 2.4 / size;
    const n = fbm(x * f + seed, y * f * 2.6, z * f - seed, 4);
    const fis = noise3(x * f * 3, y * f * 0.6, z * f * 3 + seed);
    const r = 1 + n * 0.22 + Math.min(0, fis) * 0.12;
    x *= r;
    z *= r;
    y += n * h * 0.04;
    if (y > h * cap) y = h * cap + (y - h * cap) * 0.12 + fbm(x * 0.2, 0, z * 0.2, 2) * 0.4;
    if (y < 0) y = 0;
    v.set(x, y - Math.min(1.5, h * 0.05), z);
  });
  const c = creased(g, 52);
  const geo = new Geo();
  geo.add(c, 0xffffff, { paint: rockPaint(seed, o.moss ?? 0.8, 0, h) });
  const built = geo.build();
  return { geo: built, ledges: findLedges(built, Math.max(2.2, size * 0.09)) };
}

function findLedges(g: BufferGeometry, spacing: number): Vector3[] {
  const P = g.getAttribute('position') as BufferAttribute;
  const N = g.getAttribute('normal') as BufferAttribute;
  const out: Vector3[] = [];
  const v = new Vector3();
  for (let i = 0; i < P.count; i += 3) {
    if (N.getY(i) < 0.9) continue;
    v.fromBufferAttribute(P, i);
    if (v.y < 1) continue;
    let ok = true;
    for (const q of out)
      if (q.distanceToSquared(v) < spacing * spacing) {
        ok = false;
        break;
      }
    if (ok) out.push(v.clone());
  }
  return out;
}

/** A weathered boulder, base at y = 0. */
export function boulder(seed: number, r: number, moss = 0.6, detail = 2): BufferGeometry {
  const b = blob(r, detail, seed, 0.3, 1.1);
  displace(b, (v) => {
    v.y *= 0.72;
    if (v.y < -r * 0.3) v.y = -r * 0.3;
    v.y += r * 0.3;
  });
  const geo = new Geo();
  geo.add(creased(b, 50), 0xffffff, { paint: rockPaint(seed, moss, 0, r * 1.4) });
  return geo.build();
}
