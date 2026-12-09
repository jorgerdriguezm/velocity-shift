import './style.css';
import { Game } from './core/Game';
import { AssetManager } from './graphics/AssetManager';
import { Home } from './ui/Home';
import { SettingsPanel } from './ui/Settings';

function hasWebGL2(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

async function boot(): Promise<void> {
  const app = document.getElementById('app') as HTMLDivElement;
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
  const assets = await new AssetManager().loadAll();
  const game = new Game(canvas, { overlay: dbg !== null, platforms: dbg === 'platforms', collision: dbg === 'collision', startD: Math.max(0, Number(params.get('from')) || 0) }, assets);
  const run = game.ctx.run;

  // --- Settings: one press away (gear or Esc) from the home page and the pause card.
  const settings = new SettingsPanel(document.getElementById('settings') as HTMLDivElement, {
    get: () => game.save.data.settings,
    set: (patch) => game.updateSettings(patch),
    ping: () => {
      game.audio.unlock();
      game.sfx.ping();
    },
    resetSave: () => {
      settings.close();
      game.resetSave();
    },
    onClose: () => home.render(),
  });

  // --- Home page: a UI layer over the live scene (rigs, missions, style, RUN).
  const home = new Home(
    document.getElementById('home') as HTMLDivElement,
    {
      save: game.save,
      rig: () => run.rig,
      selectRig: (id) => game.selectRig(id),
      restyle: () => game.ctx.bus.emit('cosmetic'),
      ui: (kind) => game.sfx.ui(kind),
      launch: () => game.launch(),
      toggleMute: () => game.toggleMute(),
      openSettings: () => settings.open(),
      audioLive: () => game.audio.ready,
      showcase: (mode) => game.menuCam.setShowcase(mode),
      orbit: (dx) => game.menuCam.drag(dx, window.innerWidth),
    },
    app,
  );
  game.onRigChange = () => home.render();
  game.onSettings = () => home.render();
  game.uiBlocked = () => settings.isOpen;
  game.onEscape = () => {
    if (settings.isOpen) {
      settings.close();
      return true;
    }
    if (run.phase === 'ready') {
      if (game.launching) return true;
      if (home.openDrawer) home.open(null);
      else settings.open();
      return true;
    }
    // Nothing to pause on the game-over card.
    return run.phase === 'over';
  };

  // What the last run banked, so the top bar can count it in when the player comes Home.
  let earned: { coins: number; shards: number } | undefined;
  const bus = game.ctx.bus;
  bus.on('gameOver', (r) => (earned = { coins: r.coins, shards: run.shards }));
  bus.on('launch', () => home.launchOut());
  bus.on('home', ({ fromRun }) => {
    home.show(fromRun ? earned : undefined);
    earned = undefined;
  });
  game.onPhaseChange = (phase) => {
    pauseEl.classList.toggle('hidden', phase !== 'paused');
    if (phase === 'running') home.hide();
    if (phase !== 'paused' && phase !== 'ready') settings.close();
  };

  // --- Audio unlock: the very first interaction anywhere (a tap, a key, the gear, a rig) resumes
  // the AudioContext; the menu pad then fades in by itself. No "click to enable sound" step.
  const unlock = (): void => {
    const was = game.audio.ready;
    game.audio.unlock();
    if (!was) {
      window.setTimeout(() => home.syncAudio(), 60);
      window.setTimeout(() => home.syncAudio(), 700);
    }
  };
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const) window.addEventListener(type, unlock, { capture: true });

  // --- Pause card: any tap or key resumes (keys are Game's), the buttons are explicit.
  game.ctx.input.onAnyPress = () => {
    if (run.phase === 'paused' && !settings.isOpen) game.resume();
  };
  const pauseAct = (e: Event): void => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-pz]');
    if (!el) return;
    e.stopPropagation();
    e.preventDefault();
    if (el.dataset.pz === 'settings') settings.open();
    else game.resume();
  };
  pauseEl.addEventListener('pointerdown', pauseAct);
  pauseEl.addEventListener('click', (e) => e.detail === 0 && pauseAct(e));

  home.show();
  game.run();
  // The scene has rendered behind the boot card by the time it fades.
  requestAnimationFrame(() => bootEl.classList.add('done'));
  window.setTimeout(() => bootEl.classList.add('done'), 400);

  if (import.meta.env.DEV || dbg !== null) {
    (window as unknown as { __vs: Game }).__vs = game;
  }
}

void boot();
