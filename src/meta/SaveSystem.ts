import type { RigId } from '../core/GameContext';

/** One of the three active mission slots (or the daily challenge). */
export interface MissionState {
  /** Mission definition id (see Missions.ts). */
  id: string;
  /** Target for this instance (tiered by rank when the set was rolled). */
  target: number;
  /** Lifetime progress for cumulative missions, best single run for "in one run" missions. */
  progress: number;
  done: boolean;
}

export interface DailyState extends MissionState {
  /** Local date the challenge belongs to (YYYY-MM-DD). */
  day: string;
}

export interface RunRecord {
  score: number;
  distance: number;
  /** ms since epoch. */
  at: number;
}

export interface Settings {
  music: number;
  sfx: number;
  muted: boolean;
}

export interface LifetimeStats {
  runs: number;
  distance: number;
  coins: number;
  closeCalls: number;
  sentinelsDown: number;
}

export interface SaveData {
  v: 1;
  best: number;
  /** Top five runs, best first. */
  top: RunRecord[];
  /** Coins banked across runs (spent on gear mods). */
  bank: number;
  /** Permanent mission score multiplier, 1..30. */
  rank: number;
  /** Mission sets cleared (also seeds the next set). */
  sets: number;
  missions: MissionState[];
  daily: DailyState | null;
  rig: RigId;
  /** Gear mods bought, and the one equipped per rig. */
  mods: { owned: string[]; equipped: Partial<Record<RigId, string>> };
  settings: Settings;
  stats: LifetimeStats;
  /** Vault Shards banked across runs (spent on colourways and trails). */
  shards: number;
  /** Cosmetics bought with shards, and what is worn. Rank-unlocked styles need no entry. */
  style: { owned: string[]; colorway: string; trail: string };
}

const KEY = 'velocity-shift.save.v1';
const LEGACY_BEST = 'velocity-shift.bestScore';
const LEGACY_RIG = 'velocity-shift.rig';

function defaults(): SaveData {
  return {
    v: 1,
    best: 0,
    top: [],
    bank: 0,
    rank: 1,
    sets: 0,
    missions: [],
    daily: null,
    rig: 'aegis',
    mods: { owned: [], equipped: {} },
    settings: { music: 0.7, sfx: 0.85, muted: false },
    stats: { runs: 0, distance: 0, coins: 0, closeCalls: 0, sentinelsDown: 0 },
    shards: 0,
    style: { owned: [], colorway: 'signal', trail: 'neon' },
  };
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const isRig = (v: unknown): v is RigId => v === 'aegis' || v === 'blink' || v === 'pulse';
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Parse + sanitise whatever is stored; anything malformed falls back to defaults field by field. */
function sanitise(raw: unknown): SaveData {
  const d = defaults();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<SaveData>;
  d.best = Math.max(0, Math.floor(num(r.best, 0)));
  d.top = Array.isArray(r.top)
    ? r.top.filter((t) => t && typeof t === 'object').map((t) => ({ score: num(t.score, 0), distance: num(t.distance, 0), at: num(t.at, 0) })).slice(0, 5)
    : [];
  d.bank = Math.max(0, Math.floor(num(r.bank, 0)));
  d.rank = Math.min(30, Math.max(1, Math.floor(num(r.rank, 1))));
  d.sets = Math.max(0, Math.floor(num(r.sets, 0)));
  const ms = (m: unknown): MissionState | null => {
    if (!m || typeof m !== 'object') return null;
    const o = m as MissionState;
    if (typeof o.id !== 'string') return null;
    return { id: o.id, target: Math.max(1, num(o.target, 1)), progress: Math.max(0, num(o.progress, 0)), done: !!o.done };
  };
  d.missions = Array.isArray(r.missions) ? (r.missions.map(ms).filter(Boolean) as MissionState[]).slice(0, 3) : [];
  const dl = r.daily ? ms(r.daily) : null;
  d.daily = dl && typeof (r.daily as DailyState).day === 'string' ? { ...dl, day: (r.daily as DailyState).day } : null;
  d.rig = isRig(r.rig) ? r.rig : 'aegis';
  if (r.mods && typeof r.mods === 'object') {
    d.mods.owned = Array.isArray(r.mods.owned) ? r.mods.owned.filter((s) => typeof s === 'string') : [];
    const eq = r.mods.equipped ?? {};
    for (const k of ['aegis', 'blink', 'pulse'] as const) if (typeof eq[k] === 'string' && d.mods.owned.includes(eq[k]!)) d.mods.equipped[k] = eq[k];
  }
  if (r.settings && typeof r.settings === 'object') {
    d.settings.music = Math.min(1, Math.max(0, num(r.settings.music, d.settings.music)));
    d.settings.sfx = Math.min(1, Math.max(0, num(r.settings.sfx, d.settings.sfx)));
    d.settings.muted = !!r.settings.muted;
  }
  if (r.stats && typeof r.stats === 'object') {
    for (const k of Object.keys(d.stats) as (keyof LifetimeStats)[]) d.stats[k] = Math.max(0, num(r.stats[k], 0));
  }
  d.shards = Math.max(0, Math.floor(num(r.shards, 0)));
  if (r.style && typeof r.style === 'object') {
    d.style.owned = Array.isArray(r.style.owned) ? r.style.owned.filter((s) => typeof s === 'string').slice(0, 64) : [];
    if (typeof r.style.colorway === 'string') d.style.colorway = r.style.colorway;
    if (typeof r.style.trail === 'string') d.style.trail = r.style.trail;
  }
  return d;
}

/**
 * The one persistent blob (versioned JSON in localStorage): best + top runs, banked coins, the
 * permanent mission multiplier, mission + daily progress, rig / gear mods, audio settings and
 * lifetime stats. Writes are explicit (`commit()`), so nothing touches storage in the frame loop.
 * Missing storage (private mode, node tests) just means nothing persists.
 */
export class SaveSystem {
  data: SaveData;

  constructor() {
    this.data = this.load();
  }

  private load(): SaveData {
    const s = storage();
    if (!s) return defaults();
    try {
      const raw = s.getItem(KEY);
      if (raw) return sanitise(JSON.parse(raw));
    } catch {
      /* corrupt → defaults */
    }
    // First launch with this format: carry over the Phase 2/3 keys.
    const d = defaults();
    d.best = Math.max(0, Math.floor(Number(s.getItem(LEGACY_BEST)) || 0));
    const rig = s.getItem(LEGACY_RIG);
    if (isRig(rig)) d.rig = rig;
    return d;
  }

  commit(): void {
    const s = storage();
    if (!s) return;
    try {
      s.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* quota / private mode */
    }
  }

  /** Record a finished run; returns its place in the top list (0-based) or −1. */
  recordRun(score: number, distance: number): number {
    const d = this.data;
    d.best = Math.max(d.best, score);
    const rec = { score, distance: Math.floor(distance), at: Date.now() };
    d.top.push(rec);
    d.top.sort((a, b) => b.score - a.score);
    d.top.length = Math.min(d.top.length, 5);
    return d.top.indexOf(rec);
  }

  /** Wipe everything (debug / settings). */
  reset(): void {
    this.data = defaults();
    this.commit();
  }
}
