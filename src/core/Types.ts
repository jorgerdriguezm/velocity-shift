import type { InputManager } from '../input/InputManager';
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
  /** Metres travelled this run. */
  distance: number;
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
  deathTime: number;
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
  rng: Rng;
  /** Draw collision boxes (F4 / `?debug`). */
  debug: { boxes: boolean; overlay: boolean };
  /** Freeze / slow the simulation for `seconds` of real time. */
  hitstop(seconds: number, timeScale?: number): void;
}
