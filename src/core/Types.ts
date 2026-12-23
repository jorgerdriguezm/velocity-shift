import type { InputManager } from '../input/InputManager';
import type { Expedition, Mode } from '../meta/Expedition';
import type { Trip } from '../gameplay/Chapter';
import type { Canopy } from '../meta/Canopy';
import type { Gear, WearId, Wearables } from '../meta/Wearables';
import type { SaveSystem } from '../meta/SaveSystem';
import type { Player } from '../player/Player';
import type { CameraRig } from '../render/CameraRig';
import type { Renderer } from '../render/Renderer';
import type { Course } from '../world/Course';
import type { EventBus } from './EventBus';
import type { Rng } from './MathUtil';

/** ready (home diorama) → running ⇄ paused → dead (the beat after a fall / catch) → over. */
export type RunPhase = 'ready' | 'running' | 'paused' | 'dead' | 'over';
export type DeathCause = 'crash' | 'caught' | 'fall' | 'poison';

export interface RunState {
  phase: RunPhase;
  /** Expedition (repairs, checkpoints, a destination) or the original Endless run. Set when the run is laid out. */
  mode: Mode;
  /** Track distance of the runner. A run from a checkpoint starts with this already at the checkpoint. */
  distance: number;
  /** Where this run began (0, or a checkpoint): metres before it were never run and never count. */
  startDistance: number;
  /** Forward speed right now (m/s), after stumble slow-down and dash boost. */
  speed: number;
  /** Cruise speed normalised 0 (start) → 1 (max). */
  speedNorm: number;
  simTime: number;
  /** Post-stumble multiplier recovering to 1. */
  speedMul: number;
  score: number;
  coins: number;
  relics: number;
  /** Adventure Flow multiplier: 1, 2, 4 or 8. */
  flow: number;
  chain: number;
  chainLeft: number;
  peakFlow: number;
  /** 0 = Guardian away in the canopy, 1 = hovering over the shoulder. */
  threat: number;
  /** Seconds the Guardian stays close after a stumble. */
  threatLeft: number;
  invulnUntil: number;
  /** 0 = Emerald Canopy, 1 = Forgotten Mist: blended across each zone border. */
  zoneMix: number;
  zoneIndex: number;
  /** Permanent Expedition rank multiplier (×1..×30). */
  rank: number;
  /** Home diorama blend: 1 = hero camera, 0 = chase camera. */
  menu: number;
  deathCause: DeathCause | null;
  /** Kind of the obstacle that ended the run (−1: none — a fall, the mist). */
  deathOb: number;
  deathTime: number;
  /** A repair was completed during this run. */
  repairedNow: boolean;
  /** Practice crossing: the same stretch from the same start every time, and nothing about it is kept. */
  practice: boolean;
  /** The wind route is open on this approach (Expedition, wheel running, with time to see it). */
  fork: boolean;
  /** The spillway is running on this approach (Phase 6: wheel and gate, with time to see it). */
  spill: boolean;
  /** Phase 6, the island as this run finds and changes it: the gate open, the roots released, the tree (0 dormant, 1 to open once she can see it, 2 opening, 3 open since before). */
  gate: boolean;
  roots: boolean;
  bloom: number;
  /** The Garden Relay; and which stretch is being practised. */
  relay: boolean;
  drill: 'crossing' | 'spillway' | null;
  /** What happened in the gallery. */
  trip: Trip;
  /** Which way she crossed, once that is decided. */
  crossing: 'bridge' | 'wind' | null;
  /** The brass leaf stamp was caught on this crossing. */
  stamp: boolean;
  /** Stumbles so far, coins a vine-cuff sweep brought in from out of reach, and the arches rolled under (their metres). */
  hits: number;
  swept: number;
  rolls: number[];
  /** Wearables earned on this run. */
  earned: WearId[];
  /** The pair whose trial was met on this run (glider round). */
  trial: string | null;
  nearMisses: number;
  shatters: number;
  bounces: number;
}

export interface FrameTime {
  /** Simulation delta (s): exactly one fixed step inside `fixedUpdate`, the scaled frame delta in `frameUpdate`. */
  dt: number;
  /** Unscaled wall-clock delta (s). */
  realDt: number;
  simTime: number;
  /** performance.now() of this step (input-buffer ages). */
  nowMs: number;
  /** Render interpolation factor between the last two fixed steps. */
  alpha: number;
}

export interface System {
  readonly name: string;
  /** Fixed 1/120 s simulation step. */
  fixedUpdate?(ctx: GameContext, t: FrameTime): void;
  /** Once per rendered frame. `player.x / y` and `run.distance` hold the interpolated state while it runs. */
  frameUpdate?(ctx: GameContext, t: FrameTime): void;
  reset?(ctx: GameContext): void;
}

export interface GameContext {
  rc: Renderer;
  bus: EventBus;
  input: InputManager;
  run: RunState;
  player: Player;
  course: Course;
  cam: CameraRig;
  save: SaveSystem;
  expedition: Expedition;
  wear: Wearables;
  canopy: Canopy;
  /** What this attempt is being run with: fixed when it starts. */
  gear: Gear;
  rng: Rng;
  /** Draw collision boxes (F4 / `?debug`). */
  debug: { boxes: boolean; overlay: boolean };
  /** Freeze / slow the simulation for `seconds` of real time. */
  hitstop(seconds: number, timeScale?: number): void;
}
