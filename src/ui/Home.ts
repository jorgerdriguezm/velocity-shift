import type { From } from '../core/Game';
import type { Mode } from '../meta/Expedition';
import { MAX_RANK, type GoalReport } from '../meta/Goals';
import type { SaveSystem } from '../meta/SaveSystem';
import { CLOAKS, GLIDERS, type Style } from '../meta/Styles';
import type { WearId, Wearables } from '../meta/Wearables';
import type { Cover } from '../render/CameraRig';
import type { RunReport } from '../gameplay/Crossing';
import type { CanopyData, Favourite } from '../meta/Canopy';
import { branchItem, favourites, leafMarks, links, relayScore } from './Isle';
import { wearPanel } from './Wear';

export interface HomeHost {
  save: SaveSystem;
  goals(): GoalReport[];
  /** The Expedition as it stands: is the waterwheel running, and is there a checkpoint to continue from. */
  expedition(): { repaired: boolean; checkpoint: string | null };
  /** Phase 6: the gate, the roots, the relay and the favourites as they stand, and the one next thing to do. */
  isle(): { data: CanopyData; next: { id: string; text: string; why: string }; restored: boolean; canRide: boolean };
  outfit(): Favourite;
  keepFavourite(slot: 0 | 1, on: boolean): boolean;
  wearFavourite(slot: 0 | 1, owned: (cloak: string) => boolean): boolean;
  wearBranch(on: boolean): boolean;
  launch(mode?: Mode, from?: From): void;
  /** Call off a launch that is waiting for the way ahead to come in. */
  stay(): void;
  wear: Wearables;
  /** The last finished run, fixed as it ended (refinement pass): shown above the pieces while she is dressed. */
  lastRun(): RunReport | null;
  /** Put a wearable on or take it off; false if it cannot be. */
  toggleWear(id: WearId): boolean;
  canPractice(): boolean;
  toggleMute(): void;
  openSettings(): void;
  /** Equip a style (already owned). */
  setStyle(cloak: string, glider: string): void;
  ui(kind: 'tap' | 'open' | 'deny' | 'buy'): void;
  /** Swing the camera round to the explorer while the style drawer is open. */
  showcase(on: boolean, cover?: Cover): void;
  /** Turn her round to show what she wears on her back. */
  turn(on: boolean): void;
  orbit(dx: number, held: boolean): void;
}

type Drawer = 'goals' | 'style' | null;

const fmt = (n: number): string => Math.floor(n).toLocaleString('en-US');
const fmtK = (n: number): string => (n >= 10000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : fmt(n));
const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;

/**
 * The goal, as a small engraving: the lift wheel, the glasshouse, and the line between them. The line
 * is broken while the wheel is dry and runs blue once it turns.
 */
const ENGRAVING =
  '<svg class="hm-engr" viewBox="0 0 180 46" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
  '<g class="whl"><circle cx="24" cy="23" r="16.5"/><circle cx="24" cy="23" r="3.2"/><path d="M24 6.5v33M7.5 23h33M12.3 11.3l23.4 23.4M35.7 11.3 12.3 34.7"/><path d="M21 4.2h6M21 41.8h6M4.2 20v6M43.8 20v6" stroke-width="3"/></g>' +
  '<path d="M3 43h42"/><path class="link" d="M47 23h74"/>' +
  '<path d="M128 43V29a20 20 0 0 1 40 0v14M122 43h52M148 9V4M128 29h40M138 43V29M158 43V29M148 29V9.5"/>' +
  '</g></svg>';

const ICON = {
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8Zm8.2 4.9.1-1.5-.1-1.5 2-1.5-2-3.4-2.4.9a8 8 0 0 0-2.5-1.5L14.9 2h-3.8l-.4 2.5a8 8 0 0 0-2.5 1.5l-2.4-.9-2 3.4 2 1.5-.1 1.5.1 1.5-2 1.5 2 3.4 2.4-.9a8 8 0 0 0 2.5 1.5l.4 2.5h3.8l.4-2.5a8 8 0 0 0 2.5-1.5l2.4.9 2-3.4-2-1.5Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  sound: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4Z" fill="currentColor"/><path class="w" d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path class="x" d="m15.5 9.5 5 5m0-5-5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  goals: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4m0 1h11l-2 3.5 2 3.5H5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  style: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4 20h16L12 3Zm0 0v17M7.5 12.5h9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};

/**
 * The home page is a thin layer of controls over the live island — the same scene the run happens
 * in, never a separate screen.
 *
 * First launch (no runs yet): only the vista, the emblem, EXPLORE and the settings gear.
 * From the first finished run on: Expedition Goals, the Cloak / Glider style drawer (the camera
 * swings round to the explorer while it is open), and the best-score, rank and relic counters.
 */
export class Home {
  openDrawer: Drawer = null;
  /** Which half of Style is showing: what she wears, or its colours. */
  private side: 'wear' | 'colors' = 'wear';
  private readonly tl: HTMLElement;
  private readonly tr: HTMLElement;
  private readonly bottom: HTMLElement;
  private readonly drawer: HTMLElement;
  private dragId = -1;
  private dragX = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly host: HomeHost,
  ) {
    root.innerHTML = `
      <div class="hm-tl"></div>
      <div class="hm-tr"></div>
      <div class="hm-emblem"><span class="v">VELOCITY</span><span class="s">SHIFT</span><span class="sub">LOST CANOPY</span></div>
      <div class="hm-bottom"></div>
      <aside class="hm-drawer" aria-hidden="true"></aside>`;
    const q = (sel: string): HTMLElement => root.querySelector(sel) as HTMLElement;
    this.tl = q('.hm-tl');
    this.tr = q('.hm-tr');
    this.bottom = q('.hm-bottom');
    this.drawer = q('.hm-drawer');

    const press = (e: Event): void => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-hm]');
      if (!el) return;
      e.stopPropagation();
      e.preventDefault();
      this.act(el);
    };
    root.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('[data-hm]')) return press(e);
      if ((e.target as HTMLElement).closest('.hm-drawer')) return e.stopPropagation();
      // Anywhere else: drag to look around the island.
      this.dragId = e.pointerId;
      this.dragX = e.clientX;
      host.orbit(0, true);
    });
    root.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.dragId) return;
      host.orbit(this.dragX - e.clientX, true);
      this.dragX = e.clientX;
    });
    const end = (e: PointerEvent): void => {
      if (e.pointerId !== this.dragId) return;
      this.dragId = -1;
      host.orbit(0, false);
    };
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
    // Keyboard activation arrives as a click with no pointer behind it.
    root.addEventListener('click', (e) => e.detail === 0 && press(e));
    window.addEventListener('resize', () => this.openDrawer === 'style' && host.showcase(true, this.covered()));
  }

  private holding = false;
  private filled = 0;

  /** RUN was pressed before the way ahead was in: the button fills as it comes, and the run begins when it is full. */
  hold(on: boolean, share = 0): void {
    this.holding = on;
    this.filled = 0;
    this.root.classList.toggle('holding', on);
    this.progress(share);
    const say = this.root.querySelector('.hm-way');
    if (say) say.textContent = on ? 'Loading the path' : '';
  }

  progress(share: number): void {
    if (!this.holding) return;
    // (What is asked for depends on how fast the line is: the button never empties.)
    this.filled = Math.max(this.filled, share);
    this.root.style.setProperty('--way', this.filled.toFixed(3));
  }

  private act(el: HTMLElement): void {
    const host = this.host;
    const d = el.dataset;
    switch (d.hm) {
      case 'run':
        return host.launch();
      case 'endless':
        return host.launch('endless');
      case 'over':
        return host.launch('expedition', 'start');
      case 'practice':
        return host.launch('expedition', 'practice');
      case 'ride':
        return host.launch('expedition', 'spillway');
      case 'relay':
        return host.launch('expedition', 'relay');
      case 'fav': {
        const ok = host.wearFavourite(Number(d.id) as 0 | 1, (id) => {
          const s = CLOAKS.find((c) => c.id === id);
          return !!s && this.unlocked(s);
        });
        host.ui(ok ? 'tap' : 'deny');
        return this.render();
      }
      case 'keep':
      case 'unkeep':
        host.ui(host.keepFavourite(Number(d.id) as 0 | 1, d.hm === 'keep') ? 'tap' : 'deny');
        return this.render();
      case 'branch':
        host.ui(host.wearBranch(!host.isle().data.branchOn) ? 'tap' : 'deny');
        return this.render();
      case 'side':
        this.side = d.side === 'colors' ? 'colors' : 'wear';
        host.ui('tap');
        this.render();
        host.turn(this.side === 'wear');
        return host.showcase(true, this.covered());
      case 'wear':
        host.ui(host.toggleWear(d.id as WearId) ? 'tap' : 'deny');
        return this.render();
      case 'gear':
        host.ui('open');
        return host.openSettings();
      case 'mute':
        host.toggleMute();
        return this.render();
      case 'tab':
        return this.open(this.openDrawer === d.tab ? null : (d.tab as Drawer));
      case 'close':
        return this.open(null);
      case 'cloak':
      case 'glider':
        return this.pick(d.hm, d.id ?? '');
    }
  }

  /** Equip a style; a locked one is bought with Relic Shards if there are enough. */
  private pick(slot: 'cloak' | 'glider', id: string): void {
    const data = this.host.save.data;
    const style = (slot === 'cloak' ? CLOAKS : GLIDERS).find((s) => s.id === id);
    if (!style) return;
    if (!this.unlocked(style)) {
      if (data.shards < style.shards) return this.host.ui('deny');
      data.shards -= style.shards;
      data.owned.push(style.id);
      this.host.ui('buy');
    } else this.host.ui('tap');
    if (!data.owned.includes(style.id)) data.owned.push(style.id);
    this.host.setStyle(slot === 'cloak' ? id : data.cloak, slot === 'glider' ? id : data.glider);
    this.render();
  }

  private unlocked(s: Style): boolean {
    const d = this.host.save.data;
    return d.owned.includes(s.id) || d.rank >= s.rank;
  }

  open(id: Drawer): void {
    if (this.openDrawer === id) return;
    this.openDrawer = id;
    if (id) this.host.stay();
    this.host.ui(id ? 'open' : 'tap');
    if (id === 'goals') this.host.save.data.seen.goals = true;
    this.render();
    if (id === 'style') {
      this.host.showcase(true, this.covered());
      this.host.wear.seen();
    } else this.host.showcase(false);
    this.host.turn(id === 'style' && this.side === 'wear');
  }

  /** What the open drawer and the row of pills above it cover (measured where they come to rest, not where they slide). */
  private covered(): Cover {
    const W = this.root.clientWidth || 1;
    const H = this.root.clientHeight || 1;
    const d = this.drawer;
    if (d.offsetWidth < W * 0.7) return { top: 0, bottom: 0, right: 1 - d.offsetLeft / W };
    const pills = Math.max(this.tl.offsetTop + this.tl.offsetHeight, this.tr.offsetTop + this.tr.offsetHeight);
    return { top: (pills + 4) / H, bottom: 1 - d.offsetTop / H, right: 0 };
  }

  /** RUN was pressed: the controls slide away while the camera swoops in. */
  launchOut(): void {
    this.openDrawer = null;
    this.host.showcase(false);
    this.host.turn(false);
    this.root.classList.add('launching');
    this.root.classList.remove('drawer-open');
  }

  hide(): void {
    this.root.classList.add('off');
  }

  show(): void {
    this.openDrawer = null;
    this.render();
    this.root.classList.remove('off');
    // Next frame, so the slide-in transition runs.
    requestAnimationFrame(() => this.root.classList.remove('launching'));
  }

  render(): void {
    const d = this.host.save.data;
    const stage = d.onboardingStage;
    this.root.dataset.stage = String(stage);
    this.root.classList.toggle('drawer-open', this.openDrawer !== null);
    this.root.classList.toggle('drawer-style', this.openDrawer === 'style');

    this.tl.innerHTML =
      stage === 0
        ? ''
        : `<span class="hm-pill rank" title="Expedition Rank multiplier"><i>RANK</i><b>×${d.rank}</b></span>
           <span class="hm-pill best" title="Best score"><i>BEST</i><b>${fmtK(d.best)}</b></span>
           <span class="hm-pill coins" title="Sun-Coins"><u class="dot"></u><b>${fmtK(d.coins)}</b></span>
           <span class="hm-pill relics" title="Relics found · Relic Shards to spend"><u class="gem"></u><b>${d.relics}</b><em>${d.shards} shards</em></span>`;

    this.tr.innerHTML = `${stage === 0 ? '' : `<button class="hm-ico${d.settings.muted ? ' muted' : ''}" data-hm="mute" aria-label="${d.settings.muted ? 'Unmute' : 'Mute'}">${ICON.sound}</button>`}
      <button class="hm-ico" data-hm="gear" aria-label="Settings">${ICON.gear}</button>`;

    const goals = stage === 0 ? [] : this.host.goals();
    const open = goals.filter((g) => !g.done).length;
    const xp = this.host.expedition();
    const isle = this.host.isle();
    const best = isle.data.relay.best;
    const later = xp.repaired || isle.data.gate || isle.data.roots;
    // One goal, one prominent way to set out after it; Endless is the original run, a step to the side.
    this.bottom.innerHTML = `
      <div class="hm-goal${xp.repaired ? ' done' : ''}${isle.restored ? ' all' : ''}">${ENGRAVING}
        <div><i>${isle.restored ? 'GARDEN RELAY' : 'EXPEDITION'}</i><b>${isle.restored ? `${best ? 'Beat your best.' : 'Three leaves, one run.'}` : later && xp.repaired ? `${isle.next.text}.` : xp.repaired ? 'Waterwheel restored.' : 'Restart the waterwheel.'}</b>
        <span>${isle.restored ? (best ? `${leafMarks(best.leaves)}${relayScore(best)}` : 'The crossing, the gate, the crown.') : later && xp.repaired ? isle.next.why : xp.repaired ? 'Its water is running to the glasshouse.' : 'The glasshouse is dry without it.'}</span>
        ${later && !isle.restored ? links(xp.repaired, isle.data.gate, isle.data.roots) : ''}</div>
        ${isle.restored ? '<button class="hm-relay" data-hm="relay">RUN IT</button>' : ''}
      </div>
      <button class="hm-run" data-hm="run"><b>PLAY</b><kbd>Space</kbd><i class="sheen"></i><span class="hm-way" role="status">${this.holding ? 'Loading the path' : ''}</span></button>
      <div class="hm-alt">
        ${xp.checkpoint ? `<span class="hm-from">continues from the ${xp.checkpoint}</span><button data-hm="over">START OVER</button>` : ''}
        ${isle.canRide ? '<span class="hm-prac"><i>PRACTICE</i><button data-hm="practice">CROSSING</button><button data-hm="ride">SPILLWAY</button></span>' : this.host.canPractice() ? '<button data-hm="practice">PRACTICE<span> CROSSING</span></button>' : ''}
        <button data-hm="endless">ENDLESS</button>
      </div>
      ${
        stage === 0
          ? '<p class="hm-hint">tap or press Space to set out</p>'
          : `<nav class="hm-dock">
               <button class="hm-tab${this.openDrawer === 'goals' ? ' on' : ''}${!d.seen.goals ? ' new' : ''}" data-hm="tab" data-tab="goals">${ICON.goals}<span>GOALS</span><em>${open}</em></button>
               <button class="hm-tab${this.openDrawer === 'style' ? ' on' : ''}${this.host.wear.data.news.length ? ' new' : ''}" data-hm="tab" data-tab="style">${ICON.style}<span>STYLE</span></button>
             </nav>`
      }`;

    this.drawer.setAttribute('aria-hidden', String(this.openDrawer === null));
    if (this.openDrawer === 'goals') {
      this.drawer.innerHTML = `
        <header><h2>EXPEDITION GOALS</h2><button class="hm-x" data-hm="close" aria-label="Close">${ICON.close}</button></header>
        <p class="hm-note">Each goal completed raises your permanent Rank multiplier.</p>
        <ul class="hm-goals">${goals
          .map((g) => `<li class="${g.done ? 'done' : ''}"><span>${g.text}</span><em>${fmt(g.progress)} / ${fmt(g.target)}</em><u><s style="width:${Math.round(Math.min(1, g.progress / g.target) * 100)}%"></s></u></li>`)
          .join('')}</ul>
        <div class="hm-rankbar"><span>RANK</span><b>×${d.rank}</b><u><s style="width:${Math.round((d.rank / MAX_RANK) * 100)}%"></s></u><i>×${MAX_RANK}</i></div>`;
    } else if (this.openDrawer === 'style') {
      const grid = (slot: 'cloak' | 'glider', list: readonly Style[], current: string): string =>
        list
          .map((s) => {
            const ok = this.unlocked(s);
            const can = !ok && d.shards >= s.shards;
            return `<button class="hm-style${s.id === current ? ' on' : ''}${ok ? '' : ' locked'}${can ? ' can' : ''}" data-hm="${slot}" data-id="${s.id}" aria-pressed="${s.id === current}">
              <i style="--a:${hex(s.color)};--b:${hex(s.trim)}"></i><span>${s.name}</span>
              <em>${ok ? (s.id === current ? 'equipped' : 'owned') : `rank ×${s.rank} · or ${s.shards} shards`}</em></button>`;
          })
          .join('');
      const seg = (id: 'wear' | 'colors', label: string): string => `<button class="${this.side === id ? 'on' : ''}" data-hm="side" data-side="${id}" aria-pressed="${this.side === id}">${label}</button>`;
      const at = this.drawer.scrollTop;
      this.drawer.innerHTML = `
        <header><h2>STYLE</h2><div class="st-seg">${seg('wear', 'Wearables')}${seg('colors', 'Colors')}</div><button class="hm-x" data-hm="close" aria-label="Close">${ICON.close}</button></header>
        ${this.side === 'wear' ? wearPanel(this.host.wear, this.host.lastRun(), favourites(isle.data.favs, this.host.outfit(), (id) => this.host.wear.has(id))) : `<p class="hm-note">Unlock with Rank, or early with Relic Shards — you have <b>${d.shards}</b>.</p>
        <h3>CLOAK</h3><div class="hm-styles">${grid('cloak', CLOAKS, d.cloak)}</div>
        <h3>GLIDER</h3><div class="hm-styles">${grid('glider', GLIDERS, d.glider)}</div>${isle.restored || isle.data.branch ? branchItem(isle.data) : ''}`}`;
      this.drawer.scrollTop = at;
    } else this.drawer.innerHTML = '';
  }
}
