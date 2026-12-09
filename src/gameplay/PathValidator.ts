import { Tuning, speedForDistance } from '../config/Tuning';
import { EventBus } from '../core/EventBus';
import { PlayerController, type ControllerSnapshot } from '../player/PlayerController';
import { SurfaceQuery } from '../world/SurfaceQuery';
import { ObstacleField, cloneObstacle, type Contact, type Obstacle } from './Obstacles';

export type Move = 'none' | 'left' | 'right' | 'jump' | 'down';
const MOVES: readonly Move[] = ['none', 'left', 'right', 'jump', 'down'];
const MOVE_COST: Record<Move, number> = { none: 0, left: 1, right: 1, jump: 0.45, down: 0.45 };

/** Simulation sub-step used by the search (the runtime uses ≤ 1/120; hit-box inflation absorbs the difference). */
const SUB_DT = 1 / 90;
/** Decisions are only taken on this grid (≈0.1 s) — a human gets at least this much slack. */
const SUBS_PER_DECISION = 9;
/** Beam width: a safety valve — in practice layers stay far below this. */
const LAYER_CAP = 700;
const ALL = 0b111;

interface Node {
  s: ControllerSnapshot;
  /** Bit i set ⇔ reachable from a grounded start in lane i. */
  mask: number;
  cost: number;
  parent: Node | null;
  move: Move;
  startLane: number;
}

export interface SolveResult {
  fair: boolean;
  /** Start lanes from which the chunk can be survived. */
  mask: number;
  /** Cheapest decision sequence (one move per decision tick) and the lane it starts from. */
  moves: Move[];
  startLane: number;
  layers: number;
  expansions: number;
}

export interface PathPoint {
  d: number;
  x: number;
  y: number;
  rolling: boolean;
}

/**
 * Proves a chunk of obstacles is survivable by searching the runner's *actual* controller.
 *
 * Breadth-first over decision ticks: every live state tries {none, left, right, jump, down}, is
 * stepped through the real PlayerController + ObstacleField with conservatively inflated hit-boxes,
 * and is dropped on any stumble/crash. States are deduplicated on a quantised key; each carries a
 * bitmask of the start lanes it descends from, so one search answers "is every lane survivable?".
 * A chunk is fair only if all three ground-lane starts reach the end.
 *
 * `solve` is a generator that yields once per layer so the caller can time-slice it across frames.
 */
export class PathValidator {
  private readonly field = new ObstacleField();
  private readonly surfaces = new SurfaceQuery();
  private readonly ctrl: PlayerController;
  private readonly contact = {} as Contact;
  private dist = new Float64Array(0);
  private speed = new Float64Array(0);
  private steps = 0;
  expansionsTotal = 0;

  constructor() {
    this.surfaces.add(this.field);
    this.ctrl = new PlayerController(new EventBus(), this.surfaces);
  }

  private load(obstacles: readonly Obstacle[], startD: number, endD: number): void {
    this.field.clear();
    for (const o of obstacles) this.field.add(cloneObstacle(o));
    // Timeline: identical integration order to PlayerSystem (speed from distance, then advance).
    const n = Math.ceil(((endD - startD) / Tuning.speed.base) / SUB_DT) + 2;
    if (this.dist.length < n + 1) {
      this.dist = new Float64Array(n + 1);
      this.speed = new Float64Array(n + 1);
    }
    this.dist[0] = startD;
    let i = 0;
    while (this.dist[i] < endD && i < n) {
      const v = speedForDistance(this.dist[i]);
      this.speed[i] = v;
      this.dist[i + 1] = this.dist[i] + v * SUB_DT;
      i++;
    }
    this.steps = i;
  }

  private startNode(lane: number, prefLane: number): Node {
    const c = this.ctrl;
    c.reset();
    c.lane = lane;
    c.prevLane = lane;
    c.xSpring.snap(Tuning.lanes.x[lane]);
    return { s: c.snapshot(), mask: 1 << lane, cost: Math.abs(lane - prefLane) * 1.5, parent: null, move: 'none', startLane: lane };
  }

  private key(s: ControllerSnapshot, t: number): number {
    const air = s.air === 'grounded' ? 0 : s.air === 'jump' ? 1 : s.air === 'fall' ? 2 : s.air === 'slam' ? 3 : 4;
    const coy = s.air === 'fall' && !s.jumpedSinceGrounded && t - s.lastGroundedTime <= Tuning.jump.coyoteTime ? 1 : 0;
    const yb = Math.max(0, Math.min(255, Math.round(s.y / 0.08) + 16));
    const vyb = Math.max(0, Math.min(255, Math.round(s.vy / 0.6) + 128));
    const xb = Math.max(0, Math.min(63, Math.round(s.x / 0.12) + 32));
    const rb = s.rolling ? Math.min(15, Math.round(s.rollTimer / 0.06)) : 0;
    return (((((((s.lane * 5 + air) * 2 + (s.rolling ? 1 : 0)) * 2 + coy) * 256 + yb) * 256 + vyb) * 64 + xb) * 16 + rb);
  }

  private canTry(m: Move, s: ControllerSnapshot, d: number): boolean {
    switch (m) {
      case 'none':
        return true;
      case 'left':
        if (s.laneLock > 0) return false;
        if (s.air === 'wall') return s.wallSide > 0;
        return s.lane > 0 || (s.air !== 'slam' && this.field.wallAt(-1, d));
      case 'right':
        if (s.laneLock > 0) return false;
        if (s.air === 'wall') return s.wallSide < 0;
        return s.lane < 2 || (s.air !== 'slam' && this.field.wallAt(1, d));
      case 'jump':
        // Coyote time is forgiveness, so the proof never uses it: jumps leave solid footing only.
        return s.air === 'grounded' || s.air === 'wall';
      case 'down':
        return s.air === 'grounded' ? !s.rolling || s.rollTimer < s.rollDuration * 0.35 : s.air !== 'slam';
    }
  }

  /**
   * Step the controller from sub-step `i0` for `count` sub-steps, applying the same collision rules
   * as the runtime. Returns false if the runner stumbled or crashed.
   */
  private simulate(i0: number, count: number, inflate: number, trace?: PathPoint[], allowMantle = false): boolean {
    const c = this.ctrl;
    const f = this.field;
    f.settle(this.dist[i0]);
    const end = Math.min(this.steps, i0 + count);
    for (let i = i0; i < end; i++) {
      const t = (i + 1) * SUB_DT;
      const dPrev = this.dist[i];
      const d = this.dist[i + 1];
      c.step(SUB_DT, t, d, Math.max(this.speed[i], Tuning.speed.base));
      f.update(d);
      const hit = f.collide(
        { prevD: dPrev, d, prevX: c.prevX, x: c.x, prevY: c.prevY, y: c.y, h: c.height },
        inflate,
        this.contact,
      );
      if (hit) {
        // The search never leans on forgiveness: a mantle (ledge-grab) counts as a failed line.
        // At runtime it still rescues near-misses, but a fair chunk must not *require* one.
        if (hit.kind !== 'mantle' || !allowMantle) return false;
        c.mantle(hit.obstacle.top, t);
      }
      if (trace) trace.push({ d, x: c.x, y: c.y, rolling: c.rolling });
    }
    return true;
  }

  /**
   * `mode` restricts the proof to one side of a Split Gate:
   * 0 = whole track (every start lane must survive); 1 = EXPRESS (start in lanes 0–1, never enter
   * lane 2); 2 = FLUX VAULT (start in lane 2 and never leave it except onto the right-hand wall).
   */
  *solve(obstacles: readonly Obstacle[], startD: number, endD: number, prefLane = 1, mode: 0 | 1 | 2 = 0): Generator<void, SolveResult, void> {
    this.load(obstacles, startD, endD);
    const inflate = Tuning.obstacles.validatorInflate;
    let layer: Node[] =
      mode === 1
        ? [this.startNode(0, prefLane), this.startNode(1, prefLane)]
        : mode === 2
          ? [this.startNode(2, 2)]
          : [this.startNode(0, prefLane), this.startNode(1, prefLane), this.startNode(2, prefLane)];
    const goal = mode === 1 ? 0b011 : mode === 2 ? 0b100 : ALL;
    const next = new Map<number, Node>();
    let expansions = 0;
    let layers = 0;
    const c = this.ctrl;

    for (let i0 = 0; i0 < this.steps; i0 += SUBS_PER_DECISION) {
      next.clear();
      const t0 = i0 * SUB_DT;
      const v = Math.max(this.speed[i0], Tuning.speed.base);
      for (const node of layer) {
        for (const m of MOVES) {
          if (!this.canTry(m, node.s, this.dist[i0])) continue;
          if (mode === 1 && m === 'right' && node.s.lane === 1 && node.s.air !== 'wall') continue;
          if (mode === 2 && m === 'left' && node.s.air !== 'wall') continue;
          c.restore(node.s);
          c.setDistance(this.dist[i0]);
          if (m !== 'none') c.tryAction(m, 0, t0, v);
          expansions++;
          if (!this.simulate(i0, SUBS_PER_DECISION, inflate)) continue;
          const tEnd = Math.min(this.steps, i0 + SUBS_PER_DECISION) * SUB_DT;
          const s = c.snapshot();
          const k = this.key(s, tEnd);
          // Lane changes get slightly dearer the later they happen, so the coin line (the cheapest path)
          // moves over early instead of teaching last-moment dodges.
          const late = m === 'left' || m === 'right' ? layers * 0.012 : 0;
          // Signature lines (roofs, rails, walls) are preferred so the coins advertise them.
          const style = c.onRail ? -0.14 : c.air === 'wall' ? -0.1 : c.y > 3 ? -0.08 : 0;
          const cost = node.cost + MOVE_COST[m] + late + style;
          const prev = next.get(k);
          if (prev) {
            prev.mask |= node.mask;
            if (cost < prev.cost) {
              prev.s = s;
              prev.cost = cost;
              prev.parent = node;
              prev.move = m;
              prev.startLane = node.startLane;
            }
          } else {
            next.set(k, { s, mask: node.mask, cost, parent: node, move: m, startLane: node.startLane });
          }
        }
      }
      layers++;
      let union = 0;
      layer = [];
      for (const n of next.values()) {
        union |= n.mask;
        layer.push(n);
      }
      if (union !== goal) {
        this.expansionsTotal += expansions;
        return { fair: false, mask: union, moves: [], startLane: -1, layers, expansions };
      }
      if (layer.length > LAYER_CAP) {
        layer.sort((a, b) => a.cost - b.cost);
        layer.length = LAYER_CAP;
      }
      yield;
    }

    let best: Node | null = null;
    let union = 0;
    for (const n of layer) {
      union |= n.mask;
      if (!best || n.cost < best.cost) best = n;
    }
    this.expansionsTotal += expansions;
    const moves: Move[] = [];
    for (let n: Node | null = best; n && n.parent; n = n.parent) moves.push(n.move);
    moves.reverse();
    return { fair: union === goal, mask: union, moves, startLane: best ? best.startLane : 1, layers, expansions };
  }

  /** Replay a solved move list and return the runner's trajectory (for coin placement). */
  trace(obstacles: readonly Obstacle[], startD: number, endD: number, startLane: number, moves: readonly Move[]): PathPoint[] {
    this.load(obstacles, startD, endD);
    const c = this.ctrl;
    const start = this.startNode(startLane, startLane);
    c.restore(start.s);
    const out: PathPoint[] = [{ d: startD, x: c.x, y: c.y, rolling: false }];
    let k = 0;
    for (let i0 = 0; i0 < this.steps; i0 += SUBS_PER_DECISION, k++) {
      const m = moves[k] ?? 'none';
      const t0 = i0 * SUB_DT;
      c.setDistance(this.dist[i0]);
      if (m !== 'none') c.tryAction(m, 0, t0, Math.max(this.speed[i0], Tuning.speed.base));
      if (!this.simulate(i0, SUBS_PER_DECISION, 0, out, true)) break;
    }
    return out;
  }
}
