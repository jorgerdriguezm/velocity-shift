import { Tuning } from '../config/Tuning';
import type { Action, BufferedAction } from './InputBuffer';

interface PointerTrack {
  id: number;
  x0: number;
  y0: number;
  t0: number;
  /** Direction of the last swipe fired by this pointer (re-arm only on a new direction). */
  last: Action | null;
  fired: boolean;
  /** Where the pointer is now. */
  x: number;
  y: number;
  /** Until then (ms) this pointer only moves its own starting point: the rest of a drag is not a swipe. */
  rest: number;
  /** It was steering on the water when the water let go: for as long as it keeps going the same way it is still that drag (until this, ms). */
  tail: number;
  /** Its last movement, and when. */
  mx: number;
  my: number;
  mt: number;
}

const KEYMAP: Record<string, Action> = {
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowUp: 'jump',
  KeyW: 'jump',
  ArrowDown: 'down',
  KeyS: 'down',
  Space: 'ability',
  KeyE: 'ability',
  ShiftLeft: 'ability',
};

/** Held sideways keys, as a turn (Phase 5: the wind route). */
const TURN: Record<string, number> = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 };
/** After a landing a finger that is still dragging has this long (ms) to finish before its movement counts again. */
const DRAG_REST_MS = 160;
/** Off the water the same finger's drag stays a drag while it keeps going the same way: never longer than this (ms); a stop of `still` ends it. */
const DRAG_TAIL_MS = 700;
const DRAG_STILL_MS = 70;
/** On the water: a flick is this quick (ms), this much steeper than it is wide, and its way back is not another one (ms). */
const FLICK_MS = 170;
const FLICK_STEEP = 1.3;
const FLICK_BACK_MS = 320;

/**
 * Raw device input → timestamped gameplay actions.
 * Touch/mouse swipes fire the instant the pointer crosses the deadzone (no waiting for release),
 * and a continuing drag can chain a second swipe in a *different* direction (e.g. left-then-up).
 */
export class InputManager {
  private readonly queue: BufferedAction[] = [];
  private readonly pointers = new Map<number, PointerTrack>();
  private lastTapT = -1e9;
  private lastTapX = 0;
  private lastTapY = 0;
  deadzonePx: number = Tuning.input.swipeDeadzonePx;
  enabled = false;
  /** Non-gameplay key hooks (pause, debug). */
  onKey: ((code: string) => void) | null = null;
  /** Fired on any pointer press on the play field (the pause card resumes on it). */
  onAnyPress: (() => void) | null = null;
  /** Jump keys currently down, and a finger still resting after an up-swipe: both mean "hold to glide". */
  private readonly jumpKeys = new Set<string>();
  private touchHold = -1;

  /**
   * Flying (the wind route): sideways input is a held turn instead of a lane change, and swipes do not fire at all.
   * The latest key pressed wins, so a reversal needs no release. A finger steers by how far it has moved from where it
   * was, wherever on the screen that is; the reference follows it past a full turn, so turning back answers at once.
   */
  private steering = false;
  /**
   * On the water (Phase 6) she steers just the same, but there is also something to jump off and to roll under: a quick
   * flick up or down is that, from the steering finger or from another, and takes nothing away from the turn being held.
   */
  private flicks = false;
  private readonly turns: string[] = [];
  /** Keys that were down when their hold was cancelled: nothing until they are let go and pressed again. */
  private readonly spent = new Set<string>();
  private dragId = -1;
  private dragX = 0;
  private drag = 0;

  /** The turn being held: −1 left … 1 right. Always 0 on the ground. */
  get steer(): number {
    if (!this.enabled || !this.steering) return 0;
    const last = this.turns[this.turns.length - 1];
    return last ? TURN[last] : this.drag;
  }

  /**
   * Into the air (or onto the water, `flicks`), and back out of it. Leaving clears every hold and drag, so none of it can
   * reach the running controls.
   */
  steerMode(on: boolean, flicks = false): void {
    const water = this.flicks;
    this.flicks = on && flicks;
    if (on === this.steering) return;
    this.steering = on;
    this.drag = 0;
    this.dragId = -1;
    if (on) {
      // The finger that swiped up to jump is still there: it steers from where it is now.
      for (const p of this.pointers.values()) {
        this.dragId = p.id;
        this.dragX = p.x;
        p.fired = true;
        p.x0 = p.x;
        p.y0 = p.y;
        p.t0 = p.mt = performance.now();
        p.last = null;
        // (The swipe that rolled her under the sluice may still be on its way back.)
        if (flicks) p.rest = p.t0 + FLICK_BACK_MS;
      }
      this.touchHold = -1;
      return;
    }
    this.dropHolds();
    const now = performance.now();
    for (const p of this.pointers.values()) {
      p.x0 = p.x;
      p.y0 = p.y;
      p.rest = water ? 0 : now + DRAG_REST_MS;
      p.tail = water ? now + DRAG_TAIL_MS : 0;
      p.last = null;
      p.fired = true;
    }
  }

  /** Every held key is over: it has to be let go and pressed again to count. */
  private dropHolds(): void {
    for (const c of this.turns) this.spent.add(c);
    for (const c of this.jumpKeys) this.spent.add(c);
    this.turns.length = 0;
    this.jumpKeys.clear();
    this.touchHold = -1;
  }

  /** Jump is being held (Canopy Glide). */
  get jumpHeld(): boolean {
    return this.enabled && (this.jumpKeys.size > 0 || this.touchHold >= 0);
  }

  constructor(private readonly target: HTMLElement) {
    window.addEventListener('keydown', this.keydown, { passive: false });
    window.addEventListener('keyup', (e) => {
      this.jumpKeys.delete(e.code);
      this.spent.delete(e.code);
      const i = this.turns.indexOf(e.code);
      if (i >= 0) this.turns.splice(i, 1);
    });
    window.addEventListener('blur', () => this.releaseHolds());
    target.addEventListener('pointerdown', this.pointerdown, { passive: false });
    target.addEventListener('pointermove', this.pointermove, { passive: false });
    target.addEventListener('pointerup', this.pointerup, { passive: false });
    target.addEventListener('pointercancel', this.pointercancel);
    target.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Drain actions queued since the last call. */
  drain(out: (a: BufferedAction) => void): void {
    for (let i = 0; i < this.queue.length; i++) out(this.queue[i]);
    this.queue.length = 0;
  }

  /** Inject an action (tests, replays, on-screen buttons). */
  inject(action: Action, t = performance.now()): void {
    this.queue.push({ action, t });
  }

  private emit(action: Action): void {
    if (!this.enabled) return;
    this.queue.push({ action, t: performance.now() });
  }

  private readonly keydown = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Focused form controls keep their own keys: arrows move a slider, Space / Enter press a
    // button (which then arrives as a click). Esc always gets through.
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (e.code !== 'Escape') {
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (tag === 'BUTTON' && (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter')) return;
    }
    const a = KEYMAP[e.code];
    if (a || e.code === 'Space') e.preventDefault();
    if (e.repeat && this.spent.has(e.code)) return;
    // A press that is not a repeat is a new one, whatever became of the release before it.
    if (!e.repeat) this.spent.delete(e.code);
    if (a === 'jump') this.jumpKeys.add(e.code);
    if (e.repeat) return;
    if (e.code in TURN && !this.turns.includes(e.code)) this.turns.push(e.code);
    // A key that changes the screen (resumes from pause, restarts from the results) is spent on that:
    // it is not also played as the first move of the run it started.
    const live = this.enabled;
    this.onKey?.(e.code);
    if (a && live) this.emit(a);
  };

  private readonly pointerdown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    this.target.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(), last: null, fired: false, x: e.clientX, y: e.clientY, rest: 0, tail: 0, mx: 0, my: 0, mt: performance.now() });
    // One finger steers. A second one can tap without taking the turn away from it.
    if (this.steering && this.dragId < 0) {
      this.dragId = e.pointerId;
      this.dragX = e.clientX;
      this.drag = 0;
    }
    this.onAnyPress?.();
  };

  private readonly pointermove = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    const now = performance.now();
    const mx = e.clientX - p.x;
    const my = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.steering) {
      if (this.flicks) this.flick(p, now);
      if (p.id === this.dragId) this.dragTo(p);
      p.mx = mx;
      p.my = my;
      p.mt = now;
      return;
    }
    if (p.tail > 0) {
      // Off the water. Still going the way it was steering: the same drag, however long it takes to run out. Anything else
      // is a new movement, and counts from where that one ended: a slam into the plunge pool cannot wait.
      if (now < p.tail && now - p.mt < DRAG_STILL_MS && mx * p.mx + my * p.my > 0.5 * Math.hypot(mx, my) * Math.hypot(p.mx, p.my)) {
        p.mx = mx;
        p.my = my;
        p.mt = p.t0 = now;
        p.x0 = p.x;
        p.y0 = p.y;
        return;
      }
      p.tail = 0;
      p.fired = false;
      p.t0 = now;
    }
    if (p.rest > 0) {
      if (now < p.rest) {
        p.x0 = p.x;
        p.y0 = p.y;
        p.t0 = now;
        return;
      }
      p.rest = 0;
      p.fired = false;
      p.t0 = now;
    }
    const dx = e.clientX - p.x0;
    const dy = e.clientY - p.y0;
    const dz = this.deadzonePx;
    if (dx * dx + dy * dy < dz * dz) return;
    if (!p.fired && performance.now() - p.t0 > Tuning.input.swipeMaxMs) {
      // Slow drag: treat as a fresh gesture from here so it still feels responsive.
      p.x0 = e.clientX;
      p.y0 = e.clientY;
      p.t0 = performance.now();
      return;
    }
    const a: Action = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy < 0 ? 'jump' : 'down';
    // Re-arm from the current point; same-direction continuation does not repeat.
    p.x0 = e.clientX;
    p.y0 = e.clientY;
    p.t0 = performance.now();
    p.fired = true;
    if (a === p.last) return;
    p.last = a;
    // The finger that swiped up is the one that holds the glider open.
    this.touchHold = a === 'jump' ? p.id : this.touchHold === p.id ? -1 : this.touchHold;
    this.emit(a);
  };

  /** Up or down, quick and steep: a jump off the water or a roll on it. The sideways part goes on steering. */
  private flick(p: PointerTrack, now: number): void {
    const dx = p.x - p.x0;
    const dy = p.y - p.y0;
    const dz = this.deadzonePx;
    if (now - p.t0 <= FLICK_MS) {
      const wide = Math.abs(dx) >= dz;
      if (Math.abs(dy) >= dz && Math.abs(dy) > Math.abs(dx) * FLICK_STEEP) {
        p.fired = true;
        // One stroke is one flick; and the thumb on its way back afterwards is not the opposite of it.
        if (now >= p.rest) {
          p.rest = now + FLICK_BACK_MS;
          this.emit(dy < 0 ? 'jump' : 'down');
        }
      } else if (!wide) return;
      p.fired ||= wide;
    }
    p.x0 = p.x;
    p.y0 = p.y;
    p.t0 = now;
  }

  private dragTo(p: PointerTrack): void {
    const W = Tuning.wind;
    let dx = p.x - this.dragX;
    if (Math.abs(dx) > W.dragFull) {
      dx = Math.sign(dx) * W.dragFull;
      this.dragX = p.x - dx;
    }
    if (Math.abs(p.x - p.x0) > W.dragDead) p.fired = true;
    const far = Math.abs(dx) - W.dragDead;
    this.drag = far <= 0 ? 0 : (Math.sign(dx) * far) / (W.dragFull - W.dragDead);
  }

  private dropDrag(id: number): void {
    if (this.dragId !== id) return;
    this.dragId = -1;
    this.drag = 0;
    // Another finger still down takes over from where it is.
    for (const p of this.pointers.values())
      if (this.steering) {
        this.dragId = p.id;
        this.dragX = p.x;
      }
  }

  private readonly pointerup = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    this.dropDrag(e.pointerId);
    if (this.touchHold === e.pointerId) this.touchHold = -1;
    if (!p || p.fired) return;
    const now = performance.now();
    if (now - p.t0 > 250) return;
    const slop = Tuning.input.doubleTapSlopPx;
    if (now - this.lastTapT < Tuning.input.doubleTapMs && Math.hypot(e.clientX - this.lastTapX, e.clientY - this.lastTapY) < slop) {
      this.emit('ability');
      this.lastTapT = -1e9;
    } else {
      this.lastTapT = now;
      this.lastTapX = e.clientX;
      this.lastTapY = e.clientY;
    }
  };

  private readonly pointercancel = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    this.dropDrag(e.pointerId);
    if (this.touchHold === e.pointerId) this.touchHold = -1;
  };

  /** The window lost the keyboard: releases will not be seen, so nothing is held any more. */
  private releaseHolds(): void {
    this.jumpKeys.clear();
    this.turns.length = 0;
    this.spent.clear();
    this.touchHold = -1;
    this.dragId = -1;
    this.drag = 0;
  }

  /** Pause, death, results: every gesture, held turn and drag ends here. */
  resetGestures(): void {
    for (const c of this.turns) this.spent.add(c);
    this.turns.length = 0;
    this.touchHold = -1;
    this.dragId = -1;
    this.drag = 0;
    this.pointers.clear();
    this.queue.length = 0;
  }
}
