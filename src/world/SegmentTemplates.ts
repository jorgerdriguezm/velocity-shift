import { CatmullRomCurve3, Color, Shape, Vector3, type BufferGeometry } from 'three';
import { Glow, type BiomePalette } from '../config/Palettes';
import { Tuning } from '../config/Tuning';
import { Rng } from '../core/MathUtil';
import { MultiBuilder, mix, tint, type DrawKey, type MatKey, type UVMode } from './GeometryKit';

/** A built mesh: merged geometry + the draw key of each group. */
export interface BuiltMesh {
  geometry: BufferGeometry;
  keys: DrawKey[];
}

/** A parked train placed on a siding (rendered with TrainFactory instances, GLB-swappable). */
export interface TrainSlot {
  x: number;
  /** Local distance from segment start to the rear of the first car. */
  z: number;
  cars: number;
}

/**
 * One reusable segment look, built once at load and referenced by pooled segments.
 * Local space: starts at z = 0 and extends to z = −length.
 * - `main`: every opaque surface (track, props, city, neon) on the atlas material → ONE draw call.
 * - `fx`: see-through glass and additive light pools → at most two more, and only up close.
 * Builders still sort parts into near / far / fx kits for readability; they are merged at the end.
 */
export interface SegmentTemplate {
  id: string;
  variant: SegmentVariant;
  main: BuiltMesh;
  fx: BuiltMesh;
  trains: TrainSlot[];
}

export type SegmentVariant = string;

const L = Tuning.world.segmentLength;
const LANES = Tuning.lanes.x;
export { L as SEG_LEN, LANES };

export interface Kit {
  near: MultiBuilder;
  far: MultiBuilder;
  fx: MultiBuilder;
  rng: Rng;
  p: BiomePalette;
  trains: TrainSlot[];
}

/** Atlas sub-rects. Canvas textures are flipY'd: canvas top → v = 1. */
export const graffitiRect = (i: number): UVMode => {
  const ox = (i % 2) * 0.5;
  const oy = Math.floor(i / 2) * 0.5;
  return { mode: 'rect', rect: [ox, 1 - (oy + 0.5), ox + 0.5, 1 - oy] };
};
export const signRect = (i: number): UVMode => {
  const ox = (i % 2) * 0.5;
  const oy = Math.floor(i / 2) * 0.5;
  return { mode: 'rect', rect: [ox, 1 - (oy + 0.5), ox + 0.5, 1 - oy] };
};

/** Rail cross-section (flat-bottom rail) — height 0.14 m. */
export function railShape(): Shape {
  const s = new Shape();
  const pts: [number, number][] = [
    [-0.065, 0],
    [0.065, 0],
    [0.065, 0.014],
    [0.012, 0.03],
    [0.012, 0.094],
    [0.034, 0.1],
    [0.036, 0.14],
    [-0.036, 0.14],
    [-0.034, 0.1],
    [-0.012, 0.094],
    [-0.012, 0.03],
    [-0.065, 0.014],
  ];
  s.moveTo(...pts[0]);
  for (let i = 1; i < pts.length; i++) s.lineTo(...pts[i]);
  s.closePath();
  return s;
}
export const RAIL = railShape();

export function track(k: Kit, x: number, density = 1): void {
  const { near, rng } = k;
  near.box('trackbed', 2.3, 0.04, L, x, -0.2, -L / 2, {
    ao: 0,
    uv: { mode: 'world', su: 1 / 2.3, sv: 0.25, ou: -(x - 1.15) / 2.3 },
  });
  const step = 1.3 / density;
  for (let z = 0.65; z < L; z += step) {
    const v = rng.range(0.85, 1.08);
    near.box('wood', 2.05, 0.13, 0.34, x + rng.range(-0.03, 0.03), -0.135, -z, {
      ry: rng.range(-0.025, 0.025),
      ao: 0.35,
      tint: new Color(v, v, v),
    });
  }
  for (const s of [-0.72, 0.72]) near.extrude('steel', RAIL, L, x + s, -0.08, 0, { uv: { mode: 'world', su: 1, sv: 0.25 }, ao: 0.2 });
}

/** Ballast bed, play lanes, and the wide ground plane. */
export function trackBed(k: Kit): void {
  const { near, far, p } = k;
  near.box('gravel', 10.6, 0.5, L, 0, -0.45, -L / 2, { ao: 0.1 });
  for (const lx of LANES) track(k, lx);
  far.box('gravel', 220, 0.2, L, 0, -0.75, -L / 2, { tint: p.c.ground, ao: 0, uv: { mode: 'world', su: 0.25, sv: 0.25 } });
}

/** Twin-tube arched catenary portal with truss bars, plinths, signal heads and sagging power cables. */
export function gantry(k: Kit, z: number): void {
  const { near, fx, rng, p } = k;
  const color = rng.chance(0.65) ? p.c.gantry : p.c.gantryAlt;
  const arch = (dz: number): CatmullRomCurve3 =>
    new CatmullRomCurve3([
      // Tall enough that a jump off a train roof (feet 6.3 m, head ≈ 8 m) never clips it.
      new Vector3(-5.3, -0.1, -z - dz),
      new Vector3(-5.25, 4.4, -z - dz),
      new Vector3(-4.5, 7.9, -z - dz),
      new Vector3(-2.4, 9.2, -z - dz),
      new Vector3(0, 9.5, -z - dz),
      new Vector3(2.4, 9.2, -z - dz),
      new Vector3(4.5, 7.9, -z - dz),
      new Vector3(5.25, 4.4, -z - dz),
      new Vector3(5.3, -0.1, -z - dz),
    ]);
  const a0 = arch(0);
  const a1 = arch(0.7);
  near.tube('paint', a0, 0.17, 48, 8, { tint: color, ao: 0 });
  near.tube('paint', a1, 0.13, 48, 8, { tint: color, ao: 0 });
  // Truss rungs between the two arches
  for (let i = 1; i < 12; i++) {
    const t = i / 12;
    const pa = a0.getPoint(t);
    const pb = a1.getPoint(t);
    const c = new CatmullRomCurve3([pa, pb]);
    near.tube('paint', c, 0.06, 1, 5, { tint: tint(color, 0.8), ao: 0 });
  }
  for (const sx of [-1, 1]) {
    near.rbox('concrete', 0.9, 0.7, 1.4, 0.12, sx * 5.3, 0.1, -z - 0.35, { ao: 0.3 });
    // Signal head
    near.rbox('paint', 0.36, 0.8, 0.3, 0.08, sx * 4.75, 5.0, -z + 0.15, { tint: p.c.post, ao: 0 });
    const sig = rng.chance(0.5) ? Glow.signal : Glow.signalGreen;
    fx.sphere('glow', 0.09, sx * 4.75, 5.18, -z + 0.31, { tint: sig, intensity: 3, ao: 0 }, 8, 6);
    fx.sphere('glow', 0.09, sx * 4.75, 4.88, -z + 0.31, { tint: tint(Glow.signalGreen, 0.15), intensity: 1, ao: 0 }, 8, 6);
    fx.glowDisc(0.35, sx * 4.75, 5.18, -z + 0.36, sig, { intensity: 0.5 });
  }
  // Power cables per lane, sagging to the next segment's gantry.
  for (const lx of [...LANES, -4.2, 4.2]) {
    const y = lx === -4.2 || lx === 4.2 ? 8.3 : 8.8;
    const c = new CatmullRomCurve3([
      new Vector3(lx, y, -z),
      new Vector3(lx, y - 0.32, -z - L * 0.25),
      new Vector3(lx, y - 0.45, -z - L * 0.5),
      new Vector3(lx, y - 0.32, -z - L * 0.75),
      new Vector3(lx, y, -z - L),
    ]);
    near.tube('metal', c, 0.022, 20, 3, { tint: p.c.post, ao: 0 });
  }
}

export function lampPost(k: Kit, x: number, z: number, h = 6.4): void {
  const { near, fx, p } = k;
  const side = Math.sign(x);
  near.cyl('paint', 0.09, 0.14, h, x, h / 2 - 0.2, -z, 10, { tint: p.c.post, ao: 0.2 });
  near.rbox('concrete', 0.5, 0.4, 0.5, 0.08, x, 0, -z, {});
  const arm = new CatmullRomCurve3([
    new Vector3(x, h - 0.9, -z),
    new Vector3(x, h - 0.1, -z),
    new Vector3(x - side * 0.6, h + 0.25, -z),
    new Vector3(x - side * 1.4, h + 0.05, -z),
  ]);
  near.tube('paint', arm, 0.06, 14, 6, { tint: p.c.post, ao: 0 });
  near.rbox('paint', 0.7, 0.18, 0.36, 0.07, x - side * 1.5, h - 0.05, -z, { tint: p.c.post, ao: 0 });
  fx.glowBox(0.56, 0.05, 0.26, x - side * 1.5, h - 0.16, -z, Glow.sodium, 3.2);
  fx.glowDisc(0.9, x - side * 1.5, h - 0.25, -z + 0.25, Glow.sodium, { intensity: 0.35 });
  fx.glowDisc(3.4, x - side * 1.6, -0.06, -z, Glow.sodium, { rx: -Math.PI / 2, intensity: 0.22 });
}

export function graffitiDecal(k: Kit, x: number, y: number, z: number, size: number, faceX: number): void {
  const i = k.rng.int(0, 3);
  k.near.box('graffiti', 0.02, size * 0.9, size * 1.3, x + faceX * 0.04, y, z, { uv: graffitiRect(i), ao: 0 });
}

export function sign(k: Kit, x: number, y: number, z: number, w: number, faceX: number, frame = true): void {
  const { near, fx, rng, p } = k;
  const i = rng.int(0, 3);
  fx.box('signs', 0.06, w / 2, w, x + faceX * 0.1, y, z, { uv: signRect(i), ao: 0 });
  if (frame) near.rbox('paint', 0.2, w / 2 + 0.3, w + 0.3, 0.06, x, y, z, { tint: p.c.post, ao: 0 });
}

export function tree(k: Kit, x: number, z: number, scale = 1, y = 0): void {
  const { near, rng, p } = k;
  const h = rng.range(2.2, 3.4) * scale;
  near.cyl('bark', 0.12 * scale, 0.2 * scale, h + 0.3, x, y + h / 2 - 0.15, -z, 7, { tint: p.c.bark, ao: 0.4 });
  const leaf = rng.pick([p.c.leafA, p.c.leafB, p.c.leafC]);
  const n = rng.int(3, 5);
  for (let i = 0; i < n; i++) {
    const r = rng.range(0.9, 1.5) * scale;
    near.ico('foliage', r, x + rng.range(-0.8, 0.8) * scale, y + h + rng.range(-0.2, 1.1) * scale, -z + rng.range(-0.8, 0.8) * scale, {
      tint: tint(leaf, rng.range(0.85, 1.1)),
      ao: 0.45,
      sy: rng.range(0.8, 1.05),
    });
  }
}

export function bush(k: Kit, x: number, z: number, y = 0): void {
  const { near, rng, p } = k;
  const leaf = rng.pick([p.c.leafA, p.c.leafB]);
  for (let i = 0; i < 3; i++) {
    near.ico('foliage', rng.range(0.45, 0.8), x + rng.range(-0.7, 0.7), y + 0.22, -z + rng.range(-0.7, 0.7), { tint: leaf, ao: 0.5, sy: 0.7 });
  }
}

// ---------------------------------------------------------------- city

/** Roof anchor of a placed building (for stringing wires between rooftops). */
export interface Roof {
  x: number;
  y: number;
  z: number;
}

export function building(k: Kit, side: number, xInner: number, zc: number, w: number, d: number, h: number, tone: Color, style: 'facadeA' | 'facadeB'): Roof {
  const { far, fx, rng, p } = k;
  const cx = side * (xInner + w / 2);
  far.box(style, w, h, d, cx, h / 2 - 0.6, -zc, {
    tint: tone,
    ao: 0.3,
    uv: { mode: 'world', su: 1 / 12, sv: 1 / 12, ou: rng.int(0, 3) * 0.25, ov: 0.6 / 12 },
  });
  // Cornice / roof cap
  far.box('roof', w + 0.5, 0.45, d + 0.5, cx, h - 0.6 + 0.22, -zc, { tint: p.c.roofTint, ao: 0 });
  const top = h - 0.6 + 0.45;
  const roll = rng.next();
  if (roll < 0.25 && w < 11) {
    // Gabled roof
    const rh = rng.range(1.8, 3.2);
    const s = new Shape();
    s.moveTo(-w / 2, 0);
    s.lineTo(w / 2, 0);
    s.lineTo(0, rh);
    s.closePath();
    far.extrude('roof', s, d, cx, top, -zc + d / 2, { tint: p.c.terracotta, uv: { mode: 'world', su: 0.5, sv: 0.5 } });
  } else if (roll < 0.5) {
    // Water tower on legs
    const tx = cx + rng.range(-w / 4, w / 4);
    const tz = -zc + rng.range(-d / 4, d / 4);
    for (const [lx, lz] of [
      [-0.7, -0.7],
      [0.7, -0.7],
      [-0.7, 0.7],
      [0.7, 0.7],
    ]) {
      far.cyl('paint', 0.06, 0.06, 2, tx + lx, top + 1, tz + lz, 5, { tint: p.c.post, ao: 0 });
    }
    far.cyl('bark', 1.15, 1.15, 2.2, tx, top + 3.1, tz, 12, { tint: p.c.bark, ao: 0.3 });
    far.cyl('roof', 0.08, 1.3, 1, tx, top + 4.7, tz, 12, { tint: p.c.roofTint, ao: 0 });
  } else if (roll < 0.72) {
    // Rooftop billboard facing the track
    const bw = Math.min(w * 0.8, 7);
    far.cyl('paint', 0.08, 0.08, 2, cx - side * 0.5, top + 1, -zc - bw * 0.3, 5, { tint: p.c.post });
    far.cyl('paint', 0.08, 0.08, 2, cx - side * 0.5, top + 1, -zc + bw * 0.3, 5, { tint: p.c.post });
    sign(k, cx - side * 0.5, top + 2 + bw / 4, -zc, bw, -side);
  }
  // Antenna + AC units
  if (rng.chance(0.55)) {
    const ah = rng.range(3, 7);
    const ax = cx + rng.range(-w / 3, w / 3);
    const az = -zc + rng.range(-d / 3, d / 3);
    far.cyl('metal', 0.05, 0.09, ah, ax, top + ah / 2, az, 5, { ao: 0 });
    fx.sphere('glow', 0.12, ax, top + ah, az, { tint: Glow.signal, intensity: 4, ao: 0 }, 6, 4);
  }
  for (let i = rng.int(0, 2); i > 0; i--) {
    far.rbox('metal', rng.range(1, 1.6), 0.8, rng.range(1, 1.4), 0.1, cx + rng.range(-w / 3, w / 3), top + 0.4, -zc + rng.range(-d / 3, d / 3), { ao: 0.3 });
  }
  // Rooftop clutter for a varied skyline: turbine vents, a stair bulkhead, a chimney stack.
  for (let i = rng.int(0, 3); i > 0; i--) {
    const vx = cx + rng.range(-w / 3, w / 3);
    const vz = -zc + rng.range(-d / 3, d / 3);
    const vh = rng.range(0.6, 1.3);
    far.cyl('metal', 0.2, 0.26, vh, vx, top + vh / 2, vz, 8, { ao: 0.2 });
    far.ico('metal', 0.34, vx, top + vh + 0.1, vz, { ao: 0, sy: 0.7 });
  }
  if (rng.chance(0.4) && w > 8) {
    const bx = cx + side * rng.range(0.5, w / 4);
    const bz = -zc + rng.range(-d / 4, d / 4);
    far.box('brick', 2.4, 2.6, 2.8, bx, top + 1.3, bz, { tint: tint(tone, 0.8), ao: 0.25 });
    far.box('roof', 2.8, 0.2, 3.2, bx, top + 2.7, bz, { tint: p.c.roofTint, ao: 0 });
  }
  if (rng.chance(0.3)) {
    const ch = rng.range(2.2, 4.2);
    far.box('brick', 0.9, ch, 0.9, cx + side * (w / 2 - 0.9), top + ch / 2, -zc + rng.range(-d / 3, d / 3), { tint: p.c.terracotta, ao: 0.2 });
  }
  // Neon blade sign on the track-facing facade
  if (rng.chance(0.3) && h > 12) {
    const c = rng.pick([Glow.neonMagenta, Glow.neonCyan, Glow.sodium]);
    const sx = side * xInner - side * 0.4;
    const sy = rng.range(5, h - 5);
    const sz = -zc + rng.range(-d / 3, d / 3);
    far.rbox('paint', 0.5, 5.2, 1.1, 0.15, sx, sy, sz, { tint: p.c.post, ao: 0 });
    fx.glowBox(0.1, 4.6, 0.12, sx - side * 0.28, sy, sz - 0.4, c, 2.2);
    fx.glowBox(0.1, 4.6, 0.12, sx - side * 0.28, sy, sz + 0.4, c, 2.2);
  }
  return { x: side * (xInner + 0.6), y: top, z: -zc };
}

/** A sagging cable between two points (rooftop wires, cross-track catenary spans). */
function wire(k: Kit, ax: number, ay: number, az: number, bx: number, by: number, bz: number, sag: number): void {
  const c = new CatmullRomCurve3([
    new Vector3(ax, ay, az),
    new Vector3(ax + (bx - ax) * 0.25, ay + (by - ay) * 0.25 - sag * 0.75, az + (bz - az) * 0.25),
    new Vector3((ax + bx) / 2, (ay + by) / 2 - sag, (az + bz) / 2),
    new Vector3(ax + (bx - ax) * 0.75, ay + (by - ay) * 0.75 - sag * 0.75, az + (bz - az) * 0.75),
    new Vector3(bx, by, bz),
  ]);
  k.far.tube('metal', c, 0.035, 12, 3, { tint: k.p.c.post, ao: 0 });
}

export function city(k: Kit, nearInner: number): void {
  const { rng, p, far } = k;
  const tones = [p.c.terracotta, p.c.teal, p.c.lavender, p.c.mustard, p.c.rose, p.c.sky, p.c.wallWarm];
  const roofs: Roof[][] = [[], []];
  for (const side of [-1, 1]) {
    const row = roofs[side < 0 ? 0 : 1];
    let z = rng.range(0, 3);
    while (z < L - 2) {
      const d = Math.min(rng.range(8, 14), L - z);
      if (d > 3) {
        row.push(building(k, side, nearInner + rng.range(0, 2.5), z + d / 2, rng.range(7, 12), d, rng.range(10, 32), rng.pick(tones), rng.chance(0.55) ? 'facadeA' : 'facadeB'));
      }
      z += d + rng.range(0.6, 2.5);
    }
    // Service wires looping from parapet to parapet along the street front.
    for (let i = 1; i < row.length; i++) {
      const a = row[i - 1];
      const b = row[i];
      wire(k, a.x, a.y + 0.5, a.z, b.x, b.y + 0.5, b.z, 0.9 + Math.abs(a.y - b.y) * 0.08);
    }
    let fz = rng.range(0, 8);
    while (fz < L - 4) {
      const d = Math.min(rng.range(10, 18), L - fz);
      const h = rng.range(35, 85);
      const w = rng.range(10, 18);
      far.box('facadeB', w, h, d, side * (rng.range(48, 66) + w / 2), h / 2 - 1, -(fz + d / 2), {
        tint: mix(p.c.skyline, p.fog, rng.range(0.1, 0.4)),
        ao: 0.4,
        uv: { mode: 'world', su: 1 / 12, sv: 1 / 12 },
      });
      fz += d + rng.range(3, 9);
    }
  }
  // Catenary spans strung across the tracks between facing rooftops — always well above the
  // gantries (9.5 m) and any roof-top jump arc.
  const n = Math.min(roofs[0].length, roofs[1].length);
  for (let i = 0; i < n; i += 2) {
    const a = roofs[0][i];
    const b = roofs[1][i];
    if (Math.min(a.y, b.y) < 15) continue;
    wire(k, a.x, a.y + 0.3, a.z, b.x, b.y + 0.3, b.z, 1.6);
  }
}

// ---------------------------------------------------------------- variants

/** Platform profile with a rounded curb nose and recessed toe (x grows outward from the track). */
function platformShape(side: number): Shape {
  const s = new Shape();
  const X = (x: number): number => x * side;
  s.moveTo(X(5.45), -0.3);
  s.lineTo(X(9.4), -0.3);
  s.lineTo(X(9.4), 0.9);
  s.lineTo(X(5.5), 0.9);
  s.quadraticCurveTo(X(5.18), 0.9, X(5.18), 0.62);
  s.lineTo(X(5.18), 0.2);
  s.lineTo(X(5.45), 0.06);
  s.closePath();
  return s;
}

function canopyShape(side: number): Shape {
  const s = new Shape();
  const X = (x: number): number => x * side;
  s.moveTo(X(5.4), 5.5);
  s.quadraticCurveTo(X(7.6), 6.6, X(10.2), 5.9);
  s.lineTo(X(10.2), 6.15);
  s.quadraticCurveTo(X(7.6), 6.9, X(5.4), 5.75);
  s.closePath();
  return s;
}

function variantPlatform(k: Kit): void {
  const { near, fx, rng, p } = k;
  for (const side of [-1, 1]) {
    near.extrude('concrete', platformShape(side), L, 0, 0, 0, { tint: p.c.platform, ao: 0.2 });
    near.box('tiles', 3.4, 0.04, L, side * 7.65, 0.92, -L / 2, { ao: 0 });
    near.box('stripes', 0.5, 0.05, L, side * 5.68, 0.925, -L / 2, {
      ao: 0,
      uv: { mode: 'world', su: 2, sv: 0.25, ou: -(side * 5.68 - 0.25) * 2 },
    });
    // Back wall (brick) with graffiti + neon ads
    near.box('brick', 0.6, 5.2, L, side * 9.7, 2.6, -L / 2, { tint: p.c.wallWarm, ao: 0.35 });
    for (let z = 3; z < L - 3; z += rng.range(7, 12)) {
      if (rng.chance(0.55)) graffitiDecal(k, side * 9.4, rng.range(2.2, 3.0), -z, rng.range(2.2, 3.2), -side);
      else sign(k, side * 9.35, 3.2, -z, 4, -side);
    }
    // Canopy on rounded pillars
    near.extrude('roof', canopyShape(side), L, 0, 0, 0, { tint: p.c.roofTint, ao: 0, uv: { mode: 'world', su: 0.25, sv: 0.25 } });
    for (let z = 4; z < L; z += 10) {
      near.cyl('paint', 0.16, 0.2, 5.0, side * 7.8, 3.4, -z, 12, { tint: p.c.gantry, ao: 0.3 });
      near.cyl('paint', 0.3, 0.2, 0.35, side * 7.8, 5.9, -z, 12, { tint: p.c.gantry, ao: 0 });
      near.rbox('concrete', 0.6, 0.3, 0.6, 0.1, side * 7.8, 1.05, -z, { ao: 0.2 });
      fx.glowBox(1.8, 0.06, 0.22, side * 7.2, 5.72, -z - 5, Glow.window, 2.6);
      fx.glowDisc(2.5, side * 7.2, 0.95, -z - 5, Glow.window, { rx: -Math.PI / 2, intensity: 0.16 });
    }
    // Benches + vending machines
    for (let z = rng.range(3, 8); z < L - 3; z += rng.range(9, 16)) {
      if (rng.chance(0.6)) {
        near.rbox('paint', 0.5, 0.12, 2.0, 0.05, side * 8.9, 1.38, -z, { tint: p.c.bench, ao: 0 });
        near.rbox('paint', 0.1, 0.5, 2.0, 0.04, side * 9.15, 1.65, -z, { tint: p.c.bench, ao: 0 });
        near.cyl('metal', 0.04, 0.04, 0.45, side * 8.9, 1.12, -z - 0.8, 6, {});
        near.cyl('metal', 0.04, 0.04, 0.45, side * 8.9, 1.12, -z + 0.8, 6, {});
      } else {
        near.rbox('paint', 0.9, 1.9, 1.1, 0.12, side * 8.95, 1.85, -z, { tint: p.c.vending, ao: 0.2 });
        fx.glowBox(0.04, 1.1, 0.8, side * 8.48, 2.05, -z, Glow.windowCool, 2.2);
      }
    }
  }
  city(k, 11);
}

function variantYard(k: Kit): void {
  const { near, rng, p } = k;
  for (const side of [-1, 1]) {
    for (const sx of [7.4, 11.6]) track(k, side * sx, 0.7);
    // Parked commuter train on the inner siding (separate instances so a GLB can replace it)
    if (rng.chance(0.7)) k.trains.push({ x: side * 7.4, z: rng.range(2, 8), cars: rng.chance(0.5) ? 2 : 3 });
    // Graffiti-bombed freight boxcars on the outer siding
    let z = rng.range(0, 6);
    while (z < L - 11) {
      const len = rng.range(9, 11);
      const body = rng.pick([p.c.freightA, p.c.freightB, p.c.freightC, p.c.freightD]);
      const zc = -(z + len / 2);
      near.box('paint', 2.7, 2.9, len, side * 11.6, 1.85, zc, { tint: body, ao: 0.4 });
      near.box('paint', 2.85, 0.2, len + 0.2, side * 11.6, 3.35, zc, { tint: tint(body, 0.7), ao: 0 });
      near.box('graffiti', 0.02, 2.4, Math.min(len * 0.6, 5.5), side * 11.6 - side * 1.37, 1.9, zc + rng.range(-1.5, 1.5), { uv: graffitiRect(rng.int(0, 3)), ao: 0 });
      for (const wz of [zc - len / 2 + 1.5, zc + len / 2 - 1.5]) {
        near.rbox('metal', 2.2, 0.5, 2.0, 0.15, side * 11.6, 0.2, wz, { tint: p.c.post, ao: 0 });
      }
      z += len + rng.range(1.5, 6);
    }
    // Fence + foliage beyond
    for (let fz = 0; fz < L; fz += 4) near.cyl('paint', 0.05, 0.05, 2.4, side * 14, 1.0, -fz, 6, { tint: p.c.post, ao: 0 });
    for (const fy of [0.6, 2.1]) {
      near.tube('paint', new CatmullRomCurve3([new Vector3(side * 14, fy, 0), new Vector3(side * 14, fy, -L)]), 0.035, 16, 4, { tint: p.c.post, ao: 0 });
    }
    for (let tz = rng.range(0, 6); tz < L; tz += rng.range(6, 11)) tree(k, side * rng.range(15.5, 19), tz, rng.range(0.9, 1.3));
    lampPost(k, side * 5.7, 8);
    lampPost(k, side * 5.7, 28);
  }
  city(k, 21);
}

function bridgeShape(): Shape {
  const s = new Shape();
  s.moveTo(-42, -0.6);
  s.lineTo(-6.3, -0.6);
  s.lineTo(-6.3, 4.6);
  s.absarc(0, 4.6, 6.3, Math.PI, 0, true);
  s.lineTo(6.3, -0.6);
  s.lineTo(42, -0.6);
  s.lineTo(42, 11.2);
  s.lineTo(-42, 11.2);
  s.closePath();
  // Small arched relief windows in the spandrels
  for (const cx of [-14, -10.5, 10.5, 14]) {
    const h = new Shape();
    h.moveTo(cx - 1, 3);
    h.lineTo(cx + 1, 3);
    h.lineTo(cx + 1, 6.5);
    h.absarc(cx, 6.5, 1, 0, Math.PI, false);
    h.closePath();
    s.holes.push(h);
  }
  return s;
}
const BRIDGE = bridgeShape();

function variantOverpass(k: Kit): void {
  const { near, fx, rng, p } = k;
  const bz = rng.range(14, 24);
  near.extrude('concrete', BRIDGE, 6, 0, 0, -bz + 3, { tint: p.c.wall, bevel: 0.12, ao: 0.15, uv: { mode: 'world', su: 0.25, sv: 0.25 } });
  near.box('paint', 84, 0.9, 0.35, 0, 11.6, -bz + 2.9, { tint: p.c.gantryAlt, ao: 0 });
  // Keystone lights around the arch and graffiti on the face
  for (let a = 0.12; a < Math.PI; a += Math.PI / 9) {
    const x = Math.cos(a) * 6.55;
    const y = 4.6 + Math.sin(a) * 6.55;
    fx.sphere('glow', 0.1, x, y, -bz + 3.15, { tint: Glow.window, intensity: 3, ao: 0 }, 6, 4);
  }
  for (const gx of [-12.2, 12.2]) {
    k.near.box('graffiti', 3.4, 2.6, 0.02, gx, 1.8, -bz + 3.05, { uv: graffitiRect(rng.int(0, 3)), ao: 0 });
  }
  for (const lx of LANES) fx.glowDisc(2.2, lx, -0.05, -bz + 1, Glow.windowCool, { rx: -Math.PI / 2, intensity: 0.18 });
  for (const side of [-1, 1]) {
    near.rbox('concrete', 0.7, 1.4, 6, 0.2, side * 5.75, 0.5, -6, { tint: p.c.wall, ao: 0.4 });
    near.rbox('concrete', 0.7, 1.4, 6, 0.2, side * 5.75, 0.5, -L + 6, { tint: p.c.wall, ao: 0.4 });
    lampPost(k, side * 6.6, rng.range(2, 6));
    for (let z = 2; z < L; z += rng.range(7, 12)) bush(k, side * rng.range(7, 9), z);
  }
  city(k, 12);
}

function retainingShape(side: number): Shape {
  const s = new Shape();
  const X = (x: number): number => x * side;
  s.moveTo(X(5.4), -0.3);
  s.lineTo(X(5.55), 4.6);
  s.quadraticCurveTo(X(5.55), 5.0, X(5.9), 5.0);
  s.lineTo(X(7.2), 5.0);
  s.lineTo(X(7.2), -0.3);
  s.closePath();
  return s;
}

function variantCutting(k: Kit): void {
  const { near, fx, rng, p } = k;
  for (const side of [-1, 1]) {
    near.extrude('concrete', retainingShape(side), L, 0, 0, 0, { tint: p.c.wall, ao: 0.35 });
    for (let z = 3; z < L; z += 8) {
      near.rbox('concrete', 0.55, 4.4, 0.8, 0.15, side * 5.2, 2.1, -z, { tint: tint(p.c.wall, 0.9), ao: 0.3 });
      graffitiDecal(k, side * 5.48, rng.range(2.2, 2.8), -z - 4, rng.range(2.6, 3.4), -side);
    }
    fx.glowBox(0.09, 0.09, L, side * 5.62, 4.75, -L / 2, side < 0 ? Glow.neonMagenta : Glow.neonCyan, 2.2);
    // Planted terrace behind the wall crown (wall top = 5.0): the foliage roots into this bed
    // instead of hovering over the gap between the wall and the buildings.
    const TERRACE_Y = 4.9;
    near.box('gravel', 8.2, 0.5, L, side * 11.2, TERRACE_Y - 0.25, -L / 2, { tint: mix(p.c.leafB, p.c.ground, 0.55), ao: 0.2, uv: { mode: 'world', su: 0.25, sv: 0.25 } });
    near.rbox('concrete', 0.3, 0.55, L, 0.08, side * 7.3, TERRACE_Y + 0.12, -L / 2, { tint: tint(p.c.wall, 0.85), ao: 0.2 });
    for (let tz = rng.range(0, 5); tz < L; tz += rng.range(5, 9)) {
      if (rng.chance(0.6)) tree(k, side * rng.range(8.6, 10.8), tz, rng.range(0.8, 1.1), TERRACE_Y);
      else bush(k, side * rng.range(8, 9.6), tz, TERRACE_Y);
    }
  }
  city(k, 12);
}

const BUILDERS: Record<SegmentVariant, (k: Kit) => void> = {
  platform: variantPlatform,
  yard: variantYard,
  overpass: variantOverpass,
  cutting: variantCutting,
};

export function newKit(seed: number, palette: BiomePalette): Kit {
  return { near: new MultiBuilder(), far: new MultiBuilder(), fx: new MultiBuilder(), rng: new Rng(seed), p: palette, trains: [] };
}

export function finishKit(k: Kit, variant: SegmentVariant, seed: number): SegmentTemplate {
  const seeThrough = (m: MatKey): boolean => m === 'glass' || m === 'additive';
  const fx = new MultiBuilder().absorb(k.near, seeThrough).absorb(k.far, seeThrough).absorb(k.fx, seeThrough);
  const main = k.near.absorb(k.far).absorb(k.fx);
  return { id: `${variant}-${seed}`, variant, main: main.build(), fx: fx.build(), trains: k.trains };
}

/** Build `perVariant` seeded templates for each variant of a district. */
export function buildTemplates(
  palette: BiomePalette,
  builders: Record<string, (k: Kit) => void>,
  seed0: number,
  perVariant = 2,
): SegmentTemplate[] {
  const out: SegmentTemplate[] = [];
  let seed = seed0;
  for (const [v, build] of Object.entries(builders)) {
    for (let i = 0; i < perVariant; i++) {
      const s = seed++ * 7919;
      const k = newKit(s, palette);
      build(k);
      out.push(finishKit(k, v, s));
    }
  }
  return out;
}

/** Metro Yard (dusk): ballast & rails, stations, sidings, bridges, cuttings under catenary gantries. */
export function buildMetroTemplates(palette: BiomePalette): SegmentTemplate[] {
  const wrapped: Record<string, (k: Kit) => void> = {};
  for (const [v, b] of Object.entries(BUILDERS)) {
    wrapped[v] = (k) => {
      trackBed(k);
      b(k);
      gantry(k, 1);
    };
  }
  return buildTemplates(palette, wrapped, 1337);
}
