import { MAX_RANK, type GoalReport } from '../meta/Goals';
import type { SaveSystem } from '../meta/SaveSystem';
import { CLOAKS, GLIDERS, type Style } from '../meta/Styles';

export interface HomeHost {
  save: SaveSystem;
  goals(): GoalReport[];
  launch(): void;
  toggleMute(): void;
  openSettings(): void;
  /** Equip a style (already owned). */
  setStyle(cloak: string, glider: string): void;
  ui(kind: 'tap' | 'open' | 'deny' | 'buy'): void;
  /** Swing the camera round to the explorer while the style drawer is open. */
  showcase(on: boolean): void;
  orbit(dx: number, held: boolean): void;
}

type Drawer = 'goals' | 'style' | null;

const fmt = (n: number): string => Math.floor(n).toLocaleString('en-US');
const fmtK = (n: number): string => (n >= 10000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : fmt(n));
const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;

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
  }

  private act(el: HTMLElement): void {
    const host = this.host;
    const d = el.dataset;
    switch (d.hm) {
      case 'run':
        return host.launch();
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
    this.host.ui(id ? 'open' : 'tap');
    this.host.showcase(id === 'style');
    if (id === 'goals') this.host.save.data.seen.goals = true;
    this.render();
  }

  /** RUN was pressed: the controls slide away while the camera swoops in. */
  launchOut(): void {
    this.openDrawer = null;
    this.host.showcase(false);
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
    this.bottom.innerHTML = `
      <button class="hm-run" data-hm="run"><b>${stage === 0 ? 'EXPLORE' : 'RUN'}</b><kbd>Space</kbd><i class="sheen"></i></button>
      ${
        stage === 0
          ? '<p class="hm-hint">tap or press Space to set out</p>'
          : `<nav class="hm-dock">
               <button class="hm-tab${this.openDrawer === 'goals' ? ' on' : ''}${!d.seen.goals ? ' new' : ''}" data-hm="tab" data-tab="goals">${ICON.goals}<span>GOALS</span><em>${open}</em></button>
               <button class="hm-tab${this.openDrawer === 'style' ? ' on' : ''}" data-hm="tab" data-tab="style">${ICON.style}<span>STYLE</span></button>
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
      this.drawer.innerHTML = `
        <header><h2>STYLE</h2><button class="hm-x" data-hm="close" aria-label="Close">${ICON.close}</button></header>
        <p class="hm-note">Unlock with Rank, or early with Relic Shards — you have <b>${d.shards}</b>.</p>
        <h3>CLOAK</h3><div class="hm-styles">${grid('cloak', CLOAKS, d.cloak)}</div>
        <h3>GLIDER</h3><div class="hm-styles">${grid('glider', GLIDERS, d.glider)}</div>`;
    } else this.drawer.innerHTML = '';
  }
}
