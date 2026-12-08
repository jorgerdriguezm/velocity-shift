import './style.css';
import { Game } from './core/Game';
import { AssetManager } from './graphics/AssetManager';
import { Loadout } from './ui/Loadout';

function hasWebGL2(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const overlay = document.getElementById('overlay') as HTMLDivElement;
  const prompt = overlay.querySelector('.prompt') as HTMLDivElement;

  if (!hasWebGL2()) {
    prompt.textContent = 'WebGL2 is required to run Velocity Shift.';
    return;
  }

  const params = new URLSearchParams(location.search);
  const dbg = params.get('debug');
  const promptText = prompt.innerHTML;
  prompt.textContent = 'Loading…';
  const assets = await new AssetManager().loadAll();
  const game = new Game(canvas, { overlay: dbg !== null, platforms: dbg === 'platforms', collision: dbg === 'collision', startD: Math.max(0, Number(params.get('from')) || 0) }, assets);
  prompt.innerHTML = promptText;

  // Title-screen loadout: rig, gear mods, missions, sound.
  const loadout = new Loadout(overlay.querySelector('.loadout') as HTMLDivElement, {
    save: game.save,
    rig: () => game.ctx.run.rig,
    selectRig: (id) => game.selectRig(id),
    setSound: (kind, on) => game.setSound(kind, on),
    ui: (kind) => game.sfx.ui(kind),
  });
  loadout.render();
  game.onRigChange = () => loadout.render();
  const openLoadout = (): void => {
    loadout.render();
    prompt.innerHTML = promptText;
    document.body.classList.add('loadout-open');
    overlay.classList.remove('hidden');
  };
  game.onOpenLoadout = openLoadout;

  game.onPhaseChange = (phase) => {
    // The title/pause card; the game-over card is the HUD's.
    document.body.classList.remove('loadout-open');
    overlay.classList.toggle('hidden', phase === 'running' || phase === 'dead' || phase === 'over');
    overlay.classList.toggle('paused', phase === 'paused');
    if (phase === 'paused') prompt.textContent = 'Paused — press any key or tap to resume';
    if (phase === 'ready') loadout.render();
  };
  // Browsers only allow audio after a gesture: the first press anywhere unlocks it.
  const unlock = (): void => game.audio.unlock();
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });
  window.addEventListener('touchend', unlock, { capture: true });
  window.addEventListener('pointerup', unlock, { capture: true });
  game.ctx.input.onAnyPress = () => {
    if (game.ctx.run.phase !== 'running') game.start();
  };

  overlay.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    game.start();
  });

  game.run();

  if (import.meta.env.DEV || dbg !== null) {
    (window as unknown as { __vs: Game }).__vs = game;
  }
}

void boot();
