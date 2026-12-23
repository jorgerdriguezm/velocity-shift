import { Color, Vector3 } from 'three';
import { Guardian } from '../actors/Guardian';
import { Tuning } from '../config/Tuning';
import { Fx } from '../fx/Fx';
import { CHAPTER_END, Chapter, freshTrip, tripReport } from '../gameplay/Chapter';
import { Crossing, type RunReport } from '../gameplay/Crossing';
import { Rules } from '../gameplay/Rules';
import type { AssetManager } from '../graphics/AssetManager';
import { InputManager } from '../input/InputManager';
import { Canopy, STARTS, leafCount, nextObjective, startsOf, type Favourite, type RelayBest, type Start } from '../meta/Canopy';
import { Expedition, REPAIR_WHEEL, type Mode } from '../meta/Expedition';
import { Goals } from '../meta/Goals';
import { SaveSystem, type Settings } from '../meta/SaveSystem';
import { Wearables, type WearId } from '../meta/Wearables';
import { ExplorerRig } from '../player/ExplorerRig';
import { Player, PlayerSystem } from '../player/Player';
import { CameraRig } from '../render/CameraRig';
import { WorldUniforms } from '../render/CurvedWorld';
import { Mats } from '../render/Materials';
import { Renderer } from '../render/Renderer';
import { HERO_ENV_INTENSITY, HeroLight, WorldLight } from '../render/HeroLight';
import { reviewLook } from '../config/Review';
import { WORLD_FILL } from '../world/Zones';
import { Course } from '../world/Course';
import { CourseView } from '../world/CourseView';
import { ExpeditionView } from '../world/ExpeditionView';
import { ForkView } from '../world/ForkView';
import { FORK } from '../world/Fork';
import { Generator } from '../world/Generator';
import { Frame, setFrame } from '../world/Path';
import { PLAN } from '../world/Plan';
import { openFork, openSpill } from '../world/Route';
import { Scenery } from '../world/Scenery';
import { GalleryView } from '../world/GalleryView';
import { SpillSigns } from '../world/SpillSigns';
import { SpillView } from '../world/SpillView';
import { SPILL, SpillWater } from '../world/Spillway';
import { Sky } from '../world/Sky';
import { ZoneDirector } from '../world/Zones';
import { EventBus, type GameEvents } from './EventBus';
import { Rng } from './MathUtil';
import type { FrameTime, GameContext, RunPhase, RunState, System } from './Types';

const H = Tuning.sim.step;
/** (Or a tenth of a second, in a tab that draws none.) */
const nextFrame = (): Promise<void> => new Promise((ok) => (requestAnimationFrame(() => ok()), window.setTimeout(ok, 100)));
/** RUN → control: the launch swoop is already under way when the runner starts moving. */
export const LAUNCH_LEAD = 0.18;
/** Length of the zero-cut camera move from the home page into the run. */
export const LAUNCH_ARC = 0.55;
const HOME_ARC = 0.8;
const DEATH_BEAT = 1.15;
/** Input is ignored this long after the results appear, so a late swipe cannot skip them. */
const OVER_GUARD_MS = 180;
/**
 * The practice runs: one start, one course, every time. The crossing ends on the straight after the 290 m row; the spillway
 * on the walkway, or on the stone beside it.
 */
const DRILLS = {
  crossing: { start: 141, end: 322, seed: 0x5f0c },
  spillway: { start: STARTS.spillway.d, end: 672, seed: 0x5f0c },
} as const;
export type Drill = keyof typeof DRILLS;
/** The Garden Relay always sets out from the wheel. */
const RELAY_START = 141;

/** Where a run can set out from: the furthest start (or the garden), one of the practices, or the relay. */
export type From = 'checkpoint' | 'start' | 'practice' | 'spillway' | 'relay';
interface Attempt {
  mode: Mode;
  start: number;
  drill: Drill | null;
  relay: boolean;
  /** A piece lent for this practice only: never earned, never kept, never in the slots. */
  lent: WearId | null;
}

const freshRun = (): RunState => ({
  phase: 'ready',
  mode: 'expedition',
  distance: 0,
  startDistance: 0,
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
  deathOb: -1,
  deathTime: 0,
  repairedNow: false,
  practice: false,
  drill: null,
  relay: false,
  fork: false,
  gate: false,
  spill: false,
  roots: false,
  bloom: 0,
  trip: freshTrip(),
  crossing: null,
  stamp: false,
  hits: 0,
  swept: 0,
  rolls: [],
  earned: [],
  trial: null,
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
  /** Repairs and checkpoints: its own small record beside the save. */
  readonly expedition = new Expedition();
  /** The four wearables, the two slots and the stamp: a third record, for the same reason. */
  readonly wear = new Wearables();
  /** The water gate, the roots, the relay's best and the two favourites (Phase 6): a fourth, for the same reason. */
  readonly canopy = new Canopy();
  private readonly crossing: Crossing;
  private readonly chapter: Chapter;
  lent: WearId | null = null;
  /** The card at the end of the chapter is up (the run is only paused under it). */
  chapterOpen = false;
  /**
   * The last finished run or practice crossing, as the results card tells it (refinement pass): the pieces it was run
   * with and its pair's trial, condition by condition. Fixed when the run ends, so changing what she wears on the card
   * or in Style never rewrites it. Session only.
   */
  lastReport: RunReport | null = null;
  /** What RUN / Space starts from the home page. Tools pin it to 'endless' with `?mode=endless`. */
  readonly defaultMode: Mode;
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
  /** Views that build part of themselves when a pack lands. */
  private readonly raise: (() => void | Iterator<void>)[] = [];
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
  /** The results card's main button (Equip & retry puts pieces on first); without one, a plain restart. */
  onRetry: (() => void) | null = null;

  /** The authored world and the endless scenery (tools reach the relic pulse through it). */
  readonly scenery: Scenery;

  /** False until every model that streams in behind the first screen has landed (or failed). Tools wait on it. */
  assetsSettled = false;

  /** F3 / F4 only exist in a `?debug` session: a normal player has no way into the debug views. */
  private readonly debugKeys: boolean;

  constructor(canvas: HTMLCanvasElement, debug: { boxes: boolean; overlay: boolean }, private readonly assets: AssetManager, mode: Mode = 'expedition') {
    this.defaultMode = mode;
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
      expedition: this.expedition,
      wear: this.wear,
      canopy: this.canopy,
      gear: { brooch: false, clasp: false, boots: false, cuffs: false, sash: false, pin: false },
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
    // The explorer keeps the sky fill she was approved under; the world's is warmer from Phase 4 on (`HeroLight`).
    const SUN_TINT = new Vector3(1, 0.86, 0.64);
    HeroLight.env = this.rc.envFrom(lin(0x3a8ed2), lin(0xc6e8e0), lin(0x6c7a48), SUN_TINT);
    const L = reviewLook();
    for (const m of [Mats.cloth, Mats.clothDouble]) {
      m.envMap = HeroLight.env;
      m.envMapRotation = HeroLight.rotation;
      m.envMapIntensity = HERO_ENV_INTENSITY;
    }
    if (L.envK !== undefined) WorldLight.k = L.envK;
    this.rc.buildEnvironment(lin(L.envTop ?? WORLD_FILL.top), lin(L.envHor ?? WORLD_FILL.horizon), lin(L.envGnd ?? WORLD_FILL.ground), SUN_TINT);
    const fx = new Fx(this.rc, this.ctx);
    this.rig = new ExplorerRig(this.rc, fx);
    if (assets.explorer) this.rig.useModel(assets.explorer);
    if (assets.glider) this.rig.useGlider(assets.glider);
    this.rig.wearGear(assets.kit);
    this.guardian = new Guardian(this.rc, fx);
    const rules = new Rules(this.gen, this.goals);
    this.crossing = new Crossing(this.bus, rules);
    this.chapter = new Chapter(this.bus, rules, this.crossing);
    const scenery = (this.scenery = new Scenery(this.rc, assets.kit, assets.study));
    void assets.ready.then(() => {
      this.wayIn = true;
    });
    void assets.settled.then(() => {
      this.assetsSettled = true;
    });
    // The relic on the landing wakes the pipes; the one under the dome is its own reward.
    this.bus.on('relic', () => {
      if (Math.abs(this.run.distance - PLAN.relic) < 12) scenery.world.firePulse();
    });
    // A valve handle was taken: the repair is recorded and written on this very step, before anything
    // else can happen to the run, and the world answers.
    this.bus.on('handle', (e) => {
      if (e.gate) this.chapter.openGate(this.ctx, 'handle');
      else this.completeRepair(REPAIR_WHEEL, e.x, e.y, e.d);
    });
    this.fixed = [new PlayerSystem(), rules, this.crossing, this.chapter];
    const fork = new ForkView(this.rc, fx, this.bus, assets.kit, scenery.world.root);
    let course: CourseView;
    let gallery: GalleryView;
    this.frame = [new ZoneDirector(sky), (course = new CourseView(this.rc, fx, assets.kit)), new ExpeditionView(this.rc, fx, this.bus), scenery, fork, new SpillSigns(fork.stream, fork.marks), new SpillView(this.rc, fx, this.bus, assets.kit, scenery.world.root), (gallery = new GalleryView(fx, this.bus, assets.kit, scenery.world)), this.rig, this.guardian, fx];
    this.raise.push(() => scenery.arrive(), () => gallery.raise(), () => course.raise(), () => fork.raise());
    // An Expedition that goes on at the door of the glasshouse has it from the first picture on.
    if (assets.kit?.complete)
      for (const f of this.raise) {
        const job = f();
        while (job && !job.next().done);
      }

    this.healWear();
    this.wireFeel();
    this.wireKeys();
    this.applySettings();
    this.stageHome();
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

    if (this.pending && this.canSetOut(this.attempt(...this.pending).start ?? 0)) {
      const p = this.pending;
      this.stay();
      this.launch(...p);
    }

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
        if (run.phase === 'running') {
          if (run.drill && run.distance >= DRILLS[run.drill].end) this.finishPractice(false);
          else if (run.relay && run.distance >= CHAPTER_END) this.finishRun(true);
          else if (run.mode === 'expedition' && run.distance >= CHAPTER_END && this.prevD < CHAPTER_END) this.endChapter();
        }
        if (run.phase !== 'running' && run.phase !== 'dead') break;
      }
      this.acc -= steps * H;
      if (run.phase === 'dead') {
        this.deadT += realDt;
        if (this.deadT >= DEATH_BEAT) {
          if (run.practice) this.finishPractice(true);
          else this.finishRun();
        }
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
    this.cam.wing = this.rig.winged;
    this.cam.update(this.ctx, realDt);
    this.rc.updateSun(p.x, p.supportY);
    this.rc.batches.begin();
    for (let k = 0; k < this.frame.length; k++) this.frame[k].frameUpdate!(this.ctx, t);
    for (let k = 0; k < this.extras.length; k++) this.extras[k].frameUpdate!(this.ctx, t);
    this.rc.batches.end();
    this.rc.calm = run.phase !== 'ready' || this.launching;
    this.rc.render();
    this.rc.adapt(realDt);

    p.x = tx;
    p.y = ty;
    run.distance = td;
  }

  // ---------------------------------------------------------------------------------------------
  // Run lifecycle

  /**
   * Lay out a new attempt: which mode, and where it begins (0, or a checkpoint's distance).
   *
   * A start part-way along is a start, not a fast-forward: the route is laid as for any run, what lies
   * behind the start is dropped unplayed, and the runner, the course, the camera, the interpolation
   * history and every system begin from that one distance in the same call. Nothing before it is
   * simulated, collected or counted. A start with no floor under it falls back to the garden.
   */
  private resetRun(a: Partial<Attempt> = {}): void {
    const run = this.run;
    const mode = a.mode ?? 'expedition';
    const drill = a.drill ?? null;
    let start = a.start ?? 0;
    Object.assign(run, RESET);
    run.rolls = [];
    run.earned = [];
    run.trip = freshTrip();
    run.mode = mode;
    run.drill = drill;
    run.practice = drill !== null;
    run.relay = a.relay === true;
    this.lent = a.lent ?? null;
    this.chapterOpen = false;
    run.rank = this.save.data.rank;
    const repaired = this.expedition.has(REPAIR_WHEEL);
    // The handles only hang where there is still something to mend. Endless is the original route.
    const xp = mode === 'expedition';
    const isle = this.canopy.data;
    // Phase 6. The gate and the roots as this attempt finds them; Endless is the original route and knows neither.
    run.gate = xp && isle.gate;
    run.roots = xp && isle.roots;
    this.gen.reset(this.course, drill ? DRILLS[drill].seed : (this.ctx.rng.next() * 0xffffffff) >>> 0, xp && !repaired, xp, xp && !run.gate);
    // With the wheel already running the wind route is simply there.
    run.fork = xp && repaired;
    if (run.fork) openFork(this.course);
    // And the spillway: water stands behind the gate as soon as the wheel turns, and runs once both are done.
    run.spill = run.fork && run.gate;
    if (run.spill) openSpill(this.course);
    SpillWater.front = !run.spill ? -1e9 : run.roots ? 1e9 : SPILL.pool1;
    // Everything mended: the tree stands open, or opens this time if she has not seen it do so.
    run.bloom = !(run.spill && run.roots) ? 0 : isle.bloomed ? 3 : 1;
    this.refreshGear();
    // A start is a distance on the authored route; anything else (not a number, beyond its end) is the garden.
    if (typeof start !== 'number' || !(start > 0) || !(start < PLAN.end)) start = 0;
    if (start > 0) {
      this.gen.fill(this.course, start);
      if (this.course.floorAt(0, start, 0.5) !== 0) start = 0;
    }
    run.distance = run.startDistance = start;
    this.gen.fill(this.course, start);
    if (start > 0) this.course.startAt(start);
    this.cam.reset();
    for (const s of this.fixed) s.reset?.(this.ctx);
    for (const s of this.frame) s.reset?.(this.ctx);
    for (const s of this.extras) s.reset?.(this.ctx);
    // The machine as this attempt finds it: Endless always had its water; an Expedition has what was mended.
    this.scenery.world.setWater(mode === 'endless' || repaired);
    this.acc = 0;
    this.deadT = 0;
    this.stopFor = 0;
    this.prevX = this.prevY = 0;
    this.prevD = start;
    this.rc.resetStats();
  }

  /** The starts open to an Expedition, the one it continues from first: past what is mended, never past what was missed. */
  starts(): Start[] {
    return startsOf(this.expedition.has(REPAIR_WHEEL), this.canopy.data);
  }

  /** The one next thing to do on the island. */
  next(): ReturnType<typeof nextObjective> {
    return nextObjective(this.expedition.has(REPAIR_WHEEL), this.canopy.data);
  }

  private resumeDistance(): number {
    return this.starts()[0].d;
  }

  /** What `from` means here and now; anything not open yet falls back to the way on. */
  private attempt(mode: Mode, from: From, lent: WearId | null = null): Partial<Attempt> {
    if (from === 'practice' && this.canPractice) return { drill: 'crossing', start: DRILLS.crossing.start };
    if (from === 'spillway' && this.canRide) return { drill: 'spillway', start: DRILLS.spillway.start, lent };
    if (from === 'relay' && this.canRelay) return { relay: true, start: RELAY_START };
    return { mode, start: mode === 'expedition' && from !== 'start' ? this.resumeDistance() : 0 };
  }

  /**
   * The repair itself. Written at once (a death on the next step cannot lose it), idempotent, and the
   * one-time reward is guarded in the main save beside the shards it grants, so no sequence of
   * restarts, reloads or a lost Expedition record can pay it twice.
   */
  private completeRepair(id: string, x: number, y: number, d: number): void {
    const run = this.run;
    if (run.mode !== 'expedition') return;
    const { first, reward } = this.expedition.completeRepair(id);
    let shards = 0;
    const seen = this.save.data.seen;
    if (reward && !seen[`xr.${reward.id}`]) {
      seen[`xr.${reward.id}`] = true;
      this.save.data.shards += shards = reward.shards;
      this.save.commit();
    }
    run.repairedNow = true;
    this.crossing.earn('brooch');
    // Mended with the fork still ahead: it opens on this approach. From the terrace it waits for the next one.
    if (!run.fork && d < FORK.gate) {
      run.fork = true;
      openFork(this.course);
      this.bus.emit('forkOpen', { d });
    }
    this.scenery.world.startWater(d);
    // The gate may have been waiting for it.
    this.chapter.link(this.ctx);
    this.cam.kickFov(3);
    this.buzz(30);
    this.bus.emit('repair', { id, x, y, d, first, shards });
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

  /**
   * RUN on the home page. An Expedition continues from its checkpoint unless `from` is 'start'. The
   * home page is already staged where the default run begins; any other choice re-stages it first.
   */
  launch(mode: Mode = this.defaultMode, from: From = 'checkpoint', lent: WearId | null = null): void {
    const run = this.run;
    if (run.phase !== 'ready' || this.launching) return;
    const a = this.attempt(mode, from, lent);
    // No run begins before the way as far as the terrace is here, and the glasshouse will be by the time she gets to it;
    // pressed sooner, it begins the moment that is so (see `tick`).
    if (!this.canSetOut(a.start ?? 0)) {
      this.pending = [mode, from, lent];
      this.bus.emit('hold', { on: true });
      return;
    }
    if ((a.mode ?? 'expedition') !== run.mode || a.start !== run.startDistance || (a.drill ?? null) !== run.drill || (a.relay ?? false) !== run.relay || (a.lent ?? null) !== this.lent) {
      this.resetRun(a);
      this.bus.emit('cut');
    }
    this.launching = true;
    this.homing = false;
    this.launchT = 0;
    this.cam.setShowcase('none');
    this.bus.emit('launch');
  }

  private wayIn = false;

  private canSetOut(start: number): boolean {
    return this.wayIn && this.assets.inTime(start);
  }

  /** How much of what the waiting launch waits for is here (0…1). */
  get toGo(): number {
    return this.pending ? this.assets.toGo(this.attempt(...this.pending).start ?? 0) : 1;
  }

  private pending: [Mode, From, WearId | null] | null = null;

  /** Call off a launch that is still waiting for the way ahead (the player went to look at something else). */
  stay(): void {
    if (!this.pending) return;
    this.pending = null;
    this.bus.emit('hold', { on: false });
  }

  /** A pack of models has landed (see `AssetManager.follow`): stand its pieces up, and get their shaders and buffers ready unseen. */
  async arrived(): Promise<void> {
    this.rc.gather(false);
    for (const f of this.raise) {
      const job = f();
      // A few milliseconds between frames; what is built stays out of the picture until it is ready to be drawn.
      for (let going = true; going; ) {
        const until = performance.now() + (this.rc.calm ? 3 : 9);
        do going = !!job && !job.next().done;
        while (going && performance.now() < until);
        this.rc.gather(true);
        if (going) await nextFrame();
      }
    }
    await this.rc.warm();
  }

  /** The wheel has to be running: until then there is only one way across to practise. */
  get canPractice(): boolean {
    return this.expedition.has(REPAIR_WHEEL);
  }

  /** The spillway can be practised once she has stood at it with its water running. */
  get canRide(): boolean {
    return this.canPractice && this.canopy.data.gate && this.canopy.data.reached;
  }

  /** The relay is what comes after: it wants the whole island mended. */
  get canRelay(): boolean {
    return Chapter.restored(this.ctx);
  }

  private beginRun(): void {
    this.run.rank = this.save.data.rank;
    this.refreshGear();
    this.goals.startRun();
    this.setPhase('running');
    this.bus.emit('runStart');
  }

  /**
   * Straight back into a new attempt from the results: synchronous, no fade, no home page. An
   * Expedition continues from its checkpoint (the default) or starts over from the garden; a repair
   * already made is never asked for again either way.
   */
  restart(from: 'checkpoint' | 'start' = 'checkpoint', practice = this.run.practice): void {
    const run = this.run;
    // Again is again: the same practice with the same lent piece, or the same relay from its own start.
    const same: From = practice && run.drill ? (run.drill === 'crossing' ? 'practice' : 'spillway') : run.relay && from === 'checkpoint' ? 'relay' : from;
    this.go(run.mode, same, this.lent);
  }

  /** From the results straight into a practice run, or the relay. `lent`: a piece to try there without owning it yet. */
  practise(drill: Drill = 'crossing', lent: WearId | null = null): void {
    const from: From = drill === 'crossing' ? 'practice' : 'spillway';
    if (this.run.phase === 'ready') return this.launch('expedition', from, lent);
    if (drill === 'crossing' ? this.canPractice : this.canRide) this.go('expedition', from, lent);
  }

  relay(): void {
    if (this.run.phase === 'ready') return this.launch('expedition', 'relay');
    if (this.canRelay) this.go('expedition', 'relay');
  }

  /** A way on that is not the run in hand: out of the results, or out of the chapter's card. */
  go(mode: Mode, from: From, lent: WearId | null = null): void {
    if (this.run.phase !== 'over' || !this.canLeaveResults()) return;
    const a = this.attempt(mode, from, lent);
    if (!this.canSetOut(a.start ?? 0)) {
      // (Only on a very slow line: the home page is where a start waits, and says so.)
      this.home();
      return this.launch(mode, from, lent);
    }
    this.run.menu = 0;
    this.launching = this.homing = false;
    this.resetRun(a);
    this.setPhase('ready');
    this.beginRun();
  }

  /**
   * The end of the first chapter, the first time she runs out of the court with the tree open. The run is held, not ended:
   * she can run on from where she stands. Choosing something else ends it first, exactly as its results would have.
   */
  private endChapter(): void {
    const run = this.run;
    if (run.bloom !== 2 || run.practice || run.relay || this.save.data.seen['chapter.1']) return;
    this.save.data.seen['chapter.1'] = true;
    this.save.commit();
    this.chapterOpen = true;
    this.overAt = performance.now();
    this.setPhase('paused');
    this.bus.emit('chapter');
  }

  leaveChapter(to: 'on' | 'rebound' | 'relay'): void {
    // (The card can come up under a finger that is still steering.)
    if (!this.chapterOpen || !this.canLeaveResults()) return;
    this.chapterOpen = false;
    if (to === 'on') return this.resume();
    this.finishRun(true, true);
    this.overAt = -1e9;
    if (to === 'relay') this.relay();
    else this.practise('spillway', 'pin');
  }

  /** A practice crossing is over. Nothing about it reaches a save, a goal, a record or a mission: only this report. */
  private finishPractice(died: boolean): void {
    const run = this.run;
    this.lastReport = this.report();
    this.overAt = performance.now();
    this.setPhase('over');
    this.bus.emit('practiceOver', { drill: run.drill ?? 'crossing', lent: this.lent, died, cause: run.deathCause, route: run.crossing, coins: run.coins, swept: run.swept, stamp: run.stamp, hits: run.hits, obstacle: run.deathOb, time: run.simTime });
  }

  /** Stage the home page: the island as the default run will find it, standing where that run begins. */
  private stageHome(): void {
    this.resetRun(this.attempt(this.defaultMode, 'checkpoint'));
  }

  home(): void {
    if (this.run.phase !== 'over' && this.run.phase !== 'paused') return;
    if ((this.run.phase === 'over' || this.chapterOpen) && !this.canLeaveResults()) return;
    if (this.chapterOpen) this.finishRun(true, true);
    this.stageHome();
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
    else if (this.chapterOpen) this.leaveChapter('on');
    else this.resume();
  }

  /** Space / Enter / tap on the big button, whatever the screen. */
  primary(): void {
    const ph = this.run.phase;
    if (ph === 'ready') this.launch();
    else if (ph === 'over') (this.onRetry ?? (() => this.restart()))();
    else if (ph === 'paused') this.chapterOpen ? this.leaveChapter('on') : this.resume();
  }

  /** What the run was, for the cards: the crossing's report, and the gallery's. */
  private report(): RunReport {
    const r = this.crossing.report(this.ctx);
    r.trip = this.run.mode === 'expedition' ? tripReport(this.ctx, this.rc.isTouch) : null;
    r.lent = this.lent;
    return r;
  }

  /**
   * A relay that came home from its own start, in one piece, on the ordinary game, stands as a record. One that ended on
   * the way is shown for what it was, and kept nowhere.
   */
  private finishRelay(home: boolean): GameEvents['gameOver']['relay'] {
    const run = this.run;
    if (!run.relay) return null;
    const t = run.trip;
    const mine: RelayBest = { leaves: [...t.leaves], coins: run.coins, at: [...t.at], worn: this.crossing.worn(this.ctx) };
    const counts = home && run.startDistance === RELAY_START && !this.ctx.debug.boxes;
    const before = this.canopy.data.relay.best;
    const r = counts ? this.canopy.relayDone(mine) : { best: false, branch: false, before };
    if (r.branch) this.rig.gear.setBranch(this.canopy.data.branch && this.canopy.data.branchOn);
    return { home, mine, n: leafCount(mine.leaves), judged: t.judged, best: r.best, branch: r.branch, before: r.before };
  }

  /** `home`: it was not a death that ended it (a relay's finish, or leaving from the chapter's card). `silent`: no results card. */
  private finishRun(home = false, silent = false): void {
    const run = this.run;
    this.lastReport = this.report();
    const relay = this.finishRelay(home);
    const save = this.save;
    const rankBefore = save.data.rank;
    const { goals, gained } = this.goals.finishRun(run);
    // Only the original run, from the garden, is ranked: an Expedition never writes the Endless record.
    const ranked = run.mode === 'endless' && run.startDistance === 0;
    const newBest = save.recordRun(run.score, Math.floor(run.distance), run.coins, run.relics, ranked);
    // A repair that could not be written when it was made gets another chance here.
    if (this.expedition.unsaved) this.expedition.commit();
    if (this.wear.unsaved) this.wear.commit();
    if (this.canopy.unsaved) this.canopy.commit();
    this.overAt = performance.now();
    this.setPhase('over');
    if (gained > 0) this.bus.emit('rankUp', { rank: save.data.rank });
    if (silent) return;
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
      mode: run.mode,
      repaired: this.expedition.has(REPAIR_WHEEL),
      repairedNow: run.repairedNow,
      checkpoint: run.mode === 'expedition' && this.starts()[0].d > 0 ? this.starts()[0].label : null,
      obstacle: run.deathOb,
      earned: run.earned,
      home,
      gate: this.canopy.data.gate,
      roots: this.canopy.data.roots,
      now: { gate: run.trip.gateNow !== null, roots: run.trip.rootsNow },
      restored: Chapter.restored(this.ctx),
      next: run.mode === 'expedition' ? this.next() : null,
      relay,
      kept: !(this.save.unsaved || this.expedition.unsaved || this.wear.unsaved || this.canopy.unsaved),
    });
  }

  /** Phase 6. The two outfits kept in Style. They only ever change what she wears between runs, at a press. */
  private get dressing(): boolean {
    const ph = this.run.phase;
    return (ph === 'ready' || ph === 'over') && !this.launching;
  }

  outfit(): Favourite {
    const w = this.wear.worn;
    return { cloak: this.save.data.cloak, worn: [w[0], w[1]] };
  }

  keepFavourite(slot: 0 | 1, on: boolean): boolean {
    if (!this.dressing) return false;
    this.canopy.keep(slot, on ? this.outfit() : null);
    return true;
  }

  /** `owned`: she may wear this cloak (rank or shards, as Style has it); otherwise the one she has on stays. */
  wearFavourite(slot: 0 | 1, owned: (cloak: string) => boolean): boolean {
    const f = this.canopy.data.favs[slot];
    if (!f || !this.dressing) return false;
    this.wear.dress(f.worn);
    this.refreshGear();
    if (owned(f.cloak)) this.setStyle(f.cloak, this.save.data.glider);
    this.bus.emit('gear');
    return true;
  }

  wearBranch(on: boolean): boolean {
    if (!this.canopy.data.branch || !this.dressing) return false;
    this.canopy.setBranch(on);
    this.refreshGear();
    if (on && this.run.phase === 'ready') this.rig.showWing();
    return true;
  }

  // ---------------------------------------------------------------------------------------------
  // Wearables

  /** What the next attempt is run with. Expedition only: Endless keeps its rules, whatever is in the slots. */
  private refreshGear(): void {
    this.wear.gear(this.ctx.gear, this.run.mode === 'expedition', this.lent);
    this.rig.gear.setBranch(this.canopy.data.branch && this.canopy.data.branchOn);
  }

  /** A wheel mended before there were wearables has earned its brooch all the same. */
  private healWear(): void {
    const wheel = this.expedition.has(REPAIR_WHEEL);
    const isle = this.canopy.data;
    if (wheel) this.wear.earn('brooch');
    if (isle.gate && isle.cleared) this.wear.earn('sash');
    if (wheel && isle.gate && isle.roots) this.wear.earn('pin');
  }

  /** Put a piece on or take it off, between attempts. */
  toggleWear(id: WearId): boolean {
    if (this.run.phase === 'running' || this.run.phase === 'dead' || this.run.phase === 'paused' || this.launching) return false;
    if (!this.wear.toggle(id)) return false;
    this.refreshGear();
    // On the home page she shows what the piece does as she puts it on.
    if (this.run.phase === 'ready' && this.wear.worn.includes(id)) this.rig.gear.show(id);
    this.bus.emit('gear');
    return true;
  }

  // ---------------------------------------------------------------------------------------------
  // Settings

  applySettings(): void {
    const s = this.save.data.settings;
    this.rc.setQuality(s.quality);
    this.rc.setShadows(s.shadows);
    this.cam.shakeScale = s.shake;
    // (Whoever asked for less motion, here or on the device, keeps a level view while the tree opens.)
    this.cam.gazeScale = s.shake === 0 || matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1;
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

  /** The explicit "erase progress": the save, and the island's repairs with it. Settings are kept. */
  resetSave(): void {
    this.save.reset();
    this.expedition.reset();
    this.wear.reset();
    this.canopy.reset();
    // The home page behind the panel goes back to the garden and the stalled wheel; a paused run ends.
    if (this.run.phase === 'ready' && !this.launching) {
      this.stageHome();
      this.bus.emit('cut');
    } else if (this.run.phase === 'paused') this.home();
    this.applySettings();
    this.rig.setStyle(this.save.data.cloak, this.save.data.glider);
    this.bus.emit('style');
    this.refreshGear();
    this.bus.emit('gear');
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
    bus.on('takeoff', () => {
      cam.kickFov(4);
      this.buzz(14);
      this.rig.puff(0.7);
    });
    bus.on('stamp', () => {
      cam.kickFov(3);
      this.buzz(20);
      this.rig.puff(1);
    });
    // Through an eddy: the air takes the wing (it fills and flutters), the view opens a little.
    bus.on('eddy', (e) => {
      if (!e.hit) return;
      cam.kickFov(2.5 + e.n);
      this.rig.puff(0.8 + 0.2 * e.n);
      this.buzz(10 + 4 * e.n);
    });
    bus.on('line', () => {
      cam.kickFov(5);
      this.buzz(24);
    });
    bus.on('link', () => {
      cam.kickFov(2.5);
      this.buzz(12);
    });
    // Phase 6: the wave takes her, the sash snaps, the wall throws her, the pool throws her back, the tree opens.
    bus.on('caught', () => {
      cam.kickFov(3.5);
      cam.addDip(0.12);
      this.buzz(16);
    });
    bus.on('cutback', () => {
      cam.kickFov(3);
      this.buzz(20);
    });
    bus.on('crest', (e) => {
      cam.kickFov(4 + 3 * e.charge);
      this.rig.puff(0.8 + 0.4 * e.charge);
      this.buzz(18);
    });
    bus.on('gate', () => this.buzz(20));
    bus.on('mark', (e) => {
      if (e.hit) cam.kickFov(1.5 + 0.7 * e.n);
    });
    bus.on('roots', () => {
      cam.kickFov(4);
      this.buzz(26);
    });
    bus.on('bloom', () => {
      cam.lookUp();
      this.buzz(40);
    });
    bus.on('heel', () => this.buzz(12));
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
      if (ph === 'paused') return this.chapterOpen ? this.leaveChapter('on') : this.resume();
      if (code === 'KeyP' && ph === 'running') return this.pause();
      if (code === 'Space' || code === 'Enter' || code === 'NumpadEnter') {
        if (ph === 'ready' || ph === 'over') this.primary();
        return;
      }
      if (ph === 'over') {
        // From a practice card R goes out for real; from a real one it starts over from the garden.
        if (code === 'KeyR') this.go(this.run.mode, this.run.practice || this.run.relay ? 'checkpoint' : 'start');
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
  delete r.mode;
  return r;
})();
