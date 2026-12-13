import { BoxGeometry, Color, CylinderGeometry, ExtrudeGeometry, LatheGeometry, Path, PlaneGeometry, Shape, SphereGeometry, TorusGeometry, Vector2, type BufferGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Geo } from '../render/Geo';
import { displace, welded } from './Kit';
import { fbm, noise3, rand } from './Noise';

export const STONE = {
  pave: [0xdccaa4, 0xd4c19b, 0xe2d2b0, 0xcfbea0, 0xd9c49a] as const,
  mortar: 0x7d6c56,
  sett: 0xa08a6c,
  ashlar: 0xd8c5a0,
  ashlarWarm: 0xdcc296,
  ashlarDark: 0xb39c78,
  trim: 0xe7d8b6,
  brass: 0xb88a36,
  brassDark: 0x7a5522,
} as const;
const _t = new Color();

/** Darken side faces of small stones so every joint reads, without any texture. */
const jointShade = (base: number, k: number) => (_x: number, _y: number, _z: number, _nx: number, ny: number, _nz: number, out: Color): void => {
  out.setHex(base).multiplyScalar(k * (ny > 0.6 ? 1 : 0.72));
};

/** Ageing for masonry: damp, darker feet and moss streaks below ledges. */
export const weather = (baseY: number, h: number, seed = 0) => (x: number, y: number, z: number, _nx: number, ny: number, _nz: number, out: Color): void => {
  const foot = Math.max(0, 1 - (y - baseY) / Math.max(0.5, h * 0.3));
  out.multiplyScalar(1 - foot * 0.22);
  const n = noise3(x * 0.6 + seed, y * 0.25, z * 0.6);
  if (n > 0.25) out.lerp(_t.setHex(0x6f7a4a), Math.min(0.5, (n - 0.25) * 1.6) * (ny > 0.5 ? 1 : 0.6));
};

export interface DeckTile {
  paving: BufferGeometry;
  trim: BufferGeometry;
  /** The same stones for the middle distance: flat tops instead of bevelled blocks, simpler balusters. */
  pavingMid: BufferGeometry;
  trimMid: BufferGeometry;
}

export const TILE = 4;
export const DECK_HALF = 3.3;

const flat = (w: number, d: number): BufferGeometry => new PlaneGeometry(w, d).rotateX(-Math.PI / 2);

/**
 * Four metres of path: individually cut limestone pavers in running courses on a mortar bed, three
 * lane fields separated by rows of darker setts (the lanes read from the stone itself — no paint),
 * with either garden kerbs or the viaduct's balustrade, cornice and corbels along the edges.
 *
 * Each tile is laid once and written out at two levels of detail from the same stones, colours and
 * heights: bevelled blocks for the stretch under the runner, and from ~40 m on their flat tops over
 * the same mortar bed, which at that range is the same picture for a thirtieth of the triangles.
 */
export function deckTile(seed: number, kind: 'garden' | 'bridge' | 'terrace'): DeckTile {
  const r = rand(seed);
  const pave = new Geo();
  const trim = new Geo();
  const paveM = new Geo();
  const trimM = new Geo();
  for (const g of [pave, paveM]) g.add(new BoxGeometry(DECK_HALF * 2 + 0.1, 0.4, TILE), STONE.mortar, { at: [0, -0.22, 0] });
  const fields: [number, number][] = [
    [-DECK_HALF, -1.08],
    [-0.92, 0.92],
    [1.08, DECK_HALF],
  ];
  let z = -TILE / 2;
  while (z < TILE / 2 - 0.05) {
    const dz = Math.min(TILE / 2 - z, 0.5 + r() * 0.38);
    for (const [x0, x1] of fields) {
      let x = x0;
      const off = r() * 0.5;
      let first = true;
      while (x < x1 - 0.05) {
        let w = first ? 0.35 + off : 0.55 + r() * 0.6;
        first = false;
        if (x1 - (x + w) < 0.35) w = x1 - x;
        const col = STONE.pave[Math.floor(r() * STONE.pave.length)];
        const k = 0.93 + r() * 0.1;
        const top = (r() - 0.5) * 0.012;
        pave.add(new RoundedBoxGeometry(w - 0.03, 0.16, dz - 0.03, 1, 0.022), col, { at: [x + w / 2, -0.08 + top, z + dz / 2], paint: jointShade(col, k) });
        paveM.add(flat(w - 0.05, dz - 0.05), col, { at: [x + w / 2, top, z + dz / 2], paint: jointShade(col, k) });
        x += w;
      }
    }
    z += dz;
  }
  // Setts between the lanes.
  for (const sx of [-1, 1])
    for (let i = 0; i < 24; i++) {
      const zz = -TILE / 2 + (i + 0.5) * (TILE / 24);
      const k = 0.88 + r() * 0.16;
      pave.add(new RoundedBoxGeometry(0.15, 0.12, TILE / 24 - 0.025, 1, 0.02), STONE.sett, { at: [sx * 1.0, -0.075, zz], paint: jointShade(STONE.sett, k) });
      if (i % 2 === 0) paveM.add(flat(0.14, TILE / 12 - 0.03), STONE.sett, { at: [sx * 1.0, -0.014, zz + TILE / 48], paint: jointShade(STONE.sett, k * 0.94) });
    }

  if (kind === 'garden') {
    // Kerb: long low stones a little proud of the paving, then the lawn.
    for (const sx of [-1, 1]) {
      let zz = -TILE / 2;
      while (zz < TILE / 2 - 0.05) {
        const l = Math.min(TILE / 2 - zz, 0.9 + r() * 0.6);
        trim.add(new RoundedBoxGeometry(0.34, 0.36, l - 0.03, 1, 0.04), STONE.ashlar, { at: [sx * (DECK_HALF + 0.17), -0.1, zz + l / 2], paint: weather(-0.28, 0.36, seed) });
        trimM.add(new BoxGeometry(0.33, 0.36, l - 0.04), STONE.ashlar, { at: [sx * (DECK_HALF + 0.17), -0.1, zz + l / 2], paint: weather(-0.28, 0.36, seed) });
        zz += l;
      }
    }
  } else {
    // Viaduct / terrace edge: plinth, vase balusters, pedestal and handrail; cornice and corbels under.
    for (const sx of [-1, 1]) {
      const xb = sx * (DECK_HALF + 0.38);
      for (const g of [trim, trimM]) {
        g.add(new BoxGeometry(0.62, 0.22, TILE), STONE.ashlar, { at: [xb, 0.05, 0], paint: weather(-0.1, 1, seed) });
        g.add(new BoxGeometry(0.42, 0.14, TILE), STONE.trim, { at: [xb, 1.02, 0] });
        g.add(new BoxGeometry(0.5, 0.06, TILE), STONE.trim, { at: [xb, 0.93, 0] });
        g.add(new BoxGeometry(0.56, 1.05, 0.56), STONE.ashlarWarm, { at: [xb, 0.6, -TILE / 2 + 0.32], paint: weather(0.1, 1.1, seed) });
        g.add(new BoxGeometry(0.66, 0.1, 0.66), STONE.trim, { at: [xb, 1.14, -TILE / 2 + 0.32] });
      }
      for (let i = 0; i < 10; i++) {
        const zz = -TILE / 2 + 0.82 + i * 0.335;
        trim.add(baluster(), STONE.trim, { at: [xb, 0.16, zz], paint: weather(0.1, 0.8, i) });
        trimM.add(baluster(5, true), STONE.trim, { at: [xb, 0.16, zz], paint: weather(0.1, 0.8, i) });
      }
      if (kind === 'bridge') {
        for (const g of [trim, trimM]) {
          g.add(new BoxGeometry(0.85, 0.9, TILE), STONE.ashlar, { at: [sx * (DECK_HALF + 0.42), -0.52, 0], paint: weather(-1, 1, seed) });
          g.add(new BoxGeometry(0.24, 0.2, TILE), STONE.trim, { at: [sx * (DECK_HALF + 0.92), -0.12, 0] });
          g.add(new BoxGeometry(0.16, 0.14, TILE), STONE.ashlar, { at: [sx * (DECK_HALF + 0.88), -0.3, 0] });
          for (let i = 0; i < 4; i++) g.add(new BoxGeometry(0.42, 0.34, 0.36), STONE.ashlarDark, { at: [sx * (DECK_HALF + 0.72), -1.08, -TILE / 2 + 0.5 + i], top: STONE.ashlar });
        }
      }
    }
  }
  return { paving: pave.build(), trim: trim.build(), pavingMid: paveM.build(), trimMid: trimM.build() };
}

/**
 * The far level: one tile's worth of path as a handful of faces in the stones' average tones.
 * Used past ~120 m, where a paver is smaller than a pixel.
 */
export function deckFar(kind: 'garden' | 'bridge'): { paving: BufferGeometry; trim: BufferGeometry } {
  const pave = new Geo();
  const trim = new Geo();
  const avg = new Color(0, 0, 0);
  for (const c of STONE.pave) avg.add(_t.setHex(c));
  avg.multiplyScalar(0.98 / STONE.pave.length).lerp(_t.setHex(STONE.mortar), 0.07);
  const tone = (c: Color, k: number) => (_x: number, _y: number, _z: number, _nx: number, ny: number, _nz: number, out: Color): void => {
    out.copy(c).multiplyScalar(k * (ny > 0.6 ? 1 : 0.72));
  };
  pave.add(new BoxGeometry(DECK_HALF * 2 + 0.1, 0.4, TILE), STONE.mortar, { at: [0, -0.222, 0] });
  for (const [x0, x1] of [
    [-DECK_HALF, -1.08],
    [-0.92, 0.92],
    [1.08, DECK_HALF],
  ])
    pave.add(flat(x1 - x0, TILE), 0xffffff, { at: [(x0 + x1) / 2, 0, 0], paint: tone(avg, 1) });
  for (const sx of [-1, 1]) pave.add(flat(0.15, TILE), STONE.sett, { at: [sx * 1.0, -0.012, 0], paint: jointShade(STONE.sett, 0.92) });
  for (const sx of [-1, 1]) {
    if (kind === 'garden') {
      trim.add(new BoxGeometry(0.33, 0.36, TILE), STONE.ashlar, { at: [sx * (DECK_HALF + 0.17), -0.1, 0] });
      continue;
    }
    const xb = sx * (DECK_HALF + 0.38);
    trim.add(new BoxGeometry(0.62, 0.22, TILE), STONE.ashlar, { at: [xb, 0.05, 0] });
    trim.add(new BoxGeometry(0.44, 0.17, TILE), STONE.trim, { at: [xb, 1.01, 0] });
    // The balusters, read as the half-open screen they average to.
    trim.add(new BoxGeometry(0.1, 0.74, TILE), STONE.trim, { at: [xb, 0.53, 0], paint: (_x, _y, _z, _nx, _ny, _nz, out) => void out.multiplyScalar(0.74) });
    trim.add(new BoxGeometry(0.56, 1.1, 0.56), STONE.ashlarWarm, { at: [xb, 0.62, -TILE / 2 + 0.32] });
    trim.add(new BoxGeometry(0.85, 0.9, TILE), STONE.ashlar, { at: [sx * (DECK_HALF + 0.42), -0.52, 0] });
    trim.add(new BoxGeometry(0.42, 0.34, TILE), STONE.ashlarDark, { at: [sx * (DECK_HALF + 0.72), -1.08, 0], paint: (_x, _y, _z, _nx, _ny, _nz, out) => void out.multiplyScalar(1.12) });
  }
  return { paving: pave.build(), trim: trim.build() };
}

function baluster(sides = 8, simple = false): BufferGeometry {
  if (simple) {
    const q = [
      [0.12, 0],
      [0.09, 0.1],
      [0.13, 0.28],
      [0.055, 0.6],
      [0.1, 0.72],
    ].map(([a, b]) => new Vector2(a, b));
    return new LatheGeometry(q, sides);
  }
  const p = [
    [0.0, 0],
    [0.12, 0],
    [0.12, 0.06],
    [0.08, 0.1],
    [0.13, 0.28],
    [0.11, 0.42],
    [0.06, 0.55],
    [0.05, 0.62],
    [0.09, 0.66],
    [0.1, 0.72],
    [0.0, 0.72],
  ].map(([a, b]) => new Vector2(a, b));
  return new LatheGeometry(p, sides);
}

/** A run of balustrade `len` long along Z, base at y = 0 (terraces). */
export function balustrade(len: number, seed: number): BufferGeometry {
  const g = new Geo();
  g.add(new BoxGeometry(0.62, 0.22, len), STONE.ashlar, { at: [0, 0.11, 0], paint: weather(0, 1, seed) });
  g.add(new BoxGeometry(0.44, 0.14, len), STONE.trim, { at: [0, 1.08, 0] });
  const n = Math.floor(len / 0.335);
  for (let i = 0; i < n; i++) {
    const z = -len / 2 + 0.17 + i * 0.335;
    if (i % 12 === 0) {
      g.add(new BoxGeometry(0.56, 1.05, 0.56), STONE.ashlarWarm, { at: [0, 0.6, z], paint: weather(0, 1.1, seed + i) });
      g.add(new BoxGeometry(0.66, 0.1, 0.66), STONE.trim, { at: [0, 1.17, z] });
    } else g.add(baluster(), STONE.trim, { at: [0, 0.22, z] });
  }
  return g.build();
}

/** Arch opening in a Shape (as a hole): bottom-left corner, width, springing and crown heights. */
function archHole(x0: number, y0: number, w: number, spring: number, segs = 14): Path {
  const h = new Path();
  const r = w / 2;
  h.moveTo(x0, y0);
  h.lineTo(x0 + w, y0);
  h.lineTo(x0 + w, spring);
  for (let i = 1; i <= segs; i++) {
    const a = (i / segs) * Math.PI;
    h.lineTo(x0 + r + Math.cos(a) * r, spring + Math.sin(a) * r);
  }
  h.lineTo(x0, y0);
  return h;
}

/** Extrude a shape drawn in (along-track, y) through `width` across the track, centred on x = 0. */
function acrossTrack(shape: Shape, width: number): BufferGeometry {
  const g = new ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, curveSegments: 12 });
  g.rotateY(Math.PI / 2);
  g.translate(-width / 2, 0, 0);
  return g;
}

/**
 * One 12 m bay of the viaduct below the deck: a tall upper arch over a lower, narrower one, with
 * string courses and pier pilasters, founded far down in the valley. Top at y = −1.3.
 */
export function viaductBay(seed: number): BufferGeometry {
  const g = new Geo();
  const s = new Shape();
  const top = -1.3;
  const bot = -96;
  s.moveTo(-6, bot);
  s.lineTo(6, bot);
  s.lineTo(6, top);
  s.lineTo(-6, top);
  s.lineTo(-6, bot);
  s.holes.push(archHole(-4.3, -31, 8.6, -10.8));
  s.holes.push(archHole(-3.7, -92, 7.4, -45));
  g.add(acrossTrack(s, 6.6), STONE.ashlar, { paint: weather(-80, 80, seed) });
  // String courses (project a little).
  for (const y of [-31.6, -9.2, -2.2]) g.add(new BoxGeometry(7.3, 0.55, 12), STONE.trim, { at: [0, y, 0], paint: weather(y - 1, 2, seed) });
  // Pilasters on the pier faces.
  for (const sx of [-1, 1]) g.add(new BoxGeometry(0.5, 92, 3.2), STONE.ashlarWarm, { at: [sx * 3.5, -47, 6 - 1.6], paint: weather(-90, 60, seed) });
  // Keystones.
  g.add(new BoxGeometry(6.9, 1.6, 0.9), STONE.ashlarDark, { at: [0, -6.9, 0], top: STONE.ashlar });
  return g.build();
}

/** The garden gate: a monumental arch over the path, its right shoulder broken away. Extruded 2.4 m along the track. */
export function gateArch(seed: number): BufferGeometry {
  const r = rand(seed);
  const g = new Geo();
  const s = new Shape();
  s.moveTo(-8.4, -0.6);
  s.lineTo(8.4, -0.6);
  s.lineTo(8.4, 6.5);
  // Broken right shoulder: a jagged line instead of the cornice.
  for (let i = 0; i < 8; i++) s.lineTo(8.4 - i * 0.55 - r() * 0.3, 6.5 + i * 0.55 + (r() - 0.5) * 0.8);
  s.lineTo(3.6, 12.1);
  s.lineTo(-8.4, 12.1);
  s.lineTo(-8.4, -0.6);
  s.holes.push(archHole(-4.6, -0.5, 9.2, 6.4, 18));
  const body = new ExtrudeGeometry(s, { depth: 2.4, bevelEnabled: false, curveSegments: 18 });
  body.translate(0, 0, -1.2);
  g.add(body, STONE.ashlar, { paint: weather(-0.6, 12, seed) });
  // Cornice and impost mouldings.
  g.add(new BoxGeometry(12.4, 0.5, 2.9), STONE.trim, { at: [-2.2, 12.3, 0] });
  g.add(new BoxGeometry(12.0, 0.3, 2.7), STONE.ashlarWarm, { at: [-2.4, 11.9, 0] });
  for (const sx of [-1, 1]) {
    g.add(new BoxGeometry(1.1, 0.34, 2.7), STONE.trim, { at: [sx * 5.0, 6.4, 0] });
    g.add(new BoxGeometry(1.5, 0.8, 2.9), STONE.ashlarDark, { at: [sx * 7.2, -0.2, 0], top: STONE.ashlar });
  }
  g.add(new BoxGeometry(1.0, 1.5, 2.6), STONE.ashlarWarm, { at: [0, 11.0, 0], rot: [0, 0, 0] });
  // Fallen blocks at the foot of the broken side.
  for (let i = 0; i < 4; i++) g.add(new RoundedBoxGeometry(0.9 + r() * 0.6, 0.6 + r() * 0.3, 0.8 + r() * 0.5, 1, 0.08), STONE.ashlar, { at: [9.6 + r() * 2.5, 0.2, (r() - 0.5) * 4], rot: [r() * 0.3, r() * 2, r() * 0.3], paint: weather(-0.2, 1, i) });
  return g.build();
}

/**
 * A ruined garden wall `len` long (along X), irregular broken top, optional arched window, extruded
 * `thick`. Base at y = 0.
 */
export function ruinWall(seed: number, len: number, h: number, thick = 0.9, window = false): BufferGeometry {
  const r = rand(seed);
  const s = new Shape();
  s.moveTo(-len / 2, -0.4);
  s.lineTo(len / 2, -0.4);
  const steps = Math.max(4, Math.round(len / 0.7));
  for (let i = 0; i <= steps; i++) {
    const u = 1 - i / steps;
    const x = -len / 2 + u * len;
    const env = h * (0.55 + 0.45 * Math.sin(u * Math.PI * (0.8 + r() * 0.3) + seed));
    const y = Math.max(0.8, env + (fbm(x * 0.6, seed, 0, 2)) * h * 0.25 + (i % 2 ? 0.25 : 0));
    s.lineTo(x, y);
  }
  s.lineTo(-len / 2, -0.4);
  if (window && len > 4 && h > 3.2) s.holes.push(archHole(-0.7, 0.9, 1.4, Math.min(h * 0.62, 2.4), 10));
  const g = new Geo();
  const e = new ExtrudeGeometry(s, { depth: thick, bevelEnabled: false, curveSegments: 10 });
  e.translate(0, 0, -thick / 2);
  g.add(e, STONE.ashlar, { paint: weather(-0.4, h, seed) });
  g.add(new BoxGeometry(len + 0.3, 0.35, thick + 0.25), STONE.ashlarDark, { at: [0, 0.05, 0], top: STONE.ashlar });
  return g.build();
}

/** A fluted column, broken off at `h` (or whole with a capital when `whole`). Base at y = 0. */
export function column(seed: number, h: number, whole = false, radius = 0.42): BufferGeometry {
  const g = new Geo();
  g.add(new BoxGeometry(radius * 3, 0.32, radius * 3), STONE.ashlarDark, { at: [0, 0.16, 0], top: STONE.ashlar });
  g.add(new TorusGeometry(radius * 1.15, radius * 0.22, 6, 16), STONE.trim, { at: [0, 0.38, 0], rot: [Math.PI / 2, 0, 0] });
  const shaftH = whole ? h - 0.9 : h - 0.32;
  const prof: Vector2[] = [];
  for (let i = 0; i <= 8; i++) {
    const u = i / 8;
    prof.push(new Vector2(radius * (1.02 - u * 0.14 + Math.sin(u * Math.PI) * 0.04), 0.32 + u * shaftH));
  }
  const shaft = welded(new LatheGeometry(prof, 24));
  displace(shaft, (v) => {
    const a = Math.atan2(v.z, v.x);
    const k = 1 - 0.06 * Math.pow(Math.max(0, Math.cos(a * 12)), 3);
    v.x *= k;
    v.z *= k;
    if (!whole && v.y > shaftH) v.y += (fbm(v.x * 3 + seed, 0, v.z * 3, 2) - 0.2) * 0.45;
  });
  g.add(shaft, STONE.trim, { paint: weather(0, h, seed) });
  if (whole) {
    g.add(new CylinderGeometry(radius * 1.35, radius * 0.95, 0.4, 20), STONE.trim, { at: [0, h - 0.58, 0] });
    g.add(new BoxGeometry(radius * 3.1, 0.34, radius * 3.1), STONE.ashlar, { at: [0, h - 0.2, 0] });
  }
  return g.build();
}

/** A fallen drum or two of a column, lying across the ground. */
export function fallenDrums(seed: number): BufferGeometry {
  const r = rand(seed);
  const g = new Geo();
  for (let i = 0; i < 2 + Math.floor(r() * 2); i++) {
    const c = new CylinderGeometry(0.42, 0.42, 0.9 + r() * 0.5, 20);
    g.add(c, STONE.trim, { at: [i * 1.1 + r() * 0.3, 0.38, (r() - 0.5) * 0.6], rot: [Math.PI / 2 + (r() - 0.5) * 0.2, r() * 0.6, Math.PI / 2], paint: weather(0, 1, i + seed) });
  }
  return g.build();
}

/** A stone urn on a plinth (a flowering shrub goes in it). Base at y = 0, rim at ~1.6. */
export function urn(): BufferGeometry {
  const g = new Geo();
  g.add(new BoxGeometry(0.9, 0.7, 0.9), STONE.ashlarWarm, { at: [0, 0.35, 0], paint: weather(0, 0.8) });
  g.add(new BoxGeometry(1.0, 0.1, 1.0), STONE.trim, { at: [0, 0.74, 0] });
  const p = [
    [0, 0.78],
    [0.22, 0.78],
    [0.16, 0.9],
    [0.26, 1.02],
    [0.5, 1.3],
    [0.56, 1.5],
    [0.62, 1.58],
    [0.5, 1.6],
  ].map(([a, b]) => new Vector2(a, b));
  g.add(new LatheGeometry(p, 18), STONE.trim, { paint: weather(0.8, 1) });
  return g.build();
}

/** Brass garden lamp: post, scrolls, a glazed lantern. Two parts: brass and glass. */
export function lamp(): { brass: BufferGeometry; glass: BufferGeometry } {
  const b = new Geo();
  const gl = new Geo();
  b.add(new CylinderGeometry(0.16, 0.22, 0.4, 10), STONE.brassDark, { at: [0, 0.2, 0] });
  b.add(new CylinderGeometry(0.06, 0.08, 3.0, 8), STONE.brass, { at: [0, 1.9, 0] });
  b.add(new TorusGeometry(0.14, 0.025, 6, 12), STONE.brass, { at: [0, 1.0, 0], rot: [Math.PI / 2, 0, 0] });
  b.add(new CylinderGeometry(0.25, 0.18, 0.08, 8), STONE.brass, { at: [0, 3.42, 0] });
  b.add(new CylinderGeometry(0.02, 0.3, 0.28, 8), STONE.brass, { at: [0, 4.08, 0] });
  b.add(new SphereGeometry(0.06, 8, 6), STONE.brass, { at: [0, 4.27, 0] });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    b.add(new BoxGeometry(0.03, 0.56, 0.03), STONE.brassDark, { at: [Math.cos(a) * 0.19, 3.72, Math.sin(a) * 0.19] });
  }
  gl.add(new CylinderGeometry(0.17, 0.15, 0.54, 4), 0xfff1c8, { at: [0, 3.72, 0], rot: [0, Math.PI / 4, 0], glow: 0.55 });
  return { brass: b.build(), glass: gl.build() };
}

/** Square gate pylon with a stepped cap: flanks the start of the viaduct. Base at y = 0. */
export function pylon(seed: number, h = 5.2): BufferGeometry {
  const g = new Geo();
  g.add(new BoxGeometry(1.6, 0.6, 1.6), STONE.ashlarDark, { at: [0, 0.3, 0], top: STONE.ashlar });
  g.add(new BoxGeometry(1.25, h, 1.25), STONE.ashlar, { at: [0, 0.6 + h / 2, 0], paint: weather(0, h, seed) });
  g.add(new BoxGeometry(1.6, 0.3, 1.6), STONE.trim, { at: [0, h + 0.75, 0] });
  g.add(new BoxGeometry(1.25, 0.5, 1.25), STONE.ashlarWarm, { at: [0, h + 1.15, 0] });
  g.add(new SphereGeometry(0.5, 14, 10), STONE.trim, { at: [0, h + 1.8, 0], scale: [1, 0.9, 1] });
  return g.build();
}

/** Round fountain basin with a tiered centre. Returns stone and water parts. Base at y = 0. */
export function fountain(r = 3.2): { stone: BufferGeometry; water: BufferGeometry } {
  const s = new Geo();
  const w = new Geo();
  const rim = [
    [r - 0.5, 0],
    [r, 0],
    [r + 0.08, 0.5],
    [r - 0.05, 0.62],
    [r - 0.35, 0.62],
    [r - 0.38, 0.2],
    [0, 0.2],
  ].map(([a, b]) => new Vector2(a, b));
  s.add(new LatheGeometry(rim, 40), STONE.trim, { paint: weather(0, 0.6) });
  s.add(new CylinderGeometry(0.35, 0.5, 1.6, 14), STONE.ashlar, { at: [0, 1.0, 0] });
  const bowl = [
    [0, 1.7],
    [0.9, 1.75],
    [1.25, 2.05],
    [1.15, 2.1],
    [0.3, 1.95],
  ].map(([a, b]) => new Vector2(a, b));
  s.add(new LatheGeometry(bowl, 28), STONE.trim);
  s.add(new CylinderGeometry(0.12, 0.2, 0.9, 10), STONE.ashlar, { at: [0, 2.4, 0] });
  w.add(new CylinderGeometry(r - 0.36, r - 0.36, 0.02, 40), 0x5fb7ad, { at: [0, 0.5, 0] });
  w.add(new CylinderGeometry(1.08, 1.08, 0.02, 24), 0x6cc2b6, { at: [0, 2.0, 0] });
  return { stone: s.build(), water: w.build() };
}

/** A flight of `n` steps rising along −Z, `width` across. Base at y = 0. */
export function steps(n: number, width: number, rise = 0.18, run = 0.38): BufferGeometry {
  const g = new Geo();
  for (let i = 0; i < n; i++) g.add(new BoxGeometry(width, rise, run * (n - i)), i % 2 ? STONE.ashlar : STONE.ashlarWarm, { at: [0, rise * (i + 0.5), -(run * (n - i)) / 2], paint: weather(0, n * rise) });
  return g.build();
}
