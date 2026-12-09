import { Tuning } from '../config/Tuning';
import { lerp, type Rng } from '../core/MathUtil';
import { trainLength, type ObstacleKind, type ObstacleSpec } from './Obstacles';

/** Difficulty tier from distance. Tiers unlock patterns and tighten spacing. */
const TIER_EDGES = [300, 700, 1300, 2200, 3500];
export const MAX_TIER = TIER_EDGES.length;
export function tierForDistance(d: number): number {
  let t = 0;
  while (t < TIER_EDGES.length && d >= TIER_EDGES[t]) t++;
  return t;
}

export interface PatternContext {
  rng: Rng;
  tier: number;
  /** Run speed at the chunk start (m/s). */
  v: number;
  /** Clear run-up before the first obstacle (m). */
  lead: number;
  /** Reaction spacing between consecutive rows (m). */
  gap: number;
  /** Abstract lanes a, b, c → real lanes (a random permutation). */
  lanes: [number, number, number];
}

export interface PatternOut {
  obstacles: ObstacleSpec[];
  /** Chunk length, including a settle zone after the last obstacle. */
  length: number;
}

export interface Pattern {
  name: string;
  /** Relative pick weight per tier (0 = locked). */
  weights: readonly number[];
  build(c: PatternContext): PatternOut;
}

const HALF_DEPTH = 1.5;

/** Wall panels and rails come in a few lengths so their meshes can be prebuilt and pooled. */
export const WALL_LENGTHS = [36, 44, 52] as const;
export const RAIL_GAPS = [12, 16, 20] as const;
export const railLength = (gap: number): number => gap + 2 * Tuning.rail.overlap;

/** Collects obstacles, refusing overlaps within a lane (except ramp → train hand-offs). */
class PB {
  readonly list: ObstacleSpec[] = [];
  private end = 0;

  constructor(private readonly c: PatternContext) {}

  private extent(s: ObstacleSpec): [number, number] {
    const O = Tuning.obstacles;
    const len =
      s.kind === 'train'
        ? trainLength(s.cars ?? 2)
        : s.kind === 'ramp'
          ? O.rampLen
          : s.kind === 'hurdle'
            ? O.hurdleDepth
            : s.kind === 'overhead'
              ? O.overheadDepth
              : (s.len ?? 0);
    return [s.d, s.d + len];
  }

  free(lane: number, d0: number, d1: number): boolean {
    for (const o of this.list) {
      if (o.lane !== lane) continue;
      const [a, b] = this.extent(o);
      if (d1 + HALF_DEPTH > a && d0 - HALF_DEPTH < b) return false;
    }
    return true;
  }

  add(kind: ObstacleKind, lane: number, d: number, extra: Partial<ObstacleSpec> = {}): boolean {
    const s: ObstacleSpec = { kind, lane, d, ...extra };
    const [a, b] = this.extent(s);
    if (!this.free(lane, a, b)) return false;
    this.list.push(s);
    this.end = Math.max(this.end, b);
    return true;
  }

  /** Ramp immediately followed by a train (the only way onto a roof from the ground). */
  rampTrain(lane: number, d: number, cars: number): boolean {
    const O = Tuning.obstacles;
    const len = trainLength(cars);
    if (!this.free(lane, d, d + O.rampLen + len)) return false;
    this.list.push({ kind: 'ramp', lane, d });
    this.list.push({ kind: 'train', lane, d: d + O.rampLen, cars });
    this.end = Math.max(this.end, d + O.rampLen + len);
    return true;
  }

  /** Wall-run panel on side −1 / +1 (outside the lanes, never conflicts with lane obstacles). */
  wall(side: number, d: number, len: number): void {
    this.list.push({ kind: 'wall', lane: side < 0 ? -1 : 3, d, len });
    this.end = Math.max(this.end, d + len);
  }

  /**
   * Two trains in one lane separated by `gap`, linked by a mag-rail that overlaps both roofs.
   * Returns the far end, or −1 if the lane isn't free.
   */
  railLink(lane: number, dA: number, carsA: number, gap: number, carsB: number, withRamp = false): number {
    const lenA = trainLength(carsA);
    const dB = dA + lenA + gap;
    const lenB = trainLength(carsB);
    const rampLen = Tuning.obstacles.rampLen;
    if (!this.free(lane, withRamp ? dA - rampLen : dA, dB + lenB)) return -1;
    if (withRamp) this.list.push({ kind: 'ramp', lane, d: dA - rampLen });
    this.list.push({ kind: 'train', lane, d: dA, cars: carsA });
    this.list.push({ kind: 'train', lane, d: dB, cars: carsB });
    const ov = Tuning.rail.overlap;
    this.list.push({ kind: 'rail', lane, d: dA + lenA - ov, len: railLength(gap) });
    this.end = Math.max(this.end, dB + lenB);
    return dB + lenB;
  }

  /** Mark the chunk as extending to at least `d` (e.g. a moving train's start position). */
  reach(d: number): void {
    this.end = Math.max(this.end, d);
  }

  /** `runway` = extra seconds of clear track after the last obstacle. */
  out(runway = 0): PatternOut {
    return { obstacles: this.list, length: this.end + this.c.v * (0.5 + runway) + 4 };
  }
}

type Cell = 'train' | 'hurdle' | 'overhead' | 'empty';

function rowCells(c: PatternContext): Cell[] {
  const r = c.rng;
  const pool: Cell[][] = [
    ['train', 'hurdle', 'empty'],
    ['train', 'overhead', 'empty'],
    ['hurdle', 'overhead', 'empty'],
    ['hurdle', 'hurdle', 'hurdle'],
    ['train', 'empty', 'empty'],
  ];
  if (c.tier >= 1) pool.push(['train', 'train', 'hurdle'], ['train', 'train', 'overhead'], ['overhead', 'overhead', 'overhead'], ['hurdle', 'overhead', 'hurdle']);
  if (c.tier >= 3) pool.push(['train', 'train', 'empty'], ['overhead', 'hurdle', 'overhead']);
  const cells = r.pick(pool).slice();
  // Shuffle which lane gets what.
  for (let i = cells.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  return cells;
}

function placeCell(b: PB, c: PatternContext, cell: Cell, lane: number, d: number): void {
  if (cell === 'train') b.add('train', lane, d, { cars: c.rng.int(1, c.tier >= 2 ? 3 : 2) });
  else if (cell !== 'empty') b.add(cell, lane, d);
}

// ------------------------------------------------------------------ patterns

const gates: Pattern = {
  name: 'gates',
  weights: [3, 2.2, 1.6, 1.2, 1, 1],
  build(c) {
    const b = new PB(c);
    const rows = 1 + c.rng.int(0, c.tier >= 1 ? 1 : 0) + (c.tier >= 3 ? 1 : 0);
    let d = c.lead;
    for (let r = 0; r < rows; r++) {
      const cells = rowCells(c);
      for (let l = 0; l < 3; l++) placeCell(b, c, cells[l], l, d);
      d += c.gap * c.rng.range(1.3, 1.8);
    }
    return b.out();
  },
};

const trainWall: Pattern = {
  name: 'trainWall',
  weights: [2, 2, 1.5, 1.2, 1, 1],
  build(c) {
    const b = new PB(c);
    const [a, bb, cc] = c.lanes;
    const carsA = c.rng.int(2, 3);
    const carsB = c.rng.int(2, c.tier >= 2 ? 4 : 3);
    b.add('train', a, c.lead, { cars: carsA });
    const dB = c.lead + c.rng.range(0, 8);
    b.add('train', bb, dB, { cars: carsB });
    // The open lane gets something to read at higher tiers.
    if (c.tier >= 1) {
      const n = c.tier >= 3 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const d = c.lead + c.gap * (0.9 + i * 1.5) + c.rng.range(0, 4);
        b.add(c.rng.chance(0.5) ? 'hurdle' : 'overhead', cc, d);
      }
    }
    return b.out();
  },
};

const duckJump: Pattern = {
  name: 'duckJump',
  weights: [1.4, 1.4, 1.3, 1.2, 1.2, 1.2],
  build(c) {
    const b = new PB(c);
    // Full-width rows: no lane escape, you must read jump vs. roll. Tight variants need a slam-roll.
    const tight = c.tier >= 3 && c.rng.chance(0.5);
    const first: ObstacleKind = c.rng.chance(0.5) ? 'hurdle' : 'overhead';
    const second: ObstacleKind = first === 'hurdle' ? 'overhead' : 'hurdle';
    const spacing = tight ? c.v * 0.62 : c.gap * c.rng.range(1.2, 1.6);
    for (let l = 0; l < 3; l++) b.add(first, l, c.lead);
    for (let l = 0; l < 3; l++) b.add(second, l, c.lead + spacing);
    if (c.tier >= 2 && c.rng.chance(0.5)) {
      const d = c.lead + spacing + c.gap * 1.3;
      const cells = rowCells(c);
      for (let l = 0; l < 3; l++) placeCell(b, c, cells[l], l, d);
    }
    return b.out();
  },
};

const rampClimb: Pattern = {
  name: 'rampClimb',
  weights: [0, 1.6, 1.6, 1.5, 1.5, 1.5],
  build(c) {
    const b = new PB(c);
    const O = Tuning.obstacles;
    const [a, bb, cc] = c.lanes;
    const carsA = c.rng.int(2, 4);
    b.rampTrain(a, c.lead, carsA);
    const roofStart = c.lead + O.rampLen;
    // A neighbouring train you can hop across to on the roofs.
    const dB = roofStart + c.rng.range(4, 14);
    b.add('train', bb, dB, { cars: c.rng.int(2, 3) });
    // Ground clutter in the last lane.
    const endA = roofStart + trainLength(carsA);
    for (let d = c.lead + c.gap * 0.6; d < endA; d += c.gap * c.rng.range(1.2, 1.7)) {
      const k = c.rng.next();
      if (k < 0.4) b.add('hurdle', cc, d);
      else if (k < 0.8) b.add('overhead', cc, d);
      else if (c.tier >= 3) b.add('train', cc, d, { cars: 1 });
    }
    return b.out();
  },
};

const slalom: Pattern = {
  name: 'slalom',
  weights: [0, 1, 1.5, 1.5, 1.5, 1.5],
  build(c) {
    const b = new PB(c);
    const seq = c.rng.chance(0.5) ? [c.lanes[0], c.lanes[2], c.lanes[0], c.lanes[2]] : [c.lanes[0], c.lanes[1], c.lanes[2], c.lanes[1]];
    const n = 3 + (c.tier >= 3 ? 1 : 0);
    let d = c.lead;
    for (let i = 0; i < n; i++) {
      const cars = c.rng.int(1, 2);
      b.add('train', seq[i], d, { cars });
      // Partner obstacle in another lane on the same row keeps exactly one lane clean.
      const others = [0, 1, 2].filter((l) => l !== seq[i]);
      const partner = c.rng.pick(others);
      if (c.tier >= 2 && c.rng.chance(0.6)) b.add(c.rng.chance(0.5) ? 'hurdle' : 'overhead', partner, d + c.rng.range(0, 6));
      d += c.gap * c.rng.range(1.25, 1.6);
    }
    return b.out();
  },
};

const oncoming: Pattern = {
  name: 'oncoming',
  weights: [0, 0, 1.2, 1.5, 1.8, 2],
  build(c) {
    const b = new PB(c);
    const [a, bb, cc] = c.lanes;
    const ratio = Math.min(0.9, 0.45 + 0.1 * (c.tier - 2) + c.rng.range(0, 0.15));
    const cars = c.rng.int(2, 3);
    const meet = c.lead + c.gap * c.rng.range(1.2, 1.8);
    // Starts moving as the runner enters the chunk; meets them at ≈ `meet`.
    const d0 = meet * (1 + ratio) + Tuning.player.halfDepth;
    b.add('train', a, d0, { cars, closeRatio: ratio, activateD: 0 });
    // Block one other lane around the meeting point so the read matters.
    if (c.rng.chance(0.6)) b.add('train', bb, meet - c.rng.range(4, 10), { cars: c.rng.int(1, 2) });
    else b.add(c.rng.chance(0.5) ? 'hurdle' : 'overhead', bb, meet);
    if (c.tier >= 3) b.add(c.rng.chance(0.5) ? 'hurdle' : 'overhead', cc, meet + c.gap * 0.9);
    // Follow-up beyond the meet in the free lanes.
    const after = meet + c.gap * 1.6;
    if (c.rng.chance(0.7)) b.add('train', c.rng.pick([bb, cc]), after, { cars: c.rng.int(1, 2) });
    b.reach(d0 + trainLength(cars));
    return b.out();
  },
};

const roofRun: Pattern = {
  name: 'roofRun',
  weights: [0, 0, 1.1, 1.5, 1.7, 1.8],
  build(c) {
    const b = new PB(c);
    const O = Tuning.obstacles;
    const [a, bb, cc] = c.lanes;
    // Ramp onto a train that is rail-linked to the next one in the same lane.
    const roof0 = c.lead + O.rampLen;
    b.railLink(a, roof0, 3, c.rng.pick([12, 16] as const), 2, true);
    // Staggered trains in the other lanes: the roofs form a path, the ground under them is a gauntlet.
    const dB = roof0 + c.rng.range(10, 20);
    b.add('train', bb, dB, { cars: c.rng.int(3, 4) });
    const dC = dB + c.rng.range(18, 30);
    b.add('train', cc, dC, { cars: c.rng.int(2, 3) });
    for (let d = c.lead + c.gap; d < dC; d += c.gap * 1.4) {
      const l = c.rng.pick([0, 1, 2]);
      b.add(c.rng.chance(0.5) ? 'hurdle' : 'overhead', l, d);
    }
    return b.out();
  },
};

const wallRun: Pattern = {
  name: 'wallRun',
  weights: [0, 1.6, 1.7, 1.7, 1.7, 1.7],
  build(c) {
    const b = new PB(c);
    const side = c.rng.chance(0.5) ? -1 : 1;
    const outer = side < 0 ? 0 : 2;
    const far = 2 - outer;
    const len = c.rng.pick(WALL_LENGTHS);
    const d0 = c.lead;
    b.wall(side, d0 - 6, len);
    // Ground hazards in the outer lane, under the panel — the wall is the clean line over them.
    let k = 0;
    for (let d = d0 + 4; d < d0 + len - 16; d += c.gap * c.rng.range(0.75, 1.0), k++) {
      if (c.tier >= 3 && k % 3 === 2) b.add('train', outer, d, { cars: 1 });
      else b.add(k % 2 ? 'overhead' : 'hurdle', outer, d);
    }
    // The middle lane is walled by a long train; the far lane gets its own reading problem.
    b.add('train', 1, d0 + c.rng.range(0, 6), { cars: c.tier >= 3 ? 4 : 3 });
    for (let d = d0 + c.gap * 0.5; d < d0 + len; d += c.gap * c.rng.range(1.2, 1.6)) {
      const r = c.rng.next();
      if (r < 0.35) b.add('hurdle', far, d);
      else if (r < 0.7) b.add('overhead', far, d);
      else b.add('train', far, d, { cars: 1 });
    }
    return b.out();
  },
};

const railBridge: Pattern = {
  name: 'railBridge',
  weights: [0, 1.5, 1.7, 1.7, 1.7, 1.7],
  build(c) {
    const b = new PB(c);
    const O = Tuning.obstacles;
    const [a, bb, cc] = c.lanes;
    const end = b.railLink(a, c.lead + O.rampLen, 2, c.rng.pick(RAIL_GAPS), c.rng.int(1, 2), true);
    // Neighbouring lanes: a train wall and a ground gauntlet, so the high line is the stylish one.
    b.add('train', bb, c.lead + c.rng.range(10, 18), { cars: c.rng.int(2, 3) });
    for (let d = c.lead + c.gap * 0.7; d < end - 4; d += c.gap * c.rng.range(1.1, 1.5)) {
      const r = c.rng.next();
      b.add(r < 0.45 ? 'hurdle' : r < 0.9 ? 'overhead' : 'train', cc, d, { cars: 1 });
    }
    return b.out();
  },
};

/**
 * HIGH LINE — the signature parkour chain laid out end to end in one lane:
 * wall-run panel → ramp → roof → mag-rail grind → roof → drop. Taking the whole line links
 * WALL RUN ▸ GRIND ▸ ROOF DROP, which walks the Flow multiplier ×2 → ×4 → ×8.
 * The ground under it stays a (provably) runnable gauntlet.
 */
const highLine: Pattern = {
  name: 'highLine',
  weights: [0, 1.7, 2, 2, 2, 2],
  build(c) {
    const b = new PB(c);
    const O = Tuning.obstacles;
    const side = c.rng.chance(0.5) ? -1 : 1;
    const outer = side < 0 ? 0 : 2;
    const far = 2 - outer;
    const d0 = c.lead;
    const len = WALL_LENGTHS[0];
    b.wall(side, d0 - 6, len);
    // Under the panel: a barrier pair that the wall line sails over.
    b.add('hurdle', outer, d0 + 5);
    b.add('overhead', outer, d0 + 5 + Math.max(c.gap * 0.75, c.v * 0.7));
    // Off the panel, straight up the ramp onto the rail-linked roofs.
    const ramp = d0 - 6 + len + Math.max(6, c.v * 0.35);
    const end = b.railLink(outer, ramp + O.rampLen, 1, c.rng.pick(RAIL_GAPS), c.rng.int(1, 2), true);
    // Centre: a train wall alongside the roofs. Far lane: its own reading problem.
    b.add('train', 1, ramp + c.rng.range(2, 10), { cars: c.rng.int(2, 3) });
    for (let d = d0 + c.gap * 0.6; d < end - 6; d += c.gap * c.rng.range(1.2, 1.6)) {
      const r = c.rng.next();
      if (r < 0.4) b.add('hurdle', far, d);
      else if (r < 0.8) b.add('overhead', far, d);
      else if (c.tier >= 2) b.add('train', far, d, { cars: 1 });
    }
    return b.out();
  },
};

export const PATTERNS: readonly Pattern[] = [gates, trainWall, duckJump, rampClimb, slalom, oncoming, roofRun, wallRun, railBridge, highLine];

// ------------------------------------------------------------------ Split Gate (Express Line / Flux Vault)

/**
 * The stretch behind a Split Gate, chunk-relative. `gate` = distance from the chunk start to the
 * gate; the divider runs for `vault` metres after it.
 *
 * - FLUX VAULT (right lane, sealed): a gauntlet built from the four vault pieces — laser barriers,
 *   a wall-run panel over a train, an elevated mag-rail link between two roofs, and (tier 2+) an
 *   oncoming train you have to be on the wall for.
 * - EXPRESS LINE (left + centre): ordinary two-lane reading at standard density.
 *
 * `level` degrades the layout when the fairness proof fails: 0 full · 1 no moving train ·
 * 2 lasers only · 3 empty (always fair).
 */
export function buildSplit(c: PatternContext, gate: number, vault: number, exit: number, level: number): PatternOut {
  const b = new PB(c);
  const O = Tuning.obstacles;
  const V = Tuning.split.lane;
  const rng = c.rng;
  const end = gate + vault;
  const laser = (lane: number, d: number, k: number): boolean => b.add(k % 2 ? 'overhead' : 'hurdle', lane, d);
  const step = Math.max(c.gap * 0.8, c.v * 0.72);

  if (level <= 1) {
    let d = gate + Math.max(12, c.v * 0.55);
    const railFirst = rng.chance(0.5);
    for (let part = 0; part < 2; part++) {
      const rail = (part === 0) === railFirst;
      if (rail) {
        // Elevated mag-rail: ramp → roof → grind → roof → drop.
        const far = b.railLink(V, d + O.rampLen, 1, RAIL_GAPS[0], 1, true);
        d = far > 0 ? far : d + 45;
      } else {
        const moving = level === 0 && c.tier >= 2;
        const len = WALL_LENGTHS[0];
        b.wall(1, d, len);
        if (moving) {
          // Oncoming train: it meets the runner mid-panel, so the wall is the only way past.
          const ratio = 0.5;
          const meet = d + 17;
          const act = Math.max(0, d - 10);
          b.add('train', V, meet + ratio * (meet - act) + Tuning.player.halfDepth, { cars: 1, closeRatio: ratio, activateD: act });
          b.reach(d + len + 8);
        } else {
          b.add('train', V, d + 9, { cars: 1 });
        }
        d += len;
      }
      // A laser barrier between the two set pieces (and after the last, if there is room).
      d += Math.max(8, c.v * 0.4);
      if (d + step * 0.5 < end - 10 && (part === 0 || end - d > step * 1.4)) {
        laser(V, d, rng.int(0, 1));
        d += step * 0.7;
      }
    }
  } else if (level === 2) {
    let k = rng.int(0, 1);
    for (let d = gate + Math.max(14, c.v * 0.7); d < end - 12; d += Math.max(c.gap, c.v * 0.9)) laser(V, d, k++);
  }

  // Express: rows across the two open lanes.
  if (level <= 2) {
    let d = gate + c.lead * 0.7;
    let lastTrain = -1;
    while (d < end - 14) {
      const r = rng.next();
      if (level <= 1 && r < 0.45) {
        const lane = lastTrain === 0 ? 1 : lastTrain === 1 ? 0 : rng.int(0, 1);
        b.add('train', lane, d, { cars: rng.int(1, 2) });
        lastTrain = lane;
        if (rng.chance(0.5)) laser(1 - lane, d + rng.range(2, 8), rng.int(0, 1));
      } else if (r < 0.75) {
        const k = rng.int(0, 1);
        laser(0, d, k);
        laser(1, d, rng.chance(0.5) ? k : k + 1);
        lastTrain = -1;
      } else {
        laser(rng.int(0, 1), d, rng.int(0, 1));
        lastTrain = -1;
      }
      d += c.gap * rng.range(1.3, 1.7);
    }
  }
  return { obstacles: b.list, length: gate + vault + exit };
}

// ------------------------------------------------------------------ Sentinel encounter patterns
// Only shock barriers (hurdles / overheads): every lane stays passable by jump or roll, so the
// drone's lane locks and sweeps can never combine with them into a wall. Each pattern ends in a
// clear runway — the window the drone fires into.

/** Seconds of clear track after each encounter pattern (drone attack window). */
const ENCOUNTER_RUNWAY = 1.7;

const shockKind = (c: PatternContext): ObstacleKind => (c.rng.chance(0.5) ? 'hurdle' : 'overhead');

const shockRows: Pattern = {
  name: 'shockRows',
  weights: [1, 1, 1, 1, 1, 1],
  build(c) {
    const b = new PB(c);
    let d = c.lead;
    const rows = 2 + (c.tier >= 3 ? 1 : 0);
    for (let r = 0; r < rows; r++) {
      const open = c.rng.int(0, 2);
      for (let l = 0; l < 3; l++) if (l !== open || c.rng.chance(0.35)) b.add(shockKind(c), l, d, { shock: true });
      d += c.gap * c.rng.range(1.15, 1.5);
    }
    return b.out(ENCOUNTER_RUNWAY);
  },
};

const shockGate: Pattern = {
  name: 'shockGate',
  weights: [1, 1, 1, 1, 1.2, 1.2],
  build(c) {
    const b = new PB(c);
    const first = shockKind(c);
    for (let l = 0; l < 3; l++) b.add(first, l, c.lead, { shock: true });
    const d2 = c.lead + c.gap * c.rng.range(1.2, 1.5);
    const [x, y, z] = c.lanes;
    b.add(first === 'hurdle' ? 'overhead' : 'hurdle', x, d2, { shock: true });
    b.add(shockKind(c), y, d2, { shock: true });
    if (c.tier >= 3) b.add(shockKind(c), z, d2 + c.gap * 0.5, { shock: true });
    return b.out(ENCOUNTER_RUNWAY);
  },
};

const shockStagger: Pattern = {
  name: 'shockStagger',
  weights: [1, 1, 1.1, 1.1, 1.1, 1.1],
  build(c) {
    const b = new PB(c);
    const n = 3 + (c.tier >= 3 ? 1 : 0);
    for (let i = 0; i < n; i++) b.add(shockKind(c), c.lanes[i % 3], c.lead + i * c.gap * 0.62, { shock: true });
    return b.out(ENCOUNTER_RUNWAY);
  },
};

export const ENCOUNTER_PATTERNS: readonly Pattern[] = [shockRows, shockGate, shockStagger];

/** Per-district pattern weight multipliers (Metro, Skyline, Aqueduct, Maglev). */
export const BIOME_BIAS: readonly Readonly<Record<string, number>>[] = [
  {},
  { wallRun: 2.2, railBridge: 1.3, roofRun: 1.25, highLine: 1.4 },
  { duckJump: 1.5, gates: 1.3, rampClimb: 1.2, trainWall: 0.8 },
  { oncoming: 1.8, slalom: 1.4, roofRun: 1.3, railBridge: 1.25, highLine: 1.2 },
];

/** A short obstacle-free stretch (always fair) — used as a breather and as the generator's fallback. */
export function breather(c: PatternContext): PatternOut {
  return { obstacles: [], length: Math.max(30, c.v * 1.8) };
}

export function makeContext(rng: Rng, startD: number, v: number): PatternContext {
  const tier = tierForDistance(startD);
  const k = tier / MAX_TIER;
  const lanes = [0, 1, 2] as [number, number, number];
  for (let i = 2; i > 0; i--) {
    const j = rng.int(0, i);
    [lanes[i], lanes[j]] = [lanes[j], lanes[i]];
  }
  return {
    rng,
    tier,
    v,
    lead: v * lerp(1.15, 0.85, k),
    gap: v * lerp(1.25, 0.72, k),
    lanes,
  };
}

export function pickPattern(
  rng: Rng,
  tier: number,
  avoid: string,
  bias: Readonly<Record<string, number>> = {},
  from: readonly Pattern[] = PATTERNS,
): Pattern {
  const w = (p: Pattern): number => (p.name === avoid ? 0 : (p.weights[tier] ?? 0) * (bias[p.name] ?? 1));
  let total = 0;
  for (const p of from) total += w(p);
  let r = rng.next() * total;
  for (const p of from) {
    r -= w(p);
    if (r <= 0 && w(p) > 0) return p;
  }
  return from[0];
}
