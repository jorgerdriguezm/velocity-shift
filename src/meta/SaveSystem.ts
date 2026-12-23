import { CLOAKS, GLIDERS } from './Styles';

/** A fresh key: the retired subway build's save (`velocity-shift.save.v1`) is left untouched. */
const KEY = 'velocity-shift.canopy.v1';

export type QualityMode = 'auto' | 'high' | 'performance';

export interface Settings {
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
  quality: QualityMode;
  shadows: boolean;
  /** Camera shake scale 0..1. */
  shake: number;
  fps: boolean;
  /** Swipe sensitivity 0..1 (higher = shorter swipes). */
  swipe: number;
  haptics: boolean;
}

export interface GoalState {
  /** Index into GOAL_TEMPLATES. */
  kind: number;
  /** How many times this template has been completed (scales its target). */
  tier: number;
  progress: number;
}

export interface SaveData {
  v: 1;
  best: number;
  bestDistance: number;
  /** Sun-Coins banked across runs. */
  coins: number;
  /** Ancient Relics found, ever. */
  relics: number;
  /** Relic Shards: spent on styles. */
  shards: number;
  /** Expedition Rank multiplier, 1..30. */
  rank: number;
  goals: GoalState[];
  /** Completions per goal template. */
  tiers: number[];
  goalCursor: number;
  cloak: string;
  glider: string;
  owned: string[];
  settings: Settings;
  runsCompleted: number;
  /** 0 = first launch (vista + RUN only), 1 = full home page. */
  onboardingStage: 0 | 1;
  seen: Record<string, boolean>;
}

export const defaultSettings = (): Settings => ({
  master: 0.8,
  music: 0.7,
  sfx: 0.9,
  muted: false,
  quality: 'auto',
  shadows: true,
  shake: 1,
  fps: false,
  swipe: 0.5,
  haptics: true,
});

const fresh = (): SaveData => ({
  v: 1,
  best: 0,
  bestDistance: 0,
  coins: 0,
  relics: 0,
  shards: 0,
  rank: 1,
  goals: [],
  tiers: [],
  goalCursor: 0,
  cloak: CLOAKS[0].id,
  glider: GLIDERS[0].id,
  owned: [CLOAKS[0].id, GLIDERS[0].id],
  settings: defaultSettings(),
  runsCompleted: 0,
  onboardingStage: 0,
  seen: {},
});

const num = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

/** Rebuild a save from untrusted JSON: every field is range-checked, unknown ones are dropped. */
function sanitise(raw: unknown): SaveData {
  const d = fresh();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  d.best = Math.floor(num(r.best, 0, 0, 1e12));
  d.bestDistance = Math.floor(num(r.bestDistance, 0, 0, 1e9));
  d.coins = Math.floor(num(r.coins, 0, 0, 1e9));
  d.relics = Math.floor(num(r.relics, 0, 0, 1e9));
  d.shards = Math.floor(num(r.shards, 0, 0, 1e9));
  d.rank = Math.floor(num(r.rank, 1, 1, 30));
  d.goalCursor = Math.floor(num(r.goalCursor, 0, 0, 1e6));
  d.runsCompleted = Math.floor(num(r.runsCompleted, 0, 0, 1e9));
  d.onboardingStage = r.onboardingStage === 1 || d.runsCompleted > 0 ? 1 : 0;
  if (Array.isArray(r.goals))
    for (const g of r.goals.slice(0, 3)) {
      if (!g || typeof g !== 'object') continue;
      const o = g as Record<string, unknown>;
      d.goals.push({ kind: Math.floor(num(o.kind, 0, 0, 99)), tier: Math.floor(num(o.tier, 0, 0, 999)), progress: num(o.progress, 0, 0, 1e9) });
    }
  if (Array.isArray(r.tiers)) d.tiers = r.tiers.slice(0, 32).map((t) => Math.floor(num(t, 0, 0, 999)));
  if (Array.isArray(r.owned)) {
    const known = new Set([...CLOAKS, ...GLIDERS].map((s) => s.id));
    for (const id of r.owned) if (typeof id === 'string' && known.has(id) && !d.owned.includes(id)) d.owned.push(id);
  }
  if (typeof r.cloak === 'string' && d.owned.includes(r.cloak) && CLOAKS.some((s) => s.id === r.cloak)) d.cloak = r.cloak;
  if (typeof r.glider === 'string' && d.owned.includes(r.glider) && GLIDERS.some((s) => s.id === r.glider)) d.glider = r.glider;
  if (r.settings && typeof r.settings === 'object') {
    const s = r.settings as Record<string, unknown>;
    const o = d.settings;
    o.master = num(s.master, o.master, 0, 1);
    o.music = num(s.music, o.music, 0, 1);
    o.sfx = num(s.sfx, o.sfx, 0, 1);
    o.muted = bool(s.muted, o.muted);
    o.quality = s.quality === 'high' || s.quality === 'performance' ? s.quality : 'auto';
    o.shadows = bool(s.shadows, o.shadows);
    o.shake = num(s.shake, o.shake, 0, 1);
    o.fps = bool(s.fps, o.fps);
    o.swipe = num(s.swipe, o.swipe, 0, 1);
    o.haptics = bool(s.haptics, o.haptics);
  }
  if (r.seen && typeof r.seen === 'object') for (const [k, v] of Object.entries(r.seen as Record<string, unknown>)) if (v === true && k.length < 32) d.seen[k] = true;
  return d;
}

/** localStorage persistence. Every read is sanitised; every failure (private mode, quota) is survivable. */
export class SaveSystem {
  /** True while the newest change has not reached storage. */
  unsaved = false;
  readonly data: SaveData;

  constructor() {
    let raw: unknown = null;
    try {
      const s = localStorage.getItem(KEY);
      if (s) raw = JSON.parse(s);
    } catch {
      raw = null;
    }
    this.data = sanitise(raw);
  }

  commit(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
      this.unsaved = false;
    } catch {
      /* storage unavailable: the session still works, and says so where it matters */
      this.unsaved = true;
    }
  }

  /**
   * Bank a finished run. Returns whether it set a new best score. Only a `ranked` run (Endless, from
   * the garden) can touch the best score and distance; an Expedition banks what it picked up and no more.
   */
  recordRun(score: number, distance: number, coins: number, relics: number, ranked = true): boolean {
    const d = this.data;
    const newBest = ranked && score > d.best;
    if (newBest) d.best = score;
    if (ranked && distance > d.bestDistance) d.bestDistance = distance;
    d.coins += coins;
    d.relics += relics;
    d.shards += relics * 3;
    d.runsCompleted++;
    d.onboardingStage = 1;
    this.commit();
    return newBest;
  }

  /** Erase progress but keep the player's settings. Mutates in place so every holder stays valid. */
  reset(): void {
    const keep = this.data.settings;
    Object.assign(this.data, fresh());
    this.data.settings = keep;
    this.commit();
  }
}
