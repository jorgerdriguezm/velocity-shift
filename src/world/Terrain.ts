import { BufferAttribute, BufferGeometry, Color } from 'three';
import { fbm, noise3 } from '../art/Noise';
import { AXIS_SLIP, AXIS_X, pathAt } from './Path';
import { PLAN } from './Plan';

/**
 * The island the route is laid across, in world coordinates (x east, −z north; the runner sets off
 * north from the origin):
 *
 *   - the garden plateau in the south, ending in a cliff just past the 96 m mark;
 *   - the gorge: a river far below, a high wall along its east side that the aqueduct's second leg
 *     follows, and nothing at all to the west — the floor falls away into the haze, where the rock
 *     towers stand clear of the far ridges;
 *   - two rock tables in the gorge: the butte the lift wheel and its pool stand on, and the shelf
 *     under the broken span that catches the spillway;
 *   - the headland in the north, a promontory that widens to carry the glasshouse and ends in a
 *     cliff behind its cistern court.
 */

const sm = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** World z of a track distance on the straight beyond the bends. */
export const zOf = (d: number): number => -(d - AXIS_SLIP);

/** Glasshouse building frame: origin at the gate threshold, +Y (plan) = −z. */
export const HOUSE = { x: AXIS_X, z: zOf(PLAN.gate) };

/** The lift wheel's rock table and the shelf pool under the gap. */
export const BUTTE = { x: -26, z: -160, rx: 30, rz: 21, top: -19.2 };
// Close under the broken span. A runner's sight line into the gap is shallow, so the pool has to lie only a
// few metres down to be seen at all: at -6 it shows beside the bridge on the approach and under the bounce.
export const SHELF = { x: AXIS_X + 6, z: zOf(PLAN.lip) - 3, rx: 30, rz: 15, top: -6.4 };

const V = PLAN.valleyY;

/** Garden plateau's cliff line (the gorge is north of it). */
const southRim = (x: number): number => -93 - 7 * Math.sin(x * 0.027 + 0.5) - 3.5 * Math.sin(x * 0.09 + 1.3);
/** Foot of the gorge's east wall. */
export const eastWall = (z: number): number => 124 + 11 * Math.sin(z * 0.021) + 6 * Math.sin(z * 0.057 + 2);
/** Headland: its south face and its west flank, which opens out toward the glasshouse. */
// Phase 4 refinement: 2 m further back, so the landing's built face (kit LandingFace, wall 0.7 m behind the
// landing's front) stands proud of the drop everywhere instead of the ground breaking through it.
const northRim = (x: number): number => zOf(PLAN.landing) - 3.5 + 4 * Math.sin(x * 0.06 + 1) + 2.5 * Math.sin(x * 0.19);
const westFlank = (z: number): number => AXIS_X - 38 - 0.3 * Math.min(250, Math.max(0, zOf(PLAN.landing) - z)) + 6 * Math.sin(z * 0.03 + 1.7);
/** The headland stops in a cliff behind the cistern court. */
const HEAD_END = zOf(PLAN.courtEnd + 12);

/** The river's line along the gorge floor (z as a function of x; it runs out to the west). */
export const riverZ = (x: number): number => -232 + 30 * Math.sin(x * 0.018 + 1) + 11 * Math.sin(x * 0.05);

const table = (x: number, z: number, t: { x: number; z: number; rx: number; rz: number }, seed: number): number => {
  const a = Math.atan2(z - t.z, x - t.x);
  const r = Math.hypot((x - t.x) / t.rx, (z - t.z) / t.rz) * (1 + 0.16 * Math.sin(a * 3 + seed) + 0.09 * Math.sin(a * 7 + seed * 2.3));
  return 1 - sm(0.8, 1.12, r);
};

/** Inside the glasshouse and its court the floors are built stone: the ground stays out of the way. */
function houseFloor(x: number, z: number): number {
  const lx = x - HOUSE.x;
  const ly = HOUSE.z - z;
  if (ly < -40 || ly > 290) return 0;
  const ax = Math.abs(lx);
  // Cistern basin, rotunda pool.
  if (ly > 193 && ly < 239 && ax < 24) return -4.2;
  if (Math.hypot(lx, ly - 156) < 10) return -3;
  const inNave = ly > -2 && ly < 128 && ax < 15;
  const inRot = Math.hypot(lx, ly - 156) < 34;
  const inWing = ly > 142 && ly < 170 && ax < 88;
  const inCourt = ly >= 186 && ly < 264 && ax < 40;
  // Phase 7: past the court the walk carries its water in side channels, as on the viaduct: no lawn in them.
  const inWalk = ly >= 258 && ax < 9;
  return inNave || inRot || inWing || inCourt || inWalk ? -0.9 : 0;
}

/** The terrace's channels are built stone, lower than the walk: the ground stays under them (see World.buildTerrace). */
export const CHANNEL = { from: 344, to: 448, x0: 4.8, x1: 9.4, wall: 10.1, bed: 13.4, y: -0.24 };
function terraceCut(x: number, z: number): number {
  const d = AXIS_SLIP - z;
  if (d < CHANNEL.from - 5 || d > CHANNEL.to + 5) return 0;
  return -1.75 * sm(11.9, 10.3, Math.abs(x - AXIS_X)) * sm(CHANNEL.from - 4, CHANNEL.from - 0.5, d) * sm(CHANNEL.to + 4, CHANNEL.to + 0.5, d);
}

/**
 * Phase 7: hillsides cut into garden terraces: level steps `r` metres high with a steep bank between them. `k` = how far
 * the cut goes there (0 = the plain slope).
 */
const stepped = (h: number, r: number, k: number): number => {
  const q = h / r;
  const f = q - Math.floor(q);
  return h + ((Math.floor(q) + sm(0.62, 0.98, f)) * r - h) * k;
};

/** Ground height at a world point. */
export function groundAt(x: number, z: number): number {
  const n1 = fbm(x * 0.05, 0.3, z * 0.05, 2);
  const n2 = fbm(x * 0.013, 1.1, z * 0.013, 3);

  // ---- Gorge floor ------------------------------------------------------------------------------
  let h = V + fbm(x * 0.018, 2.7, z * 0.018, 3) * 6;
  h -= sm(16, 3, Math.abs(z - riverZ(x))) * 3.4;
  // Out west it simply falls away.
  h -= sm(-40, -260, x) * 120;
  // Talus against the foot of each wall.
  const xe = eastWall(z);
  h += sm(xe - 46, xe - 6, x) * 16;

  // ---- Rock tables ------------------------------------------------------------------------------
  const b = table(x, z, BUTTE, 0.7);
  if (b > 0) h += (BUTTE.top + n1 * 0.5 - h) * b;
  const s = table(x, z, SHELF, 2.1);
  if (s > 0) h += (SHELF.top + n1 * 0.4 - h) * s;

  // ---- East wall --------------------------------------------------------------------------------
  const wall = sm(xe - 6, xe + 12, x);
  if (wall > 0) h += (13 + n2 * 11 + sm(xe + 20, xe + 220, x) * 34 - h) * wall;

  // ---- Garden plateau ---------------------------------------------------------------------------
  const zs = southRim(x);
  const south = sm(zs - 9, zs + 1.5, z);
  if (south > 0) {
    const ax = Math.abs(x);
    const lawn = -0.06 + n1 * 0.3 * sm(7, 16, ax);
    const hills = stepped(Math.max(0, sm(22, 96, x < 0 ? ax * 0.95 : ax * 1.1) * (11 + n2 * 14) + sm(60, 170, z) * 10), 2.8, 0.9);
    h += (lawn + hills - h) * south;
  }

  // ---- Headland ---------------------------------------------------------------------------------
  const zn = northRim(x);
  const xw = westFlank(z);
  const head = sm(zn + 2, zn - 8, z) * sm(xw - 10, xw + 2, x) * sm(HEAD_END - 9, HEAD_END + 1, z);
  if (head > 0) {
    const lx = x - AXIS_X;
    const lawn = -0.08 + n1 * 0.25 * sm(9, 22, Math.abs(lx));
    // The ground rises a little toward the east wall, and in low swells west of the grounds.
    const rise = stepped(sm(34, 90, lx) * (9 + n2 * 6), 2.6, 0.9) * (1 - sm(-470, -500, z) * sm(150, 100, lx));
    h += (Math.max(lawn + rise, wall > 0.5 ? h : -1e9) - h) * head;
    h += (houseFloor(x, z) + terraceCut(x, z)) * head;
  }
  return h;
}

const GRASS_DARK = new Color(0x2f5a34);
const GRASS = new Color(0x4f8a44);
const GRASS_LIGHT = new Color(0x7fa552);
const MEADOW = new Color(0xa5ab60);
const LIMESTONE = new Color(0xcfc6b4);
const LIMESTONE_DARK = new Color(0x9a958c);
const GRAVEL = new Color(0xbcab8a);
const WET = new Color(0x4f6f62);
const _c = new Color();

function terrainColor(x: number, y: number, z: number, ny: number, out: Color): void {
  const n = fbm(x * 0.06, y * 0.06, z * 0.06, 3);
  const n2 = noise3(x * 0.3, 0.5, z * 0.3);
  out.copy(GRASS_DARK).lerp(GRASS, 0.5 + n * 0.8);
  if (y > -10) out.lerp(GRASS_LIGHT, sm(-10, 4, y) * (0.4 + n2 * 0.3));
  if (y > 8) out.lerp(MEADOW, sm(8, 28, y) * 0.5);
  // Steep ground shows banded rock.
  const steep = sm(0.84, 0.56, ny);
  if (steep > 0) {
    const band = Math.sin(y * 0.55 + n * 4) * 0.5 + 0.5;
    out.lerp(_c.copy(LIMESTONE).lerp(LIMESTONE_DARK, 0.25 + band * 0.5 + Math.max(0, -n) * 0.5), steep);
  }
  // River gravel, and damp rock where the tables' pools sit.
  if (y < V + 6) out.lerp(GRAVEL, sm(9, 5.5, Math.abs(z - riverZ(x))) * 0.85);
  if (Math.abs(y - BUTTE.top) < 1.2 || Math.abs(y - SHELF.top) < 1.2) out.lerp(WET, 0.35);
  // Everything deep in the gorge cools toward the haze it stands in.
  if (y < -30) out.lerp(WET, sm(-30, -110, y) * 0.45);
}

/** Centre line x of the route at world z (the route never doubles back, so this is single-valued). */
function centreX(z: number): number {
  const p = { x: 0, z: 0, th: 0 };
  let d = -z;
  for (let i = 0; i < 8; i++) {
    pathAt(d, p);
    d += (p.z - z) / Math.max(0.6, Math.cos(p.th));
  }
  return pathAt(d, p).x;
}

/**
 * The ground mesh: rows of constant z, columns measured from the route's centre line so the grid
 * is finest where the runner looks down on it and opens out toward the horizon.
 */
export function terrainGeometry(): BufferGeometry {
  const offs: number[] = [0];
  let o = 0;
  while (o < 430) {
    o += 2.2 + o * 0.042;
    offs.push(o);
  }
  const cols = [...offs.slice(1).reverse().map((v) => -v), ...offs];
  const rows: number[] = [];
  for (let z = 150; z >= -900; z -= z < -40 && z > -800 ? 3 : 6) rows.push(z);
  const W = cols.length;
  const pos = new Float32Array(W * rows.length * 3);
  let k = 0;
  for (const z of rows) {
    const cx = centreX(z);
    for (const c of cols) {
      const x = cx + c;
      pos[k++] = x;
      pos[k++] = groundAt(x, z);
      pos[k++] = z;
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < rows.length - 1; j++)
    for (let i = 0; i < W - 1; i++) {
      const a = j * W + i;
      const b = a + 1;
      const c = a + W;
      const e = c + 1;
      // Skip the cells lost in the haze out west: nothing down there is ever seen.
      if (pos[a * 3 + 1] < -150 && pos[e * 3 + 1] < -150) continue;
      idx.push(a, b, c, b, e, c);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const N = g.getAttribute('normal');
  const col = new Float32Array(pos.length);
  for (let i = 0; i < pos.length / 3; i++) {
    terrainColor(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], N.getY(i), _c);
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
  }
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.setAttribute('glow', new BufferAttribute(new Float32Array(pos.length / 3), 1));
  g.computeBoundingSphere();
  return g;
}
