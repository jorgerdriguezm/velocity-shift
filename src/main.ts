import './style.css';
import { AdventureAudio } from './audio/AdventureAudio';
import { CAMERA_LABEL, CAMERA_REVIEW, EXPLORER_LABEL, EXPLORER_REVIEW, EXPLORER_VARIANTS, reviewExplorer, reviewTune } from './config/Review';
import { Game } from './core/Game';
import { Canopy, startsOf } from './meta/Canopy';
import { REPAIR_WHEEL, repairedBefore } from './meta/Expedition';
import { AssetManager } from './graphics/AssetManager';
import { reportProblems } from './graphics/SunwaterKit';
import { Home } from './ui/Home';
import { Hud } from './ui/Hud';
import { SettingsPanel } from './ui/Settings';

function hasWebGL2(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const bootEl = document.getElementById('boot') as HTMLDivElement;
  const bootMsg = bootEl.querySelector('.boot-msg') as HTMLDivElement;
  const pauseEl = document.getElementById('pause') as HTMLDivElement;

  if (!hasWebGL2()) {
    bootMsg.textContent = 'WebGL2 is required to run Velocity Shift.';
    return;
  }

  const params = new URLSearchParams(location.search);
  const dbg = params.get('debug');
  const assets = new AssetManager();
  // What the home page shows comes first, counted on the card; everything else follows behind it.
  const bar = bootEl.querySelector('.boot-bar i') as HTMLElement;
  assets.first.onChange = (share) => {
    bar.style.transform = `scaleX(${share.toFixed(3)})`;
    bootMsg.textContent = `Loading ${Math.round(share * 100)}%`;
  };
  await assets.loadFirst(params.get('mode') === 'endless' ? 0 : startsOf(repairedBefore(REPAIR_WHEEL), new Canopy().data)[0].d);
  // Development only: a model or texture that silently fell back is shown across the top of the screen.
  reportProblems(import.meta.env.DEV || dbg !== null);
  // `?mode=endless` makes the original run the default one (the regression tools use it).
  const game = new Game(canvas, { boxes: dbg === 'boxes', overlay: dbg !== null }, assets, params.get('mode') === 'endless' ? 'endless' : 'expedition');
  const bus = game.bus;

  // --- Audio and HUD are frame systems like any other.
  const audio = new AdventureAudio(bus);
  audio.setVolumes(game.save.data.settings);
  const hud = new Hud(document.getElementById('hud') as HTMLDivElement, game);
  game.extras.push(audio, hud);

  // --- Settings: one press away (gear or Esc) from the home page and the pause card.
  const settings = new SettingsPanel(document.getElementById('settings') as HTMLDivElement, {
    get: () => game.save.data.settings,
    set: (patch) => game.updateSettings(patch),
    ping: () => {
      audio.unlock();
      audio.ping();
    },
    resetSave: () => {
      settings.close();
      game.resetSave();
      home.render();
    },
    onClose: () => home.render(),
  });

  // --- Home page: a thin layer of controls over the live island.
  const home = new Home(document.getElementById('home') as HTMLDivElement, {
    save: game.save,
    goals: () => game.goals.report(),
    expedition: () => ({ repaired: game.expedition.has(REPAIR_WHEEL), checkpoint: game.starts()[0].d > 0 ? game.starts()[0].label : null }),
    isle: () => ({ data: game.canopy.data, next: game.next(), restored: game.canRelay, canRide: game.canRide }),
    outfit: () => game.outfit(),
    keepFavourite: (slot, on) => game.keepFavourite(slot, on),
    wearFavourite: (slot, owned) => game.wearFavourite(slot, owned),
    wearBranch: (on) => game.wearBranch(on),
    launch: (mode, from) => game.launch(mode, from),
    stay: () => game.stay(),
    wear: game.wear,
    lastRun: () => game.lastReport,
    toggleWear: (id) => game.toggleWear(id),
    canPractice: () => game.canPractice,
    turn: (on) => (game.rig.turnTo = on ? 1 : 0),
    toggleMute: () => game.toggleMute(),
    openSettings: () => {
      game.stay();
      settings.open();
    },
    setStyle: (cloak, glider) => game.setStyle(cloak, glider),
    ui: (kind) => audio.ui(kind),
    showcase: (on, cover) => {
      game.cam.setShowcase(on ? 'style' : 'none', cover);
      // Up close she is wanted at her full sharpness, before whatever else is still coming.
      if (on) void assets.sharpen();
    },
    orbit: (dx, held) => game.cam.drag(dx, held),
  });

  game.onSettings = () => audio.setVolumes(game.save.data.settings);
  game.uiBlocked = () => settings.isOpen;
  game.onEscape = () => {
    if (settings.isOpen) {
      settings.close();
      return true;
    }
    if (game.phase === 'ready') {
      if (game.isLaunching) return true;
      if (home.openDrawer) home.open(null);
      else settings.open();
      return true;
    }
    // Nothing to pause on the results card.
    return game.phase === 'over' || game.phase === 'dead';
  };

  // The scene was re-staged in one frame (another mode, another start): a short veil covers the pop.
  const veil = document.createElement('div');
  veil.id = 'veil';
  canvas.after(veil);
  bus.on('cut', () => {
    veil.classList.remove('cut');
    void veil.offsetWidth;
    veil.classList.add('cut');
  });
  // The home page shows the goal as it stands: redraw it when a repair lands.
  bus.on('repair', () => home.render());
  bus.on('gate', () => home.render());
  bus.on('roots', () => home.render());
  bus.on('launch', () => home.launchOut());
  bus.on('hold', (e) => home.hold(e.on, game.toGo));
  assets.way.onChange = assets.house.onChange = () => home.progress(game.toGo);
  bus.on('home', () => home.show());
  game.onPhaseChange = (phase) => {
    // (The end of the chapter holds the run too, under a card of its own.)
    pauseEl.classList.toggle('hidden', phase !== 'paused' || game.chapterOpen);
    if (phase === 'running') home.hide();
    if (phase !== 'paused' && phase !== 'ready') settings.close();
  };

  // --- Audio unlock: the very first interaction anywhere resumes the AudioContext. There is no
  // "click to enable sound" step.
  const unlock = (): void => audio.unlock();
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const) window.addEventListener(type, unlock, { capture: true });

  // --- Pause card: any tap or key resumes (keys are Game's), the buttons are explicit.
  game.input.onAnyPress = () => {
    if (game.phase === 'paused' && !settings.isOpen && !game.chapterOpen) game.resume();
  };
  const pauseAct = (e: Event): void => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-pz]');
    if (!el) {
      // "any key or tap resumes": a tap on the dimmed scene beside the card counts; one on the card itself does not.
      if (!(e.target as HTMLElement).closest('.pz-card') && !settings.isOpen) {
        e.stopPropagation();
        e.preventDefault();
        game.resume();
      }
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    if (el.dataset.pz === 'settings') settings.open();
    else game.resume();
  };
  pauseEl.addEventListener('pointerdown', pauseAct);
  pauseEl.addEventListener('click', (e) => e.detail === 0 && pauseAct(e));

  bus.emit('home', { fromRun: false });
  game.rc.prewarm();
  game.start();
  void assets.follow({ arrived: () => game.arrived(), upload: (t) => game.rc.renderer.initTexture(t) });
  // The island has rendered behind the boot card by the time it fades.
  requestAnimationFrame(() => bootEl.classList.add('done'));
  window.setTimeout(() => bootEl.classList.add('done'), 400);

  // (The tools take the handle as the sign that a run can begin.)
  if (import.meta.env.DEV || dbg !== null) void assets.ready.then(() => ((window as unknown as { __vs: Game }).__vs = game));
  // Comparison builds only: name the camera on screen so footage and playtests cannot be mixed up.
  if (CAMERA_REVIEW) {
    const tag = document.createElement('div');
    tag.id = 'cam-tag';
    const tuned = Object.entries(reviewTune()).map(([k, v]) => `${k} ${v}`).join(' · ');
    tag.textContent = CAMERA_LABEL[game.cam.mode] + (tuned && game.cam.mode === 'steady' ? ` · ${tuned}` : '');
    document.body.appendChild(tag);
  }
  // Character comparison: name the character on screen; a click loads the next one.
  if (EXPLORER_REVIEW && (import.meta.env.VITE_EXPLORER || params.has('explorer'))) {
    const which = reviewExplorer();
    const tag = document.createElement('button');
    tag.id = 'explorer-tag';
    tag.type = 'button';
    tag.textContent = `${EXPLORER_LABEL[which]} · SWITCH`;
    tag.addEventListener('click', () => {
      const q = new URLSearchParams(location.search);
      q.set('explorer', EXPLORER_VARIANTS[(EXPLORER_VARIANTS.indexOf(which) + 1) % EXPLORER_VARIANTS.length]);
      location.search = q.toString();
    });
    document.body.appendChild(tag);
  }
}

void boot();
