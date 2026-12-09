import { Color, Shape } from 'three';
import { Glow, MetroYardDusk } from '../config/Palettes';
import { mix } from './GeometryKit';
import { finishKit, LANES, newKit, SEG_LEN as L, track, type Kit, type SegmentTemplate } from './SegmentTemplates';

/**
 * Warp tunnel between districts: two segments (entry half + exit half) of an octagonal, fully
 * self-lit tube. Its walls hide the outside world while the BiomeDirector cross-fades lights, fog,
 * sky and environment and the track pool switches district, so the swap is never seen.
 * Palette-neutral by design: it is the same in every transition.
 */

const SHELL = new Color(0x15172e);
const CYAN = Glow.neonCyan;
const VIOLET = new Color(0x9d7bff);
const MAGENTA = Glow.neonMagenta;

/** Inner octagon (x, y), flat floor; clear of every lane, roof jump and the camera. */
const INNER: [number, number][] = [
  [-5.6, -0.5],
  [5.6, -0.5],
  [7.2, 1.1],
  [7.2, 7.2],
  [4.6, 10.6],
  [-4.6, 10.6],
  [-7.2, 7.2],
  [-7.2, 1.1],
];

function octagon(pts: [number, number][], scale = 1, dy = 0): Shape {
  const s = new Shape();
  s.moveTo(pts[0][0] * scale, pts[0][1] * scale + dy);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0] * scale, pts[i][1] * scale + dy);
  s.closePath();
  return s;
}

function shellShape(): Shape {
  const outer = octagon(INNER, 1.16, -0.3);
  outer.holes.push(octagon(INNER));
  return outer;
}

function portalShape(): Shape {
  const s = new Shape();
  s.moveTo(-34, -12);
  s.lineTo(34, -12);
  s.lineTo(34, 28);
  s.lineTo(-34, 28);
  s.closePath();
  s.holes.push(octagon(INNER));
  return s;
}

/** Glowing octagon outline at local z, pushed `inset` toward the tube centre. */
function ring(k: Kit, z: number, color: Color, intensity: number, inset = 0.12, thick = 0.12): void {
  for (let i = 0; i < 8; i++) {
    const [x0, y0] = INNER[i];
    const [x1, y1] = INNER[(i + 1) % 8];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const rz = Math.atan2(y1 - y0, x1 - x0);
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    // Inward normal of an edge walked counter-clockwise is (−dy, dx).
    const nx = (-(y1 - y0) / len) * inset;
    const ny = ((x1 - x0) / len) * inset;
    if (i === 0) continue; // floor edge: the chevrons do that job
    k.fx.glowBox(len, thick, thick, mx + nx, my + ny, z, color, intensity, { rz });
  }
}

function interior(k: Kit, c0: Color, c1: Color): void {
  const { near, fx } = k;
  near.extrude('paint', shellShape(), L, 0, 0, 0, { tint: SHELL, ao: 0, uv: { mode: 'world', su: 0.5, sv: 0.5 } });
  near.box('paint', 11.4, 0.5, L, 0, -0.45, -L / 2, { tint: mix(SHELL, new Color(0x3a3f6a), 0.5), ao: 0 });
  for (const lx of LANES) track(k, lx);
  // Rings rushing past every 4 m, colour sweeping along the tube.
  for (let z = 2, i = 0; z < L; z += 4, i++) ring(k, -z, mix(c0, c1, z / L), i % 2 ? 1.15 : 1.7, 0.12, 0.09);
  // Corner light strips running the length.
  for (const i of [2, 3, 4, 5, 6, 7]) {
    const [x, y] = INNER[i];
    fx.glowBox(0.08, 0.08, L, x * 0.97, y - Math.sign(y - 5) * 0.08, -L / 2, mix(c0, c1, 0.5), 1.3);
  }
  // Floor chevrons » down every lane.
  for (const lx of LANES) {
    for (let z = 2.5; z < L; z += 5) {
      for (const s of [-1, 1]) fx.glowBox(0.9, 0.03, 0.1, lx + s * 0.32, -0.16, -z - 0.28, mix(c0, c1, z / L), 1.5, { ry: s * 0.75 });
    }
  }
}

/** Portal face (big frame wall with the octagon opening) at local z, facing +Z. */
function portal(k: Kit, z: number, glow: Color): void {
  const { near, fx } = k;
  near.extrude('paint', portalShape(), 2.2, 0, 0, z + 1.1, { tint: SHELL, ao: 0, uv: { mode: 'world', su: 0.25, sv: 0.25 } });
  ring(k, z + 1.18, new Color(0xe8fbff), 2.4, -0.25, 0.18);
  ring(k, z + 1.18, glow, 2, -0.7, 0.1);
  // Light bars flanking the portal + a chevron crown.
  for (const s of [-1, 1]) {
    fx.glowBox(0.25, 18, 0.1, s * 10.5, 8, z + 1.2, glow, 2);
    fx.glowBox(0.25, 14, 0.1, s * 12, 6, z + 1.2, mix(glow, VIOLET, 0.5), 1.6);
  }
  for (let i = 0; i < 3; i++) {
    for (const s of [-1, 1]) fx.glowBox(2.4, 0.22, 0.1, s * 1.0, 13.2 + i * 1.1, z + 1.2, glow, 2.2, { rz: s * -0.5 });
  }
  fx.glowDisc(9, 0, 5, z + 1.25, glow, { intensity: 0.05 });
}

export function buildWarpTemplates(): { entry: SegmentTemplate; exit: SegmentTemplate } {
  const a = newKit(31337, MetroYardDusk);
  interior(a, CYAN, VIOLET);
  portal(a, 0, CYAN);
  const b = newKit(31338, MetroYardDusk);
  interior(b, VIOLET, MAGENTA);
  portal(b, -L, MAGENTA);
  return { entry: finishKit(a, 'warp-in', 1), exit: finishKit(b, 'warp-out', 2) };
}
