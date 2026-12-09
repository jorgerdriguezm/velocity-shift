import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import type { InputBuffer } from '../input/InputBuffer';

/** F3 / `?debug` — frame timing, run state, controller state and live input buffer. */
export class DebugOverlay implements System {
  readonly name = 'debug';
  private readonly el: HTMLDivElement;
  private acc = 0;
  private frames = 0;
  private fps = 0;
  private worst = 0;
  private worstShown = 0;

  constructor(
    ctx: GameContext,
    private readonly buffer: InputBuffer,
    private readonly extra: () => string = () => '',
  ) {
    this.el = document.createElement('div');
    this.el.className = 'debug';
    document.getElementById('hud')!.appendChild(this.el);
    this.el.style.display = ctx.debug.overlay ? 'block' : 'none';
  }

  toggle(ctx: GameContext): void {
    ctx.debug.overlay = !ctx.debug.overlay;
    this.el.style.display = ctx.debug.overlay ? 'block' : 'none';
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    this.acc += t.realDt;
    this.frames++;
    this.worst = Math.max(this.worst, t.realDt);
    if (this.acc < 0.25) return;
    this.fps = this.frames / this.acc;
    this.worstShown = this.worst;
    this.acc = 0;
    this.frames = 0;
    this.worst = 0;
    if (!ctx.debug.overlay) return;
    const p = ctx.player;
    const info = ctx.rc.renderer.info;
    const la = p.lastAction;
    this.el.textContent =
      `fps ${this.fps.toFixed(0)}  worst ${(this.worstShown * 1000).toFixed(1)}ms  pr ${ctx.rc.currentPixelRatio.toFixed(2)}\n` +
      `draws ${ctx.rc.stats.calls} (scene ${ctx.rc.stats.sceneCalls})  tris ${(ctx.rc.stats.triangles / 1000).toFixed(1)}k  geo ${info.memory.geometries}  q${ctx.rc.quality}\n` +
      `phase ${ctx.run.phase}  d ${ctx.run.distance.toFixed(1)}m  v ${ctx.run.speed.toFixed(2)}m/s\n` +
      `lane ${p.lane}  x ${p.x.toFixed(2)}  y ${p.y.toFixed(2)}  vy ${p.vy.toFixed(2)}\n` +
      `air ${p.air}  roll ${p.rolling ? p.rollProgress.toFixed(2) : '-'}  bank ${p.bank.toFixed(2)}\n` +
      `last ${la ? `${la.action} (${la.ageMs.toFixed(0)}ms${la.buffered ? ' BUFFERED' : ''})` : '-'}\n` +
      `buffer [${this.buffer.pending.map((b) => b.action).join(', ')}]\n` +
      this.extra();
  }
}
