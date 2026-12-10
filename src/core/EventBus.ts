import type { GoalReport } from '../meta/Goals';
import type { DeathCause } from './Types';

/** Every gameplay event. Listeners are type-checked against this map. */
export interface GameEvents {
  /** RUN pressed on the home page: the launch swoop begins (control follows at `runStart`). */
  launch: void;
  home: { fromRun: boolean };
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
  /** Took the Wilds shortcut or the safe stone path at a fork. */
  split: { route: 'safe' | 'wilds' };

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
