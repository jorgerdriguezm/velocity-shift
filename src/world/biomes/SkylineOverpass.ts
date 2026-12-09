import { CatmullRomCurve3, Color, Vector3 } from 'three';
import { Glow, type BiomePalette } from '../../config/Palettes';
import { mix, tint } from '../GeometryKit';
import { buildTemplates, LANES, SEG_LEN as L, signRect, track, type Kit, type SegmentTemplate } from '../SegmentTemplates';

/**
 * District 2 — Skyline Overpass (neon night).
 * The line runs on an elevated glass-and-steel viaduct high above a lit city: glass parapets,
 * LED lamp arms, holographic billboards, parallel monorail guideways and sky-bridges overhead.
 * Rain is added at runtime by the Atmosphere system.
 */

const VOID_Y = -70;
const CYAN = Glow.neonCyan;
const MAGENTA = Glow.neonMagenta;
const LED = new Color(0xcfe6ff);

/** Elevated deck, lane rails, girders and glass parapets with an LED curb line. */
function deck(k: Kit): void {
  const { near, fx, p } = k;
  near.box('concrete', 12.4, 0.6, L, 0, -0.5, -L / 2, { tint: p.c.deck, ao: 0.1 });
  for (const lx of LANES) track(k, lx);
  for (const sx of [-1, 1]) {
    near.box('paint', 0.5, 1.5, L, sx * 3.6, -1.5, -L / 2, { tint: p.c.post, ao: 0.2 });
    near.box('paint', 0.9, 0.25, L, sx * 6.05, -0.95, -L / 2, { tint: p.c.post, ao: 0 });
    // Curb + glass parapet on posts.
    near.box('concrete', 0.5, 0.75, L, sx * 6.0, 0.17, -L / 2, { tint: p.c.wall, ao: 0.25 });
    near.box('gloss', 0.06, 1.45, L, sx * 6.05, 1.27, -L / 2, { tint: tint(p.c.glass, 0.55), ao: 0 });
    near.box('steel', 0.1, 0.1, L, sx * 6.05, 2.02, -L / 2, { ao: 0 });
    for (let z = 2; z < L; z += 4) near.box('steel', 0.1, 1.55, 0.1, sx * 6.05, 1.27, -z, { ao: 0 });
    fx.glowBox(0.06, 0.06, L, sx * 5.72, 0.56, -L / 2, CYAN, 2.6);
    // Lane-edge lights set into the deck.
    for (let z = 1; z < L; z += 4) fx.glowBox(0.22, 0.03, 0.22, sx * 5.2, -0.19, -z, LED, 2.2);
  }
}

/** Slim LED lamp arm on the parapet + cool light pool on the deck. */
function ledLamp(k: Kit, side: number, z: number): void {
  const { near, fx, p } = k;
  const x = side * 6.05;
  near.cyl('paint', 0.07, 0.1, 6.6, x, 3.3, -z, 8, { tint: p.c.post, ao: 0 });
  near.box('paint', 1.9, 0.12, 0.22, x - side * 0.9, 6.55, -z, { tint: p.c.post, ao: 0 });
  fx.glowBox(1.6, 0.04, 0.12, x - side * 0.95, 6.47, -z, LED, 3.2);
  fx.glowDisc(3.6, x - side * 1.6, -0.18, -z, mix(LED, CYAN, 0.35), { rx: -Math.PI / 2, intensity: 0.2 });
}

/** Holographic billboard: atlas image in an emissive frame with a translucent scan volume. */
function holoBoard(k: Kit, x: number, y: number, z: number, w: number, faceX: number): void {
  const { near, fx, rng, p } = k;
  const h = w / 2;
  const c = rng.chance(0.5) ? CYAN : MAGENTA;
  fx.box('signs', 0.05, h, w, x, y, z, { uv: signRect(rng.int(0, 3)), ao: 0 });
  fx.glowBox(0.08, 0.08, w + 0.3, x + faceX * 0.05, y + h / 2 + 0.1, z, c, 3.4);
  fx.glowBox(0.08, 0.08, w + 0.3, x + faceX * 0.05, y - h / 2 - 0.1, z, c, 3.4);
  fx.box('additive', 1.6, h * 1.1, w * 1.05, x + faceX * 0.85, y, z, { tint: tint(c, 0.07), ao: 0 });
  near.box('paint', 0.3, y - h / 2, 0.3, x - faceX * 0.25, (y - h / 2) / 2, z, { tint: p.c.post, ao: 0.2 });
}

/** A tower rising from the city floor far below; lit windows from the facade emissive. */
function tower(k: Kit, side: number, xInner: number, zc: number, w: number, d: number, top: number): void {
  const { far, fx, rng, p } = k;
  const cx = side * (xInner + w / 2);
  const h = top - VOID_Y;
  const tone = rng.pick([p.c.tower, p.c.towerB, p.c.towerC]);
  far.box(rng.chance(0.6) ? 'facadeB' : 'facadeA', w, h, d, cx, VOID_Y + h / 2, -zc, {
    tint: tone,
    ao: 0,
    uv: { mode: 'world', su: 1 / 12, sv: 1 / 12, ou: rng.int(0, 3) * 0.25 },
  });
  far.box('roof', w + 0.4, 0.5, d + 0.4, cx, top + 0.25, -zc, { tint: p.c.roofTint, ao: 0 });
  // Crown light / antenna beacon.
  if (rng.chance(0.6)) {
    fx.glowBox(w * 0.9, 0.12, 0.12, cx, top + 0.6, -zc + d / 2, rng.chance(0.5) ? CYAN : MAGENTA, 2.6);
  } else {
    const ah = rng.range(4, 9);
    far.cyl('metal', 0.06, 0.12, ah, cx, top + ah / 2, -zc, 5, { ao: 0 });
    fx.sphere('glow', 0.18, cx, top + ah, -zc, { tint: Glow.signal, intensity: 5, ao: 0 }, 6, 4);
  }
  // Vertical neon blade on the track-facing edge.
  if (rng.chance(0.35)) {
    const bx = side * xInner - side * 0.2;
    const by = rng.range(Math.max(VOID_Y + 20, top - 30), top - 4);
    fx.glowBox(0.12, rng.range(6, 14), 0.14, bx, by, -zc + rng.range(-d / 3, d / 3), rng.chance(0.5) ? CYAN : MAGENTA, 3.2);
  }
}

/** City below + distant giants + traffic light-specks on the void floor. */
function cityBelow(k: Kit, inner: number): void {
  const { rng, far, fx, p } = k;
  for (const side of [-1, 1]) {
    let z = rng.range(0, 4);
    while (z < L - 3) {
      const d = Math.min(rng.range(8, 14), L - z);
      if (d > 4) tower(k, side, inner + rng.range(0, 4), z + d / 2, rng.range(7, 13), d, rng.range(-12, 34));
      z += d + rng.range(2, 6);
    }
    let fz = rng.range(0, 10);
    while (fz < L - 4) {
      const d = Math.min(rng.range(10, 16), L - fz);
      const top = rng.range(40, 110);
      const w = rng.range(12, 20);
      far.box('facadeB', w, top - VOID_Y, d, side * (rng.range(52, 75) + w / 2), (top + VOID_Y) / 2, -(fz + d / 2), {
        tint: mix(p.c.skyline, p.fog, rng.range(0.2, 0.45)),
        ao: 0,
        uv: { mode: 'world', su: 1 / 12, sv: 1 / 12 },
      });
      fz += d + rng.range(4, 10);
    }
    // Street-level traffic streaks far below.
    for (let i = 0; i < 3; i++) {
      const x = side * rng.range(16, 44);
      fx.glowBox(0.25, 0.1, L, x, VOID_Y + 0.6, -L / 2, rng.chance(0.5) ? Glow.signal : Glow.headlight, 2.2);
    }
  }
  far.box('paint', 260, 0.4, L, 0, VOID_Y, -L / 2, { tint: p.c.post, ao: 0 });
}

/** Steel truss sign gantry spanning the deck with a long LED board facing the runner. */
function signGantry(k: Kit, z: number): void {
  const { near, fx, rng, p } = k;
  for (const sx of [-1, 1]) {
    near.box('paint', 0.45, 11.2, 0.45, sx * 6.5, 5.0, -z, { tint: p.c.gantry, ao: 0.2 });
    near.rbox('concrete', 1.0, 0.5, 1.0, 0.1, sx * 6.5, -0.05, -z, { tint: p.c.wall, ao: 0.3 });
  }
  near.box('paint', 13.4, 0.35, 0.35, 0, 10.4, -z, { tint: p.c.gantry, ao: 0 });
  near.box('paint', 13.4, 0.25, 0.25, 0, 11.6, -z - 0.6, { tint: p.c.gantry, ao: 0 });
  for (let x = -6; x <= 6; x += 1.5) {
    near.box('steel', 0.08, 1.4, 0.08, x, 11.0, -z - 0.3, { rx: 0.4, ao: 0 });
  }
  if (rng.chance(0.75)) {
    const w = rng.range(5, 8);
    const x = rng.range(-2.5, 2.5);
    fx.box('signs', w, w / 4, 0.06, x, 12.6, -z + 0.2, { uv: signRect(rng.int(0, 3)), ao: 0 });
    fx.glowBox(w + 0.2, 0.06, 0.06, x, 12.6 - w / 8 - 0.08, -z + 0.25, rng.chance(0.5) ? CYAN : MAGENTA, 3);
  }
  fx.glowBox(12.6, 0.05, 0.08, 0, 10.2, -z + 0.2, CYAN, 2.4);
}

// ---------------------------------------------------------------- variants

function viaduct(k: Kit): void {
  const { rng } = k;
  deck(k);
  for (const side of [-1, 1]) {
    ledLamp(k, side, rng.range(6, 12));
    ledLamp(k, side, rng.range(26, 32));
    if (rng.chance(0.8)) holoBoard(k, side * rng.range(9, 11), rng.range(4.5, 7), -rng.range(10, 30), rng.range(5, 7), -side);
  }
  cityBelow(k, 12);
  signGantry(k, 1);
}

function monorail(k: Kit): void {
  const { near, far, fx, rng, p } = k;
  deck(k);
  const side = rng.chance(0.5) ? -1 : 1;
  const gx = side * 13;
  // Guideway beam on T-pylons dropping into the city.
  near.box('concrete', 1.3, 1.5, L, gx, 3.2, -L / 2, { tint: p.c.wall, ao: 0.2 });
  fx.glowBox(0.06, 0.06, L, gx - side * 0.68, 3.7, -L / 2, MAGENTA, 2.8);
  for (const z of [8, 28]) {
    near.box('paint', 4.2, 0.6, 1.4, gx, 2.2, -z, { tint: p.c.post, ao: 0 });
    far.box('concrete', 1.4, 2.2 - VOID_Y, 1.4, gx, (2.2 + VOID_Y) / 2, -z, { tint: p.c.wall, ao: 0.4 });
  }
  // A parked monorail: rounded white body, glowing window band, cyan nose light.
  if (rng.chance(0.7)) {
    const cars = rng.int(2, 3);
    let z = rng.range(2, 8);
    for (let i = 0; i < cars; i++) {
      near.rbox('paint', 2.6, 2.6, 9.5, 0.9, gx, 5.3, -(z + 4.75), { tint: p.c.monorail, ao: 0.15 });
      fx.glowBox(0.05, 0.55, 8.2, gx - side * 1.31, 5.6, -(z + 4.75), Glow.windowCool, 2.4);
      near.box('paint', 2.64, 0.18, 9.5, gx, 4.5, -(z + 4.75), { tint: tint(p.c.post, 1.2), ao: 0 });
      z += 9.9;
    }
    fx.sphere('glow', 0.2, gx, 5.0, -(z - 0.3), { tint: CYAN, intensity: 4, ao: 0 }, 8, 6);
  }
  ledLamp(k, -side, rng.range(8, 16));
  ledLamp(k, side, rng.range(24, 32));
  if (rng.chance(0.7)) holoBoard(k, -side * 10, rng.range(5, 7), -rng.range(12, 28), rng.range(5, 7), side);
  // Lower highway deck on the far side with tail-light streams.
  const hx = -side * 22;
  far.box('concrete', 12, 0.8, L, hx, -9, -L / 2, { tint: p.c.deck, ao: 0 });
  fx.glowBox(0.2, 0.08, L, hx - 2, -8.5, -L / 2, Glow.signal, 2.4);
  fx.glowBox(0.2, 0.08, L, hx + 2, -8.5, -L / 2, Glow.headlight, 2.4);
  cityBelow(k, 18);
  signGantry(k, 1);
}

function canyon(k: Kit): void {
  const { near, fx, rng, p } = k;
  deck(k);
  // Towers crowd the viaduct; a glass sky-bridge links them over the line.
  const bz = rng.range(12, 28);
  const by = rng.range(13.5, 16);
  near.box('gloss', 17, 2.6, 3.2, 0, by, -bz, { tint: tint(p.c.glass, 0.55), ao: 0 });
  near.box('paint', 17.4, 0.3, 3.4, 0, by - 1.4, -bz, { tint: p.c.post, ao: 0 });
  near.box('paint', 17.4, 0.25, 3.4, 0, by + 1.4, -bz, { tint: p.c.post, ao: 0 });
  for (let x = -8; x <= 8; x += 2) near.box('steel', 0.1, 2.6, 0.1, x, by, -bz + 1.6, { ao: 0 });
  fx.glowBox(16.8, 0.06, 0.06, 0, by - 1.22, -bz + 1.72, MAGENTA, 3);
  fx.glowBox(16.8, 0.06, 0.06, 0, by + 1.22, -bz + 1.72, CYAN, 2.6);
  for (const side of [-1, 1]) {
    ledLamp(k, side, rng.range(4, 10));
    holoBoard(k, side * 8.8, rng.range(4.5, 8), -rng.range(28, 36), rng.range(4, 6), -side);
  }
  cityBelow(k, 9);
  signGantry(k, 1);
  // Searchlight cones sweeping the sky (static, additive).
  if (rng.chance(0.5)) {
    const sx = rng.pick([-1, 1]) * rng.range(20, 30);
    const beam = new CatmullRomCurve3([new Vector3(sx, 10, -20), new Vector3(sx * 0.6, 60, -60)]);
    fx.tube('additive', beam, 1.6, 6, 8, { tint: tint(LED, 0.08), ao: 0 });
  }
}

export function buildSkylineTemplates(palette: BiomePalette): SegmentTemplate[] {
  return buildTemplates(palette, { viaduct, monorail, canyon }, 4242);
}
