import type { GoalReport } from '../meta/Goals';
import type { RelayBest } from '../meta/Canopy';
import type { Mode } from '../meta/Expedition';
import type { StampNews, WearId } from '../meta/Wearables';
import type { DeathCause } from './Types';

/** Every gameplay event. Listeners are type-checked against this map. */
export interface GameEvents {
  /** RUN pressed on the home page: the launch swoop begins (control follows at `runStart`). */
  launch: void;
  /** RUN was pressed while the way ahead is still coming in: the launch is kept until it is here (`on`), or was called off. */
  hold: { on: boolean };
  home: { fromRun: boolean };
  /** The scene was re-staged somewhere else in one frame (another mode or start point): cover the pop. */
  cut: void;
  runStart: void;
  pause: { paused: boolean };

  jump: void;
  land: { impact: number; high: boolean };
  slamStart: void;
  slam: { x: number; y: number };
  roll: void;
  glide: { on: boolean };
  dash: void;
  laneChange: { dir: number };
  laneBlocked: { dir: number };

  /** Launched by a Bounce-Mushroom (`chain` = bounces in a row without touching ground). */
  bounce: { x: number; y: number; chain: number };
  /** Landed on top of a ruin block and hopped off it. */
  hop: void;
  /** Dash / slam broke a cracked barrier or a brass drone. */
  shatter: { kind: number; x: number; y: number; d: number };
  nearMiss: { dir: number };
  ring: { x: number; y: number };
  coin: { x: number; y: number; total: number };
  relic: { x: number; y: number; total: number };
  /** A valve handle was picked up (lane space). The repair it completes follows as `repair`. */
  handle: { x: number; y: number; d: number; gate: boolean };
  /** A repair was completed and written. `first` is false if it had been made before; `shards` is the one-time reward. */
  repair: { id: string; x: number; y: number; d: number; first: boolean; shards: number };
  /** Took the Wilds shortcut or the safe stone path at a fork. */
  split: { route: 'safe' | 'wilds' };

  /** Phase 5. The fork opened ahead of her on this very approach (a repair made in time). */
  forkOpen: { d: number };
  /** The water has reached the spout and the leaf is opening: the cue. */
  windOpen: void;
  /** Which way across: decided by the jump off the leaf, or by running past it. */
  route: { route: 'bridge' | 'wind' };
  takeoff: { x: number; y: number; d: number };
  touchdown: { x: number; d: number; lane: number; rough: boolean; t: number };
  /** Out from under a low arch in a clean roll. */
  rolled: { x: number; d: number; sweep: boolean };
  /** Canal boots: the kept dash fired on touchdown, `ms` after it was tapped. */
  heel: { ms: number };
  /** The brass leaf stamp was caught (not yet brought home). */
  stamp: { x: number; y: number; d: number };
  /** An eddy of the wind route passed (`hit`: threaded), `n` of three threaded so far. */
  eddy: { i: number; hit: boolean; n: number; x: number; y: number; d: number };
  /** A link of the bridge's chain: the roll under its arch, the hop over its stones. */
  link: { kind: 'arch' | 'hop' | 'drone'; n: number; x: number; d: number };
  /** Every link of a route taken: the three eddies, or the arch, the hop and not a stone touched. */
  line: { route: 'bridge' | 'wind' };
  /** A crossing is over, by either route. `links`: eddies threaded, or bridge links made; `line`: all of them. */
  crossed: { route: 'bridge' | 'wind'; clean: boolean; coins: number; swept: number; caught: boolean; stamp: StampNews | null; links: number; line: boolean };
  earned: { id: WearId };
  /** The worn pair's trial was met on this run (`first`: kept now; never in practice). */
  trial: { pair: string; first: boolean; practice: boolean };
  /** The slots changed. */
  gear: void;
  /** A practice crossing ended (`died`: by a crash). */
  practiceOver: { drill: 'crossing' | 'spillway'; lent: WearId | null; died: boolean; cause: DeathCause | null; route: 'bridge' | 'wind' | null; coins: number; swept: number; stamp: boolean; hits: number; obstacle: number; time: number };

  /** Phase 6. The water has her (under the sluice in a roll), the reed sash cut her across it, and it let her go off the spout. */
  caught: { x: number; y: number; d: number };
  cutback: { x: number; y: number; d: number; dir: number };
  spout: { x: number; y: number; d: number };
  /** Up into the canopy air: off the crest, with as much of the wall's throw as she had gathered, or off the plunge pool (`rebound`). */
  crest: { x: number; y: number; d: number; charge: number; rebound: boolean };
  /** The water gate opened (by the relic she carries, or the brass flower), and water let into the spillway on this very approach. */
  gate: { how: 'carried' | 'handle'; first: boolean; d: number };
  spillOpen: { d: number };
  /** A wake mark passed on the ride, `n` of three touched; a root valve passed; the crown of leaves passed. */
  mark: { i: number; hit: boolean; n: number; d: number };
  valve: { i: number; ok: boolean; linked: boolean; x: number; d: number };
  crown: { hit: boolean; x: number; y: number; d: number };
  /** The roots let go: from the crown, or by the valves. Then the tree opens, once she can see it. */
  roots: { way: 'high' | 'low'; first: boolean; x: number; y: number; d: number };
  bloom: { first: boolean; d: number };
  /** The relay: leaf `i` judged. `ahead`: leaves against her best run at the same place (level: `coins` against it), null without one. */
  leaf: { i: number; way: 'high' | 'low' | null; n: number; ahead: number | null; coins: number };
  /** The first time through with the tree open: the end of the chapter. */
  chapter: void;
  /** Down out of it: on the walkway, or on the paving beside it. */
  perch: { x: number; d: number; lane: number; rough: boolean; t: number };

  stumble: { kind: 'clip' | 'graze' };
  death: { cause: DeathCause };

  /** A chainable move landed (`up` = the Flow multiplier just stepped up). */
  flow: { flow: number; chain: number; up: boolean; action: string };
  flowLost: void;
  zone: { index: number; mist: boolean };
  goal: { slot: number; text: string };
  rankUp: { rank: number };
  /** Cloak / glider style changed. */
  style: void;

  gameOver: {
    distance: number;
    coins: number;
    relics: number;
    score: number;
    best: number;
    newBest: boolean;
    peakFlow: number;
    cause: DeathCause;
    goals: GoalReport[];
    rank: number;
    rankedUp: boolean;
    mode: Mode;
    /** Expedition: the waterwheel is running (now or from before), and whether this run did it. */
    repaired: boolean;
    repairedNow: boolean;
    /** Label of the checkpoint the next attempt can continue from, or null. */
    checkpoint: string | null;
    /** Kind of the obstacle that ended the run (−1: none). */
    obstacle: number;
    /** Wearables earned on this run. */
    earned: readonly WearId[];
    /** Phase 6. It ended on her feet (a relay's finish line), not in a fall. */
    home: boolean;
    /** The island as it stands, and what this run did for it; the one next thing to do; and whether all of it reached storage. */
    gate: boolean;
    roots: boolean;
    now: { gate: boolean; roots: boolean };
    restored: boolean;
    next: { id: string; text: string; why: string } | null;
    kept: boolean;
    /** A Garden Relay: this run's leaves (`judged`: which were reached), and the best before it. */
    relay: { home: boolean; mine: RelayBest; n: number; judged: number; best: boolean; branch: boolean; before: RelayBest | null } | null;
  };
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
