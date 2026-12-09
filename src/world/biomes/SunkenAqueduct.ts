import { CatmullRomCurve3, Color, Shape, Vector3 } from 'three';
import { Glow, type BiomePalette } from '../../config/Palettes';
import { mix, tint } from '../GeometryKit';
import { buildTemplates, LANES, SEG_LEN as L, track, type Kit, type SegmentTemplate } from '../SegmentTemplates';

/**
 * District 3 — Sunken Aqueduct (golden hour).
 * The line runs along the crown of a half-drowned stone aqueduct: water channels either side,
 * copper and teal hydro-pipes on stone saddles, arcades marching across a lagoon, broken columns,
 * cypresses and stone arches over the track. Mist is added at runtime by the Atmosphere system.
 */

const WATER_Y = -7;
const AMBER = new Color(0xffb04a);

/** Side wall of the aqueduct (Y/Z profile with arched bays), extruded outward by `t`. */
function arcadeShape(top: number, bottom: number, bay: number, r: number, spring: number): Shape {
  const s = new Shape();
  s.moveTo(0, bottom);
  s.lineTo(L, bottom);
  s.lineTo(L, top);
  s.lineTo(0, top);
  s.closePath();
  for (let cx = bay / 2; cx < L; cx += bay) {
    const h = new Shape();
    h.moveTo(cx - r, bottom + 0.5);
    h.lineTo(cx + r, bottom + 0.5);
    h.lineTo(cx + r, spring);
    h.absarc(cx, spring, r, 0, Math.PI, false);
    h.closePath();
    s.holes.push(h);
  }
  return s;
}
const ARCADE_LOW = arcadeShape(-0.6, WATER_Y - 1.5, 8, 2.3, -3.6);
const ARCADE_HIGH = arcadeShape(14, WATER_Y - 1.5, 10, 3.2, 6.5);

/** Stone crown: deck, lane rails, water channels, low parapets, the arcade below. */
function crown(k: Kit): void {
  const { near, far, p } = k;
  near.box('brick', 11.6, 0.6, L, 0, -0.5, -L / 2, { tint: p.c.stone, ao: 0.1, uv: { mode: 'world', su: 0.25, sv: 0.25 } });
  for (const lx of LANES) track(k, lx);
  for (const sx of [-1, 1]) {
    // Inner kerb, channel bed, water, outer parapet with cap stones.
    near.box('brick', 0.5, 0.9, L, sx * 6.0, 0.05, -L / 2, { tint: p.c.stoneLight, ao: 0.3, uv: { mode: 'world', su: 0.3, sv: 0.3 } });
    near.box('brick', 2.6, 0.4, L, sx * 7.55, -0.75, -L / 2, { tint: p.c.stoneDark, ao: 0 });
    near.box('water', 2.5, 0.05, L, sx * 7.55, -0.18, -L / 2, { tint: tint(p.c.water, 0.8), ao: 0 });
    near.box('brick', 0.8, 1.6, L, sx * 9.25, 0.05, -L / 2, { tint: p.c.stone, ao: 0.35, uv: { mode: 'world', su: 0.3, sv: 0.3 } });
    for (let z = 1; z < L; z += 2) near.rbox('concrete', 0.95, 0.22, 1.85, 0.06, sx * 9.25, 0.95, -z - 0.5, { tint: p.c.stoneLight, ao: 0 });
    // Moss creeping along the kerb line.
    for (let z = k.rng.range(0, 5); z < L; z += k.rng.range(4, 9)) {
      near.ico('foliage', k.rng.range(0.25, 0.45), sx * 9.25 - sx * 0.35, 0.85, -z, { tint: p.c.moss, ao: 0.4, sy: 0.5 });
    }
    // Arcade below the crown, on both faces.
    far.extrude('brick', ARCADE_LOW, 1.4, sx * 9.65 + (sx > 0 ? 1.4 : 0), 0, 0, { ry: Math.PI / 2, tint: p.c.stoneDark, ao: 0, uv: { mode: 'world', su: 0.25, sv: 0.25 } });
  }
}

/** Lagoon the aqueduct stands in (env-reflective), with distant arcades and the far shore. */
function lagoon(k: Kit): void {
  const { far, rng, p } = k;
  far.box('water', 240, 0.2, L, 0, WATER_Y, -L / 2, { tint: tint(p.c.water, 0.85), ao: 0 });
  for (const side of [-1, 1]) {
    if (rng.chance(0.6)) {
      const x = side * rng.range(34, 52);
      far.extrude('brick', ARCADE_HIGH, 2, x + (side > 0 ? 2 : 0), 0, 0, { ry: Math.PI / 2, tint: mix(p.c.stone, p.fog, 0.35), ao: 0, uv: { mode: 'world', su: 0.2, sv: 0.2 } });
      far.box('brick', 3, 1.2, L, x + side * 1, 14.4, -L / 2, { tint: mix(p.c.stoneLight, p.fog, 0.35), ao: 0 });
    }
    // Far shore: terraced hills of golden stone.
    let z = rng.range(0, 8);
    while (z < L - 4) {
      const d = Math.min(rng.range(10, 18), L - z);
      const h = rng.range(8, 26);
      const w = rng.range(14, 24);
      far.box('concrete', w, h, d, side * (rng.range(70, 90) + w / 2), WATER_Y + h / 2, -(z + d / 2), { tint: mix(p.c.stoneDark, p.fog, rng.range(0.35, 0.55)), ao: 0.2 });
      z += d + rng.range(2, 8);
    }
  }
}

/** Copper main + teal feeder pipe on stone saddles, flanges, valve wheels and glowing gauges. */
function pipes(k: Kit, side: number, x: number): void {
  const { near, fx, rng, p } = k;
  const y = 1.6;
  near.cyl('metal', 0.55, 0.55, L, x, y, -L / 2, 14, { rx: Math.PI / 2, tint: p.c.copper, ao: 0 });
  near.cyl('metal', 0.22, 0.22, L, x + side * 0.3, y + 0.75, -L / 2, 10, { rx: Math.PI / 2, tint: p.c.pipeTeal, ao: 0 });
  for (let z = 2; z < L; z += 5) {
    near.rbox('concrete', 1.3, 1.7, 0.8, 0.1, x, 0.25, -z, { tint: p.c.stoneDark, ao: 0.3 });
  }
  for (let z = 4.5; z < L; z += 9) {
    near.cyl('metal', 0.68, 0.68, 0.22, x, y, -z, 14, { rx: Math.PI / 2, tint: tint(p.c.copper, 0.75), ao: 0 });
  }
  if (rng.chance(0.6)) {
    const z = rng.range(8, L - 8);
    near.cyl('metal', 0.08, 0.08, 0.8, x, y + 0.95, -z, 6, { tint: p.c.post, ao: 0 });
    const wheel = new CatmullRomCurve3(
      Array.from({ length: 13 }, (_, i) => new Vector3(x + Math.cos((i / 12) * Math.PI * 2) * 0.45, y + 1.35, -z + Math.sin((i / 12) * Math.PI * 2) * 0.45)),
    );
    near.tube('paint', wheel, 0.05, 24, 5, { tint: Glow.signal, ao: 0 });
    fx.sphere('glow', 0.1, x - side * 0.45, y + 0.2, -z + 0.9, { tint: AMBER, intensity: 2.4, ao: 0 }, 8, 6);
  }
}

/** Broken column standing in the lagoon (fluted shaft, drum blocks, toppled capital). */
function column(k: Kit, x: number, z: number): void {
  const { near, rng, p } = k;
  const h = rng.range(3, 11);
  near.cyl('concrete', 0.75, 0.85, h, x, WATER_Y + h / 2, -z, 12, { tint: p.c.stoneLight, ao: 0.4 });
  near.cyl('concrete', 1.1, 1.1, 0.5, x, WATER_Y + h + 0.25, -z, 12, { tint: p.c.stone, ao: 0 });
  if (rng.chance(0.5)) near.rbox('concrete', 2.2, 0.6, 2.2, 0.1, x, WATER_Y + h + 0.8, -z, { tint: p.c.stone, ao: 0, ry: rng.range(0, 1), rz: rng.range(-0.2, 0.2) });
}

/** Tall narrow cypress on a little stone island. */
function cypress(k: Kit, x: number, z: number): void {
  const { near, rng, p } = k;
  near.cyl('concrete', 1.6, 2.0, 1.2, x, WATER_Y + 0.6, -z, 9, { tint: p.c.stoneDark, ao: 0.3 });
  const h = rng.range(7, 11);
  near.cyl('bark', 0.15, 0.22, 2, x, WATER_Y + 2.2, -z, 6, { tint: p.c.bark, ao: 0.3 });
  for (let i = 0; i < 4; i++) {
    const t = i / 3;
    near.ico('foliage', (1 - t * 0.55) * 1.25, x, WATER_Y + 3 + t * h * 0.7, -z, { tint: tint(p.c.leafB, 0.9 + t * 0.2), ao: 0.4, sy: 1.9 });
  }
}

/** Stone arch spanning the crown (replaces the metro catenary), with hanging lanterns. */
function stoneArch(k: Kit, z: number): void {
  const { near, fx, rng, p } = k;
  const s = new Shape();
  s.moveTo(-8.4, -0.4);
  s.lineTo(-6.45, -0.4);
  s.lineTo(-6.45, 5.2);
  s.absarc(0, 5.2, 6.45, Math.PI, 0, true);
  s.lineTo(6.45, -0.4);
  s.lineTo(8.4, -0.4);
  s.lineTo(8.4, 13.2);
  s.lineTo(-8.4, 13.2);
  s.closePath();
  near.extrude('brick', s, 1.6, 0, 0, -z + 0.8, { tint: p.c.stone, ao: 0.2, bevel: 0.08, uv: { mode: 'world', su: 0.3, sv: 0.3 } });
  near.box('concrete', 17.4, 0.5, 2.0, 0, 13.45, -z, { tint: p.c.stoneLight, ao: 0 });
  near.rbox('concrete', 1.2, 1.4, 1.8, 0.1, 0, 11.9, -z, { tint: p.c.stoneLight, ao: 0 });
  for (const sx of [-1, 1]) {
    if (rng.chance(0.7)) near.ico('foliage', 0.9, sx * 7.6, 12.8, -z, { tint: p.c.moss, ao: 0.4, sy: 0.6 });
    const lx = sx * 4.6;
    near.cyl('steel', 0.015, 0.015, 2.2, lx, 10.0, -z + 0.9, 3, { ao: 0 });
    near.rbox('metal', 0.35, 0.5, 0.35, 0.05, lx, 8.75, -z + 0.9, { tint: p.c.copper, ao: 0 });
    fx.sphere('glow', 0.16, lx, 8.7, -z + 0.9, { tint: AMBER, intensity: 2.6, ao: 0 }, 8, 6);
    fx.glowDisc(0.9, lx, 8.7, -z + 1.2, AMBER, { intensity: 0.18 });
  }
}

// ---------------------------------------------------------------- variants

function channel(k: Kit): void {
  const { rng } = k;
  crown(k);
  lagoon(k);
  for (const side of [-1, 1]) {
    pipes(k, side, side * 10.3);
    for (let z = rng.range(2, 10); z < L; z += rng.range(12, 22)) column(k, side * rng.range(14, 22), z);
  }
  if (rng.chance(0.6)) cypress(k, rng.pick([-1, 1]) * rng.range(16, 26), rng.range(5, 35));
  stoneArch(k, 1);
}

function arcade(k: Kit): void {
  const { far, near, fx, rng, p } = k;
  crown(k);
  lagoon(k);
  // A taller second aqueduct runs alongside, spilling water down its face.
  const side = rng.chance(0.5) ? -1 : 1;
  const x = side * 18;
  far.extrude('brick', ARCADE_HIGH, 2.4, x + (side > 0 ? 2.4 : 0), 0, 0, { ry: Math.PI / 2, tint: p.c.stone, ao: 0.1, uv: { mode: 'world', su: 0.25, sv: 0.25 } });
  near.box('brick', 3.4, 1.0, L, x + side * 1.2, 14.5, -L / 2, { tint: p.c.stoneLight, ao: 0 });
  near.box('water', 2.4, 0.05, L, x + side * 1.2, 15.0, -L / 2, { tint: p.c.water, ao: 0 });
  for (let z = rng.range(4, 10); z < L - 3; z += rng.range(10, 16)) {
    near.box('water', 0.06, 21, 1.6, x - side * 0.1, 4.0, -z, { tint: tint(p.c.water, 1.25), ao: 0 });
    fx.box('additive', 0.5, 1.2, 3.5, x - side * 0.6, WATER_Y + 0.5, -z, { tint: tint(new Color(0xe0fff8), 0.12), ao: 0 });
  }
  pipes(k, -side, -side * 10.3);
  for (let z = rng.range(4, 12); z < L; z += rng.range(14, 24)) column(k, -side * rng.range(14, 24), z);
  stoneArch(k, 1);
}

function ruins(k: Kit): void {
  const { near, fx, rng, p } = k;
  crown(k);
  lagoon(k);
  for (const side of [-1, 1]) {
    for (let z = rng.range(0, 6); z < L; z += rng.range(7, 12)) {
      if (rng.chance(0.55)) column(k, side * rng.range(12.5, 18), z);
      else cypress(k, side * rng.range(14, 24), z);
    }
  }
  // Pump house: copper-roofed valve block with a glowing gauge panel.
  const side = rng.pick([-1, 1]);
  const zc = rng.range(12, 28);
  const x = side * 12.4;
  near.rbox('brick', 4, 3.4, 5, 0.1, x, 1.0, -zc, { tint: p.c.stoneLight, ao: 0.3 });
  near.rbox('metal', 4.6, 0.5, 5.6, 0.1, x, 2.95, -zc, { tint: p.c.copper, ao: 0 });
  near.cyl('metal', 0.55, 0.55, 3.6, x - side * 2.6, 1.6, -zc, 14, { rz: Math.PI / 2, tint: p.c.copper, ao: 0 });
  fx.glowBox(0.06, 0.6, 1.4, x - side * 2.03, 1.6, -zc + 1.2, AMBER, 2);
  pipes(k, -side, -side * 10.3);
  stoneArch(k, 1);
}

export function buildAqueductTemplates(palette: BiomePalette): SegmentTemplate[] {
  return buildTemplates(palette, { channel, arcade, ruins }, 7777);
}
