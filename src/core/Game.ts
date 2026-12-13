import { Color, Vector3 } from 'three';
import { Guardian } from '../actors/Guardian';
import { Tuning } from '../config/Tuning';
import { Fx } from '../fx/Fx';
import { Rules } from '../gameplay/Rules';
import type { AssetManager } from '../graphics/AssetManager';
import { InputManager } from '../input/InputManager';
import { Goals } from '../meta/Goals';
import { SaveSystem, type Settings } from '../meta/SaveSystem';
import { ExplorerRig } from '../player/ExplorerRig';
import { Player, PlayerSystem } from '../player/Player';
import { CameraRig } from '../render/CameraRig';
import { WorldUniforms } from '../render/CurvedWorld';
import { Renderer } from '../render/Renderer';
import { Course } from '../world/Course';
import { CourseView } from '../world/CourseView';
import { Generator } from '../world/Generator';
import { Frame, setFrame } from '../world/Path';
import { PLAN } from '../world/Plan';
import { Scenery } from '../world/Scenery';
import { Sky } from '../world/Sky';
import { ZoneDirector } from '../world/Zones';
import { EventBus } from './EventBus';
import { Rng } from './MathUtil';
import type { FrameTime, GameContext, RunPhase, RunState, System } from './Types';

const H = Tuning.sim.step;
/** RUN → control: the launch swoop is already under way when the runner starts moving. */
export const LAUNCH_LEAD = 0.18;
/** Length of the zero-cut camera move from the home page into the run. */
export const LAUNCH_ARC = 0.55;
const HOME_ARC = 0.8;
const DEATH_BEAT = 1.15;
/** Input is ignored this long after the results appear, so a late swipe cannot skip them. */
const OVER_GUARD_MS = 180;

const freshRun = (): RunState => ({
  phase: 'ready',
  distance: 0,
  speed: 0,
  speedNorm: 0,
  simTime: 0,
  speedMul: 1,
  score: 0,
  coins: 0,
  relics: 0,
  flow: 1,
  chain: 0,
  chainLeft: 0,
  peakFlow: 1,
  threat: 0,
  threatLeft: 0,
  invulnUntil: 0,
  zoneMix: 0,
  zoneIndex: 0,
  rank: 1,
  menu: 1,
  deathCause: null,
  deathTime: 0,
  nearMisses: 0,
  shatters: 0,
  bounces: 0,
});

/**
 * Owns the loop. Simulation advances in fixed 1/120 s steps from an accumulator (frame time clamped
 * to 50 ms, so a hitch can never tunnel the runner through a wall); the picture is drawn once per
 * display frame from state interpolated between the last two steps.
 */
export class Game {
  readonly rc: Renderer;
  readonly bus = new EventBus();
  readonly input: InputManager;
  readonly save = new SaveSystem();
  readonly course = new Course();
  readonly gen = new Generator();
  readonly player = new Player();
  readonly run: RunState = freshRun();
  readonly cam: CameraRig;
  readonly goals: Goals;
  readonly rig: ExplorerRig;
  readonly guardian: Guardian;
  readonly ctx: GameContext;
  /** Extra per-frame systems (HUD, audio) registered by the boot code. */
  readonly extras: System[] = [];
  private readonly fixed: System[];
  private readonly frame: System[];
  private readonly time: FrameTime = { dt: H, realDt: 0, simTime: 0, nowMs: 0, alpha: 0 };
  private acc = 0;
  private last = 0;
  private raf = 0;
  private stopFor = 0;
  private stopScale = 0;
  private launching = false;
  private launchT = 0;
  private homing = false;
  private deadT = 0;
  private overAt = 0;
  private prevX = 0;
  private prevY = 0;
  private prevD = 0;
  /** Smoothed frames per second (debug overlay / FPS counter). */
  fps = 60;

  /** Esc handler supplied by the UI; return true if it consumed the key. */
  onEscape: (() => boolean) | null = null;
  /** True while a panel that owns the keyboard is open. */
  uiBlocked: (() => boolean) | null = null;
  onPhaseChange: ((phase: RunPhase) => void) | null = null;
  /** Called after any setting changes (audio levels, UI refresh). */
  onSettings: (() => void) | null = null;

  /** The authored world and the endless scenery (tools reach the relic pulse through it). */
  readonly scenery: Scenery;

  /** False until every model that streams in behind the first screen has landed (or failed). Tools wait on it. */
  assetsSettled = false;

  /** F3 / F4 only exist in a `?debug` session: a normal player has no way into the debug views. */
  private readonly debugKeys: boolean;

  constructor(canvas: HTMLCanvasElement, debug: { boxes: boolean; overlay: boolean }, assets: AssetManager) {
    this.debugKeys = debug.overlay || debug.boxes;
    this.rc = new Renderer(canvas);
    this.input = new InputManager(canvas);
    this.cam = new CameraRig(this.rc);
    this.goals = new Goals(this.save, this.bus);
    this.ctx = {
      rc: this.rc,
      bus: this.bus,
      input: this.input,
      run: this.run,
      player: this.player,
      course: this.course,
      cam: this.cam,
      save: this.save,
      rng: new Rng((Date.now() ^ 0x5f3759df) >>> 0),
      debug,
      hitstop: (seconds, scale = 0) => {
        this.stopFor = Math.max(this.stopFor, seconds);
        this.stopScale = scale;
      },
    };

    const sky = new Sky(this.rc.scene);
    const lin = (hex: number): Vector3 => {
      const c = new Color(hex);
      return new Vector3(c.r, c.g, c.b);
    };
    this.rc.buildEnvironment(lin(0x3a8ed2), lin(0xc6e8e0), lin(0x6c7a48), new Vector3(1, 0.86, 0.64));
    const fx = new Fx(this.rc, this.ctx);
    this.rig = new ExplorerRig(this.rc, fx);
    if (assets.explorer) this.rig.useModel(assets.explorer);
    this.guardian = new Guardian(this.rc, fx);
    const rules = new Rules(this.gen, this.goals);
    const scenery = (this.scenery = new Scenery(this.rc, assets.kit, assets.study));
    void (assets.kit?.late ?? Promise.resolve()).then(() => {
      this.assetsSettled = true;
    });
    // The relic on the landing wakes the pipes; the one under the dome is its own reward.
    this.bus.on('relic', () => {
      if (Math.abs(this.run.distance - PLAN.relic) < 12) scenery.world.firePulse();
    });
    this.fixed = [new PlayerSystem(), rules];
    this.frame = [new ZoneDirector(sky), new CourseView(this.rc, fx), scenery, this.rig, this.guardian, fx];

    this.wireFeel();
    this.wireKeys();
    this.applySettings();
    this.resetRun();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pause();
    });
    window.addEventListener('blur', () => this.pause());
  }

  // ---------------------------------------------------------------------------------------------
  // Loop

  run_ = (now: number): void => {
    this.raf = requestAnimationFrame(this.run_);
    this.tick(now);
  };

  start(): void {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.run_);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  /** One display frame. Public so tests can step the game deterministically. */
  tick(now: number): void {
    const run = this.run;
    const p = this.player;
    const t = this.time;
    const realDt = Math.min(Tuning.sim.maxFrameDt, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (realDt > 0) this.fps += (1 / realDt - this.fps) * 0.05;

    // Home ⇄ run camera blend.
    if (this.launching) {
      this.launchT += realDt;
      run.menu = Math.max(0, 1 - this.launchT / LAUNCH_ARC);
      if (this.launchT >= LAUNCH_LEAD && run.phase === 'ready') this.beginRun();
      if (this.launchT >= LAUNCH_ARC) this.launching = false;
    } else if (this.homing) {
      run.menu = Math.min(1, run.menu + realDt / HOME_ARC);
      if (run.menu >= 1) this.homing = false;
    }

    // Hitstop scales simulation time only; the camera and UI keep real time.
    let simDt = realDt;
    if (this.stopFor > 0) {
      this.stopFor -= realDt;
      simDt *= this.stopScale;
    }
    const live = run.phase === 'running' || run.phase === 'dead';
    if (!live) simDt = run.phase === 'paused' ? 0 : simDt;

    if (live) {
      this.acc += simDt;
      const steps = Math.floor(this.acc / H + 1e-6);
      t.dt = H;
      for (let i = 0; i < steps; i++) {
        this.prevX = p.x;
        this.prevY = p.y;
        this.prevD = run.distance;
        run.simTime += H;
        t.simTime = run.simTime;
        // Spread the frame's wall-clock span across its steps so input ages stay honest.
        t.nowMs = now - (steps - 1 - i) * H * 1000;
        for (let k = 0; k < this.fixed.length; k++) this.fixed[k].fixedUpdate!(this.ctx, t);
        if (run.phase !== 'running' && run.phase !== 'dead') break;
      }
      this.acc -= steps * H;
      if (run.phase === 'dead') {
        this.deadT += realDt;
        if (this.deadT >= DEATH_BEAT) this.finishRun();
      }
    } else this.acc = 0;

    // Draw from interpolated state, then put the true state back.
    const alpha = live ? this.acc / H : 1;
    const tx = p.x;
    const ty = p.y;
    const td = run.distance;
    if (live && Math.abs(td - this.prevD) < 4) {
      p.x = this.prevX + (tx - this.prevX) * alpha;
      p.y = this.prevY + (ty - this.prevY) * alpha;
      run.distance = this.prevD + (td - this.prevD) * alpha;
    }
    t.dt = simDt;
    t.realDt = realDt;
    t.alpha = alpha;
    t.nowMs = now;
    t.simTime = run.simTime;

    // One pose for the whole picture: everything drawn this frame is placed against it.
    setFrame(run.distance);
    WorldUniforms.uFrame.value.set(Frame.cos, Frame.sin, Frame.x, Frame.z);
    this.cam.update(this.ctx, realDt);
    this.rc.updateSun(p.x, p.supportY);
    this.rc.batches.begin();
    for (let k = 0; k < this.frame.length; k++) this.frame[k].frameUpdate!(this.ctx, t);
    for (let k = 0; k < this.extras.length; k++) this.extras[k].frameUpdate!(this.ctx, t);
    this.rc.batches.end();
    this.rc.render();
    this.rc.adapt(realDt);

    p.x = tx;
    p.y = ty;
    run.distance = td;
  }

  // ---------------------------------------------------------------------------------------------
  // Run lifecycle

  private resetRun(): void {
    const run = this.run;
    Object.assign(run, RESET);
    run.rank = this.save.data.rank;
    this.gen.reset(this.course, (this.ctx.rng.next() * 0xffffffff) >>> 0);
    this.gen.fill(this.course, 0);
    this.cam.reset();
    for (const s of this.fixed) s.reset?.(this.ctx);
    for (const s of this.frame) s.reset?.(this.ctx);
    for (const s of this.extras) s.reset?.(this.ctx);
    this.acc = 0;
    this.deadT = 0;
    this.stopFor = 0;
    this.prevX = this.prevY = this.prevD = 0;
    this.rc.resetStats();
  }

  private setPhase(phase: RunPhase): void {
    if (this.run.phase === phase) return;
    this.run.phase = phase;
    this.input.enabled = phase === 'running';
    if (phase !== 'running') this.input.resetGestures();
    this.onPhaseChange?.(phase);
  }

  get phase(): RunPhase {
    return this.run.phase;
  }

  get isLaunching(): boolean {
    return this.launching;
  }

  /** RUN on the home page. */
  launch(): void {
    if (this.run.phase !== 'ready' || this.launching) return;
    this.launching = true;
    this.homing = false;
    this.launchT = 0;
    this.cam.setShowcase('none');
    this.bus.emit('launch');
  }

  private beginRun(): void {
    this.run.rank = this.save.data.rank;
    this.goals.startRun();
    this.setPhase('running');
    this.bus.emit('runStart');
  }

  /** Straight back into a fresh run from the results: synchronous, no fade, no home page. */
  restart(): void {
    if (this.run.phase !== 'over' || !this.canLeaveResults()) return;
    this.run.menu = 0;
    this.launching = this.homing = false;
    this.resetRun();
    this.setPhase('ready');
    this.beginRun();
  }

  home(): void {
    if (this.run.phase !== 'over' && this.run.phase !== 'paused') return;
    if (this.run.phase === 'over' && !this.canLeaveResults()) return;
    this.resetRun();
    this.launching = false;
    this.homing = true;
    this.setPhase('ready');
    this.bus.emit('home', { fromRun: true });
  }

  private canLeaveResults(): boolean {
    return performance.now() - this.overAt > OVER_GUARD_MS;
  }

  pause(): void {
    if (this.run.phase !== 'running') return;
    this.setPhase('paused');
    this.bus.emit('pause', { paused: true });
  }

  resume(): void {
    if (this.run.phase !== 'paused') return;
    this.last = performance.now();
    this.setPhase('running');
    this.bus.emit('pause', { paused: false });
  }

  togglePause(): void {
    if (this.run.phase === 'running') this.pause();
    else this.resume();
  }

  /** Space / Enter / tap on the big button, whatever the screen. */
  primary(): void {
    const ph = this.run.phase;
    if (ph === 'ready') this.launch();
    else if (ph === 'over') this.restart();
    else if (ph === 'paused') this.resume();
  }

  private finishRun(): void {
    const run = this.run;
    const save = this.save;
    const rankBefore = save.data.rank;
    const { goals, gained } = this.goals.finishRun(run);
    const newBest = save.recordRun(run.score, Math.floor(run.distance), run.coins, run.relics);
    this.overAt = performance.now();
    this.setPhase('over');
    if (gained > 0) this.bus.emit('rankUp', { rank: save.data.rank });
    this.bus.emit('gameOver', {
      distance: Math.floor(run.distance),
      coins: run.coins,
      relics: run.relics,
      score: run.score,
      best: save.data.best,
      newBest,
      peakFlow: run.peakFlow,
      cause: run.deathCause ?? 'crash',
      goals,
      rank: save.data.rank,
      rankedUp: save.data.rank > rankBefore,
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Settings

  applySettings(): void {
    const s = this.save.data.settings;
    this.rc.setQuality(s.quality);
    this.rc.setShadows(s.shadows);
    this.cam.shakeScale = s.shake;
    this.input.deadzonePx = 40 - s.swipe * 26;
    this.onSettings?.();
  }

  updateSettings(patch: Partial<Settings>): void {
    Object.assign(this.save.data.settings, patch);
    this.save.commit();
    this.applySettings();
  }

  toggleMute(): void {
    this.updateSettings({ muted: !this.save.data.settings.muted });
  }

  resetSave(): void {
    this.save.reset();
    this.applySettings();
    this.rig.setStyle(this.save.data.cloak, this.save.data.glider);
    this.bus.emit('style');
  }

  setStyle(cloak: string, glider: string): void {
    const d = this.save.data;
    d.cloak = cloak;
    d.glider = glider;
    this.save.commit();
    this.rig.setStyle(cloak, glider);
    this.bus.emit('style');
  }

  // ---------------------------------------------------------------------------------------------
  // Wiring

  private buzz(ms: number): void {
    if (!this.save.data.settings.haptics || !('vibrate' in navigator)) return;
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    navigator.vibrate(ms);
  }

  /** Camera and haptic punctuation for gameplay events. */
  private wireFeel(): void {
    const bus = this.bus;
    const cam = this.cam;
    bus.on('land', (e) => cam.addDip(e.impact * 0.3));
    bus.on('slam', () => {
      cam.addTrauma(0.42);
      cam.addDip(0.3);
      this.buzz(18);
    });
    bus.on('shatter', () => {
      cam.addTrauma(0.5);
      cam.kickFov(3);
      this.buzz(22);
    });
    bus.on('dash', () => cam.kickFov(5));
    bus.on('bounce', () => cam.kickFov(4));
    bus.on('ring', () => cam.kickFov(6));
    bus.on('stumble', () => {
      cam.addTrauma(0.6);
      this.ctx.hitstop(0.06, 0.15);
      this.buzz(40);
    });
    bus.on('death', () => {
      this.deadT = 0;
      cam.addTrauma(0.9);
      this.ctx.hitstop(0.09, 0.05);
      this.buzz(90);
      this.setPhase('dead');
    });
  }

  private wireKeys(): void {
    this.input.onKey = (code) => {
      if (code === 'Escape') {
        if (this.onEscape?.()) return;
        if (this.run.phase === 'running' || this.run.phase === 'paused') this.togglePause();
        return;
      }
      if (this.uiBlocked?.()) return;
      if (code === 'KeyM') return this.toggleMute();
      if (code === 'F4' || code === 'F3') {
        if (!this.debugKeys) return;
        if (code === 'F4') this.ctx.debug.boxes = !this.ctx.debug.boxes;
        else this.ctx.debug.overlay = !this.ctx.debug.overlay;
        return;
      }
      const ph = this.run.phase;
      if (ph === 'paused') return this.resume();
      if (code === 'KeyP' && ph === 'running') return this.pause();
      if (code === 'Space' || code === 'Enter' || code === 'NumpadEnter') {
        if (ph === 'ready' || ph === 'over') this.primary();
        return;
      }
      if (ph === 'over') {
        if (code === 'KeyR') this.restart();
        else if (code === 'KeyH') this.home();
      }
    };
  }
}

/** Everything a new run starts from. The phase and the camera blend belong to the screen flow, not the run. */
const RESET: Partial<RunState> = (() => {
  const r: Partial<RunState> = freshRun();
  delete r.menu;
  delete r.phase;
  return r;
})();
