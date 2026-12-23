import { LANE, Tuning, speedAt } from '../config/Tuning';
import { Rng } from '../core/MathUtil';
import { FULL_X, GIRDER_HALF, LANE_HALF, SPAN_CRUMBLE, SPAN_GIRDER, SPAN_IRON, SPAN_STONE, type Course } from './Course';
import { OB_BOXES, Ob, type ObKind } from './Obstacles';
import { layRoute } from './Route';
import { PLAN } from './Plan';
import { zoneMixAt } from './Zones';

const HIGH = Tuning.course.highY;
const P = Tuning.player;
const ROWS = 84;
/** The first procedural chunk after the authored section is a breather. */
/** A breath of open causeway after the authored route before the first real chunk. */
const ROUTE_CALM = PLAN.end + 20;
/** The difficulty ramp starts where it always did relative to the end of the authored route. */
const DIFF_SHIFT = PLAN.end - 480;

/** Height above the launch point, `t` seconds after a Bounce-Mushroom. */
const arcY = (t: number): number => P.bounceV * t - 0.5 * P.gravity * t * t;

/** Validator cell states. */
const FREE = 0;
const VOID = 1;
const WALL = 2;
const ACTION = 3;

/**
 * The pacing director. It lays the island out in chunks of 35–60 m (path forks run a little longer
 * at top speed), alternating action gauntlets with calm stretches, bounce routes up to the High
 * Canopy and glider chasms, and forking the path every ~300 m.
 *
 * Everything is placed in *time*, not metres: gaps, rows and launch arcs are sized from the cruise
 * speed at that distance, so a jump that works at 13 m/s still works at 25. Each chunk then has to
 * pass `validate()` — the Fair-Path Guarantee — before the generator moves on.
 */
export class Generator {
  cursor = 0;
  chunks = 0;
  /** Chunks that failed validation and had to be softened (expected: 0). */
  repaired = 0;
  lastKind = 'start';
  private rng = new Rng(1);
  private nextFork = 300;
  private beat = 0;
  private free = 0;
  private readonly grid = new Uint8Array(ROWS * 3);

  reset(course: Course, seed: number, handles = false, expedition = false, gate = false): void {
    this.rng = new Rng(seed);
    course.reset();
    this.chunks = this.repaired = 0;
    this.beat = 0;
    this.free = 0;
    this.nextFork = 300;
    this.lastKind = 'start';
    // The authored opening (garden, viaduct, terrace); the procedural course picks up after it.
    this.cursor = layRoute(course, handles, expedition, gate);
    this.nextFork = this.cursor + 160;
  }

  /** Build ahead of the runner. */
  fill(course: Course, distance: number): void {
    const ahead = distance + Tuning.course.ahead;
    while (this.cursor < ahead) this.build(course);
  }

  private build(c: Course): void {
    const d0 = this.cursor;
    const v = speedAt(d0);
    const diff = Math.min(1, Math.max(0, d0 - DIFF_SHIFT) / 2600);
    const first = c.obs.n;
    let len: number;
    if (d0 >= this.nextFork) {
      this.nextFork = d0 + 300;
      this.lastKind = 'fork';
      len = this.fork(c, d0, v, diff);
    } else if (d0 < ROUTE_CALM) {
      this.lastKind = 'calm';
      len = this.calm(c, d0, v, false);
    } else {
      const b = this.beat++ % 6;
      if (b === 0 || b === 2) {
        this.lastKind = 'gauntlet';
        len = this.gauntlet(c, d0, v, diff);
      } else if (b === 1) {
        this.lastKind = 'bounce';
        len = this.bounce(c, d0, v, diff);
      } else if (b === 3) {
        this.lastKind = 'chasm';
        len = this.chasm(c, d0, v);
      } else if (b === 4 && diff > 0.12) {
        this.lastKind = 'rollers';
        len = this.rollers(c, d0, v, diff);
      } else {
        this.lastKind = 'calm';
        len = this.calm(c, d0, v, true);
      }
    }
    if (!this.validate(c, d0, d0 + len, v, first)) {
      // Never ship an unfair chunk: first turn its walls into hurdles, then clear it.
      this.repaired++;
      for (let i = first; i < c.obs.n; i++) if (c.obs.items[i].kind === Ob.Bramble) c.obs.items[i].kind = Ob.Hurdle;
      if (!this.validate(c, d0, d0 + len, v, first)) {
        for (let i = c.obs.n - 1; i >= first; i--) {
          const k = c.obs.items[i].kind;
          if (k !== Ob.Mushroom && k !== Ob.Ring) c.obs.remove(i);
        }
      }
    }
    this.cursor = d0 + len;
    this.chunks++;
  }

  // ---------------------------------------------------------------------------------------------
  // Chunks

  private calm(c: Course, d0: number, v: number, obstacle: boolean): number {
    const r = this.rng;
    const len = r.range(36, 42);
    c.addSpan(d0, d0 + len, -FULL_X, FULL_X, 0, SPAN_STONE);
    const lane = r.int(-1, 1);
    this.coinLine(c, lane, d0 + 5, 7, 2.3, 0.9);
    if (obstacle) {
      const l2 = r.int(-1, 1);
      const d = d0 + len * 0.66;
      if (r.chance(0.5)) {
        c.addOb(Ob.Hurdle, d, l2);
        this.coinArc(c, l2, d, v);
      } else c.addOb(Ob.Arch, d, l2);
    }
    this.free = lane;
    return len;
  }

  private gauntlet(c: Course, d0: number, v: number, diff: number): number {
    const r = this.rng;
    const len = r.range(44, 60);
    c.addSpan(d0, d0 + len, -FULL_X, FULL_X, 0, SPAN_STONE);
    const gap = this.rowGap(v);
    const mist = zoneMixAt(d0) > 0.5;
    let d = d0 + 7;
    while (d < d0 + len - 6) {
      this.row(c, d, v, diff, mist);
      d += gap * r.range(1, 1.25);
    }
    return len;
  }

  /** Bounce-Mushroom up to a High Canopy walkway, with an easier gauntlet below. */
  private bounce(c: Course, d0: number, v: number, diff: number): number {
    const r = this.rng;
    const len = r.range(50, 60);
    c.addSpan(d0, d0 + len, -FULL_X, FULL_X, 0, SPAN_STONE);
    const a = r.int(-1, 1);
    const md = d0 + 8;
    const mush = c.addOb(Ob.Mushroom, md, a);
    const end = d0 + len - 9;
    c.addSpan(md + 3, end, a * LANE - LANE_HALF, a * LANE + LANE_HALF, HIGH, SPAN_IRON);
    // Coins trace the launch.
    for (let i = 1; i <= 4; i++) {
      const t = i * 0.085;
      c.addPick(md - 1 + v * t, a * LANE, 0.9 + P.bounceV * t - 0.5 * P.gravity * t * t);
    }
    const land = md - 1 + v * 0.82;
    for (let d = land; d < end - 4; d += 2.4) c.addPick(d, a * LANE, HIGH + 0.9);
    if (r.chance(0.4)) c.addPick(end - 2.5, a * LANE, HIGH + 1.1, true);
    else {
      // A boost ring just past the end rewards jumping off rather than dropping.
      c.addOb(Ob.Ring, end + v * 0.28, a, HIGH + 2.0);
      for (let i = 1; i <= 3; i++) c.addPick(end + v * (0.28 + i * 0.16), a * LANE, HIGH + 2.4 - i * 0.2);
    }
    if (mush) {
      const gap = this.rowGap(v) * 1.2;
      let d = md + gap;
      const mist = zoneMixAt(d0) > 0.5;
      while (d < d0 + len - 8) {
        this.row(c, d, v, diff * 0.6, mist);
        d += gap * r.range(1.1, 1.4);
      }
    }
    return len;
  }

  /**
   * A serene glider-bridge: the causeway is gone for ~1.15 s of travel. One lane keeps an iron girder
   * (the guaranteed path); the other two launch from mushrooms through a boost ring that carries
   * the runner across even without the glider.
   */
  private chasm(c: Course, d0: number, v: number): number {
    const r = this.rng;
    const lip = d0 + 12;
    const far = lip + v * 1.15;
    const len = far - d0 + 12;
    c.addSpan(d0, lip, -FULL_X, FULL_X, 0, SPAN_STONE);
    c.addSpan(far, d0 + len, -FULL_X, FULL_X, 0, SPAN_STONE);
    const b = r.int(-1, 1);
    c.addSpan(lip - 0.5, far + 0.5, b * LANE - GIRDER_HALF, b * LANE + GIRDER_HALF, 0, SPAN_GIRDER);
    for (let d = lip + 1; d < far; d += 2.6) c.addPick(d, b * LANE, 0.9);
    for (let l = -1; l <= 1; l++) {
      if (l === b) continue;
      const md = lip - 1.7;
      c.addOb(Ob.Mushroom, md, l);
      // The ring sits on the launch arc, 0.7 s after the bounce.
      c.addOb(Ob.Ring, md - 1 + v * 0.7, l, arcY(0.7) + 0.75);
      for (let i = 1; i <= 4; i++) c.addPick(md - 1 + v * i * 0.14, l * LANE, 0.9 + arcY(i * 0.14));
      for (let i = 1; i <= 4; i++) c.addPick(md - 1 + v * (0.7 + i * 0.15), l * LANE, arcY(0.7) + 2.3 - i * i * 0.2);
    }
    this.free = b;
    return len;
  }

  private rollers(c: Course, d0: number, v: number, diff: number): number {
    const r = this.rng;
    const len = r.range(44, 50);
    c.addSpan(d0, d0 + len, -FULL_X, FULL_X, 0, SPAN_STONE);
    const n = diff > 0.45 ? 3 : 2;
    const gap = this.rowGap(v) * 1.25;
    let lane = r.int(-1, 1);
    for (let i = 0; i < n; i++) {
      const d = d0 + 26 + i * gap;
      if (d > d0 + len - 4) break;
      const o = c.addOb(Ob.Roller, d, lane);
      if (o) o.vz = 5 + 4 * diff;
      const other = lane === 0 ? (r.chance(0.5) ? -1 : 1) : 0;
      this.coinLine(c, other, d - 6, 4, 2.2, 0.9);
      lane = other;
    }
    this.free = lane;
    return len;
  }

  /**
   * The path forks: the centre lane falls away. One side is the Safe Stone Path, the other the
   * Wilds — a narrow girder, a mushroom over a gap, a crumbling bridge (with a cracked barrier
   * later on), and an Ancient Relic at the end.
   */
  private fork(c: Course, d0: number, v: number, diff: number): number {
    const r = this.rng;
    const s = r.chance(0.5) ? -1 : 1;
    const w = -s;
    const vc = Math.min(v, 19);
    const A = d0 + 10;
    const g1 = A + 0.62 * vc;
    const b0 = g1 + 0.36 * v;
    const b1 = b0 + 0.8 * vc;
    const g2 = b1 + 0.28 * v;
    const B = g2 + 0.6 * vc;
    const len = B - d0 + 10;
    c.addSpan(d0, A, -FULL_X, FULL_X, 0, SPAN_STONE);
    c.addSpan(B, d0 + len, -FULL_X, FULL_X, 0, SPAN_STONE);

    // Centre lane: a mushroom on the prow throws a runner who has not chosen up into the air to steer.
    c.addOb(Ob.Mushroom, A - 1.4, 0);

    // Safe Stone Path.
    c.addSpan(A - 0.5, B + 0.5, s * LANE - LANE_HALF, s * LANE + LANE_HALF, 0, SPAN_STONE);
    c.addOb(Ob.Hurdle, A + (B - A) * 0.42, s);
    if (diff > 0.2) c.addOb(Ob.Arch, A + (B - A) * 0.78, s);
    this.coinLine(c, s, A + 2, 3, 2.4, 0.9);

    // Wilds Shortcut.
    const wx = w * LANE;
    c.addSpan(A - 0.5, g1, wx - GIRDER_HALF, wx + GIRDER_HALF, 0, SPAN_GIRDER);
    const m = c.addOb(Ob.Mushroom, g1 - 1.0, w);
    if (m) m.chain = true;
    const pieces = Math.max(2, Math.round((b1 - b0) / 3));
    const pl = (b1 - b0) / pieces;
    for (let i = 0; i < pieces; i++) c.addSpan(b0 + i * pl, b0 + (i + 1) * pl, wx - LANE_HALF * 0.86, wx + LANE_HALF * 0.86, 0, SPAN_CRUMBLE);
    c.addSpan(g2, B + 0.5, wx - GIRDER_HALF, wx + GIRDER_HALF, 0, SPAN_GIRDER);
    if (d0 > 520) c.addOb(Ob.Cracked, b0 + (b1 - b0) * 0.6, w);
    c.addPick(g2 + 0.34 * vc, wx, 1.15, true);
    this.coinLine(c, w, A + 1, 3, 2.2, 0.9);
    for (let i = 1; i <= 4; i++) {
      const t = i * 0.13;
      c.addPick(g1 - 2 + v * t, wx, 0.9 + P.chainBounceV * t - 0.5 * P.gravity * t * t);
    }
    for (let d = b0 + 1.5; d < b1 - 1; d += 2.6) c.addPick(d, wx, 0.9);
    c.addFork((b0 + b1) / 2, wx);
    this.free = s;
    return len;
  }

  // ---------------------------------------------------------------------------------------------
  // Building blocks

  /** Distance between obstacle rows: reaction time at this speed plus room to change lane. */
  private rowGap(v: number): number {
    return Math.max(9.5, v * 0.66 + 2.5);
  }

  private soft(diff: number, mist: boolean): ObKind {
    const p = this.rng.next();
    if (mist && p < 0.3) return Ob.Pool;
    if (diff > 0.25 && p < 0.45) return Ob.Drone;
    return p < 0.72 ? Ob.Hurdle : Ob.Arch;
  }

  /** One row of obstacles. The free lane wanders by at most one lane per row. */
  private row(c: Course, d: number, v: number, diff: number, mist: boolean): void {
    const r = this.rng;
    const f = Math.max(-1, Math.min(1, this.free + r.int(-1, 1)));
    this.free = f;
    const o1 = f === -1 ? 0 : -1;
    const o2 = f === 1 ? 0 : 1;
    const p = r.next();
    if (p < 0.2) {
      // A full-width step or lintel: everyone jumps (or rolls).
      const k = r.chance(0.55) ? Ob.Hurdle : Ob.Arch;
      for (let l = -1; l <= 1; l++) c.addOb(k, d, l);
      if (k === Ob.Hurdle) this.coinArc(c, f, d, v);
    } else if (d > 260 && p < 0.3 + diff * 0.2) {
      // Dash gate: a cracked barrier between two bramble walls.
      c.addOb(Ob.Cracked, d, f);
      c.addOb(Ob.Bramble, d, o1);
      c.addOb(Ob.Bramble, d, o2);
      this.coinLine(c, f, d - 6.6, 3, 2.2, 0.9);
    } else if (p < 0.62) {
      c.addOb(Ob.Bramble, d, r.chance(0.5) ? o1 : o2);
      c.addOb(this.soft(diff, mist), d, f);
      this.coinLine(c, f, d + 3.5, 2, 2.2, 0.9);
    } else if (p < 0.82) {
      c.addOb(Ob.Bramble, d, o1);
      c.addOb(Ob.Bramble, d, o2);
      this.coinLine(c, f, d - 2.2, 3, 2.2, 0.9);
    } else {
      c.addOb(this.soft(diff, mist), d, o1);
      c.addOb(this.soft(diff, mist), d, o2);
      this.coinLine(c, f, d - 2.2, 3, 2.2, 0.9);
    }
  }

  private coinLine(c: Course, lane: number, d: number, n: number, step: number, y: number): void {
    for (let i = 0; i < n; i++) c.addPick(d + i * step, lane * LANE, y);
  }

  /** Five coins over a hurdle, on the arc of a well-timed jump. */
  private coinArc(c: Course, lane: number, d: number, v: number): void {
    for (let i = -2; i <= 2; i++) c.addPick(d + i * v * 0.11, lane * LANE, 0.95 + 1.35 * (1 - (i * i) / 5.5));
  }

  // ---------------------------------------------------------------------------------------------
  // Fair-Path Guarantee

  /**
   * Proves that a runner entering the chunk can leave it on foot. The chunk is rasterised into
   * 1 m × 3-lane cells — open floor, void, wall (bramble) or "needs an action" (jump, roll, dash:
   * hurdles, arches, cracked barriers, drones, rollers, pools, and voids short enough to jump) —
   * and reachability is swept forward: a lane stays reachable while it is not void or wall, and the
   * runner may change lane only between two cells of open floor. The chunk passes when at least one
   * lane is still reachable at the far end.
   */
  private validate(c: Course, d0: number, d1: number, v: number, first: number): boolean {
    const rows = Math.min(ROWS, Math.floor(d1 - d0));
    const g = this.grid;
    for (let r = 0; r < rows; r++) {
      const d = d0 + r + 0.5;
      for (let l = 0; l < 3; l++) g[r * 3 + l] = c.floorNear((l - 1) * LANE, d, d, 0) ? FREE : VOID;
    }
    // A gap the runner clears with a plain jump is an action, not a dead end.
    const maxGap = Math.floor(v * 0.5);
    for (let l = 0; l < 3; l++) {
      let start = -1;
      for (let r = 0; r <= rows; r++) {
        const isVoid = r < rows && g[r * 3 + l] === VOID;
        if (isVoid && start < 0) start = r;
        else if (!isVoid && start >= 0) {
          if (r - start <= maxGap && start > 0 && r < rows) for (let k = start; k < r; k++) g[k * 3 + l] = ACTION;
          start = -1;
        }
      }
    }
    const O = c.obs.items;
    for (let i = first; i < c.obs.n; i++) {
      const o = O[i];
      if (o.y > 1 || o.kind === Ob.Mushroom || o.kind === Ob.Ring) continue;
      const lane = Math.round(o.x / LANE) + 1;
      const hz = OB_BOXES[o.kind][0][5];
      const r0 = Math.max(0, Math.floor(o.d - hz - 0.6 - d0));
      const r1 = Math.min(rows - 1, Math.floor(o.d + hz + 0.6 - d0));
      const wall = o.kind === Ob.Bramble;
      for (let r = r0; r <= r1; r++) {
        const k = r * 3 + lane;
        if (g[k] === VOID) continue;
        if (wall) g[k] = WALL;
        else if (g[k] === FREE) g[k] = ACTION;
      }
    }
    let a = g[0] !== VOID && g[0] !== WALL;
    let b = g[1] !== VOID && g[1] !== WALL;
    let e = g[2] !== VOID && g[2] !== WALL;
    for (let r = 1; r < rows; r++) {
      const k = r * 3;
      const na = a && g[k] !== VOID && g[k] !== WALL;
      const nb = b && g[k + 1] !== VOID && g[k + 1] !== WALL;
      const ne = e && g[k + 2] !== VOID && g[k + 2] !== WALL;
      const fa = g[k] === FREE && g[k - 3] === FREE;
      const fb = g[k + 1] === FREE && g[k - 2] === FREE;
      const fe = g[k + 2] === FREE && g[k - 1] === FREE;
      a = na || (fa && fb && nb);
      b = nb || (fb && ((fa && na) || (fe && ne)));
      e = ne || (fe && fb && nb);
      if (!a && !b && !e) return false;
    }
    return true;
  }
}
