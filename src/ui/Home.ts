import { Tuning } from '../config/Tuning';
import type { RigId } from '../core/GameContext';
import { RIGS } from '../gameplay/RigSystem';
import { COLORWAYS, TRAILS, colorwayOf, cosmeticOwned, trailOf, useCosmetic, type CosmeticKind } from '../meta/Cosmetics';
import { GEAR, useGear } from '../meta/Gear';
import { DAILY_REWARD, MAX_RANK, claimDaily, missionDef, missionText } from '../meta/Missions';
import { claimStreak, menuStage, streakInfo, type MissionState, type SaveSystem } from '../meta/SaveSystem';
import type { Showcase } from '../render/MenuCameraRig';
import { BIOMES } from '../world/biomes';

export type DrawerId = 'loadout' | 'missions' | 'style';

export interface HomeHost {
  save: SaveSystem;
  rig(): RigId;
  selectRig(id: RigId): void;
  /** A colourway / trail was equipped: repaint the runner. */
  restyle(): void;
  ui(kind: 'tick' | 'buy' | 'deny'): void;
  /** RUN. */
  launch(): void;
  toggleMute(): void;
  openSettings(): void;
  /** The audio context is running (a gesture has unlocked it). */
  audioLive(): boolean;
  /** Frame the runner in the half of the screen the drawer leaves free. */
  showcase(mode: Showcase): void;
  /** Horizontal drag on the scene while a drawer is open. */
  orbit(dxPixels: number): void;
}

const fmt = (n: number): string => Math.floor(n).toLocaleString('en-US');
/** Top-bar pills stay slim: four digits in full, then 12.4K / 1.25M. */
const fmtK = (n: number): string => {
  const v = Math.floor(n);
  if (v < 10_000) return v.toLocaleString('en-US');
  return v < 1_000_000 ? `${(Math.floor(v / 100) / 10).toFixed(1)}K` : `${(Math.floor(v / 10_000) / 100).toFixed(2)}M`;
};
const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;

export function missionRow(m: MissionState, daily = false): string {
  const def = missionDef(m.id);
  const unit = def?.unit ? ` ${def.unit}` : '';
  const p = Math.min(1, m.progress / m.target);
  const num = m.done ? '✓' : `${fmt(Math.min(m.progress, m.target))}/${fmt(m.target)}${unit}`;
  return (
    `<div class="ms${m.done ? ' done' : ''}${daily ? ' daily' : ''}">` +
    `<div class="ms-t">${daily ? `<i>DAILY</i>` : ''}${missionText(m)}</div>` +
    `<div class="ms-n">${num}</div>` +
    `<div class="ms-bar"><div style="transform:scaleX(${p.toFixed(3)})"></div></div>` +
    `</div>`
  );
}

const ICON = {
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8Zm8.2 4.6.1-1.2-.1-1.2 2-1.5-2-3.4-2.3.9a8 8 0 0 0-2-1.2L15.5 3h-4l-.4 2.6a8 8 0 0 0-2 1.2l-2.3-.9-2 3.4 2 1.5L4.7 12l.1 1.2-2 1.5 2 3.4 2.3-.9a8 8 0 0 0 2 1.2l.4 2.6h4l.4-2.6a8 8 0 0 0 2-1.2l2.3.9 2-3.4-2-1.5Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  speaker: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.2L12 5.6v12.8l-4.8-3.9H4z" fill="currentColor"/><path class="mute-x" d="m15.5 9.5 5 5m0-5-5 5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  loadout: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4.5 7.2v9.6L12 21l7.5-4.2V7.2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 8.2 8.6 10v4l3.4 1.8 3.4-1.8v-4z" fill="currentColor"/></svg>',
  missions: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>',
  style: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5c-4.9 0-8.6 3.5-8.6 7.9 0 3.6 2.7 6 5.6 6 1.5 0 2 .9 2 1.8 0 .8.5 1.3 1.4 1.3 4.6 0 8.2-3.7 8.2-8.6 0-4.800-3.800-8.400-8.600-8.400Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="8.300" cy="10.200" r="1.300" fill="currentColor"/><circle cx="12.300" cy="7.800" r="1.300" fill="currentColor"/><circle cx="16.200" cy="10.400" r="1.300" fill="currentColor"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  flame: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.4 2.8c.5 3.400-2.900 4.700-2.900 8.100 0 .9.400 1.700 1 2.200-.200-1.900 1-3.100 1.900-3.800.300 2.300 2.800 3.200 2.800 6 0 2-1.500 3.400-3.400 3.400S8.200 17.300 8.200 15.300c0-.6.100-1.100.300-1.600-1.700 1-2.800 2.900-2.800 4.900 0 .9.200 1.700.600 2.400h11.400c.400-.800.600-1.600.600-2.600 0-6-5.300-7.400-5.900-15.600Z" fill="currentColor"/></svg>',
};

const RIG_SHORT: Record<RigId, string> = { aegis: 'Aegis', blink: 'Blink', pulse: 'Magnet' };

const TABS: readonly { id: DrawerId; label: string; stage: 1 | 2 }[] = [
  { id: 'loadout', label: 'LOADOUT', stage: 1 },
  { id: 'missions', label: 'MISSIONS', stage: 1 },
  { id: 'style', label: 'STYLE', stage: 2 },
];

/**
 * The home page: a thin HTML layer over the live 3D scene. Everything sits on the edges — slim
 * pills in the top corners, the emblem above the runner, RUN and the dock at the bottom — so the
 * middle of the screen is the diorama. What is shown grows with the player (`menuStage`): a first
 * launch has the emblem, RUN and two icons and nothing else.
 *
 * LOADOUT / MISSIONS / STYLE open a drawer in one half of the screen (right on desktop, the lower
 * half on a phone) and ask the camera to frame the runner in the other.
 */
export class Home {
  private readonly el: Record<string, HTMLElement> = {};
  private drawer: DrawerId | null = null;
  private touch: boolean;
  private shown = true;
  private coinsShown = -1;
  private shardsShown = -1;
  private hintTimer = 0;
  /** Pointer currently dragging the scene (orbit) and whether it has moved enough to be a drag. */
  private dragId = -1;
  private dragX = 0;
  private dragMoved = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly host: HomeHost,
    scene: HTMLElement,
  ) {
    this.touch = matchMedia('(pointer: coarse)').matches;
    root.innerHTML = `
      <div class="hm-tl">
        <div class="hm-pill rank s1" data-k="rank" title="Mission score multiplier"><b></b><span>SCORE</span></div>
        <div class="hm-pill best s1" data-k="best"><span>BEST</span><b></b></div>
        <button class="hm-pill streak s2" data-act="streak" data-k="streak"></button>
      </div>
      <div class="hm-tr">
        <div class="hm-pill coins s1" data-k="coins" title="Banked coins"><i class="coin"></i><b></b></div>
        <div class="hm-pill shards s1" data-k="shards" title="Vault Shards"><i class="shard"></i><b></b></div>
        <button class="hm-ico snd" data-act="mute" data-k="snd" aria-label="Sound">${ICON.speaker}<i class="eq"><u></u><u></u><u></u></i></button>
        <button class="hm-ico gear" data-act="settings" aria-label="Settings" title="Settings (Esc)">${ICON.gear}</button>
      </div>
      <div class="hm-emblem">
        <div class="title"><span class="v">VELOCITY</span><span class="s">SHIFT</span></div>
        <i class="kline"></i>
        <div class="sub" data-k="sub"></div>
      </div>
      <div class="hm-bottom">
        <div class="hm-rigs s1" data-k="rigs" role="group" aria-label="Tech Rig"></div>
        <button class="hm-run" data-act="run"><i class="sheen"></i><b>RUN</b></button>
        <div class="hm-hint" data-k="hint"></div>
        <div class="hm-controls s0only" data-k="controls"></div>
        <nav class="hm-dock s1" data-k="dock"></nav>
      </div>
      <aside class="hm-drawer" data-k="drawer" aria-hidden="true">
        <header><h2 data-k="dtitle"></h2><button class="hm-ico close" data-act="close" aria-label="Close">${ICON.close}</button></header>
        <div class="hm-dbody" data-k="dbody"></div>
        <div class="hm-dhint" data-k="dhint"></div>
      </aside>`;
    for (const n of root.querySelectorAll<HTMLElement>('[data-k]')) this.el[n.dataset.k!] = n;

    const act = (e: Event): void => {
      const t = e.target as HTMLElement;
      // Anything inside the page's own panels is the page's: never a swipe, never a scene drag.
      if (t.closest('.hm-tl,.hm-tr,.hm-bottom,.hm-drawer')) e.stopPropagation();
      const el = t.closest<HTMLElement>('[data-act],[data-rig],[data-mod],[data-style],[data-tab]');
      if (!el || !this.shown) return;
      e.preventDefault();
      this.press(el);
    };
    root.addEventListener('pointerdown', act);
    // Keyboard activation (Tab + Enter / Space) arrives as a click with no pointer behind it.
    root.addEventListener('click', (e) => e.detail === 0 && act(e));

    // The scene itself: with a drawer open a horizontal drag orbits the runner and a tap closes it.
    scene.addEventListener('pointerdown', (e) => {
      if (!this.shown || !this.drawer || this.dragId >= 0 || (e.target as HTMLElement).closest('.hm-drawer')) return;
      this.dragId = e.pointerId;
      this.dragX = e.clientX;
      this.dragMoved = 0;
    });
    scene.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.dragId) return;
      const dx = e.clientX - this.dragX;
      this.dragX = e.clientX;
      this.dragMoved += Math.abs(dx);
      if (this.dragMoved > 6) host.orbit(dx);
    });
    const end = (e: PointerEvent): void => {
      if (e.pointerId !== this.dragId) return;
      this.dragId = -1;
      if (this.dragMoved <= 6 && e.type === 'pointerup') this.open(null);
    };
    scene.addEventListener('pointerup', end);
    scene.addEventListener('pointercancel', end);

    // The hint follows the device actually in use.
    window.addEventListener('pointerdown', (e) => this.setTouch(e.pointerType === 'touch'), { capture: true });
    window.addEventListener('keydown', () => this.setTouch(false), { capture: true });
    matchMedia('(max-width: 760px), (orientation: portrait)').addEventListener('change', () => this.frame());
    this.render();
  }

  get openDrawer(): DrawerId | null {
    return this.drawer;
  }

  private setTouch(on: boolean): void {
    if (on === this.touch) return;
    this.touch = on;
    this.hints();
  }

  private hints(): void {
    this.el.hint.textContent = this.touch ? 'TAP TO RUN' : 'PRESS SPACE TO RUN';
    this.el.controls.innerHTML = this.touch
      ? 'SWIPE TO DODGE · JUMP · ROLL'
      : '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / ARROWS TO DODGE · JUMP · ROLL';
    this.el.dhint.textContent = this.touch ? 'DRAG THE RUNNER TO TURN' : 'DRAG THE SCENE TO TURN THE RUNNER';
  }

  private press(el: HTMLElement): void {
    const host = this.host;
    const d = el.dataset;
    if (d.act === 'run') return host.launch();
    if (d.act === 'mute') {
      host.toggleMute();
      return this.render();
    }
    if (d.act === 'settings') return host.openSettings();
    if (d.act === 'close') return this.open(null);
    if (d.act === 'streak') {
      const before = host.save.data.bank;
      const got = claimStreak(host.save.data);
      if (!got) return host.ui('tick');
      host.save.commit();
      host.ui('buy');
      this.coinsShown = before;
      this.shardsShown = host.save.data.shards - got.shards;
      return this.render();
    }
    if (d.act === 'claim') {
      const before = host.save.data.bank;
      if (claimDaily(host.save) > 0) {
        host.ui('buy');
        this.coinsShown = before;
      }
      return this.render();
    }
    if (d.tab) {
      host.ui('tick');
      return this.open(this.drawer === d.tab ? null : (d.tab as DrawerId));
    }
    if (d.rig) {
      host.selectRig(d.rig as RigId);
      host.ui('tick');
    } else if (d.mod) {
      const r = useGear(host.save, d.mod);
      host.ui(r === 'bought' ? 'buy' : r === 'poor' ? 'deny' : 'tick');
      if (r === 'poor') return this.shake(el);
      // Re-apply gear to the selected rig.
      host.selectRig(host.rig());
    } else if (d.style) {
      const [kind, id] = d.style.split(':') as [CosmeticKind, string];
      const r = useCosmetic(host.save, kind, id);
      host.ui(r === 'bought' ? 'buy' : r === 'equipped' ? 'tick' : 'deny');
      if (r === 'poor' || r === 'locked') return this.shake(el);
      host.restyle();
    }
    this.render();
  }

  private shake(el: HTMLElement): void {
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
  }

  /** Open a drawer (or close with null) and frame the runner in the free half. */
  open(id: DrawerId | null): void {
    if (id && menuStage(this.host.save.data) < (TABS.find((t) => t.id === id)?.stage ?? 1)) id = null;
    this.drawer = id;
    this.dragId = -1;
    if (id === 'missions' && !this.host.save.data.seen.missions) {
      this.host.save.data.seen.missions = true;
      this.host.save.commit();
    }
    this.frame();
    this.render();
  }

  private frame(): void {
    const narrow = matchMedia('(max-width: 760px), (orientation: portrait)').matches;
    this.host.showcase(this.drawer && this.shown ? (narrow ? 'top' : 'side') : 'none');
  }

  /** RUN pressed: every panel slides off its nearest edge (250 ms) while the camera arcs. */
  launchOut(): void {
    this.drawer = null;
    this.root.classList.remove('drawer-open');
    this.root.classList.add('launching');
    this.host.showcase('none');
  }

  /** The run has begun (or was restarted from the game-over card): the page is gone. */
  hide(): void {
    this.shown = false;
    this.drawer = null;
    this.root.classList.add('off', 'launching');
    this.root.classList.remove('drawer-open');
  }

  /**
   * Back on the home page. After a run, `earned` is what it banked: the counters start from the old
   * totals and count up into the top bar.
   */
  show(earned?: { coins: number; shards: number }): void {
    const d = this.host.save.data;
    this.shown = true;
    if (earned) {
      this.coinsShown = d.bank - earned.coins;
      this.shardsShown = d.shards - earned.shards;
    }
    this.root.classList.remove('off');
    // Next frame, so the slide-in transition runs from the off-screen state.
    void this.root.offsetWidth;
    this.root.classList.remove('launching');
    this.render();
    // One-time nudge the first time the Missions tab exists.
    window.clearTimeout(this.hintTimer);
    if (menuStage(d) >= 1 && !d.seen.missions) {
      this.root.classList.add('hint-missions');
      this.hintTimer = window.setTimeout(() => {
        this.root.classList.remove('hint-missions');
        d.seen.missions = true;
        this.host.save.commit();
      }, 5200);
    } else this.root.classList.remove('hint-missions');
  }

  /** Audio came alive / was muted elsewhere (M key, Settings). */
  syncAudio(): void {
    const s = this.host.save.data.settings;
    const snd = this.el.snd;
    const live = this.host.audioLive();
    snd.classList.toggle('muted', s.muted);
    snd.classList.toggle('live', live && !s.muted);
    snd.title = s.muted ? 'Sound off — tap to unmute (M)' : live ? 'Sound on — tap to mute (M)' : 'Sound starts on your first tap';
  }

  private count(el: HTMLElement, from: number, to: number): void {
    if (from < 0 || from === to) {
      el.textContent = fmtK(to);
      return;
    }
    const t0 = performance.now();
    const pill = el.parentElement!;
    pill.classList.remove('gain');
    void pill.offsetWidth;
    pill.classList.add('gain');
    const step = (): void => {
      const u = Math.min(1, (performance.now() - t0) / 900);
      el.textContent = fmtK(from + (to - from) * (1 - Math.pow(1 - u, 3)));
      if (u < 1 && this.shown) requestAnimationFrame(step);
      else el.textContent = fmtK(to);
    };
    step();
    // rAF is throttled in background tabs: the total must still land.
    window.setTimeout(() => (el.textContent = fmtK(to)), 1000);
  }

  /** Something that can be collected or bought right now — the only reason a pip ever shows. */
  private pips(): Record<DrawerId, boolean> {
    const d = this.host.save.data;
    return {
      loadout: GEAR.some((m) => !d.mods.owned.includes(m.id) && d.bank >= m.cost),
      missions: !!d.daily && d.daily.done && !d.daily.claimed,
      style: [...COLORWAYS, ...TRAILS].some((c) => c.cost > 0 && c.rank === 0 && !cosmeticOwned(this.host.save, c) && d.shards >= c.cost),
    };
  }

  render(): void {
    const host = this.host;
    const d = host.save.data;
    const stage = menuStage(d);
    const rig = host.rig();
    const root = this.root;
    root.dataset.stage = String(stage);
    root.classList.toggle('drawer-open', !!this.drawer);

    // Top bar
    this.el.rank.querySelector('b')!.textContent = `×${d.rank}`;
    this.el.rank.classList.toggle('max', d.rank >= MAX_RANK);
    this.el.best.querySelector('b')!.textContent = fmtK(d.best);
    this.el.best.classList.toggle('none', d.best <= 0);
    this.count(this.el.coins.querySelector('b')!, this.coinsShown, d.bank);
    this.count(this.el.shards.querySelector('b')!, this.shardsShown, d.shards);
    this.coinsShown = d.bank;
    this.shardsShown = d.shards;
    const st = streakInfo(d);
    const rw = `+${st.reward.coins}${st.reward.shards ? ` · ${st.reward.shards}◆` : ''}`;
    this.el.streak.classList.toggle('ready', st.ready);
    this.el.streak.innerHTML = `${ICON.flame}<span>DAY ${st.day}</span><b>${st.ready ? `CLAIM ${rw}` : '✓'}</b>`;
    this.el.streak.title = st.ready ? `Daily streak — day ${st.day} of 7: ${rw} coins` : `Daily streak — day ${st.day} of 7 collected. Come back tomorrow.`;
    this.syncAudio();

    // Emblem subtitle: the district the diorama (and the next run) stands in.
    const biome = Math.min(BIOMES.length - 1, Math.max(0, d.lastBiome));
    this.el.sub.textContent = `DISTRICT ${String(biome + 1).padStart(2, '0')} · ${BIOMES[biome].name.toUpperCase()}`;

    // Quick-rig strip + dock
    this.el.rigs.innerHTML = RIGS.map(
      (r, i) =>
        `<button class="hm-rig${r.id === rig ? ' on' : ''}" data-rig="${r.id}" title="${r.name} (${i + 1})" aria-pressed="${r.id === rig}">` +
        `<span class="g">${r.glyph}</span><span class="nm">${RIG_SHORT[r.id]}</span></button>`,
    ).join('');
    const pips = this.pips();
    this.el.dock.innerHTML = TABS.map(
      (t) =>
        `<button class="hm-tab${t.stage === 2 ? ' s2' : ''}${this.drawer === t.id ? ' on' : ''}" data-tab="${t.id}" aria-expanded="${this.drawer === t.id}">` +
        `${ICON[t.id]}<span>${t.label}</span>${pips[t.id] ? '<i class="pip"></i>' : ''}</button>`,
    ).join('');
    this.hints();

    // Drawer
    this.el.drawer.setAttribute('aria-hidden', String(!this.drawer));
    if (this.drawer) {
      this.el.drawer.dataset.drawer = this.drawer;
      this.el.dtitle.textContent = TABS.find((t) => t.id === this.drawer)!.label;
      const keep = this.el.dbody.scrollTop;
      this.el.dbody.innerHTML = this.drawer === 'loadout' ? this.loadoutHtml(rig) : this.drawer === 'missions' ? this.missionsHtml() : this.styleHtml();
      this.el.dbody.scrollTop = keep;
    }
  }

  private loadoutHtml(rig: RigId): string {
    const d = this.host.save.data;
    const info = RIGS.find((r) => r.id === rig)!;
    const rigs = RIGS.map(
      (r, i) =>
        `<button class="lo-rig${r.id === rig ? ' on' : ''}" data-rig="${r.id}"><span class="g">${r.glyph}</span>` +
        `<span class="nm">${r.name}</span><kbd>${i + 1}</kbd></button>`,
    ).join('');
    const mods = GEAR.filter((m) => m.rig === rig)
      .map((m) => {
        const owned = d.mods.owned.includes(m.id);
        const eq = d.mods.equipped[rig] === m.id;
        const state = eq ? 'eq' : owned ? 'own' : d.bank >= m.cost ? 'buy' : 'locked';
        const tag = eq ? 'EQUIPPED' : owned ? 'EQUIP' : `<i class="coin"></i>${fmt(m.cost)}`;
        return `<button class="lo-mod ${state}" data-mod="${m.id}"><b>${m.name}</b><span>${m.desc}</span><em>${tag}</em></button>`;
      })
      .join('');
    return `
      <div class="lo-h">TECH RIG</div>
      <div class="lo-rigs">${rigs}</div>
      <div class="lo-blurb">${info.blurb} <span>· charges every ${Tuning.rigs.chargeMetres[rig]} m</span></div>
      <div class="lo-h sm">GEAR MOD <span>one per rig · bought with banked coins</span></div>
      <div class="lo-mods">${mods}</div>`;
  }

  private missionsHtml(): string {
    const d = this.host.save.data;
    const dl = d.daily;
    const daily = dl
      ? `<div class="lo-h sm">DAILY CHALLENGE <span>resets at midnight</span></div>${missionRow(dl, true)}` +
        (dl.done
          ? dl.claimed
            ? `<div class="ms-claim done">COLLECTED <i class="coin"></i>${DAILY_REWARD}</div>`
            : `<button class="ms-claim" data-act="claim">CLAIM <i class="coin"></i>${DAILY_REWARD}</button>`
          : `<div class="ms-claim todo">REWARD <i class="coin"></i>${DAILY_REWARD}</div>`)
      : '';
    return `
      <div class="lo-h">ACTIVE SET <span class="rank">SCORE ×${d.rank}${d.rank >= MAX_RANK ? ' MAX' : ''}</span></div>
      ${d.missions.map((m) => missionRow(m)).join('')}
      <div class="lo-note">Clear all three to raise your permanent score multiplier${d.rank >= MAX_RANK ? '' : ` to ×${d.rank + 1}`}.</div>
      ${daily}`;
  }

  private styleHtml(): string {
    const d = this.host.save.data;
    const save = this.host.save;
    const wornC = colorwayOf(save).id;
    const wornT = trailOf(save).id;
    const chip = (kind: CosmeticKind, it: { id: string; name: string; cost: number; rank: number }, sw: string, worn: boolean): string => {
      const owned = cosmeticOwned(save, it);
      const state = worn ? 'eq' : owned ? 'own' : it.rank > 0 ? 'locked' : d.shards >= it.cost ? 'buy' : 'locked';
      const tag = worn ? 'ON' : owned ? 'OWNED' : it.rank > 0 ? `RANK ×${it.rank}` : `<i class="shard"></i>${it.cost}`;
      return `<button class="lo-style ${state}" data-style="${kind}:${it.id}" title="${it.name}"><i class="sw" style="background:${sw}"></i><b>${it.name}</b><em>${tag}</em></button>`;
    };
    const ways = COLORWAYS.map((c) =>
      chip('colorway', c, `linear-gradient(135deg, ${hex(c.colors.hoodie)} 0 50%, ${hex(c.colors.trim)} 50% 75%, ${hex(c.colors.pants)} 75%)`, c.id === wornC),
    ).join('');
    const trails = TRAILS.map((t) => chip('trail', t, `linear-gradient(90deg, ${hex(t.a)}, ${hex(t.b)})`, t.id === wornT)).join('');
    return `
      <div class="lo-h">COLOURWAY <span><i class="shard"></i><b>${fmt(d.shards)}</b> vault shards</span></div>
      <div class="lo-styles">${ways}</div>
      <div class="lo-h sm">TRAIL <span>scarf &amp; spark stream</span></div>
      <div class="lo-styles">${trails}</div>
      <div class="lo-note">Shards come from Flux Vaults and the daily streak. Rank styles unlock with your mission multiplier.</div>`;
  }
}
