import { MetroYardDusk } from '../config/Palettes';
import { Tuning, setBiomeShift } from '../config/Tuning';
import { Chaser } from '../actors/Chaser';
import { CollisionDebug } from '../debug/CollisionDebug';
import { DebugOverlay } from '../debug/DebugOverlay';
import { CoinSystem } from '../gameplay/CoinSystem';
import { FluxSystem } from '../gameplay/FluxSystem';
import { NearMiss } from '../gameplay/NearMiss';
import { RigSystem } from '../gameplay/RigSystem';
import { Sparks } from '../graphics/Sparks';
import { SplitGates } from '../gameplay/SplitGates';
import { ObstacleSystem } from '../gameplay/ObstacleSystem';
import { RunRules } from '../gameplay/RunRules';
import { Hud } from '../ui/Hud';
import { SaveSystem, earnedStage, type Settings } from '../meta/SaveSystem';
import { baseGear } from '../meta/Gear';
import { MissionSystem } from '../meta/Missions';
import { AudioEngine } from '../audio/Synth';
import { LAUNCH_LEAD, MusicEngine } from '../audio/MusicEngine';
import { Sfx } from '../audio/Sfx';
import { Effects } from '../fx/Effects';
import { FloatingText } from '../fx/FloatingText';
import type { LoadedAssets } from '../graphics/AssetManager';
import { buildTextureLibrary } from '../graphics/ProceduralTextures';
import { SpeedParticles } from '../graphics/SpeedParticles';
import { TrainFactory } from '../graphics/TrainFactory';
import { BatchRegistry } from '../render/InstanceBatch';
import { createWorldMaterials } from '../render/Materials';
import { WorldAtlas } from '../render/WorldAtlas';
import { InputManager } from '../input/InputManager';
import { PlayerController } from '../player/PlayerController';
import { PlayerSystem } from '../player/PlayerSystem';
import { RigShowcase } from '../player/RigShowcase';
import { RunnerAnimator } from '../player/RunnerAnimator';
import { CameraRig } from '../render/CameraRig';
import { MenuCameraRig } from '../render/MenuCameraRig';
import { RenderContext } from '../render/RenderContext';
import { DebugPlatforms } from '../world/DebugPlatforms';
import { SurfaceQuery } from '../world/SurfaceQuery';
import { TrackSystem } from '../world/TrackSystem';
import { Atmosphere } from '../world/Atmosphere';
import { BiomeDirector } from '../world/BiomeDirector';
import { SentinelDrone } from '../encounters/SentinelDrone';
import { Group, Mesh, type Material, type Object3D } from 'three';
import { EventBus } from './EventBus';
import type { DebugFlags, GameContext, RigId, RunState } from './GameContext';
import { Rng } from './MathUtil';
import type { FrameTime, System } from './System';

/**
 * Owns the frame loop and the ordered system list.
 *
 * Frame: clamp real dt (≤ 0.05 s) → apply time-scale (hitstop) → feed an accumulator that runs
 * `fixedUpdate` in exact 1/120 s steps → interpolate the runner / world scroll between the last two
 * steps by the accumulator remainder → `frameUpdate` (visuals, with the interpolated state swapped
 * in) → render. The simulation is therefore identical at 60, 90, 120 or 144 Hz, and motion stays
 * smooth when the display rate is not a multiple of the step.
 */
export class Game {
  readonly ctx: GameContext;
  readonly playerSystem: PlayerSystem;
  readonly overlay: DebugOverlay;
  readonly obstacles: ObstacleSystem | null;
  private readonly splitGates: SplitGates | null;
  readonly collisionDebug: CollisionDebug | null;
  readonly flux: FluxSystem;
  readonly rigs: RigSystem;
  readonly hud: Hud;
  readonly biomes: BiomeDirector;
  readonly sentinel: SentinelDrone | null;
  readonly save: SaveSystem;
  readonly missions: MissionSystem;
  readonly audio: AudioEngine;
  readonly music: MusicEngine;
  readonly sfx: Sfx;
  readonly effects: Effects;
  readonly floatingText: FloatingText;
  private readonly showcase: RigShowcase;
  /** The home page's hero camera (a pose blended over the chase camera). */
  readonly menuCam: MenuCameraRig;
  /** Rig changed from the keyboard / chips (the home page listens). */
  onRigChange: ((id: RigId) => void) | null = null;
  /** Settings changed (mute key, Settings overlay): the home page refreshes its indicators. */
  onSettings: (() => void) | null = null;
  /** Esc: the page gets first refusal (Settings overlay); false = not handled → pause. */
  onEscape: (() => boolean) | null = null;
  /** True while an overlay owns the keyboard (Settings): Space / Enter must not start a run. */
  uiBlocked: (() => boolean) | null = null;
  /** Seconds since RUN was pressed (−1 = not launching). Control begins at `LAUNCH_LEAD`. */
  private launchT = -1;
  /** Real-time stamp when the game-over card appeared (restart is ignored for a moment). */
  private overAt = 0;
  /** Mission rank when the current run began. */
  private runStartRank = 1;
  private readonly systems: System[] = [];
  private readonly frame: FrameTime = { dt: 0, realDt: 0, simTime: 0, nowMs: 0, alpha: 1 };
  private last = -1;
  /** Unsimulated time carried between frames (always < one step). */
  private acc = 0;
  /** State before the most recent fixed step (interpolation source). */
  private prevX = 0;
  private prevY = 0;
  private prevD = 0;
  /** True state parked while the interpolated one is swapped in for the frame's visuals. */
  private trueX = 0;
  private trueY = 0;
  private trueD = 0;
  private swapped = false;
  private hitstopLeft = 0;
  private hitstopScale = 1;
  private rafId = 0;
  onPhaseChange: ((phase: RunState['phase']) => void) | null = null;

  constructor(canvas: HTMLCanvasElement, debug: DebugFlags, assets: LoadedAssets) {
    const palette = MetroYardDusk;
    const rc = new RenderContext(canvas, palette);
    const bus = new EventBus();
    const surfaces = new SurfaceQuery();
    const input = new InputManager(canvas.parentElement ?? canvas);
    const save = new SaveSystem();
    this.save = save;
    const run: RunState = {
      phase: 'ready',
      distance: 0,
      speed: 0,
      speedNorm: 0,
      simTime: 0,
      coins: 0,
      lastStumble: -Infinity,
      invulnUntil: 0,
      speedMul: 1,
      deathCause: null,
      deathTime: 0,
      score: 0,
      flux: 0,
      chain: 0,
      chainLeft: 0,
      flow: 1,
      peakFlow: 1,
      closeCalls: 0,
      overdrive: 0,
      boostMul: 1,
      ghostUntil: 0,
      shield: false,
      magnet: 0,
      rig: 'aegis',
      rigCharge: 0,
      rigActive: 0,
      biome: 0,
      district: 0,
      sentinel: 'idle',
      cells: 0,
      encounter: 0,
      speedTier: 0,
      vault: false,
      shards: 0,
      links: 0,
      scoreBoss: 0,
      scoreVault: 0,
      rank: save.data.rank,
      menu: 1,
    };
    const textures = buildTextureLibrary(rc.maxAnisotropy);
    const atlas = new WorldAtlas(textures, rc.maxAnisotropy, rc.isTouch);
    const materials = createWorldMaterials(atlas);
    const batches = new BatchRegistry();
    const trains = batches.add(new TrainFactory(assets.train));
    trains.attach(rc.scene, materials);
    const gfx = { textures, atlas, materials, trains, batches, assets };

    this.ctx = {
      rc,
      gfx,
      cameraRig: new CameraRig(rc),
      bus,
      input,
      surfaces,
      player: new PlayerController(bus, surfaces),
      run,
      palette,
      rng: new Rng((Math.random() * 2 ** 32) >>> 0),
      debug,
      save,
      gear: baseGear(),
      hitstop: (s, scale = 0) => {
        // Longest / strongest wins; never stack into a freeze.
        if (s > this.hitstopLeft) this.hitstopLeft = s;
        this.hitstopScale = Math.min(this.hitstopScale, scale);
      },
    };

    let support = 0;
    this.playerSystem = new PlayerSystem();
    this.systems.push(this.playerSystem);
    // Obstacles resolve contacts *after* the controller has moved this step.
    this.obstacles = debug.platforms ? null : new ObstacleSystem(this.ctx);
    if (this.obstacles) {
      this.systems.push(this.obstacles);
      this.systems.push(new CoinSystem(this.ctx, this.obstacles));
      this.systems.push(new NearMiss(this.ctx, this.obstacles));
    }
    this.flux = new FluxSystem(this.ctx);
    this.systems.push(this.flux);
    this.rigs = new RigSystem(this.ctx, this.obstacles, this.flux);
    this.systems.push(this.rigs);
    const sparks = new Sparks(this.ctx);
    this.sentinel = this.obstacles ? new SentinelDrone(this.ctx, this.obstacles, this.flux, sparks) : null;
    if (this.sentinel) this.systems.push(this.sentinel);
    this.splitGates = this.obstacles ? new SplitGates(this.ctx, this.obstacles, this.flux) : null;
    if (this.splitGates) this.systems.push(this.splitGates);
    this.systems.push(new RunRules(this.ctx, this.flux));
    this.missions = new MissionSystem(this.ctx, save);
    this.systems.push(this.missions);
    const atmosphere = new Atmosphere(this.ctx);
    this.biomes = new BiomeDirector(this.ctx, atmosphere);
    this.systems.push(this.biomes);
    this.systems.push(new TrackSystem(this.ctx, this.biomes));
    if (debug.platforms) this.systems.push(new DebugPlatforms(this.ctx));
    const animator = new RunnerAnimator(this.ctx);
    this.systems.push(animator);
    this.showcase = new RigShowcase(this.ctx, animator.rig);
    this.systems.push(this.showcase);
    this.systems.push(new Chaser(this.ctx));
    this.systems.push(new SpeedParticles(this.ctx));
    this.systems.push(atmosphere);
    this.systems.push(sparks);
    this.effects = new Effects(this.ctx);
    this.systems.push(this.effects);
    this.floatingText = new FloatingText(this.ctx);
    this.systems.push(this.floatingText);
    this.audio = new AudioEngine(save.data.settings);
    const music = new MusicEngine(this.audio, this.ctx);
    this.music = music;
    this.systems.push(music);
    this.sfx = new Sfx(this.audio, music, this.ctx);
    this.systems.push(this.sfx);
    let odLook = 0;
    this.menuCam = new MenuCameraRig(rc.camera, this.ctx.cameraRig);
    this.systems.push({
      name: 'camera',
      frameUpdate: (ctx, t) => {
        const p = ctx.player;
        // Overdrive look eases in/out (real time, so hitstop doesn't stall it).
        const odOn = ctx.run.overdrive > 0 && ctx.run.phase !== 'over' ? 1 : 0;
        odLook += (odOn - odLook) * (1 - Math.exp(-t.realDt * (odOn ? 7 : 3)));
        if (odLook < 0.002 && !odOn) odLook = 0;
        ctx.rc.setOverdrive(odLook, t.simTime);
        ctx.cameraRig.setExtras(Tuning.overdrive.fovBonus * odLook, p.air === 'wall' ? -p.wallSide * 0.1 : 0);
        // Lateral train avoidance: any car alongside the runner (adjacent lane, from behind the
        // camera to a little ahead) pushes the camera away from it.
        let push = 0;
        let crowd = 0;
        const list = this.obstacles?.field.list;
        if (list && ctx.run.phase === 'running') {
          const C = Tuning.camera;
          const D = ctx.run.distance;
          for (let i = 0; i < list.length; i++) {
            const o = list[i];
            if (o.kind !== 'train' || o.hit) continue;
            if (o.d > D + C.avoidAhead || o.d + o.len < D - C.avoidBehind) continue;
            const dx = o.x - p.x;
            const ad = Math.abs(dx);
            if (ad < 1.2 || ad > 3.6 || p.y > o.top - 0.6) continue;
            push -= Math.sign(dx);
            crowd = 1;
          }
        }
        ctx.cameraRig.setAvoid(Math.max(-1, Math.min(1, push)), crowd);
        // Support height: what the runner stands on; while airborne only ever lower (drop off a roof).
        support = p.grounded ? p.y : Math.min(support, p.groundY);
        ctx.cameraRig.update(t.realDt, p.x, p.y, support, p.bank, ctx.run.speedNorm);
        // Home diorama / launch arc: a pose layered over the chase camera that was just computed.
        this.menuCam.update(t.realDt, p.x, support);
        ctx.run.menu = this.menuCam.weight;
        ctx.rc.updateSun(p.x);
        ctx.rc.sky.update(ctx.rc.camera, t.simTime);
      },
      reset: (ctx) => {
        support = 0;
        odLook = 0;
        ctx.rc.setOverdrive(0, 0);
        ctx.cameraRig.reset();
      },
    });
    this.collisionDebug = this.obstacles ? new CollisionDebug(this.ctx, this.obstacles) : null;
    if (this.collisionDebug) this.systems.push(this.collisionDebug);
    this.hud = new Hud(this.ctx);
    this.hud.onPickRig = (id) => this.selectRig(id);
    this.hud.onHome = () => this.home();
    this.hud.onAgain = () => this.primary();
    this.systems.push(this.hud);
    this.overlay = new DebugOverlay(this.ctx, this.playerSystem.buffer, () => {
      const o = this.obstacles;
      if (!o) return '';
      const g = o.generator.stats;
      const v = o.views.stats;
      return (
        `gen ok ${g.accepted} rej ${g.rejected} fb ${g.fallbacks} em ${g.emergency}  solve ${g.lastSolveMs.toFixed(1)}/${g.maxSolveMs.toFixed(1)}ms  slice ${g.sliceMs.toFixed(2)}ms\n` +
        `horizon +${(o.generator.horizon - this.ctx.run.distance).toFixed(0)}m  live ${o.field.list.length}  cars ${v.cars}  props ${v.statics}  coins ${this.ctx.run.coins}\n` +
        `chunk ${o.chunks.find((c) => c.endD > this.ctx.run.distance)?.name ?? '-'}  stumble ${RunRules.chaseLeft(this.ctx).toFixed(1)}s\n` +
        `music ${music.modeName} ${music.tempo.toFixed(1)}bpm [${music.mix}] bars ${music.stats.bars} drops ${music.stats.drops} sweeps ${music.stats.sweeps}\n` +
        `boss ${Math.floor(this.ctx.run.scoreBoss)} (${((100 * this.ctx.run.scoreBoss) / Math.max(1, this.ctx.run.score)).toFixed(0)}%)  vault ${Math.floor(this.ctx.run.scoreVault)}  shards ${this.ctx.run.shards}  links ${this.ctx.run.links}${this.ctx.run.vault ? ' IN-VAULT' : ''}\n` +
        `score ${Math.floor(this.ctx.run.score)}  flow x${this.ctx.run.flow} (${this.ctx.run.chain})  flux ${(this.ctx.run.flux * 100).toFixed(0)}%  od ${this.ctx.run.overdrive.toFixed(1)}  rig ${this.ctx.run.rig} ${(this.ctx.run.rigCharge * 100).toFixed(0)}%${this.ctx.run.shield ? ' SHIELD' : ''}\n` +
        `district ${this.ctx.run.district + 1} (${this.ctx.run.biome})  speed ${this.ctx.run.speed.toFixed(1)} tier ${this.ctx.run.speedTier}  sentinel ${this.ctx.run.sentinel} ${(this.ctx.run.encounter * 100).toFixed(0)}% cells ${this.ctx.run.cells}`
      );
    });
    this.systems.push(this.overlay);

    this.wireJuice();
    this.wireKeys();
    this.applySettings();
    this.resetSystems();
    this.prewarm();
  }

  /** Upload every district's track, the tunnel, obstacle variants and the drone before play. */
  private prewarm(): void {
    const temp = new Group();
    const mats = this.ctx.gfx.materials;
    for (const t of this.biomes.allTemplates) {
      for (const b of [t.main, t.fx]) {
        if (!b.keys.length) continue;
        temp.add(new Mesh(b.geometry, b.keys.map((k) => mats[k]) as Material[]));
      }
    }
    const objs: Object3D[] = [temp, ...this.ctx.gfx.trains.objects];
    if (this.obstacles) objs.push(...this.obstacles.views.samples);
    if (this.sentinel) objs.push(...this.sentinel.objects);
    if (this.splitGates) objs.push(...this.splitGates.objects);
    objs.push(...this.effects.objects, ...this.floatingText.objects, ...this.showcase.objects);
    const ms = this.ctx.rc.prewarm(objs);
    console.info(`[gfx] pre-warmed ${temp.children.length} track meshes + effects in ${ms.toFixed(0)} ms`);
  }

  /** Camera/feel responses to movement events (audio & particles hook in here in Phase 5). */
  private wireJuice(): void {
    const { bus, cameraRig } = this.ctx;
    bus.on('laneBlocked', () => cameraRig.addTrauma(0.22));
    bus.on('slam', ({ impact }) => {
      cameraRig.addTrauma(0.32 + Math.min(impact, 50) * 0.004);
      cameraRig.addDip(0.32);
      cameraRig.kickFov(-2.5);
      // 25 ms micro-hitstop: the slam cancel lands with weight but never eats an input.
      this.ctx.hitstop(0.025, 0.05);
    });
    bus.on('land', ({ impact }) => {
      if (impact > 10) cameraRig.addDip(Math.min(0.18, impact * 0.008));
    });
    bus.on('jump', () => cameraRig.kickFov(1.2));
    bus.on('mantle', () => cameraRig.addDip(0.12));
    bus.on('death', () => this.setPhase('dead'));
    bus.on('closeCall', () => {
      cameraRig.addTrauma(0.12);
      cameraRig.kickFov(1.5);
    });
    bus.on('blink', () => cameraRig.addDip(-0.1));
    // Haptics (touch devices that support it; Settings can switch it off).
    const buzz = (pattern: number | number[]): void => {
      if (!this.save.data.settings.haptics) return;
      // Browsers refuse (and log) a buzz before the first real tap.
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      try {
        navigator.vibrate?.(pattern);
      } catch {
        /* unsupported */
      }
    };
    bus.on('slam', () => buzz(14));
    bus.on('closeCall', () => buzz(8));
    bus.on('laneBlocked', () => buzz(18));
    bus.on('stumble', () => buzz(35));
    bus.on('death', () => buzz([45, 40, 90]));
    bus.on('launch', () => buzz(12));
  }

  selectRig(id: RigId): void {
    this.rigs.select(id);
    this.hud.syncRig(this.ctx.run.rig);
    this.onRigChange?.(this.ctx.run.rig);
  }

  /** The run's death beat has played out → settle missions, bank coins, save, show the card. */
  private finishRun(): void {
    const run = this.ctx.run;
    const d = this.save.data;
    const prevBest = d.best;
    const score = Math.floor(run.score);
    const missions = this.missions.finish();
    const place = this.save.recordRun(score, run.distance - this.ctx.debug.startD);
    d.bank += run.coins;
    d.shards += run.shards;
    d.stats.runs++;
    d.stats.distance += Math.floor(run.distance - this.ctx.debug.startD);
    d.stats.coins += run.coins;
    d.stats.closeCalls += run.closeCalls;
    // Home page: the next diorama (and run) starts where this one ended, and the menu grows a stage.
    d.lastBiome = run.biome;
    d.runsCompleted++;
    d.onboardingStage = Math.max(d.onboardingStage, earnedStage(d)) as typeof d.onboardingStage;
    this.save.commit();
    this.setPhase('over');
    this.overAt = performance.now();
    this.ctx.bus.emit('gameOver', {
      distance: run.distance,
      coins: run.coins,
      score,
      best: Math.max(prevBest, score),
      newBest: score > prevBest,
      peakFlow: run.peakFlow,
      closeCalls: run.closeCalls,
      missions,
      bank: d.bank,
      rank: d.rank,
      rankedUp: d.rank > this.runStartRank,
      place,
    });
  }

  /** Push the saved settings into audio, renderer, camera and input. */
  applySettings(): void {
    const s = this.save.data.settings;
    this.audio.applySettings(s);
    this.ctx.rc.setQualityMode(s.quality);
    this.ctx.rc.setBloom(s.bloom);
    this.ctx.cameraRig.shakeScale = s.shake === 'full' ? 1 : s.shake === 'reduced' ? 0.45 : 0;
    // Sensitivity 0..1 → swipe deadzone 40..10 px (0.5 ≈ the tuned default).
    this.ctx.input.deadzonePx = Math.round(40 - 30 * s.swipe);
    this.hud.showFps(s.fps);
  }

  /** Change settings (Settings overlay / mute button), apply and persist. */
  updateSettings(patch: Partial<Settings>): void {
    Object.assign(this.save.data.settings, patch);
    this.applySettings();
    this.save.commit();
    this.onSettings?.();
  }

  toggleMute(): void {
    const muted = !this.save.data.settings.muted;
    this.updateSettings({ muted });
    if (this.ctx.run.phase === 'running') this.hud.notice(muted ? 'SOUND OFF' : 'SOUND ON', 'M to toggle');
  }

  /** Settings → Reset Save: wipe progress and rebuild the home page from a first launch. */
  resetSave(): void {
    this.save.reset();
    this.ctx.run.rank = this.save.data.rank;
    this.rigs.select(this.save.data.rig);
    this.ctx.bus.emit('cosmetic');
    this.applySettings();
    this.home();
    this.onSettings?.();
  }

  /** Audio runs unless the tab is hidden or the run is paused. */
  private syncAudioHold(): void {
    this.audio.hold(document.hidden || this.ctx.run.phase === 'paused');
  }

  /** True once the game-over card has been up long enough that a press means "run again". */
  get canRestart(): boolean {
    return this.ctx.run.phase === 'over' && performance.now() - this.overAt > 180;
  }

  private wireKeys(): void {
    this.ctx.input.onKey = (code) => {
      if (code === 'F3' || code === 'Backquote') this.overlay.toggle(this.ctx);
      else if (code === 'F4') this.collisionDebug?.toggle(this.ctx);
      else if (code === 'Escape') {
        if (!this.onEscape?.()) this.togglePause();
      } else if (this.uiBlocked?.()) return;
      else if (code === 'KeyM') this.toggleMute();
      // Paused: any other key resumes.
      else if (this.ctx.run.phase === 'paused') this.resume();
      else if (code === 'KeyP') this.togglePause();
      else if (code === 'Space' || code === 'Enter' || code === 'NumpadEnter') this.primary();
      else if (code === 'KeyR' && (this.ctx.run.phase === 'over' || this.ctx.debug.overlay)) {
        if (this.ctx.run.phase !== 'over' || this.canRestart) this.restart();
      } else if (code === 'KeyH' && this.ctx.run.phase === 'over') this.home();
      else if (code === 'Digit1' || code === 'Digit2' || code === 'Digit3') {
        if (this.ctx.run.phase === 'running' || this.ctx.run.phase === 'dead') return;
        const ids: RigId[] = ['aegis', 'blink', 'pulse'];
        this.selectRig(ids[Number(code.slice(5)) - 1]);
      }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pause();
      this.syncAudioHold();
    });
    window.addEventListener('blur', () => this.pause());
  }

  private resetSystems(): void {
    const run = this.ctx.run;
    // District 0 is the biome the last run ended in (Metro Yard on a fresh save).
    setBiomeShift(this.save.data.lastBiome);
    this.launchT = -1;
    run.distance = this.ctx.debug.startD;
    run.speed = 0;
    run.speedNorm = 0;
    run.simTime = 0;
    this.frame.simTime = 0;
    this.acc = 0;
    this.swapped = false;
    this.hitstopLeft = 0;
    this.hitstopScale = 1;
    this.ctx.gfx.batches.begin();
    for (const s of this.systems) s.reset?.(this.ctx);
    this.ctx.gfx.batches.end();
    this.prevX = this.ctx.player.x;
    this.prevY = this.ctx.player.y;
    this.prevD = run.distance;
    this.runStartRank = this.save.data.rank;
  }

  private setPhase(phase: RunState['phase']): void {
    if (this.ctx.run.phase === phase) return;
    this.ctx.run.phase = phase;
    this.ctx.input.resetGestures();
    // Enable after the current event handler finishes so the "start" key isn't also an action.
    this.ctx.input.enabled = false;
    if (phase === 'running') queueMicrotask(() => (this.ctx.input.enabled = true));
    this.onPhaseChange?.(phase);
    this.syncAudioHold();
  }

  /** The one "go" action (Space / Enter / the big button): launch, run again, or resume. */
  primary(): void {
    const ph = this.ctx.run.phase;
    if (ph === 'ready') this.launch();
    else if (ph === 'paused') this.resume();
    else if (ph === 'over' && this.canRestart) this.restart();
  }

  /** Kept for callers that just want "start a run" (tests, debug). */
  start(): void {
    this.primary();
  }

  /**
   * RUN from the home page. Nothing is reset and nothing cuts: the menu slides away, the camera
   * arcs from the hero pose to the chase pose over 550 ms, the music drops out for `LAUNCH_LEAD`
   * under a riser, and control (with the first downbeat) begins when that lead is up.
   */
  launch(): void {
    if (this.ctx.run.phase !== 'ready' || this.launchT >= 0) return;
    this.launchT = 0;
    this.menuCam.launch();
    this.ctx.bus.emit('launch');
  }

  /** True between pressing RUN and control beginning. */
  get launching(): boolean {
    return this.launchT >= 0;
  }

  private beginRun(): void {
    this.launchT = -1;
    this.setPhase('running');
    this.ctx.bus.emit('runStart');
  }

  /** Run again, at once: no menu, no arc (the game-over card's primary button). */
  restart(): void {
    this.resetSystems();
    this.ctx.run.phase = 'ready';
    this.menuCam.release();
    this.ctx.run.menu = 0;
    this.beginRun();
  }

  /**
   * Back to the home diorama without reloading anything: the world resets to the start of the
   * district the run ended in and the camera sweeps from the chase pose round to the hero pose.
   */
  home(): void {
    const from = this.ctx.run.phase;
    if (from === 'running' || from === 'dead') return;
    this.resetSystems();
    this.ctx.run.phase = from === 'ready' ? 'paused' : from; // force the phase change below
    if (from === 'ready') this.menuCam.snapHome();
    else this.menuCam.comeHome();
    this.setPhase('ready');
    this.ctx.bus.emit('home', { fromRun: from !== 'ready' });
  }

  pause(): void {
    if (this.ctx.run.phase !== 'running') return;
    this.setPhase('paused');
    this.ctx.bus.emit('pause', { paused: true });
  }

  resume(): void {
    if (this.ctx.run.phase !== 'paused') return;
    this.last = -1;
    this.setPhase('running');
    this.ctx.bus.emit('pause', { paused: false });
  }

  togglePause(): void {
    if (this.ctx.run.phase === 'running') this.pause();
    else if (this.ctx.run.phase === 'paused') this.resume();
  }

  run(): void {
    const loop = (now: number): void => {
      this.rafId = requestAnimationFrame(loop);
      this.tick(now);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.rafId);
  }

  /** One rendered frame. Public so tests can drive the game deterministically. */
  tick(now: number): void {
    const realDt = this.last < 0 ? 1 / 60 : Math.min(Math.max(0, (now - this.last) / 1000), Tuning.sim.maxFrameDt);
    this.last = now;
    const f = this.frame;
    const ctx = this.ctx;
    const run = ctx.run;
    const p = ctx.player;
    f.realDt = realDt;

    const paused = run.phase === 'paused';
    let scale = 1;
    if (this.hitstopLeft > 0) {
      scale = this.hitstopScale;
      this.hitstopLeft -= realDt;
      if (this.hitstopLeft <= 0) this.hitstopScale = 1;
    }
    const simDt = paused ? 0 : realDt * scale;
    if (this.launchT >= 0) {
      this.launchT += realDt;
      if (this.launchT >= LAUNCH_LEAD) this.beginRun();
    }

    // --- fixed-step simulation
    const H = Tuning.sim.step;
    this.acc += simDt;
    const steps = Math.floor(this.acc / H + 1e-6);
    f.dt = H;
    for (let i = 0; i < steps; i++) {
      this.prevX = p.x;
      this.prevY = p.y;
      this.prevD = run.distance;
      f.simTime += H;
      run.simTime = f.simTime;
      // Spread nowMs across the steps so input-buffer ages are accurate inside the frame.
      f.nowMs = now - (steps - 1 - i) * H * 1000;
      for (const s of this.systems) s.fixedUpdate?.(ctx, f);
    }
    this.acc = Math.max(0, this.acc - steps * H);

    // --- visuals see the state interpolated between the last two steps
    const a = Math.min(1, this.acc / H);
    f.alpha = a;
    f.dt = simDt;
    f.nowMs = now;
    this.trueX = p.x;
    this.trueY = p.y;
    this.trueD = run.distance;
    this.swapped = true;
    // A teleport (blink, respawn) is not motion: never smear it across the step.
    const jump = Math.abs(run.distance - this.prevD) > 4;
    if (!jump) {
      p.xSpring.value = this.prevX + (p.x - this.prevX) * a;
      p.y = this.prevY + (p.y - this.prevY) * a;
      run.distance = this.prevD + (run.distance - this.prevD) * a;
    }
    ctx.gfx.batches.begin();
    for (const s of this.systems) s.frameUpdate?.(ctx, f);
    ctx.gfx.batches.end();
    ctx.rc.adapt(realDt);
    ctx.rc.render();
    if (this.swapped) {
      p.xSpring.value = this.trueX;
      p.y = this.trueY;
      run.distance = this.trueD;
      this.swapped = false;
    }
    if (run.phase === 'dead' && f.simTime - run.deathTime > 1.15) this.finishRun();
  }
}
