import type { WearId } from './Wearables';
import { WEARABLES } from './Wearables';

/**
 * The second half of the first chapter (Phase 6): the water gate, the roots of the hanging tree, the Garden Relay's best
 * run and the two favourite outfits.
 *
 * A fourth small record beside the other three, for the reason the last two were: a missing, denied, corrupted or newer
 * record here costs these things and nothing else, and the accepted Phase 5 build, which knows nothing of it, leaves it
 * alone. The wheel stays where it always was (`Expedition`). Whether water reaches the tree is never stored: it is the
 * wheel, the gate and the roots together, asked when it is needed.
 */
const KEY = 'velocity-shift.lost-canopy.v1';
const VERSION = 1;
/** The relay's course: a record only stands against runs of the same one. Raise it when what is laid between its start and its end changes. */
export const RELAY_COURSE = 1;

export type Milestone = 'gate' | 'roots';
/** How a leaf of the relay was made. */
export type LeafWay = 'high' | 'low';
export type Leaves = [LeafWay | null, LeafWay | null, LeafWay | null];

export interface RelayBest {
  leaves: Leaves;
  coins: number;
  /** Coins in hand as each milestone was passed. */
  at: [number, number, number];
  worn: WearId[];
}

/** An outfit kept in Style: a cloak and up to two pieces. */
export interface Favourite {
  cloak: string;
  worn: [WearId | null, WearId | null];
}

export interface CanopyData {
  v: number;
  gate: boolean;
  roots: boolean;
  /** She has seen the crown open (until then the next visit opens it before her eyes). */
  bloomed: boolean;
  /** She left the spillway by either end in an Expedition: with the gate, what the reed sash asks. */
  cleared: boolean;
  /** She has run past the gate (or the roots) and left it as it was: the next start is brought back to it. */
  pastGate: boolean;
  pastRoots: boolean;
  /** She has stood at the spillway: from then on it can be practised. */
  reached: boolean;
  /** Which ways the roots have been released. */
  ways: LeafWay[];
  relay: { course: number; best: RelayBest | null; runs: number };
  /** The first three-leaf relay: the flowering branch, and whether the glider wears it. */
  branch: boolean;
  branchOn: boolean;
  favs: [Favourite | null, Favourite | null];
}

export type CanopyLoad = 'empty' | 'ok' | 'corrupt' | 'denied' | 'newer';

const IDS: readonly WearId[] = WEARABLES.map((w) => w.id);
const WAYS: readonly LeafWay[] = ['high', 'low'];

const fresh = (): CanopyData => ({
  v: VERSION,
  gate: false,
  roots: false,
  bloomed: false,
  cleared: false,
  pastGate: false,
  pastRoots: false,
  reached: false,
  ways: [],
  relay: { course: RELAY_COURSE, best: null, runs: 0 },
  branch: false,
  branchOn: true,
  favs: [null, null],
});

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1e6, Math.max(0, Math.floor(v))) : 0);
const wears = (v: unknown): WearId[] => {
  const out: WearId[] = [];
  if (Array.isArray(v)) for (const id of v) if (IDS.includes(id as WearId) && !out.includes(id as WearId) && out.length < 2) out.push(id as WearId);
  return out;
};

function bestOf(raw: unknown): RelayBest | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.leaves) || r.leaves.length !== 3 || !Array.isArray(r.at)) return null;
  const leaves = r.leaves.map((w) => (WAYS.includes(w as LeafWay) ? (w as LeafWay) : null)) as Leaves;
  return { leaves, coins: count(r.coins), at: [count(r.at[0]), count(r.at[1]), count(r.at[2])], worn: wears(r.worn) };
}

/** Rebuild a record from untrusted JSON: each field stands or falls by itself. */
function sanitise(raw: unknown): CanopyData {
  const d = fresh();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  for (const k of ['gate', 'roots', 'bloomed', 'cleared', 'pastGate', 'pastRoots', 'reached', 'branch'] as const) d[k] = r[k] === true;
  d.branchOn = r.branchOn !== false;
  if (Array.isArray(r.ways)) d.ways = WAYS.filter((w) => (r.ways as unknown[]).includes(w));
  if (r.relay && typeof r.relay === 'object') {
    const q = r.relay as Record<string, unknown>;
    d.relay.runs = count(q.runs);
    // A best from another course is not a best here.
    if (q.course === RELAY_COURSE) d.relay.best = bestOf(q.best);
  }
  // The branch is only ever given for a three-leaf best on a restored island; a record that claims it alone keeps it.
  if (Array.isArray(r.favs))
    for (let i = 0; i < 2; i++) {
      const f = r.favs[i] as Record<string, unknown> | null;
      if (!f || typeof f !== 'object' || typeof f.cloak !== 'string') continue;
      const w = wears(f.worn);
      d.favs[i] = { cloak: f.cloak.slice(0, 40), worn: [w[0] ?? null, w[1] ?? null] };
    }
  return d;
}

export const leafCount = (l: readonly (LeafWay | null)[]): number => l.reduce((n, w) => n + (w ? 1 : 0), 0);

export class Canopy {
  readonly data: CanopyData;
  readonly loaded: CanopyLoad;
  /** True while the newest change has not reached storage (denied / full): retried on the next write. */
  unsaved = false;
  private readonly locked: boolean;

  constructor() {
    let state: CanopyLoad = 'empty';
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

  has(m: Milestone): boolean {
    return this.data[m];
  }

  /** A milestone was reached: written at once; true only the first time. */
  reach(m: Milestone): boolean {
    const first = !this.data[m];
    if (first) this.data[m] = true;
    if (first || this.unsaved) this.commit();
    return first;
  }

  /** One of the small facts that only ever turn true. */
  note(k: 'bloomed' | 'cleared' | 'pastGate' | 'pastRoots' | 'reached'): void {
    if (this.data[k]) return;
    this.data[k] = true;
    this.commit();
  }

  released(way: LeafWay): void {
    if (this.data.ways.includes(way)) return;
    this.data.ways = WAYS.filter((w) => w === way || this.data.ways.includes(w));
    this.commit();
  }

  /**
   * A full relay came home. Kept if it is better than the best (more leaves, or as many and more coins); the branch is
   * given once, for the first with all three. Returns what changed.
   */
  relayDone(r: RelayBest): { best: boolean; branch: boolean; before: RelayBest | null } {
    const q = this.data.relay;
    const before = q.best;
    const n = leafCount(r.leaves);
    const m = before ? leafCount(before.leaves) : -1;
    const best = n > m || (n === m && r.coins > (before?.coins ?? -1));
    if (best) q.best = { leaves: [...r.leaves], coins: r.coins, at: [...r.at], worn: [...r.worn] };
    q.runs = Math.min(1e6, q.runs + 1);
    const branch = n === 3 && !this.data.branch;
    if (branch) this.data.branch = this.data.branchOn = true;
    this.commit();
    return { best, branch, before };
  }

  keep(slot: 0 | 1, f: Favourite | null): void {
    this.data.favs[slot] = f && { cloak: f.cloak, worn: [f.worn[0], f.worn[1]] };
    this.commit();
  }

  setBranch(on: boolean): void {
    if (!this.data.branch || this.data.branchOn === on) return;
    this.data.branchOn = on;
    this.commit();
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

// --- Where to begin ----------------------------------------------------------------------------------------------------

export type StartId = 'garden' | 'wheel' | 'gate' | 'spillway';
export interface Start {
  id: StartId;
  d: number;
  /** How the home page and the results card name it. */
  label: string;
}
/** Level metres with time to read what comes next. `gate`: past the 392 m stone, 65 m before the brass flower. `spillway`: 34 m before the sluice. */
export const STARTS: Readonly<Record<StartId, Start>> = {
  garden: { id: 'garden', d: 0, label: 'garden' },
  wheel: { id: 'wheel', d: 141, label: 'wheel' },
  gate: { id: 'gate', d: 397, label: 'water gate' },
  spillway: { id: 'spillway', d: 466, label: 'spillway' },
};

/**
 * Where an Expedition can begin, the one it continues from first. That is the last link still missing that she has already
 * run past: a missed gate brings her back to the gate and missed roots to the spillway, whatever later start is open.
 */
export function startsOf(wheel: boolean, c: CanopyData): Start[] {
  const S = STARTS;
  if (!wheel) return [S.garden];
  if (!c.gate && c.pastGate) return [S.gate, S.wheel, S.garden];
  if (c.gate && !c.roots && c.pastRoots) return [S.spillway, S.wheel, S.garden];
  return [S.wheel, S.garden];
}

/** The one thing to do next, in a line. `touch` picks the wording of the controls. */
export function nextObjective(wheel: boolean, c: CanopyData): { id: 'wheel' | 'gate' | 'roots' | 'relay'; text: string; why: string } {
  if (!wheel)
    return {
      id: 'wheel',
      text: 'Bring the handle to the waterwheel',
      why: c.gate && c.roots ? 'The gate and the roots are ready. Only the wheel is still dry.' : c.gate ? 'The gate is open, but nothing feeds it yet.' : c.roots ? 'The roots are ready. Nothing feeds them yet.' : '',
    };
  if (!c.gate) return { id: 'gate', text: 'Open the water gate', why: c.roots ? 'The roots are ready. The water stops at the gate.' : 'The water stops at the gate.' };
  if (!c.roots) return { id: 'roots', text: 'Release the hanging tree', why: 'Through the crown of leaves, or by the two root valves below.' };
  return { id: 'relay', text: 'Run the Garden Relay', why: 'Three leaves: the crossing, the gate, the crown.' };
}
