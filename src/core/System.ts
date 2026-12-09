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
  /** Render interpolation factor between the last two fixed steps (0..1). */
  alpha: number;
}

export interface System {
  readonly name: string;
  /** Fixed simulation step — always exactly `Tuning.sim.step` (1/120 s). */
  fixedUpdate?(ctx: GameContext, t: FrameTime): void;
  /**
   * Once per rendered frame, after the fixed steps. While it runs, `player.x / y` and
   * `run.distance` hold the interpolated render state (the game loop swaps the true state back
   * afterwards), so visuals are smooth at any display rate without each system lerping by hand.
   */
  frameUpdate?(ctx: GameContext, t: FrameTime): void;
  reset?(ctx: GameContext): void;
}
