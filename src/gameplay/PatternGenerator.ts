import { Tuning, biomeAt, encounterRange, speedForDistance, splitGateAt, zoneAt, type ZoneKind } from '../config/Tuning';
import type { Rng } from '../core/MathUtil';
import { makeObstacle, type Obstacle, type ObstacleSpec } from './Obstacles';
import { BIOME_BIAS, ENCOUNTER_PATTERNS, breather, buildSplit, makeContext, pickPattern, tierForDistance, type PatternOut } from './PatternLibrary';
import { PathValidator, type Move, type PathPoint } from './PathValidator';

export interface CoinSpec {
  d: number;
  x: number;
  y: number;
  /** 1 = Flux Vault coin (worth `split.coinValue`, magenta-gold). Omitted for a normal coin. */
  kind?: number;
}

export interface Chunk {
  name: string;
  tier: number;
  startD: number;
  endD: number;
  obstacles: Obstacle[];
  coins: CoinSpec[];
  zone: ZoneKind;
  /** Sentinel EMP cells (encounter chunks only), on the solved line. */
  cells: CoinSpec[];
  /** Split Gate chunk: the gate distance, and the Vault Shards laid on the vault's solved line. */
  gate?: number;
  shards?: CoinSpec[];
}

/** Where each encounter's three EMP cells sit, as fractions of the encounter length. */
const CELL_AT = [0.17, 0.5, 0.8] as const;

interface Job {
  zone: ZoneKind;
  name: string;
  tier: number;
  startD: number;
  endD: number;
  obstacles: Obstacle[];
  it: Generator<void, Solved, void>;
  t0: number;
  /** Split Gate chunk: absolute gate distance. */
  gate?: number;
}

interface Solved {
  fair: boolean;
  moves: Move[];
  startLane: number;
  /** Split Gate chunk: the Flux Vault's own solved line. */
  vault?: Move[];
}

/** Layout level tried on the n-th attempt at a Split Gate chunk (see `buildSplit`). */
const SPLIT_LEVELS = [0, 0, 0, 1, 1, 2, 3] as const;

const MAX_ATTEMPTS = 5;
const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Chunk-based level generation with a fairness proof per chunk:
 * pick a weighted pattern for the current tier → instantiate it with a random lane permutation →
 * run the PathValidator (time-sliced) → accept, or retry with another pattern; after a few failures
 * fall back to a breather (trivially fair). Coins are laid along the validator's cheapest path,
 * so they always trace a line that is actually runnable.
 */
export class PatternGenerator {
  readonly chunks: Chunk[] = [];
  readonly validator = new PathValidator();
  private nextStart = 0;
  private job: Job | null = null;
  private attempts = 0;
  private sinceBreather = 0;
  private lastName = '';
  private prefLane = 1;
  readonly stats = { accepted: 0, rejected: 0, fallbacks: 0, emergency: 0, lastSolveMs: 0, maxSolveMs: 0, sliceMs: 0 };

  constructor(private readonly rng: Rng) {}

  /** Start a new run. Generates synchronously until the first visible stretch is ready. */
  reset(): void {
    this.chunks.length = 0;
    this.job = null;
    this.attempts = 0;
    this.sinceBreather = 0;
    this.lastName = '';
    this.prefLane = 1;
    this.nextStart = Tuning.obstacles.firstChunkD;
    const s = this.stats;
    s.accepted = s.rejected = s.fallbacks = s.emergency = 0;
    s.lastSolveMs = s.maxSolveMs = 0;
    // Opening stretch: a lane of coins to run through while the first pattern comes into view.
    this.chunks.push({ name: 'opening', tier: 0, startD: 0, endD: this.nextStart, obstacles: [], coins: this.coinLine(1, 18, this.nextStart - 6), zone: 'normal', cells: [] });
    this.pump(0, Infinity, Tuning.obstacles.spawnAhead + 40);
  }

  /** Start generating from `d` (debug: begin a run mid-schedule). */
  resetAt(d: number): void {
    this.reset();
    if (d <= 0) return;
    this.chunks.length = 0;
    this.job = null;
    this.nextStart = d + Tuning.obstacles.firstChunkD;
    this.chunks.push({ name: 'opening', tier: tierForDistance(d), startD: d, endD: this.nextStart, obstacles: [], coins: this.coinLine(1, d + 18, this.nextStart - 6), zone: 'normal', cells: [] });
    this.pump(d, Infinity, Tuning.obstacles.spawnAhead + 40);
  }

  /** How far ahead the generated track currently reaches. */
  get horizon(): number {
    return this.nextStart;
  }

  /**
   * Generate within a time budget until the track reaches `playerD + ahead`.
   * If generation falls behind the visible range, a breather is committed immediately so the
   * runner never sees an empty pop-in.
   */
  pump(playerD: number, budgetMs: number, ahead: number = Tuning.obstacles.generateAhead): void {
    const t0 = now();
    const deadline = t0 + budgetMs;
    while (this.nextStart < playerD + ahead) {
      if (now() >= deadline) {
        // Out of budget. If the visible range would be empty soon, commit something safe right now.
        if (this.nextStart < playerD + Tuning.obstacles.spawnAhead + 10) {
          this.job = null;
          this.stats.emergency++;
          this.commitBreather();
          continue;
        }
        break;
      }
      if (!this.job && this.commitZone()) continue;
      if (!this.job) this.job = this.startJob();
      const r = this.job.it.next();
      if (r.done) {
        const job = this.job;
        this.job = null;
        const ms = now() - job.t0;
        this.stats.lastSolveMs = ms;
        this.stats.maxSolveMs = Math.max(this.stats.maxSolveMs, ms);
        if (r.value.fair) this.commit(job, r.value);
        else {
          this.stats.rejected++;
          // A Split Gate chunk is never replaced by a breather: it steps down its own layout levels
          // (the last one is empty, hence always fair).
          if (++this.attempts >= MAX_ATTEMPTS && job.gate === undefined) {
            this.stats.fallbacks++;
            this.commitBreather();
          }
        }
      }
    }
    this.stats.sliceMs = now() - t0;
  }

  /** Drop chunks entirely behind the runner (the renderer has already released their views). */
  prune(playerD: number): number {
    let n = 0;
    while (this.chunks.length > 1 && this.chunks[0].endD < playerD - 60) {
      this.chunks.shift();
      n++;
    }
    return n;
  }

  /**
   * Scheduled stretches need no solving: warp tunnels and post-encounter breathers are empty, and
   * a normal stretch too short for any pattern before the next warp is padded with an empty filler.
   */
  private commitZone(): boolean {
    const startD = this.nextStart;
    const z = zoneAt(startD);
    // A split zone entered too late to fit the run-up (debug starts, emergency breathers) stays empty.
    const lateSplit = z.kind === 'split' && splitGateAt(startD) - startD < 28;
    if (z.kind === 'warp' || z.kind === 'recover' || lateSplit || (z.kind === 'normal' && z.end - startD < 30)) {
      const endD = Math.max(z.end, startD + 1);
      const name = z.kind === 'normal' || lateSplit ? 'filler' : z.kind;
      const coins = z.kind === 'warp' ? this.coinLine(1, startD + 4, endD - 4) : z.kind === 'recover' ? this.ribbon(startD, endD) : this.breatherCoins(startD, endD);
      this.chunks.push({ name, tier: tierForDistance(startD), startD, endD, obstacles: [], coins, zone: z.kind === 'normal' || lateSplit ? 'normal' : z.kind, cells: [] });
      this.nextStart = endD;
      this.lastName = name;
      this.attempts = 0;
      this.sinceBreather = 0;
      if (z.kind === 'warp') this.prefLane = 1;
      return true;
    }
    return false;
  }

  private startJob(): Job {
    const startD = this.nextStart;
    const v = speedForDistance(startD);
    const ctx = makeContext(this.rng, startD, v);
    const zone = zoneAt(startD);
    if (zone.kind === 'split') {
      const P = Tuning.split;
      const gate = splitGateAt(startD);
      const level = SPLIT_LEVELS[Math.min(this.attempts, SPLIT_LEVELS.length - 1)];
      const o = buildSplit(ctx, gate - startD, P.vault, P.exit, level);
      const obs = o.obstacles.map((s) => this.absolute(s, startD));
      const end = startD + o.length;
      return { zone: 'split', name: `split${level}`, tier: ctx.tier, startD, endD: end, obstacles: obs, it: this.solveSplit(obs, startD, end), t0: now(), gate };
    }
    const breatherEvery = ctx.tier <= 1 ? 4 : 6;
    let out: PatternOut | null = null;
    let name = '';
    if (zone.kind === 'encounter') {
      const p = pickPattern(this.rng, ctx.tier, this.lastName, {}, ENCOUNTER_PATTERNS);
      out = p.build(ctx);
      name = p.name;
    } else if (this.sinceBreather >= breatherEvery) {
      out = breather(ctx);
      name = 'breather';
    } else {
      // Must end before the next warp; try a few picks, else pad with an empty filler.
      // Only the obstacles must clear the warp; the trailing settle stretch may run into it.
      const bias = BIOME_BIAS[biomeAt(startD)] ?? {};
      const settle = v * 0.5 + 4;
      for (let i = 0; i < 10 && !out; i++) {
        const p = pickPattern(this.rng, ctx.tier, i < 5 ? this.lastName : '', bias);
        const o = p.build(ctx);
        if (startD + o.length - settle + 6 <= zone.end) {
          out = o;
          name = p.name;
        }
      }
      if (!out && zone.end - startD > 70) {
        out = breather(ctx);
        name = 'breather';
      }
    }
    if (!out || (zone.kind === 'normal' && name === 'breather' && startD + out.length > zone.end)) {
      out = { obstacles: [], length: zone.end - startD };
      name = 'filler';
    }
    const obstacles = out.obstacles.map((s) => this.absolute(s, startD));
    const endD = startD + out.length;
    return { zone: zone.kind, name, tier: ctx.tier, startD, endD, obstacles, it: this.validator.solve(obstacles, startD, endD, this.prefLane), t0: now() };
  }

  /** Two proofs: the Express lanes on their own, then the sealed Vault lane on its own. */
  private *solveSplit(obstacles: Obstacle[], startD: number, endD: number): Generator<void, Solved, void> {
    const a = yield* this.validator.solve(obstacles, startD, endD, Math.min(1, this.prefLane), 1);
    if (!a.fair) return a;
    const v = yield* this.validator.solve(obstacles, startD, endD, 2, 2);
    return { fair: v.fair, moves: a.moves, startLane: a.startLane, vault: v.moves };
  }

  private absolute(s: ObstacleSpec, startD: number): Obstacle {
    return makeObstacle({ ...s, d: s.d + startD, activateD: s.closeRatio ? (s.activateD ?? 0) + startD : 0 });
  }

  /** Split Gate chunk: Express coins on its line, 3× vault coins + shards on the vault's line. */
  private commitSplit(job: Job, r: Solved): void {
    const P = Tuning.split;
    const gate = job.gate!;
    const express = this.validator.trace(job.obstacles, job.startD, job.endD, r.startLane, r.moves);
    const coins = this.sample(express, job.startD + 4, job.endD - 3, 0);
    const vault = this.validator.trace(job.obstacles, job.startD, job.endD, P.lane, r.vault ?? []);
    // The vault's coins start before the gate: a magenta-gold line peeling off to the right.
    const vc = this.sample(vault, gate - P.signAhead + 6, gate + P.vault - 2, 1);
    const shards: CoinSpec[] = [];
    for (let i = 0; i < P.shards; i++) {
      const at = this.sampleAt(vault, gate + (P.vault * (i + 1)) / (P.shards + 0.15));
      if (at) shards.push(at);
    }
    const all = coins.concat(vc.filter((c) => shards.every((s) => Math.abs(s.d - c.d) > 1.8))).sort((a, b) => a.d - b.d);
    this.chunks.push({ name: job.name, tier: job.tier, startD: job.startD, endD: job.endD, obstacles: job.obstacles, coins: all, zone: 'split', cells: [], gate, shards });
    this.nextStart = job.endD;
    this.lastName = job.name;
    this.attempts = 0;
    this.sinceBreather = 0;
    this.stats.accepted++;
    if (express.length) this.prefLane = Math.min(1, this.nearestLane(express[express.length - 1].x));
  }

  private nearestLane(x: number): number {
    let lane = 0;
    for (let l = 1; l < 3; l++) if (Math.abs(Tuning.lanes.x[l] - x) < Math.abs(Tuning.lanes.x[lane] - x)) lane = l;
    return lane;
  }

  /** Coins every `spacing` metres along a solved trajectory between d0 and d1. */
  private sample(path: PathPoint[], d0: number, d1: number, kind: number): CoinSpec[] {
    const C = Tuning.coins;
    const out: CoinSpec[] = [];
    let j = 0;
    for (let d = d0; d <= d1; d += C.spacing) {
      while (j < path.length - 2 && path[j + 1].d < d) j++;
      const a = path[j];
      const b = path[Math.min(j + 1, path.length - 1)];
      if (!a || !b || b.d < d - 1) break;
      const t = b.d > a.d ? Math.min(1, Math.max(0, (d - a.d) / (b.d - a.d))) : 0;
      const c: CoinSpec = { d, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t + (a.rolling ? 0.45 : C.lift) };
      if (kind) c.kind = kind;
      out.push(c);
    }
    return out;
  }

  /** Celebration ribbon for the Victory Breather: one unbroken line weaving across all three lanes. */
  private ribbon(startD: number, endD: number): CoinSpec[] {
    const out: CoinSpec[] = [];
    const X = Tuning.lanes.x;
    const d0 = startD + 6;
    const d1 = endD - 8;
    if (d1 - d0 < 12) return out;
    const stops = [1, 2, 1, 0, 1];
    const seg = (d1 - d0) / (stops.length - 1);
    for (let d = d0; d <= d1; d += 2) {
      const u = (d - d0) / seg;
      const i = Math.min(stops.length - 2, Math.floor(u));
      const f = u - i;
      // Dwell in the lane, then a quick diagonal: the ribbon is collectable with one tap per stop.
      const e = Math.min(1, Math.max(0, (f - 0.55) / 0.45));
      const k = e * e * (3 - 2 * e);
      out.push({ d, x: X[stops[i]] + (X[stops[i + 1]] - X[stops[i]]) * k, y: Tuning.coins.lift + Math.sin(u * Math.PI) ** 2 * 0.25 });
    }
    this.prefLane = 1;
    return out;
  }

  private commit(job: Job, r: Solved): void {
    if (job.gate !== undefined) return this.commitSplit(job, r);
    const { startLane, moves } = r;
    const path = this.validator.trace(job.obstacles, job.startD, job.endD, startLane, moves);
    let coins = job.obstacles.length > 0 ? this.coinsAlong(path, job.obstacles, job.startD, job.endD) : this.breatherCoins(job.startD, job.endD);
    const cells: CoinSpec[] = [];
    if (job.zone === 'encounter') {
      for (const d of this.cellTargets(job.startD, job.endD)) {
        const at = this.sampleAt(path, d);
        cells.push(at ?? { d, x: Tuning.lanes.x[this.prefLane], y: 1.0 });
      }
      // Golden coin arc leading into each cell: the line lifts toward the cell, so the eye (and the
      // runner) is carried straight to it. The plain path coins make way.
      const lead = Tuning.sentinel.cellLeadIn;
      for (const e of cells) {
        coins = coins.filter((c) => c.d < e.d - lead - 1 || c.d > e.d + 2.6);
        const n = 8;
        for (let i = 0; i < n; i++) {
          const d = e.d - lead + (i * (lead - 2.5)) / (n - 1);
          if (d < job.startD + 2) continue;
          const at = this.sampleAt(path, d);
          if (!at) continue;
          const u = i / (n - 1);
          coins.push({ d, x: at.x, y: at.y - 0.15 + Math.sin(u * Math.PI * 0.5) * 0.45 });
        }
      }
      coins.sort((a, b) => a.d - b.d);
    }
    this.chunks.push({ name: job.name, tier: job.tier, startD: job.startD, endD: job.endD, obstacles: job.obstacles, coins, zone: job.zone, cells });
    this.nextStart = job.endD;
    this.lastName = job.name;
    this.attempts = 0;
    this.sinceBreather = job.name === 'breather' ? 0 : this.sinceBreather + 1;
    this.stats.accepted++;
  }

  /** EMP cell distances of the encounter that fall inside [startD, endD). */
  private cellTargets(startD: number, endD: number): number[] {
    const z = zoneAt(startD);
    if (z.kind !== 'encounter') return [];
    const e = encounterRange(z.k);
    const out: number[] = [];
    for (const f of CELL_AT) {
      const d = e.start + (e.end - e.start) * f;
      if (d >= startD && d < endD) out.push(d);
    }
    return out;
  }

  /** Runner position on a solved path at distance d (cell height: chest of the runner). */
  private sampleAt(path: PathPoint[], d: number): CoinSpec | null {
    for (let j = 0; j < path.length - 1; j++) {
      const a = path[j];
      const b = path[j + 1];
      if (b.d < d) continue;
      const t = b.d > a.d ? Math.min(1, Math.max(0, (d - a.d) / (b.d - a.d))) : 0;
      return { d, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t + (a.rolling ? 0.45 : 1.0) };
    }
    return null;
  }

  private commitBreather(): void {
    const startD = this.nextStart;
    const ctx = makeContext(this.rng, startD, speedForDistance(startD));
    const out = breather(ctx);
    const endD = startD + out.length;
    const zone = zoneAt(startD).kind;
    const cells = this.cellTargets(startD, endD).map((d) => ({ d, x: Tuning.lanes.x[this.prefLane], y: 1.0 }));
    this.chunks.push({ name: 'breather', tier: tierForDistance(startD), startD, endD, obstacles: [], coins: this.breatherCoins(startD, endD), zone, cells });
    this.nextStart = endD;
    this.lastName = 'breather';
    this.attempts = 0;
    this.sinceBreather = 0;
  }

  private breatherCoins(startD: number, endD: number): CoinSpec[] {
    if (!this.rng.chance(0.6)) return [];
    const lane = this.rng.int(0, 2);
    this.prefLane = lane;
    return this.coinLine(lane, startD + 6, endD - 6);
  }

  private coinLine(lane: number, d0: number, d1: number): CoinSpec[] {
    const out: CoinSpec[] = [];
    const x = Tuning.lanes.x[lane];
    for (let d = d0; d <= d1; d += Tuning.coins.spacing) out.push({ d, x, y: Tuning.coins.lift });
    return out;
  }

  /** Sample the solved trajectory every `spacing` metres across the obstacle section. */
  private coinsAlong(path: PathPoint[], obstacles: Obstacle[], startD: number, endD: number): CoinSpec[] {
    const C = Tuning.coins;
    let first = Infinity;
    let last = -Infinity;
    for (const o of obstacles) {
      if (o.closeRatio > 0) continue; // moving trains: coins guide around their meeting point instead
      first = Math.min(first, o.d0);
      last = Math.max(last, o.d0 + o.len);
    }
    if (!isFinite(first)) {
      first = startD + 10;
      last = endD - 10;
    }
    const d0 = Math.max(startD + 4, first - 22);
    const d1 = Math.min(endD - 3, last + 5);
    const out: CoinSpec[] = [];
    let j = 0;
    for (let d = d0; d <= d1; d += C.spacing) {
      while (j < path.length - 2 && path[j + 1].d < d) j++;
      const a = path[j];
      const b = path[Math.min(j + 1, path.length - 1)];
      if (!a || !b || b.d < d - 1) break;
      const t = b.d > a.d ? Math.min(1, Math.max(0, (d - a.d) / (b.d - a.d))) : 0;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      out.push({ d, x, y: y + (a.rolling ? 0.45 : C.lift) });
    }
    if (path.length) {
      this.prefLane = this.nearestLane(path[path.length - 1].x);
    }
    return out;
  }
}
