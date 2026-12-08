import { Tuning } from '../config/Tuning';

export type Action = 'left' | 'right' | 'jump' | 'down' | 'ability';

export interface BufferedAction {
  action: Action;
  /** performance.now() timestamp when the input physically happened. */
  t: number;
}

/**
 * Timestamped action queue. Every simulation step, each pending action is offered to the
 * executor; it is removed when executed or when it is older than the buffer window.
 * Actions are independent — a blocked jump never stalls a later lane change — but actions of the
 * same kind keep their order (two quick "left"s execute as two lane switches).
 */
export class InputBuffer {
  private readonly items: BufferedAction[] = [];
  private readonly windowMs = Tuning.input.bufferWindowMs;

  push(action: Action, t: number): void {
    this.items.push({ action, t });
    if (this.items.length > 8) this.items.shift();
  }

  /**
   * @param exec receives the action and its age in ms; returns true if it was performed now.
   */
  process(nowMs: number, exec: (a: Action, ageMs: number) => boolean): void {
    let blockedLane = false;
    for (let i = 0; i < this.items.length; ) {
      const it = this.items[i];
      const age = nowMs - it.t;
      if (age > this.windowMs) {
        this.items.splice(i, 1);
        continue;
      }
      const isLane = it.action === 'left' || it.action === 'right';
      // Preserve order between lane actions: if an earlier lane action is still waiting, later ones wait too.
      if (isLane && blockedLane) {
        i++;
        continue;
      }
      if (exec(it.action, age)) {
        this.items.splice(i, 1);
      } else {
        if (isLane) blockedLane = true;
        i++;
      }
    }
  }

  clear(): void {
    this.items.length = 0;
  }

  get pending(): readonly BufferedAction[] {
    return this.items;
  }
}
