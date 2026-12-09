import type { GameContext } from '../core/GameContext';
import type { System } from '../core/System';
import { Rng } from '../core/MathUtil';
import type { DailyState, MissionState, SaveSystem } from './SaveSystem';

export type Metric =
  | 'closeCalls'
  | 'ccChain'
  | 'grind'
  | 'wall'
  | 'survive'
  | 'down'
  | 'cells'
  | 'dodges'
  | 'coins'
  | 'distance'
  | 'score'
  | 'flow'
  | 'overdrives'
  | 'smashes'
  | 'slams'
  | 'clean'
  | 'rigUses'
  | 'roofHops'
  | 'districts';

export interface MissionDef {
  id: Metric;
  /** 'run' = best in a single run; 'total' = accumulates across runs. */
  scope: 'run' | 'total';
  text(n: number): string;
  /** Targets by tier 0..4. */
  targets: readonly number[];
  /** Not offered below this rank (needs mechanics a new player may not have met yet). */
  minRank?: number;
  unit?: string;
}

const s = (n: number): string => (n === 1 ? '' : 's');
const k = (n: number): string => (n >= 1000 ? `${n / 1000}k` : String(n));

export const MISSIONS: readonly MissionDef[] = [
  { id: 'closeCalls', scope: 'run', text: (n) => `Pull ${n} close calls in one run`, targets: [3, 6, 10, 15, 20] },
  { id: 'ccChain', scope: 'run', text: (n) => `Chain ${n} close calls in one combo`, targets: [2, 3, 4, 5, 6] },
  { id: 'grind', scope: 'total', text: (n) => `Grind ${n} m on mag-rails`, targets: [60, 150, 300, 500, 800], unit: 'm' },
  { id: 'wall', scope: 'total', text: (n) => `Wall-run ${n} m`, targets: [40, 100, 200, 350, 500], unit: 'm' },
  { id: 'survive', scope: 'total', text: (n) => `Survive ${n} Sentinel encounter${s(n)}`, targets: [1, 1, 2, 3, 4], minRank: 2 },
  { id: 'down', scope: 'total', text: (n) => `Shoot down ${n} Sentinel${s(n)} with EMP cells`, targets: [1, 1, 2, 2, 3], minRank: 3 },
  { id: 'cells', scope: 'total', text: (n) => `Collect ${n} EMP cells`, targets: [3, 5, 8, 12, 18], minRank: 2 },
  { id: 'dodges', scope: 'total', text: (n) => `Dodge ${n} Sentinel attacks`, targets: [3, 6, 10, 15, 20], minRank: 2 },
  { id: 'coins', scope: 'run', text: (n) => `Collect ${n} coins in one run`, targets: [80, 160, 280, 420, 600] },
  { id: 'distance', scope: 'run', text: (n) => `Run ${k(n)} m in one run`, targets: [600, 1200, 2000, 3000, 4500], unit: 'm' },
  { id: 'score', scope: 'run', text: (n) => `Score ${k(n)} in one run`, targets: [10000, 30000, 70000, 150000, 300000] },
  { id: 'flow', scope: 'run', text: (n) => `Reach a ×${n} flow combo`, targets: [2, 4, 8, 8, 8] },
  { id: 'overdrives', scope: 'total', text: (n) => `Trigger Overdrive ${n} time${s(n)}`, targets: [1, 2, 3, 5, 8] },
  { id: 'smashes', scope: 'total', text: (n) => `Smash ${n} barriers in Overdrive`, targets: [3, 6, 10, 15, 25], minRank: 2 },
  { id: 'slams', scope: 'total', text: (n) => `Slam-roll ${n} times`, targets: [5, 10, 20, 30, 50] },
  { id: 'clean', scope: 'run', text: (n) => `Run ${k(n)} m without stumbling`, targets: [400, 800, 1300, 2000, 3000], unit: 'm' },
  { id: 'rigUses', scope: 'total', text: (n) => `Fire your rig ${n} times`, targets: [2, 4, 6, 10, 15] },
  { id: 'roofHops', scope: 'total', text: (n) => `Land ${n} roof hops`, targets: [5, 10, 20, 35, 50] },
  { id: 'districts', scope: 'run', text: (n) => `Reach District ${n}`, targets: [2, 3, 4, 5, 7] },
];

const DEF = new Map(MISSIONS.map((m) => [m.id, m]));
export const missionDef = (id: string): MissionDef | undefined => DEF.get(id as Metric);
export const missionText = (m: MissionState): string => missionDef(m.id)?.text(m.target) ?? m.id;

export const MAX_RANK = 30;
export const DAILY_REWARD = 300;

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Roll three distinct missions for `rank` (deterministic per set number). */
export function rollSet(rank: number, sets: number, avoid: string[] = []): MissionState[] {
  const rng = new Rng((sets * 7919 + rank * 104729 + 17) >>> 0);
  const pool = MISSIONS.filter((m) => (m.minRank ?? 1) <= rank && !avoid.includes(m.id));
  const out: MissionState[] = [];
  const base = Math.min(4, Math.floor((rank - 1) / 4));
  while (out.length < 3 && pool.length) {
    const i = Math.floor(rng.next() * pool.length);
    const def = pool.splice(i, 1)[0];
    const tier = Math.min(4, base + (rng.next() < 0.35 ? 1 : 0));
    out.push({ id: def.id, target: def.targets[tier], progress: 0, done: false });
  }
  return out;
}

export function rollDaily(day: string, avoid: string[] = []): DailyState {
  const rng = new Rng(hash(`vs-daily-${day}`));
  const pool = MISSIONS.filter((m) => m.id !== 'districts' && !avoid.includes(m.id));
  const def = pool[Math.floor(rng.next() * pool.length)];
  return { id: def.id, target: def.targets[3], progress: 0, done: false, day, claimed: false };
}

/** Collect a finished daily challenge's coins (one tap in the Missions drawer). */
export function claimDaily(save: SaveSystem): number {
  const dl = save.data.daily;
  if (!dl || !dl.done || dl.claimed) return 0;
  dl.claimed = true;
  save.data.bank += DAILY_REWARD;
  save.commit();
  return DAILY_REWARD;
}

export interface MissionReport {
  text: string;
  from: number;
  to: number;
  target: number;
  done: boolean;
  /** Completed during this run. */
  fresh: boolean;
  daily: boolean;
  unit: string;
}

interface Slot {
  m: MissionState;
  daily: boolean;
  /** Metric value when this slot started counting this run. */
  offset: number;
  /** Stored progress when this run began (cumulative missions add to it). */
  base: number;
  /** Progress at run start (for the summary). */
  from: number;
  fresh: boolean;
}

/**
 * The 3-slot mission system + daily challenge.
 *
 * Per-run metric counters are fed by the event bus (and a few per-step samples). Each slot maps a
 * counter to its progress: "in one run" missions keep the best run, cumulative ones add to what
 * was stored. Completing all three bumps the permanent score multiplier (rank, max ×30) and rolls
 * a fresh set on the spot — it counts from that moment. The daily challenge pays banked coins.
 * Saves only on completion and at run end.
 */
export class MissionSystem implements System {
  readonly name = 'missions';
  readonly cur: Record<Metric, number>;
  private slots: Slot[] = [];
  private dirty = false;
  private lastD = 0;
  private startD = 0;
  private cleanFrom = 0;
  private ccInChain = 0;

  constructor(
    private readonly ctx: GameContext,
    private readonly save: SaveSystem,
  ) {
    this.cur = Object.fromEntries(MISSIONS.map((m) => [m.id, 0])) as Record<Metric, number>;
    this.ensure();
    const bus = ctx.bus;
    const add = (m: Metric, n = 1): void => {
      if (ctx.run.phase !== 'running') return;
      this.cur[m] += n;
      this.dirty = true;
    };
    bus.on('closeCall', () => {
      add('closeCalls');
      this.ccInChain++;
      this.max('ccChain', this.ccInChain);
    });
    bus.on('sentinel', ({ state }) => {
      if (state === 'down') add('down');
      if (state === 'down' || state === 'evaded') add('survive');
    });
    bus.on('overdrive', ({ on }) => on && add('overdrives'));
    bus.on('smash', () => add('smashes'));
    bus.on('rigActivate', () => add('rigUses'));
    bus.on('stunt', ({ name }) => {
      if (name === 'SLAM ROLL' || name === 'ROOF SLAM') add('slams');
      else if (name === 'ROOF HOP') add('roofHops');
      else if (name === 'EMP CELL') add('cells');
      else if (name === 'DODGE') add('dodges');
    });
    bus.on('stumble', () => {
      this.cleanFrom = ctx.run.distance;
      this.ccInChain = 0;
    });
    bus.on('district', ({ index }) => this.max('districts', index + 1));
  }

  private max(m: Metric, v: number): void {
    if (this.ctx.run.phase !== 'running' || v <= this.cur[m]) return;
    this.cur[m] = v;
    this.dirty = true;
  }

  /** Make sure there are 3 missions and today's daily. */
  private ensure(): void {
    const d = this.save.data;
    let changed = false;
    if (d.missions.length < 3 || d.missions.some((m) => !missionDef(m.id))) {
      d.missions = rollSet(d.rank, d.sets);
      changed = true;
    }
    const day = today();
    if (!d.daily || d.daily.day !== day || !missionDef(d.daily.id)) {
      // A finished challenge nobody collected still pays out when the day rolls over.
      if (d.daily?.done && !d.daily.claimed) d.bank += DAILY_REWARD;
      d.daily = rollDaily(day, d.missions.map((m) => m.id));
      changed = true;
    }
    if (changed) this.save.commit();
  }

  get missions(): readonly MissionState[] {
    return this.save.data.missions;
  }

  get daily(): DailyState | null {
    return this.save.data.daily;
  }

  reset(ctx: GameContext): void {
    for (const key of Object.keys(this.cur) as Metric[]) this.cur[key] = 0;
    this.ensure();
    this.lastD = this.startD = this.cleanFrom = ctx.run.distance;
    this.ccInChain = 0;
    this.dirty = false;
    const d = this.save.data;
    this.slots = d.missions.map((m) => this.slot(m, false));
    if (d.daily) this.slots.push(this.slot(d.daily, true));
  }

  private slot(m: MissionState, daily: boolean): Slot {
    return { m, daily, offset: this.cur[m.id as Metric] ?? 0, base: m.progress, from: m.progress, fresh: false };
  }

  fixedUpdate(ctx: GameContext): void {
    const run = ctx.run;
    if (run.phase !== 'running') {
      this.lastD = run.distance;
      return;
    }
    const p = ctx.player;
    const dd = Math.max(0, run.distance - this.lastD);
    this.lastD = run.distance;
    if (dd > 0) {
      if (p.onRail && p.grounded) this.cur.grind += dd;
      if (p.air === 'wall') this.cur.wall += dd;
      this.dirty = true;
    }
    if (run.chain === 0) this.ccInChain = 0;
    this.cur.coins = run.coins;
    this.cur.distance = run.distance - this.startD;
    this.cur.score = run.score;
    this.cur.flow = run.peakFlow;
    this.cur.clean = Math.max(this.cur.clean, run.distance - this.cleanFrom);
    // Sampled counters move every step; applying is a handful of comparisons.
    this.apply();
  }

  /** Push counters into slot progress; complete what's done. */
  private apply(): void {
    this.dirty = false;
    let completed = false;
    for (const sl of this.slots) {
      const m = sl.m;
      if (m.done) continue;
      const def = missionDef(m.id);
      if (!def) continue;
      const v = Math.max(0, this.cur[def.id] - sl.offset);
      m.progress = def.scope === 'run' ? Math.max(sl.base, v) : sl.base + v;
      if (m.progress >= m.target) {
        m.progress = m.target;
        m.done = true;
        sl.fresh = true;
        completed = true;
        const idx = sl.daily ? -1 : this.save.data.missions.indexOf(m);
        this.ctx.bus.emit('mission', { slot: idx, text: def.text(m.target), daily: sl.daily });
      }
    }
    if (!completed) return;
    const d = this.save.data;
    if (d.missions.every((m) => m.done)) this.rankUp();
    this.save.commit();
  }

  private rankUp(): void {
    const d = this.save.data;
    const done = d.missions;
    d.sets++;
    if (d.rank < MAX_RANK) {
      d.rank++;
      this.ctx.run.rank = d.rank;
    }
    d.missions = rollSet(d.rank, d.sets, done.map((m) => m.id));
    // Finished slots stay in the report; the new set counts from now.
    for (const m of d.missions) this.slots.push(this.slot(m, false));
    this.ctx.bus.emit('rankUp', { rank: d.rank });
  }

  /** Run over: settle progress and report what moved. */
  finish(): MissionReport[] {
    if (this.dirty) this.apply();
    const out: MissionReport[] = [];
    for (const sl of this.slots) {
      const def = missionDef(sl.m.id);
      if (!def) continue;
      if (sl.m.progress <= sl.from && !sl.fresh) continue;
      out.push({
        text: def.text(sl.m.target),
        from: sl.from,
        to: sl.m.progress,
        target: sl.m.target,
        done: sl.m.done,
        fresh: sl.fresh,
        daily: sl.daily,
        unit: def.unit ?? '',
      });
    }
    return out;
  }
}
