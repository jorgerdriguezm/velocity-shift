import { CatmullRomCurve3, Color, Vector3 } from 'three';
import { Glow, type BiomePalette } from '../../config/Palettes';
import { mix, tint } from '../GeometryKit';
import { buildTemplates, LANES, SEG_LEN as L, type Kit, type SegmentTemplate } from '../SegmentTemplates';

/**
 * District 4 — Maglev Core (cyber dawn).
 * Three separate white composite guideways hang over a void on cable-stayed pylons; the gaps
 * between them show the glowing grid far below. Octagonal energy gates, floating monoliths and
 * light ribbons give it tighter, more vertical framing (the curve is steeper here too).
 */

const VOID_Y = -45;
const CYAN = Glow.neonCyan;
const MAGENTA = Glow.neonMagenta;
const DAWN = new Color(0xffb3d6);

/** One guideway beam per lane (inverted-T), edge light strips and centre dashes. */
function guideways(k: Kit): void {
  const { near, fx, p } = k;
  for (const lx of LANES) {
    near.box('paint', 2.2, 0.3, L, lx, -0.17, -L / 2, { tint: p.c.beam, ao: 0 });
    near.box('paint', 0.7, 1.4, L, lx, -1.0, -L / 2, { tint: p.c.beamDark, ao: 0.3 });
    near.box('paint', 1.2, 0.25, L, lx, -1.8, -L / 2, { tint: p.c.beamDark, ao: 0 });
    // Dark running surface down the middle of each beam: the lane reads as a dark ribbon between
    // two cyan edge lines, so hazards, coins and telegraphs always sit on contrast.
    near.box('paint', 1.7, 0.02, L, lx, -0.012, -L / 2, { tint: p.c.panelDark, ao: 0 });
    for (const s of [-1, 1]) fx.glowBox(0.05, 0.05, L, lx + s * 1.1, -0.04, -L / 2, CYAN, 2);
    for (let z = 1; z < L; z += 2.5) fx.glowBox(0.08, 0.02, 0.9, lx, 0.0, -z, CYAN, 1.5);
  }
  // Yokes tie the guideways together every 20 m.
  for (const z of [10, 30]) {
    near.box('paint', 12.8, 0.5, 0.8, 0, -2.2, -z, { tint: p.c.panelDark, ao: 0 });
    fx.glowBox(12.4, 0.05, 0.05, 0, -1.93, -z + 0.42, MAGENTA, 1.6);
  }
}

/** Void floor far below with a light grid; light ribbons streaming past under the line. */
function voidFloor(k: Kit): void {
  const { far, fx, rng, p } = k;
  far.box('paint', 260, 0.4, L, 0, VOID_Y, -L / 2, { tint: p.c.panelDark, ao: 0 });
  for (let x = 8; x <= 72; x += 8) {
    for (const s of [-1, 1]) fx.glowBox(0.16, 0.05, L, s * x, VOID_Y + 0.25, -L / 2, x % 16 ? CYAN : MAGENTA, 1.2);
  }
  for (let z = 0; z < L; z += 10) fx.glowBox(150, 0.05, 0.16, 0, VOID_Y + 0.25, -z, CYAN, 1.1);
  for (let i = 0; i < 4; i++) {
    const s = rng.pick([-1, 1]);
    fx.glowBox(0.1, 0.1, L, s * rng.range(9, 26), rng.range(-14, -5), -L / 2, rng.chance(0.5) ? CYAN : DAWN, 1.7);
  }
}

/** Cable-stayed pylon frame at the segment start (the gantry of this district). */
function pylonFrame(k: Kit, z: number): void {
  const { near, far, fx, p } = k;
  for (const sx of [-1, 1]) {
    near.box('paint', 0.9, 14, 0.9, sx * 6.8, 4.6, -z, { tint: p.c.panel, ao: 0.1 });
    far.box('paint', 0.9, -2.4 - VOID_Y, 0.9, sx * 6.8, (VOID_Y - 2.4) / 2, -z, { tint: p.c.beamDark, ao: 0.2 });
    fx.glowBox(0.06, 13.4, 0.06, sx * 6.33, 4.6, -z + 0.46, CYAN, 1.9);
    // Stays down to the far yoke.
    for (const zz of [10, 30]) {
      const c = new CatmullRomCurve3([new Vector3(sx * 6.7, 11.3, -z), new Vector3(sx * 6.3, -2.2, -zz)]);
      near.tube('steel', c, 0.04, 8, 4, { ao: 0 });
    }
  }
  near.box('paint', 14.4, 0.7, 1.0, 0, 11.6, -z, { tint: p.c.panel, ao: 0 });
  fx.glowBox(13.6, 0.06, 0.06, 0, 11.22, -z + 0.52, MAGENTA, 2);
}

/** Octagonal energy gate around the line (clear of every lane, wall panel and roof jump). */
function energyGate(k: Kit, z: number, color: Color): void {
  const { near, fx, p } = k;
  const R = 7.4;
  const cy = 3.6;
  const pts: [number, number][] = [];
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    pts.push([Math.cos(a) * R, cy + Math.sin(a) * R]);
  }
  for (let i = 0; i < 8; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % 8];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const rz = Math.atan2(y1 - y0, x1 - x0);
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    near.box('paint', len + 0.5, 0.55, 0.9, mx, my, -z, { rz, tint: p.c.panel, ao: 0 });
    // Glowing inner face, nudged toward the centre.
    const nx = -Math.cos(Math.atan2(my - cy, mx)) * 0.3;
    const ny = -Math.sin(Math.atan2(my - cy, mx)) * 0.3;
    fx.glowBox(len - 0.2, 0.1, 0.5, mx + nx, my + ny, -z, color, 2.1, { rz });
  }
  fx.glowDisc(6.8, 0, cy, -z - 0.5, color, { intensity: 0.025 });
}

/** White monolith with glowing seams, rising from the void. */
function monolith(k: Kit, x: number, z: number): void {
  const { far, fx, rng, p } = k;
  const w = rng.range(5, 10);
  const d = rng.range(5, 10);
  const top = rng.range(8, 45);
  const h = top - VOID_Y;
  far.box(rng.chance(0.5) ? 'facadeB' : 'paint', w, h, d, x, VOID_Y + h / 2, -z, {
    tint: rng.chance(0.7) ? p.c.panel : mix(p.c.panel, p.c.skyline, 0.4),
    ao: 0,
    uv: { mode: 'world', su: 1 / 12, sv: 1 / 12 },
  });
  const sx = Math.sign(x);
  fx.glowBox(0.1, h * 0.8, 0.1, x - sx * (w / 2 + 0.03), VOID_Y + h * 0.55, -z + d / 2 - 0.4, rng.chance(0.5) ? CYAN : MAGENTA, 1.8);
  fx.glowBox(w * 0.8, 0.12, 0.12, x, top + 0.2, -z + d / 2, DAWN, 1.6);
}

function floatingCube(k: Kit, x: number, y: number, z: number): void {
  const { near, fx, rng, p } = k;
  const s = rng.range(1.6, 3.2);
  const r = { rx: rng.range(0, 1), ry: rng.range(0, 1), rz: rng.range(0, 1) };
  near.rbox('paint', s, s, s, 0.12, x, y, -z, { tint: p.c.panel, ao: 0, ...r });
  fx.box('glow', s * 0.6, s * 0.6, s * 1.02, x, y, -z, { tint: rng.chance(0.5) ? CYAN : MAGENTA, intensity: 1.6, ao: 0, ...r });
}

// ---------------------------------------------------------------- variants

function guideway(k: Kit): void {
  const { rng } = k;
  guideways(k);
  voidFloor(k);
  pylonFrame(k, 1);
  for (const side of [-1, 1]) {
    let z = rng.range(0, 8);
    while (z < L) {
      monolith(k, side * rng.range(16, 40), z);
      z += rng.range(12, 22);
    }
  }
}

function gates(k: Kit): void {
  const { rng } = k;
  guideways(k);
  voidFloor(k);
  pylonFrame(k, 1);
  energyGate(k, 15, MAGENTA);
  energyGate(k, 29, CYAN);
  for (let i = 0; i < 4; i++) floatingCube(k, rng.pick([-1, 1]) * rng.range(12, 30), rng.range(6, 24), rng.range(2, L - 2));
  for (const side of [-1, 1]) if (rng.chance(0.6)) monolith(k, side * rng.range(30, 46), rng.range(5, 35));
}

function spire(k: Kit): void {
  const { near, far, fx, rng, p } = k;
  guideways(k);
  voidFloor(k);
  pylonFrame(k, 1);
  const side = rng.pick([-1, 1]);
  const x = side * rng.range(24, 32);
  const zc = rng.range(14, 26);
  const top = 70;
  far.cyl('paint', 2.6, 5.5, top - VOID_Y, x, (top + VOID_Y) / 2, -zc, 16, { tint: p.c.panel, ao: 0.2 });
  fx.glowBox(0.15, top - VOID_Y - 10, 0.15, x - side * 2.9, (top + VOID_Y) / 2, -zc, CYAN, 2);
  for (const [y, r] of [
    [18, 9],
    [34, 7],
    [50, 5.5],
  ] as const) {
    const ring = new CatmullRomCurve3(
      Array.from({ length: 25 }, (_, i) => new Vector3(x + Math.cos((i / 24) * Math.PI * 2) * r, y, -zc + Math.sin((i / 24) * Math.PI * 2) * r)),
    );
    near.tube('glow', ring, 0.18, 48, 6, { tint: tint(MAGENTA, 2), ao: 0 });
  }
  fx.sphere('glow', 1.2, x, top + 1, -zc, { tint: DAWN, intensity: 2.4, ao: 0 }, 12, 8);
  monolith(k, -side * rng.range(18, 34), rng.range(6, 34));
  if (rng.chance(0.6)) energyGate(k, rng.range(16, 30), rng.chance(0.5) ? CYAN : MAGENTA);
}

export function buildMaglevTemplates(palette: BiomePalette): SegmentTemplate[] {
  return buildTemplates(palette, { guideway, gates, spire }, 9001);
}
