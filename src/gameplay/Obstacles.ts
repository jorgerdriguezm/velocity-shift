import { Tuning, laneX } from '../config/Tuning';
import type { SurfaceProvider } from '../world/SurfaceQuery';

export type ObstacleKind = 'train' | 'ramp' | 'hurdle' | 'overhead' | 'wall' | 'rail';

/** Kinds you can run into (walls and rails are traversal surfaces only). */
export const isSolid = (k: ObstacleKind): boolean => k !== 'wall' && k !== 'rail';

/**
 * One obstacle on the track. Pure data — no Three.js — so the fairness validator and the runtime
 * share exactly the same geometry and collision rules.
 *
 * Distances are track distances. `d` is the near end (the face toward the runner); the body extends
 * to `d + len`. Moving trains are a function of the *runner's* distance, not wall-clock time:
 *   d(pd) = d0 − closeRatio · max(0, pd − activateD)
 * which keeps the world deterministic for a given input sequence (and therefore verifiable).
 */
export interface Obstacle {
  id: number;
  kind: ObstacleKind;
  lane: number;
  x: number;
  d0: number;
  len: number;
  /** 0 for static obstacles. Approach speed = runner speed × closeRatio. */
  closeRatio: number;
  activateD: number;
  /** Train car count (visual). */
  cars: number;
  bottom: number;
  top: number;
  halfW: number;
  /** Knocked over / blasted away — no longer collides or supports. */
  hit: boolean;
  /** Already awarded as a CLOSE CALL (once per obstacle). */
  nearMissed: boolean;
  /** Sentinel shock barrier (drops in from the drone; EMP clears it). */
  shock: boolean;
  // --- runtime state
  d: number;
  prevD: number;
  /** Opaque handle owned by the renderer. */
  view: unknown;
  /** Has entered the live field at least once (never respawned after recycling). */
  spawned: boolean;
}

let nextId = 1;

export interface ObstacleSpec {
  kind: ObstacleKind;
  /** Lane 0..2; for walls −1 (left) or 3 (right). */
  lane: number;
  /** Near-end distance. */
  d: number;
  /** Length for walls / rails. */
  len?: number;
  cars?: number;
  closeRatio?: number;
  activateD?: number;
  shock?: boolean;
}

export const trainLength = (cars: number): number => cars * 12 + (cars - 1) * 0.5;

export function makeObstacle(s: ObstacleSpec): Obstacle {
  const O = Tuning.obstacles;
  const base = {
    id: nextId++,
    kind: s.kind,
    lane: s.lane,
    x: s.kind === 'wall' ? (s.lane < 0 ? -1 : 1) * Tuning.wallRun.panelX : laneX(s.lane),
    d0: s.d,
    closeRatio: s.closeRatio ?? 0,
    activateD: s.activateD ?? 0,
    cars: 0,
    hit: false,
    nearMissed: false,
    shock: s.shock ?? false,
    d: s.d,
    prevD: s.d,
    view: null,
    spawned: false,
  };
  switch (s.kind) {
    case 'train': {
      const cars = s.cars ?? 2;
      return { ...base, cars, len: trainLength(cars), bottom: 0, top: O.trainTop, halfW: O.trainHalfW };
    }
    case 'ramp':
      return { ...base, len: O.rampLen, bottom: 0, top: O.trainTop, halfW: O.rampHalfW };
    case 'hurdle':
      return { ...base, len: O.hurdleDepth, bottom: 0, top: O.hurdleTop, halfW: O.hurdleHalfW };
    case 'overhead':
      return { ...base, len: O.overheadDepth, bottom: O.overheadBottom, top: O.overheadTop, halfW: O.overheadHalfW };
    case 'wall':
      return { ...base, len: s.len ?? 40, bottom: 0.5, top: 3.6, halfW: 0.15 };
    case 'rail':
      return { ...base, len: s.len ?? 20, bottom: Tuning.rail.y - 0.2, top: Tuning.rail.y, halfW: Tuning.rail.halfW };
  }
}

export function cloneObstacle(o: Obstacle): Obstacle {
  return { ...o, view: null, spawned: false };
}

export function obstaclePositionAt(o: Obstacle, playerD: number): number {
  if (o.closeRatio === 0) return o.d0;
  return o.d0 - o.closeRatio * Math.max(0, playerD - o.activateD);
}

/** Player hit-box at the start and end of a simulation step. */
export interface PlayerSweep {
  prevD: number;
  d: number;
  prevX: number;
  x: number;
  prevY: number;
  y: number;
  h: number;
}

/**
 * Collision outcome, from worst to mildest:
 * - `crash`: head-on into a train face → run over.
 * - `graze`: clipped a train/ramp side or corner → stumble + bounce back to the previous lane.
 * - `clip`: smashed through a hurdle/overhead → stumble, barrier knocked over.
 * - `mantle`: frontal contact just below a roof edge → snapped up onto it (forgiveness, no penalty).
 */
export type ContactKind = 'crash' | 'graze' | 'clip' | 'mantle';
const SEVERITY: Record<ContactKind, number> = { mantle: 1, clip: 2, graze: 3, crash: 4 };

export interface Contact {
  kind: ContactKind;
  obstacle: Obstacle;
  /** Lateral overlap (m) — how deep the corner hit was. */
  overlapX: number;
}

const MANTLE_DEPTH = 0.6;
const STEP_UP = 0.5;

/**
 * The live set of obstacles near the runner. Also a SurfaceProvider (train roofs, ramp slopes),
 * so the controller lands / runs on them through the same SurfaceQuery as the base ground.
 */
export class ObstacleField implements SurfaceProvider {
  readonly list: Obstacle[] = [];
  lastTag = '';

  clear(): void {
    this.list.length = 0;
  }

  add(o: Obstacle): void {
    this.list.push(o);
  }

  /** Advance moving obstacles to the runner's current distance. */
  update(playerD: number): void {
    const L = this.list;
    for (let i = 0; i < L.length; i++) {
      const o = L[i];
      o.prevD = o.d;
      o.d = obstaclePositionAt(o, playerD);
    }
  }

  /** Re-seat every obstacle at a distance without producing a sweep (after a reset / restore). */
  settle(playerD: number): void {
    const L = this.list;
    for (let i = 0; i < L.length; i++) {
      const o = L[i];
      o.d = obstaclePositionAt(o, playerD);
      o.prevD = o.d;
    }
  }

  sampleGround(x: number, d: number, halfWidth: number, maxY: number): number {
    let best = -Infinity;
    let tag = '';
    const L = this.list;
    // A roof supports you while the centre of your footprint is over it (+ half the footprint),
    // so hopping between roofs in adjacent lanes never drops through the gap.
    const reach = halfWidth * 0.5;
    for (let i = 0; i < L.length; i++) {
      const o = L[i];
      if ((o.kind !== 'train' && o.kind !== 'ramp' && o.kind !== 'rail') || o.hit) continue;
      const u = d - o.d;
      if (u < 0 || u > o.len) continue;
      if (Math.abs(x - o.x) > o.halfW + reach) continue;
      const h = o.kind === 'ramp' ? (o.top * u) / o.len : o.top;
      if (h <= maxY && h > best) {
        best = h;
        tag = o.kind === 'rail' ? 'rail' : '';
      }
    }
    this.lastTag = tag;
    return best;
  }

  wallAt(side: number, d: number): boolean {
    const L = this.list;
    for (let i = 0; i < L.length; i++) {
      const o = L[i];
      if (o.kind !== 'wall' || Math.sign(o.x) !== Math.sign(side)) continue;
      if (d >= o.d + 0.5 && d <= o.d + o.len - 0.5) return true;
    }
    return false;
  }

  /**
   * Classify the worst contact of the runner's swept hit-box this step, or null.
   * `inflate` grows (validator) or shrinks (runtime forgiveness) every obstacle box.
   */
  collide(p: PlayerSweep, inflate: number, out: Contact): Contact | null {
    const P = Tuning.player;
    const O = Tuning.obstacles;
    const hd = P.halfDepth;
    const phw = P.width / 2;
    let worst: Contact | null = null;
    const L = this.list;
    for (let i = 0; i < L.length; i++) {
      const o = L[i];
      if (o.hit || !isSolid(o.kind)) continue;
      // Along the track.
      const near = o.d - inflate;
      const far = o.d + o.len + inflate;
      if (p.d + hd < near || p.d - hd > far) continue;
      // Across.
      const overlapX = o.halfW + phw + inflate - Math.abs(p.x - o.x);
      if (overlapX <= 0) continue;

      let kind: ContactKind | null = null;
      switch (o.kind) {
        case 'train': {
          if (p.y >= o.top - O.roofTolerance) break; // on (or above) the roof
          const wasBehindFace = p.prevD + hd <= o.prevD - inflate + 1e-3;
          if (wasBehindFace) {
            if (p.y >= o.top - MANTLE_DEPTH + inflate) kind = 'mantle';
            else kind = overlapX > O.headOnOverlap ? 'crash' : 'graze';
          } else {
            // Entered from the side (lane change / dropped off a roof into it).
            kind = 'graze';
          }
          break;
        }
        case 'ramp': {
          const u = Math.min(o.len, Math.max(0, p.d + hd - o.d));
          const h = (o.top * u) / o.len;
          if (p.y + STEP_UP - inflate >= h) break; // can step onto it
          kind = 'graze';
          break;
        }
        case 'hurdle':
          if (p.y >= o.top + inflate) break;
          kind = 'clip';
          break;
        case 'overhead':
          if (p.y + p.h <= o.bottom - inflate) break; // ducked under
          if (p.y >= o.top + inflate) break;
          kind = 'clip';
          break;
      }
      if (!kind) continue;
      if (!worst || SEVERITY[kind] > SEVERITY[worst.kind]) {
        out.kind = kind;
        out.obstacle = o;
        out.overlapX = overlapX;
        worst = out;
        if (kind === 'crash') break;
      }
    }
    return worst;
  }
}
