import { LANE, Tuning } from '../config/Tuning';
import { Ob, type ObKind } from './Obstacles';

export const SPAN_STONE = 0;
export const SPAN_IRON = 1;
/** Narrow mossy girder (Wilds shortcut, chasm crossings). */
export const SPAN_GIRDER = 2;
/** Crumbling stone: drops away shortly after it is stepped on. */
export const SPAN_CRUMBLE = 3;

/**
 * Who a floor, an obstacle or a pickup belongs to (Phase 5). Where the wind route leaves the bridge the two run side by
 * side over the same metres, so everything there says whose it is: she stands on, runs into and collects only what is
 * shared or her own route's. She is on the bridge unless the wind is carrying her. Everywhere else is shared.
 */
export const SHARED = 0;
export const BRIDGE = 1;
export const WIND = 2;
/** The spillway and the air over its crest (Phase 6): hers while the water or that air has her. */
export const SPILLWAY = 3;

/** A rectangle of runnable floor: track distance d0..d1, lateral x0..x1, top surface at y. */
export interface Span {
  d0: number;
  d1: number;
  x0: number;
  x1: number;
  y: number;
  kind: number;
  /** Sim time it was first stepped on (−1 = never). */
  touchT: number;
  /** Metres fallen (crumbling spans). */
  fall: number;
  fallV: number;
  id: number;
  route: number;
  /** It carries straight on from the span before / into the span after (one walk, two owners): no end bay in the picture. */
  from: boolean;
  into: boolean;
}

export interface Obstacle {
  kind: ObKind;
  /** Track distance of its origin, lateral position, base height. */
  d: number;
  x: number;
  y: number;
  /** Closing speed of its own (rollers), m/s. */
  vz: number;
  /** Seconds alive (spin / bob phase). */
  t: number;
  /** Already resolved against the runner (graze / hop) — never counts twice. */
  hit: boolean;
  passed: boolean;
  /** Low "chain" mushroom of a Wilds shortcut. */
  chain: boolean;
  /** Base height before the hover bob (drones). */
  y0: number;
  /** Smallest clearance (m) to the runner while they were alongside — a small one is a near miss. */
  gap: number;
  route: number;
  /** Phase 6: hinged. It swings when it is run into: a stumble, never the end of the run. */
  soft: boolean;
  /** She was under it in a roll, untouched (1), and is out the other side (2). */
  roll: number;
  /** Phase 6: drawn by the gallery's own view (its own model fills the same box). */
  own: boolean;
}

/** A fork in the path: which side the runner is on when they pass `d` decides the route taken. */
export interface Fork {
  d: number;
  wildX: number;
  done: boolean;
}

export interface Pickup {
  relic: boolean;
  /** A valve handle (Expedition): taken by running through its lane at any height. */
  handle: boolean;
  /** Phase 6: that handle is the water gate's, not the wheel's. */
  gate: boolean;
  /** The brass leaf stamp of the wind route: a mark to bring home, never money. */
  stamp: boolean;
  route: number;
  /** Caught by a vine-cuff sweep: it keeps coming until it arrives. `far` if it hung out of her own reach. */
  pull: boolean;
  far: boolean;
  d: number;
  x: number;
  y: number;
}

/** Fixed-capacity array pool: `items[0..n)` are live, removal is a swap, nothing is ever allocated. */
export class Pool<T> {
  readonly items: T[] = [];
  n = 0;

  constructor(readonly capacity: number, make: () => T) {
    for (let i = 0; i < capacity; i++) this.items.push(make());
  }

  add(): T | null {
    return this.n < this.capacity ? this.items[this.n++] : null;
  }

  remove(i: number): void {
    const t = this.items[i];
    this.items[i] = this.items[--this.n];
    this.items[this.n] = t;
  }
}

/** Lateral extents. */
export const FULL_X = 3.3;
export const LANE_HALF = 1.05;
export const GIRDER_HALF = 0.62;

/**
 * Everything on the island that the simulation knows about: floors, obstacles and pickups, all in
 * track space (distance along the course, lateral x, height y) and all pooled. The generator fills
 * it ahead of the runner, the rules read it, the view draws it — one source of truth for both the
 * picture and the collision.
 */
export class Course {
  readonly spans = new Pool<Span>(260, () => ({ d0: 0, d1: 0, x0: 0, x1: 0, y: 0, kind: 0, touchT: -1, fall: 0, fallV: 0, id: 0, route: SHARED, from: false, into: false }));
  readonly obs = new Pool<Obstacle>(160, () => ({ kind: Ob.Hurdle, d: 0, x: 0, y: 0, vz: 0, t: 0, hit: false, passed: false, chain: false, y0: 0, gap: 9, route: SHARED, soft: false, roll: 0, own: false }));
  readonly forks = new Pool<Fork>(8, () => ({ d: 0, wildX: 0, done: false }));
  readonly picks = new Pool<Pickup>(640, () => ({ relic: false, handle: false, gate: false, stamp: false, route: SHARED, pull: false, far: false, d: 0, x: 0, y: 0 }));
  private nextId = 1;
  /** Pool exhaustion while generating (should stay 0; shown in the debug overlay). */
  dropped = 0;

  reset(): void {
    this.spans.n = this.obs.n = this.picks.n = this.forks.n = 0;
    this.nextId = 1;
    this.dropped = 0;
  }

  addSpan(d0: number, d1: number, x0: number, x1: number, y: number, kind: number, route = SHARED): Span | null {
    const s = this.spans.add();
    if (!s) {
      this.dropped++;
      return null;
    }
    s.d0 = d0;
    s.d1 = d1;
    s.x0 = x0;
    s.x1 = x1;
    s.y = y;
    s.kind = kind;
    s.touchT = -1;
    s.fall = 0;
    s.fallV = 0;
    s.id = this.nextId++;
    s.route = route;
    s.from = s.into = false;
    return s;
  }

  addOb(kind: ObKind, d: number, lane: number, y = 0, route = SHARED): Obstacle | null {
    const o = this.obs.add();
    if (!o) {
      this.dropped++;
      return null;
    }
    o.kind = kind;
    o.d = d;
    o.x = lane * LANE;
    o.y = o.y0 = y;
    o.vz = 0;
    o.t = (d * 0.37) % 6.28;
    o.hit = o.passed = o.chain = false;
    o.gap = 9;
    o.route = route;
    o.soft = false;
    o.own = false;
    o.roll = 0;
    return o;
  }

  addPick(d: number, x: number, y: number, relic = false, handle = false, route = SHARED): Pickup | null {
    const p = this.picks.add();
    if (!p) {
      this.dropped++;
      return null;
    }
    p.d = d;
    p.x = x;
    p.y = y;
    p.relic = relic;
    p.handle = handle;
    p.gate = p.stamp = p.pull = p.far = false;
    p.route = route;
    return p;
  }

  /**
   * Height of the floor under (x, d) that feet at `yRef` can stand on: the highest live span whose
   * top is at most a small step above `yRef`. −Infinity over open air. Platforms are one-way from
   * below, so a bounce carries the runner up through a High Canopy walkway and onto it. Only floors of `route` (and
   * shared ones) hold her; `route` −1 asks for any floor at all (her shadow falls on the bridge she flies past).
   */
  floorAt(x: number, d: number, yRef: number, route = BRIDGE): number {
    const S = this.spans.items;
    let best = -Infinity;
    for (let i = 0, n = this.spans.n; i < n; i++) {
      const s = S[i];
      if (d < s.d0 || d > s.d1 || x < s.x0 || x > s.x1) continue;
      if (s.fall > 0.35 || (s.route !== SHARED && s.route !== route && route >= 0)) continue;
      const y = s.y - s.fall;
      if (y > yRef + 0.36 || y <= best) continue;
      best = y;
    }
    return best;
  }

  /** Is there floor at about height `y` in the lane centred on `x`, anywhere in d0..d1? */
  floorNear(x: number, d0: number, d1: number, y: number): boolean {
    const S = this.spans.items;
    for (let i = 0, n = this.spans.n; i < n; i++) {
      const s = S[i];
      if (s.d1 < d0 || s.d0 > d1 || x < s.x0 || x > s.x1) continue;
      if (Math.abs(s.y - y) < 0.6 && s.fall < 0.35) return true;
    }
    return false;
  }

  /** The span the runner is standing on (crumble trigger). */
  spanUnder(x: number, d: number, y: number): Span | null {
    const S = this.spans.items;
    for (let i = 0, n = this.spans.n; i < n; i++) {
      const s = S[i];
      if (d < s.d0 || d > s.d1 || x < s.x0 || x > s.x1) continue;
      if (Math.abs(s.y - s.fall - y) < 0.05) return s;
    }
    return null;
  }

  /** Moving parts: rollers close in, drones bob, stepped-on crumbling stone falls away. */
  step(dt: number, simTime: number, distance: number): void {
    const O = this.obs.items;
    for (let i = 0, n = this.obs.n; i < n; i++) {
      const o = O[i];
      o.t += dt;
      // Rollers wake up as the runner comes into view of them.
      if (o.vz !== 0 && o.d - distance < 62) o.d -= o.vz * dt;
      if (o.kind === Ob.Drone) o.y = o.y0 + Math.sin(o.t * 2.3) * 0.07;
    }
    const S = this.spans.items;
    for (let i = 0, n = this.spans.n; i < n; i++) {
      const s = S[i];
      if (s.kind !== SPAN_CRUMBLE || s.touchT < 0 || simTime - s.touchT < 0.32) continue;
      s.fallV += 30 * dt;
      s.fall += s.fallV * dt;
    }
  }

  /** Drop everything the runner has left behind. */
  cull(distance: number): void {
    const back = distance - Tuning.course.behind;
    for (let i = this.spans.n - 1; i >= 0; i--) if (this.spans.items[i].d1 < back) this.spans.remove(i);
    for (let i = this.obs.n - 1; i >= 0; i--) if (this.obs.items[i].d < back) this.obs.remove(i);
    for (let i = this.picks.n - 1; i >= 0; i--) if (this.picks.items[i].d < back) this.picks.remove(i);
    for (let i = this.forks.n - 1; i >= 0; i--) if (this.forks.items[i].d < back) this.forks.remove(i);
  }

  /**
   * A run that starts part-way along: everything before `d` is dropped unplayed (nothing behind the
   * start is ever collected, passed or counted), and pickups within reach of the first step go too.
   */
  startAt(d: number): void {
    for (let i = this.obs.n - 1; i >= 0; i--) if (this.obs.items[i].d < d + 4) this.obs.remove(i);
    for (let i = this.picks.n - 1; i >= 0; i--) if (this.picks.items[i].d < d + 1.5) this.picks.remove(i);
    for (let i = this.forks.n - 1; i >= 0; i--) if (this.forks.items[i].d < d) this.forks.remove(i);
  }

  addFork(d: number, wildX: number): void {
    const f = this.forks.add();
    if (!f) return;
    f.d = d;
    f.wildX = wildX;
    f.done = false;
  }
}
