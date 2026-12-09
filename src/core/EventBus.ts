import type { MissionReport } from '../meta/Missions';

export type Lane = -1 | 0 | 1;

/** Every gameplay event in the game. Add new ones here; listeners are type-checked. */
export interface GameEvents {
  /** RUN pressed on the home page: the launch transition begins (control follows `runStart`). */
  launch: void;
  /** Back on the home page (boot, or Home from the game-over card). */
  home: { fromRun: boolean };
  runStart: void;
  jump: { coyote: boolean; buffered: boolean };
  land: { impact: number };
  slamStart: void;
  slam: { impact: number };
  roll: { fromSlam: boolean };
  laneChange: { from: Lane; to: Lane; buffered: boolean };
  laneBlocked: { dir: -1 | 1 };
  ability: void;
  pause: { paused: boolean };
  /** Raw collision this step (before stumble rules). */
  hit: { kind: 'crash' | 'graze' | 'clip'; obstacle: string; overlap: number; /** Near face (track distance). */ face: number };
  mantle: void;
  wallRun: { side: number };
  wallEnd: void;
  grindStart: void;
  grindEnd: void;
  stumble: { kind: 'graze' | 'clip'; second: boolean };
  death: { cause: 'crash' | 'caught' };
  coin: { total: number; x: number; y: number; /** 1 = Flux Vault coin. */ kind: number };
  gameOver: {
    distance: number;
    coins: number;
    score: number;
    best: number;
    newBest: boolean;
    peakFlow: number;
    closeCalls: number;
    /** Missions that moved this run (Phase 5). */
    missions: MissionReport[];
    /** Banked coins after this run's coins were added. */
    bank: number;
    rank: number;
    /** Rank went up during this run. */
    rankedUp: boolean;
    /** Place in the top-5 list (−1 = not placed). */
    place: number;
  };
  /** Near-miss confirmed. `dir` = side the danger was on (−1 left / +1 right / 0 below-above). */
  closeCall: { dir: number; obstacle: string; x: number; y: number };
  /** A chainable stunt happened (feeds the flow multiplier). */
  stunt: { name: string; points: number };
  flowChange: { flow: number; chain: number };
  overdrive: { on: boolean };
  /** Barrier smashed through during Overdrive. */
  smash: { obstacle: string; x: number; y: number; d: number };
  /** A fatal hit was absorbed (Aegis / Overdrive) → clear the track ahead. */
  shockwave: { d: number; x: number; y: number; source: 'aegis' | 'overdrive' };
  rigActivate: { rig: string };
  rigReady: { rig: string };
  /** Phase Blink teleport from → to (track distance) at lateral x. */
  blink: { from: number; to: number; x: number; y: number };
  /** Entered (on) / left (off) the warp tunnel into district `district`. */
  warp: { on: boolean; district: number };
  /** A new district is under foot. */
  district: { index: number; biome: number; name: string; tagline: string };
  sentinel: { state: 'warn' | 'engage' | 'down' | 'evaded'; k: number };
  /** Telegraph started: `lanes` locked, or a low / high sweep. */
  sentinelAttack: { kind: 'lanes' | 'low' | 'high'; lanes: number[]; telegraph: number };
  sentinelStrike: { kind: 'lanes' | 'low' | 'high'; lanes: number[]; hit: boolean };
  /** Shock barrier landed on the track (x, track distance). */
  shockDrop: { x: number; d: number; y: number };
  empCell: { count: number; x: number; y: number };
  speedTier: { tier: number };
  // --- Phase 5: meta
  /** A mission slot completed (`slot` −1 = the daily challenge). */
  mission: { slot: number; text: string; daily: boolean };
  /** All three missions done → permanent score multiplier went up. */
  rankUp: { rank: number };
  // --- Post-playtest pass
  /** Passed a Split Gate: which line the runner took. */
  splitGate: { route: 'express' | 'vault'; d: number };
  /** Left a Flux Vault. `cleared` = ran its whole length. */
  vaultEnd: { cleared: boolean; shards: number; coins: number };
  shard: { total: number; x: number; y: number };
  /** Parkour chain callout: `links` distinct high-line moves in a row pushed Flow to `flow`. */
  trick: { name: string; links: number; flow: number };
  /** Cosmetic changed on the loadout screen. */
  cosmetic: void;
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<keyof GameEvents, Handler<unknown>[]>();

  on<K extends keyof GameEvents>(type: K, fn: Handler<GameEvents[K]>): () => void {
    let list = this.handlers.get(type);
    if (!list) this.handlers.set(type, (list = []));
    list.push(fn as Handler<unknown>);
    return () => {
      const l = this.handlers.get(type);
      if (!l) return;
      const i = l.indexOf(fn as Handler<unknown>);
      if (i >= 0) l.splice(i, 1);
    };
  }

  emit<K extends keyof GameEvents>(type: K, ...payload: GameEvents[K] extends void ? [] : [GameEvents[K]]): void {
    const list = this.handlers.get(type);
    if (!list) return;
    for (let i = 0; i < list.length; i++) list[i](payload[0]);
  }
}
