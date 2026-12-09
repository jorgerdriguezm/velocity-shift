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
  /** The reward for a finished challenge has been collected (one tap in the Missions drawer). */
  claimed: boolean;
}

export interface RunRecord {
  score: number;
  distance: number;
  /** ms since epoch. */
  at: number;
}

export type QualityMode = 'auto' | 'high' | 'performance';
export type ShakeMode = 'full' | 'reduced' | 'off';

export interface Settings {
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
  quality: QualityMode;
  bloom: boolean;
  shake: ShakeMode;
  /** Live FPS counter. */
  fps: boolean;
  /** Swipe sensitivity 0..1 (higher = shorter swipe needed). */
  swipe: number;
  haptics: boolean;
  /** Tester switch: show the whole Stage 2 home page whatever the onboarding stage. */
  showAllTabs: boolean;
}

/** Home-page disclosure: 0 = first launch (logo + RUN only), 1 = after run 1, 2 = everything. */
export type MenuStage = 0 | 1 | 2;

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
  /** Runs finished on this save (drives the home page's progressive disclosure). */
  runsCompleted: number;
  /** Highest home-page stage reached; never goes back down. */
  onboardingStage: MenuStage;
  /** Biome (0..3) the last run ended in: the home diorama and the next run start there. */
  lastBiome: number;
  /** Daily streak: the local day it was last claimed and how many days in a row. */
  streak: { day: string; count: number };
  /** One-time hints already shown. */
  seen: { missions: boolean };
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
    settings: {
      master: 1,
      music: 0.7,
      sfx: 0.85,
      muted: false,
      quality: 'auto',
      bloom: true,
      shake: 'full',
      fps: false,
      swipe: 0.5,
      haptics: true,
      showAllTabs: false,
    },
    stats: { runs: 0, distance: 0, coins: 0, closeCalls: 0, sentinelsDown: 0 },
    shards: 0,
    style: { owned: [], colorway: 'signal', trail: 'neon' },
    runsCompleted: 0,
    onboardingStage: 0,
    lastBiome: 0,
    streak: { day: '', count: 0 },
    seen: { missions: false },
  };
}

/** Local calendar day, YYYY-MM-DD. */
export function localDay(at = new Date()): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

/** Stage the numbers alone earn: run 1 → 1; run 2 or 200 banked coins → 2. */
export function earnedStage(d: SaveData): MenuStage {
  if (d.runsCompleted >= 2 || (d.runsCompleted >= 1 && d.bank >= 200)) return 2;
  return d.runsCompleted >= 1 ? 1 : 0;
}

/** Stage the home page shows (the tester switch forces the full menu). */
export function menuStage(d: SaveData): MenuStage {
  return d.settings.showAllTabs ? 2 : d.onboardingStage;
}

/** Seven-day escalating streak reward; day 7 repeats the loop. */
export const STREAK_REWARDS: readonly { coins: number; shards: number }[] = [
  { coins: 50, shards: 0 },
  { coins: 75, shards: 0 },
  { coins: 100, shards: 1 },
  { coins: 150, shards: 0 },
  { coins: 200, shards: 2 },
  { coins: 250, shards: 0 },
  { coins: 400, shards: 5 },
];

export interface StreakInfo {
  /** Today's reward has not been collected yet. */
  ready: boolean;
  /** 1..7: the day the pill shows (the one to claim, or the one just claimed). */
  day: number;
  reward: { coins: number; shards: number };
}

const DAY_MS = 86_400_000;
const dayStamp = (day: string): number => {
  const [y, m, dd] = day.split('-').map(Number);
  return Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(dd) ? Math.round(new Date(y, m - 1, dd).getTime() / DAY_MS) : NaN;
};

export function streakInfo(d: SaveData, today = localDay()): StreakInfo {
  const s = d.streak;
  if (s.day === today) {
    const day = ((Math.max(1, s.count) - 1) % 7) + 1;
    return { ready: false, day, reward: STREAK_REWARDS[day - 1] };
  }
  // A missed day starts the week over.
  const kept = dayStamp(today) - dayStamp(s.day) === 1 ? s.count : 0;
  const day = (kept % 7) + 1;
  return { ready: true, day, reward: STREAK_REWARDS[day - 1] };
}

/** Collect today's streak reward. Returns what was paid, or null if it was already claimed. */
export function claimStreak(d: SaveData, today = localDay()): { coins: number; shards: number; day: number } | null {
  const info = streakInfo(d, today);
  if (!info.ready) return null;
  const kept = dayStamp(today) - dayStamp(d.streak.day) === 1 ? d.streak.count : 0;
  d.streak = { day: today, count: kept + 1 };
  d.bank += info.reward.coins;
  d.shards += info.reward.shards;
  return { ...info.reward, day: info.day };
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
  // Saves from before rewards were claimable had already been paid on completion.
  const rd = r.daily as Partial<DailyState> | null | undefined;
  d.daily = dl && rd && typeof rd.day === 'string' ? { ...dl, day: rd.day, claimed: typeof rd.claimed === 'boolean' ? rd.claimed : dl.done } : null;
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
    const st = r.settings as Partial<Settings>;
    d.settings.master = Math.min(1, Math.max(0, num(st.master, 1)));
    if (st.quality === 'auto' || st.quality === 'high' || st.quality === 'performance') d.settings.quality = st.quality;
    if (typeof st.bloom === 'boolean') d.settings.bloom = st.bloom;
    if (st.shake === 'full' || st.shake === 'reduced' || st.shake === 'off') d.settings.shake = st.shake;
    d.settings.fps = !!st.fps;
    d.settings.swipe = Math.min(1, Math.max(0, num(st.swipe, 0.5)));
    if (typeof st.haptics === 'boolean') d.settings.haptics = st.haptics;
    d.settings.showAllTabs = !!st.showAllTabs;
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
  // Saves from before the home page: a save that has been played is not a first launch.
  d.runsCompleted = Math.max(0, Math.floor(num(r.runsCompleted, Math.max(d.stats.runs, d.best > 0 ? 1 : 0))));
  const stage = Math.floor(num(r.onboardingStage, 0));
  d.onboardingStage = Math.max(earnedStage(d), stage === 1 || stage === 2 ? stage : 0) as MenuStage;
  d.lastBiome = Math.min(3, Math.max(0, Math.floor(num(r.lastBiome, 0))));
  if (r.streak && typeof r.streak === 'object' && typeof r.streak.day === 'string') {
    d.streak = { day: r.streak.day, count: Math.max(0, Math.floor(num(r.streak.count, 0))) };
  }
  d.seen.missions = !!(r.seen && typeof r.seen === 'object' && r.seen.missions);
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

  /** Wipe progress (Settings → Reset Save). Audio / graphics / control settings are kept. */
  reset(): void {
    const settings = { ...this.data.settings, showAllTabs: false };
    // In place: systems hold on to `data`.
    Object.assign(this.data, defaults(), { settings });
    this.commit();
  }
}
