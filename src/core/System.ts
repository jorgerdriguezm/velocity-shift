import type { GameContext } from './GameContext';

export interface FrameTime {
  /** Simulation delta (seconds), already multiplied by time-scale. */
  dt: number;
  /** Unscaled wall-clock delta (seconds). */
  realDt: number;
  /** Simulation clock (seconds since run start, scaled). */
  simTime: number;
  /** performance.now() at this step (ms) — used for input-buffer windows. */
  nowMs: number;
}

export interface System {
  readonly name: string;
  /** Fixed-ish simulation step (sub-stepped, ≤ 1/120 s). */
  fixedUpdate?(ctx: GameContext, t: FrameTime): void;
  /** Once per rendered frame, after all sub-steps. `alpha` unused (no interpolation needed at 120 Hz). */
  frameUpdate?(ctx: GameContext, t: FrameTime): void;
  reset?(ctx: GameContext): void;
}
