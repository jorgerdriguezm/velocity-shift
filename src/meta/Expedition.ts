import type { DeathCause } from '../core/Types';

/**
 * Expedition progress: what the player has mended on the island, and where that lets them start from.
 *
 * It lives in its own small record beside the main save (`velocity-shift.canopy.v1`) and never
 * touches that one: a missing, denied, corrupted or newer record here costs the Expedition its
 * memory and nothing else. Everything is keyed by stable ids and every update is idempotent, so a
 * repair is written the moment it happens and writing it twice changes nothing.
 */
const KEY = 'velocity-shift.expedition.v1';

/** Whether this browser's record has the repair in it, asked before the game is up (it decides only what is fetched first). */
export function repairedBefore(id: string): boolean {
  try {
    return !!JSON.parse(localStorage.getItem(KEY) ?? 'null')?.repairs?.includes(id);
  } catch {
    return false;
  }
}
const VERSION = 1;

export type Mode = 'expedition' | 'endless';

/** The one repair of this phase: the lift wheel beside the aqueduct at 175 m. */
export const REPAIR_WHEEL = 'waterwheel';

export interface Checkpoint {
  id: string;
  /** Where a run resumes: track distance and lane (a level stretch with time to read what comes next). */
  d: number;
  lane: number;
  /** The repair that opens it. */
  needs: string;
  /** How the results card and the home page name it. */
  label: string;
}

/** 141 m: on the level viaduct after the 122 m row, centre lane, 41 m before the arch at 182 m. */
export const CHECKPOINTS: readonly Checkpoint[] = [{ id: 'wheel', d: 141, lane: 0, needs: REPAIR_WHEEL, label: 'wheel' }];

/** One-time rewards, in Relic Shards (the existing style currency). Keyed by the repair that grants them. */
export const REWARDS: Readonly<Record<string, { id: string; shards: number }>> = {
  [REPAIR_WHEEL]: { id: 'waterwheel.shards', shards: 5 },
};

const REPAIRS: readonly string[] = [REPAIR_WHEEL];

/** Where the valve handles hang in an Expedition whose wheel is still stalled (track distance, lane). */
export const HANDLES = {
  bridge: { d: 145.6, lane: 1 },
  terrace: { d: 378.4, lane: 1 },
} as const;

export interface ExpeditionData {
  v: number;
  repairs: string[];
  checkpoints: string[];
  rewards: string[];
}

/** How the stored record was found at boot. */
export type LoadState = 'empty' | 'ok' | 'corrupt' | 'denied' | 'newer';

const fresh = (): ExpeditionData => ({ v: VERSION, repairs: [], checkpoints: [], rewards: [] });

const ids = (v: unknown, known: readonly string[]): string[] => {
  const out: string[] = [];
  if (Array.isArray(v)) for (const id of v) if (typeof id === 'string' && known.includes(id) && !out.includes(id)) out.push(id);
  return out;
};

/** Rebuild a record from untrusted JSON: unknown ids are dropped, and a checkpoint only stands on its repair. */
function sanitise(raw: unknown): ExpeditionData {
  const d = fresh();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  d.repairs = ids(r.repairs, REPAIRS);
  d.rewards = ids(
    r.rewards,
    Object.values(REWARDS).map((x) => x.id),
  );
  // A checkpoint without its repair is invalid; a repair without its checkpoint is healed.
  d.checkpoints = CHECKPOINTS.filter((c) => d.repairs.includes(c.needs)).map((c) => c.id);
  return d;
}

export class Expedition {
  readonly data: ExpeditionData;
  /** How the record was found at boot (tools and the debug overlay read it). */
  readonly loaded: LoadState;
  /** True while the newest change has not reached storage (denied / full): retried on the next write. */
  unsaved = false;
  /** A record written by a later build is left exactly as it is. */
  private readonly locked: boolean;

  constructor() {
    let state: LoadState = 'empty';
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
      // getItem threw: storage is denied. JSON.parse threw: the text is not a record.
      if (state === 'empty') state = 'denied';
      raw = null;
    }
    this.loaded = state;
    this.locked = state === 'newer';
    this.data = sanitise(state === 'corrupt' ? null : raw);
  }

  has(repair: string): boolean {
    return this.data.repairs.includes(repair);
  }

  /** The checkpoint a new attempt continues from, or null for the garden. */
  checkpoint(): Checkpoint | null {
    let best: Checkpoint | null = null;
    for (const c of CHECKPOINTS) if (this.data.checkpoints.includes(c.id) && this.has(c.needs) && (!best || c.d > best.d)) best = c;
    return best;
  }

  /**
   * A repair was made. Recorded and written at once (before the run ends), and safe to call again:
   * `first` is true only the first time, and `reward` names the one-time reward that goes with it.
   */
  completeRepair(id: string): { first: boolean; reward: { id: string; shards: number } | null } {
    if (!REPAIRS.includes(id)) return { first: false, reward: null };
    const d = this.data;
    const first = !d.repairs.includes(id);
    if (first) d.repairs.push(id);
    for (const c of CHECKPOINTS) if (c.needs === id && !d.checkpoints.includes(c.id)) d.checkpoints.push(c.id);
    const reward = REWARDS[id] ?? null;
    if (reward && !d.rewards.includes(reward.id)) d.rewards.push(reward.id);
    if (first || this.unsaved) this.commit();
    return { first, reward: first ? reward : null };
  }

  /** Write the record. A failure keeps whatever was stored before and leaves the session playable. */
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

  /** The player's explicit "erase progress": the island goes back to how it was found. */
  reset(): void {
    const d = this.data;
    d.repairs.length = d.checkpoints.length = d.rewards.length = 0;
    this.unsaved = false;
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* storage unavailable: memory is already clean */
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The clue on the results card of an attempt that ended before the repair.

/** Obstacle kinds the clue distinguishes (values of `Ob` in world/Obstacles). */
const HURDLE = 0;
const ARCH = 1;

/**
 * What to do differently next time, for this particular end: how to get past what stopped the run,
 * then where the valve handle is from there. `touch` picks the wording of the controls.
 */
export function repairClue(cause: DeathCause, obstacle: number, d: number, touch: boolean): string {
  const jump = touch ? 'swipe up' : '↑';
  const roll = touch ? 'swipe down' : '↓';
  const bridge = HANDLES.bridge.d;
  const terrace = HANDLES.terrace.d;
  let how: string;
  if (cause === 'fall') how = d > 300 && d < 360 ? `At the broken end, bounce on a mushroom and hold ${touch ? 'the swipe' : jump} to glide across.` : 'Stay on the stone: the canyon is a long way down.';
  else if (cause === 'caught') how = 'Two stumbles in a row and the Guardian has you: give the stones more room.';
  else if (obstacle === ARCH) how = `Roll under the low arch (${roll}).`;
  else if (obstacle === HURDLE) how = `Jump the fallen pillar (${jump}).`;
  else how = 'Change lanes early and go round it.';

  let where: string;
  if (d < 110) where = `The valve handle hangs in the right lane on the viaduct, at ${Math.round(bridge)} m.`;
  else if (d < bridge - 1) where = 'The valve is in the right lane just beyond it.';
  else if (d < terrace - 1) where = `The handle was back at ${Math.round(bridge)} m in the right lane; a second one waits on the terrace at ${Math.round(terrace)} m, right lane.`;
  else where = `Both handles hang in the right lane: ${Math.round(bridge)} m on the viaduct, ${Math.round(terrace)} m on the terrace.`;
  return `${how} ${where}`;
}
