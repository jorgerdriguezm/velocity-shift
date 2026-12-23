import type { EventBus } from '../core/EventBus';
import type { RunState } from '../core/Types';
import type { GoalState, SaveSystem } from './SaveSystem';

interface Template {
  /** `{n}` is replaced by the target. */
  text: string;
  /** Target at tier 0 and how much each completion adds. */
  base: number;
  step: number;
  /** Progress carries across runs (otherwise it must be done in a single run). */
  total: boolean;
  /** Current value for this run (single-run goals) or this run's contribution (totals). */
  read(c: Counters, run: RunState): number;
}

/** Per-run tallies the goals read. */
export interface Counters {
  bounces: number;
  glide: number;
  shatters: number;
  nearMisses: number;
  wilds: number;
  rings: number;
  mistReached: number;
}

export const GOAL_TEMPLATES: readonly Template[] = [
  { text: 'Run {n} m in one expedition', base: 400, step: 300, total: false, read: (_c, r) => Math.floor(r.distance - r.startDistance) },
  { text: 'Collect {n} Sun-Coins in one run', base: 40, step: 25, total: false, read: (_c, r) => r.coins },
  { text: 'Bounce on {n} mushrooms', base: 6, step: 4, total: true, read: (c) => c.bounces },
  { text: 'Glide for {n} seconds', base: 8, step: 6, total: true, read: (c) => Math.floor(c.glide) },
  { text: 'Dash-Shatter {n} barriers or drones', base: 4, step: 3, total: true, read: (c) => c.shatters },
  { text: 'Reach Flow ×{n}', base: 2, step: 2, total: false, read: (_c, r) => r.peakFlow },
  { text: 'Find {n} Ancient Relics', base: 1, step: 1, total: true, read: (_c, r) => r.relics },
  { text: 'Pull off {n} near-misses', base: 5, step: 4, total: true, read: (c) => c.nearMisses },
  { text: 'Take the Wilds shortcut {n} times', base: 1, step: 1, total: true, read: (c) => c.wilds },
  { text: 'Fly through {n} boost rings', base: 3, step: 2, total: true, read: (c) => c.rings },
  { text: 'Reach the Forgotten Mist {n} times', base: 1, step: 1, total: true, read: (c) => c.mistReached },
  { text: 'Score {n} in one run', base: 2500, step: 2500, total: false, read: (_c, r) => r.score },
];

export interface GoalReport {
  text: string;
  progress: number;
  target: number;
  done: boolean;
}

export const MAX_RANK = 30;

const targetOf = (g: GoalState): number => {
  const t = GOAL_TEMPLATES[g.kind % GOAL_TEMPLATES.length];
  // "Reach Flow ×n" only has three rungs.
  if (t.text.startsWith('Reach Flow')) return Math.min(8, 2 << Math.min(2, g.tier));
  return t.base + t.step * g.tier;
};

export const goalText = (g: GoalState): string => GOAL_TEMPLATES[g.kind % GOAL_TEMPLATES.length].text.replace('{n}', targetOf(g).toLocaleString('en-US'));

/**
 * Three active Expedition Goals. Each one completed raises the permanent Rank multiplier by one
 * (×1 → ×30) and is replaced by the next goal in the rotation, one tier harder than last time.
 */
export class Goals {
  readonly counters: Counters = { bounces: 0, glide: 0, shatters: 0, nearMisses: 0, wilds: 0, rings: 0, mistReached: 0 };
  /** Progress each active goal had when the run started (totals add this run's tally to it). */
  private readonly base = [0, 0, 0];
  private readonly doneThisRun = [false, false, false];
  private checkT = 0;

  constructor(
    private readonly save: SaveSystem,
    private readonly bus: EventBus,
  ) {
    this.ensure();
    const c = this.counters;
    bus.on('bounce', () => c.bounces++);
    bus.on('shatter', () => c.shatters++);
    bus.on('nearMiss', () => c.nearMisses++);
    bus.on('ring', () => c.rings++);
    bus.on('split', (e) => {
      if (e.route === 'wilds') c.wilds++;
    });
    bus.on('zone', (e) => {
      if (e.mist) c.mistReached++;
    });
  }

  /** Keep exactly three valid goals in the save. */
  private ensure(): void {
    const d = this.save.data;
    d.goals = d.goals.filter((g) => g.kind < GOAL_TEMPLATES.length);
    while (d.goals.length < 3) d.goals.push(this.next());
  }

  private next(): GoalState {
    const d = this.save.data;
    for (let tries = 0; tries < GOAL_TEMPLATES.length; tries++) {
      const kind = d.goalCursor++ % GOAL_TEMPLATES.length;
      if (d.goals.some((g) => g.kind === kind)) continue;
      const tier = d.tiers[kind] ?? 0;
      // The flow ladder ends at ×8.
      if (GOAL_TEMPLATES[kind].text.startsWith('Reach Flow') && tier > 2) continue;
      return { kind, tier, progress: 0 };
    }
    return { kind: 0, tier: d.tiers[0] ?? 0, progress: 0 };
  }

  startRun(): void {
    const c = this.counters;
    c.bounces = c.glide = c.shatters = c.nearMisses = c.wilds = c.rings = c.mistReached = 0;
    this.ensure();
    const g = this.save.data.goals;
    for (let i = 0; i < 3; i++) {
      this.base[i] = GOAL_TEMPLATES[g[i].kind].total ? g[i].progress : 0;
      this.doneThisRun[i] = false;
    }
    this.checkT = 0;
  }

  /** Live check, a few times a second. */
  update(run: RunState, dt: number, gliding: boolean): void {
    if (gliding) this.counters.glide += dt;
    this.checkT -= dt;
    if (this.checkT > 0) return;
    this.checkT = 0.25;
    const goals = this.save.data.goals;
    for (let i = 0; i < 3; i++) {
      if (this.doneThisRun[i]) continue;
      const g = goals[i];
      const v = this.base[i] + GOAL_TEMPLATES[g.kind].read(this.counters, run);
      if (v > g.progress || !GOAL_TEMPLATES[g.kind].total) g.progress = Math.max(GOAL_TEMPLATES[g.kind].total ? g.progress : 0, v);
      if (g.progress >= targetOf(g)) {
        this.doneThisRun[i] = true;
        this.bus.emit('goal', { slot: i, text: goalText(g) });
      }
    }
  }

  /** Snapshot for the HUD / home page. */
  report(): GoalReport[] {
    return this.save.data.goals.map((g, i) => {
      const target = targetOf(g);
      return { text: goalText(g), progress: Math.min(target, Math.floor(g.progress)), target, done: this.doneThisRun[i] || g.progress >= target };
    });
  }

  /**
   * End of run: bank completed goals, raise the rank, deal replacements. Single-run goals that were
   * not finished start again from zero. Returns the goals as they stood, and the ranks gained.
   */
  finishRun(run: RunState): { goals: GoalReport[]; gained: number } {
    this.checkT = 0;
    this.update(run, 0, false);
    const d = this.save.data;
    const goals = this.report();
    let gained = 0;
    for (let i = 0; i < 3; i++) {
      const g = d.goals[i];
      if (goals[i].done) {
        d.tiers[g.kind] = (d.tiers[g.kind] ?? 0) + 1;
        for (let k = 0; k < d.tiers.length; k++) d.tiers[k] ??= 0;
        if (d.rank < MAX_RANK) {
          d.rank++;
          gained++;
        }
        d.goals[i] = { kind: -1, tier: 0, progress: 0 };
      } else if (!GOAL_TEMPLATES[g.kind].total) g.progress = 0;
    }
    for (let i = 0; i < 3; i++) if (d.goals[i].kind < 0) d.goals[i] = this.next();
    return { goals, gained };
  }
}
