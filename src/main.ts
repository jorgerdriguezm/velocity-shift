import './style.css';
import { AdventureAudio } from './audio/AdventureAudio';
import { Game } from './core/Game';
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
  await assets.loadAll();
  // Development only: a model or texture that silently fell back is shown across the top of the screen.
  reportProblems(import.meta.env.DEV || dbg !== null);
  const game = new Game(canvas, { boxes: dbg === 'boxes', overlay: dbg !== null }, assets);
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
    launch: () => game.launch(),
    toggleMute: () => game.toggleMute(),
    openSettings: () => settings.open(),
    setStyle: (cloak, glider) => game.setStyle(cloak, glider),
    ui: (kind) => audio.ui(kind),
    showcase: (on) => game.cam.setShowcase(on ? 'style' : 'none'),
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

  bus.on('launch', () => home.launchOut());
  bus.on('home', () => home.show());
  game.onPhaseChange = (phase) => {
    pauseEl.classList.toggle('hidden', phase !== 'paused');
    if (phase === 'running') home.hide();
    if (phase !== 'paused' && phase !== 'ready') settings.close();
  };

  // --- Audio unlock: the very first interaction anywhere resumes the AudioContext. There is no
  // "click to enable sound" step.
  const unlock = (): void => audio.unlock();
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const) window.addEventListener(type, unlock, { capture: true });

  // --- Pause card: any tap or key resumes (keys are Game's), the buttons are explicit.
  game.input.onAnyPress = () => {
    if (game.phase === 'paused' && !settings.isOpen) game.resume();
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
  // The island has rendered behind the boot card by the time it fades.
  requestAnimationFrame(() => bootEl.classList.add('done'));
  window.setTimeout(() => bootEl.classList.add('done'), 400);

  if (import.meta.env.DEV || dbg !== null) (window as unknown as { __vs: Game }).__vs = game;
}

void boot();
