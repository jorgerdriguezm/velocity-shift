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

  /** Jump is being held (Canopy Glide). */
  get jumpHeld(): boolean {
    return this.enabled && (this.jumpKeys.size > 0 || this.touchHold >= 0);
  }

  constructor(private readonly target: HTMLElement) {
    window.addEventListener('keydown', this.keydown, { passive: false });
    window.addEventListener('keyup', (e) => this.jumpKeys.delete(e.code));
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
    if (a === 'jump') this.jumpKeys.add(e.code);
    if (e.repeat) return;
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
    this.pointers.set(e.pointerId, { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(), last: null, fired: false });
    this.onAnyPress?.();
  };

  private readonly pointermove = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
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

  private readonly pointerup = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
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
    if (this.touchHold === e.pointerId) this.touchHold = -1;
  };

  private releaseHolds(): void {
    this.jumpKeys.clear();
    this.touchHold = -1;
  }

  resetGestures(): void {
    this.touchHold = -1;
    this.pointers.clear();
    this.queue.length = 0;
  }
}
