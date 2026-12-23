/**
 * The wearables of the waterwheel crossing (Phase 5) and of the spillway (Phase 6): which she has earned, which two she has on, and the brass
 * leaf stamp she brings home from the wind.
 *
 * They live in a small record of their own beside the main save and the Expedition's, for the same reason that one
 * does: a missing, denied, corrupted or newer record here costs the wearables and nothing else, and neither of the
 * older records gains a field an older build would not know. Everything is keyed by stable ids, every change is
 * idempotent, and a change is written the moment it happens.
 */
const KEY = 'velocity-shift.wearables.v1';
const VERSION = 1;

export type WearId = 'brooch' | 'clasp' | 'boots' | 'cuffs' | 'sash' | 'pin';

export interface Wearable {
  id: WearId;
  name: string;
  /** Exactly what earns it. */
  need: string;
  /** One plain sentence: what changes with it on. */
  does: string;
}

export const WEARABLES: readonly Wearable[] = [
  { id: 'brooch', name: 'Wind brooch', need: 'Restore the waterwheel.', does: 'Hold a turn in the wind and it keeps getting deeper, so you can start it later.' },
  { id: 'clasp', name: 'Sail clasp', need: 'Land safely from the wind route.', does: 'Let go of a turn in the wind and you stop drifting almost at once.' },
  { id: 'boots', name: 'Canal boots', need: 'With the wheel running, cross by the bridge without a hit.', does: 'Tap dash just before you land and it fires the moment you touch down.' },
  { id: 'cuffs', name: 'Vine cuffs', need: 'Roll cleanly under two low arches in one run.', does: 'Each clean roll pulls nearby coins to you for a moment; a dash carries it on.' },
  { id: 'sash', name: 'Reed sash', need: 'Open the water gate and ride the spillway to either end.', does: 'Hold a carve on the water, then turn hard the other way: once a ride, you cut straight across.' },
  { id: 'pin', name: 'Kingfisher pin', need: 'Bring water to the hanging tree.', does: 'Slam into the white water under the spout and it throws you back up into a glide. Once each time through.' },
];

const IDS: readonly WearId[] = WEARABLES.map((w) => w.id);
export const wearable = (id: WearId): Wearable => WEARABLES.find((w) => w.id === id)!;

/** What a pair is for, and what it gives up. Keyed as `pairKey` writes them. */
export const PAIRS: Readonly<Record<string, string>> = {
  'brooch+clasp': 'Turn late, stop exactly. Nothing extra on the bridge.',
  'brooch+boots': 'Turn late, then dash off the landing. Let go in time: the drift is long.',
  'brooch+cuffs': 'A late turn in the air, a sweep on the bridge. Good either way across, best at neither.',
  'clasp+boots': 'Pick your landing and leave it at a dash, straight through the drone. Turn early for the leaf.',
  'clasp+cuffs': 'Land where you want, roll, and sweep the coins beyond. No help with a late turn.',
  'boots+cuffs': 'The bridge pair: roll, hop, dash, and the fan comes to you. No help in the air.',
  // Phase 6: what the spillway makes of the rest.
  'brooch+sash': 'Cut down for the low fan, climb again, and still turn late enough for the crown.',
  'brooch+pin': 'Stay low to the pool, then rise and bend hard for the crown. The latest way up there is.',
  'clasp+sash': 'A sharp line on the water and a sharp stop on the walkway. You give up the wall\'s long throw twice.',
  'clasp+pin': 'Rebound, then stop dead over the narrow walkway. Turn early for the crown.',
  'boots+sash': 'Cut to the spout and leave the drop at a dash, straight to the first valve.',
  'boots+pin': 'Two ways to use one landing: dash off it, or slam it and rise. Choose before you touch.',
  'cuffs+sash': 'Sweep the wall, cut under the low hoop, sweep again. The richest line on the water; the lowest throw.',
  'cuffs+pin': 'Sweep the low line, then trade the valves for the crown.',
  'sash+pin': 'High wall, cut to the pool, back up high. Both lines in one ride, with nothing to help you steer up there.',
};

/**
 * Each pair's own trial (Phase 5, glider round): one crossing that needs both pieces doing what they do, kept as a mark
 * in Style once it is done. Like the brass leaf, a personal challenge and never a payout. `chip`: the objective line.
 */
export interface Trial {
  name: string;
  text: string;
  chip: string;
}
export const TRIALS: Readonly<Record<string, Trial>> = {
  'brooch+clasp': { name: 'Wind master', text: 'Thread all three eddies and bring the brass leaf home.', chip: '3 EDDIES + LEAF HOME' },
  'brooch+boots': { name: 'Leaf and heel', text: 'Bring the brass leaf home and leave the landing on a kept dash.', chip: 'LEAF HOME + KEPT DASH' },
  'brooch+cuffs': { name: 'Leaf and sweep', text: 'Bring the brass leaf home, then roll and sweep in 3 coins.', chip: 'LEAF HOME, ROLL, SWEEP 3' },
  'clasp+boots': { name: 'Drone line', text: 'Land in the left lane and dash straight through the drone.', chip: 'LAND LEFT, DASH THE DRONE' },
  'clasp+cuffs': { name: 'Left and sweep', text: 'Land in the left lane, then roll under the arch beyond and sweep in 3 coins.', chip: 'LAND LEFT, ROLL, SWEEP 3' },
  'boots+cuffs': { name: 'Bridge master', text: 'Make the bridge line (arch, stones, drone, untouched) with a kept dash off the stones, and bring 20 coins across.', chip: 'BRIDGE LINE + KEPT DASH + 20 COINS' },
};

/** A pair's stable name, whichever slots the two are in; null unless two are worn. */
export const pairKey = (worn: readonly (WearId | null)[]): string | null => {
  const on = IDS.filter((id) => worn.includes(id));
  return on.length === 2 ? on.join('+') : null;
};

/** What the simulation reads: one switch per piece. Always all off outside an Expedition. */
export interface Gear {
  brooch: boolean;
  clasp: boolean;
  boots: boolean;
  cuffs: boolean;
  sash: boolean;
  pin: boolean;
}

export interface WearData {
  v: number;
  earned: WearId[];
  /** The two slots. */
  worn: [WearId | null, WearId | null];
  /** Earned and not looked at yet (a mark on the Style button, nothing more). */
  news: WearId[];
  /** The brass leaf: how often it came home, with which pairs, and the run of crossings in a row that brought it. */
  stamp: { landed: number; pairs: string[]; streak: number; best: number };
  /** The pairs whose trial is done (glider round; an older record has none). */
  trials: string[];
}

export type WearLoad = 'empty' | 'ok' | 'corrupt' | 'denied' | 'newer';

const fresh = (): WearData => ({ v: VERSION, earned: [], worn: [null, null], news: [], stamp: { landed: 0, pairs: [], streak: 0, best: 0 }, trials: [] });

const ids = (v: unknown, known: readonly string[]): string[] => {
  const out: string[] = [];
  if (Array.isArray(v)) for (const id of v) if (typeof id === 'string' && known.includes(id) && !out.includes(id)) out.push(id);
  return out;
};
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1e6, Math.max(0, Math.floor(v))) : 0);

/** Rebuild a record from untrusted JSON: unknown pieces go, and only an earned piece can be worn, once. */
function sanitise(raw: unknown): WearData {
  const d = fresh();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  d.earned = ids(r.earned, IDS) as WearId[];
  d.news = ids(r.news, d.earned) as WearId[];
  if (Array.isArray(r.worn))
    for (let i = 0; i < 2; i++) {
      const id = r.worn[i] as WearId;
      if (d.earned.includes(id) && !d.worn.includes(id)) d.worn[i] = id;
    }
  if (r.stamp && typeof r.stamp === 'object') {
    const s = r.stamp as Record<string, unknown>;
    d.stamp.landed = count(s.landed);
    d.stamp.pairs = ids(s.pairs, Object.keys(PAIRS));
    d.stamp.best = Math.min(d.stamp.landed, count(s.best));
    d.stamp.streak = Math.min(d.stamp.best, count(s.streak));
  }
  d.trials = ids(r.trials, Object.keys(TRIALS));
  return d;
}

export interface StampNews {
  /** The very first one home, and the first with this pair. */
  first: boolean;
  pair: string | null;
  newPair: boolean;
  streak: number;
  bestStreak: boolean;
}

export class Wearables {
  readonly data: WearData;
  readonly loaded: WearLoad;
  /** True while the newest change has not reached storage (denied / full): retried on the next write. */
  unsaved = false;
  private readonly locked: boolean;

  constructor() {
    let state: WearLoad = 'empty';
    let raw: unknown = null;
    try {
      const s = localStorage.getItem(KEY);
      if (s !== null) {
        state = 'corrupt';
        raw = JSON.parse(s);
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          const v = (raw as Record<string, unknown>).v;
          state = typeof v === 'number' && v > VERSION ? 'newer' : v === VERSION ? 'ok' : 'corrupt';
        } else raw = null;
      }
    } catch {
      if (state === 'empty') state = 'denied';
      raw = null;
    }
    this.loaded = state;
    this.locked = state === 'newer';
    this.data = sanitise(state === 'corrupt' ? null : raw);
  }

  has(id: WearId): boolean {
    return this.data.earned.includes(id);
  }

  get worn(): readonly (WearId | null)[] {
    return this.data.worn;
  }

  get pair(): string | null {
    return pairKey(this.data.worn);
  }

  /** The switches for an attempt, as the slots stand. */
  gear(into: Gear, on = true, lent: WearId | null = null): Gear {
    // A lent piece goes on beside what is worn; with both slots full it takes the second one's place for the practice.
    const worn = lent && !this.data.worn.includes(lent) ? [this.data.worn[0] ? (this.data.worn[1] ? this.data.worn[0] : null) : null, lent] : this.data.worn;
    if (lent && worn !== this.data.worn && !(this.data.worn[0] && this.data.worn[1])) worn[0] = this.data.worn[0] ?? this.data.worn[1];
    for (const id of IDS) into[id] = on && worn.includes(id);
    return into;
  }

  /** A piece was earned. Written at once; true only the first time. */
  earn(id: WearId): boolean {
    const d = this.data;
    const first = !d.earned.includes(id);
    if (first) {
      d.earned.push(id);
      d.news.push(id);
    }
    if (first || this.unsaved) this.commit();
    return first;
  }

  /** Put a piece on: into the first empty slot, else in place of the one worn longest (slot 1). Already on: nothing. */
  equip(id: WearId): boolean {
    const w = this.data.worn;
    if (!this.has(id) || w.includes(id)) return false;
    if (w[0] === null) w[0] = id;
    else if (w[1] === null) w[1] = id;
    else {
      w[0] = w[1];
      w[1] = id;
    }
    this.commit();
    return true;
  }

  remove(id: WearId): boolean {
    const w = this.data.worn;
    const i = w.indexOf(id);
    if (i < 0) return false;
    w[i] = null;
    this.commit();
    return true;
  }

  /** Both slots at once (a favourite): only what she has earned goes on, once each. */
  dress(worn: readonly (WearId | null)[]): void {
    const on = worn.filter((id, i): id is WearId => id !== null && this.has(id) && worn.indexOf(id) === i);
    this.data.worn = [on[0] ?? null, on[1] ?? null];
    this.commit();
  }

  toggle(id: WearId): boolean {
    return this.data.worn.includes(id) ? this.remove(id) : this.equip(id);
  }

  /** The player has seen what is new. */
  seen(): void {
    if (!this.data.news.length) return;
    this.data.news.length = 0;
    this.commit();
  }

  /** The leaf stamp came home: a mark and a streak, never money. */
  stampLanded(): StampNews {
    const s = this.data.stamp;
    const pair = this.pair;
    const first = s.landed === 0;
    const newPair = pair !== null && !s.pairs.includes(pair);
    s.landed++;
    if (newPair) s.pairs.push(pair);
    s.streak++;
    const bestStreak = s.streak > s.best;
    if (bestStreak) s.best = s.streak;
    this.commit();
    return { first, pair, newPair, streak: s.streak, bestStreak };
  }

  /** A pair's trial was met: kept once, written at once; true only the first time. */
  trialDone(pair: string): boolean {
    const t = this.data.trials;
    if (!(pair in TRIALS) || t.includes(pair)) return false;
    t.push(pair);
    this.commit();
    return true;
  }

  /** A crossing by the wind that came down without it ends the streak. */
  stampMissed(): void {
    if (this.data.stamp.streak === 0) return;
    this.data.stamp.streak = 0;
    this.commit();
  }

  commit(): boolean {
    if (this.locked) return false;
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
      this.unsaved = false;
      return true;
    } catch {
      this.unsaved = true;
      return false;
    }
  }

  /** The player's explicit "erase progress". */
  reset(): void {
    Object.assign(this.data, fresh());
    this.unsaved = false;
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* storage unavailable: memory is already clean */
    }
  }
}
