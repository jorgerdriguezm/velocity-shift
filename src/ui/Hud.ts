import type { GameContext, RigId } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { RunRules } from '../gameplay/RunRules';
import { RIGS } from '../gameplay/RigSystem';
import { Tuning } from '../config/Tuning';
import type { GameEvents } from '../core/EventBus';
import { missionRow } from './Home';

/** Rig chips (title + game-over card). Clicking one selects it without starting a run. */
export function rigPickerHtml(current: RigId): string {
  return `<div class="rig-pick">${RIGS.map(
    (r, i) =>
      `<button class="rig-chip${r.id === current ? ' on' : ''}" data-rig="${r.id}" title="${r.blurb}">` +
      `<span class="g">${r.glyph}</span><span class="nm">${r.name}</span><kbd>${i + 1}</kbd></button>`,
  ).join('')}</div>`;
}

export function wireRigPicker(root: HTMLElement, pick: (id: RigId) => void): void {
  const stop = (e: Event): void => e.stopPropagation();
  root.addEventListener('pointerdown', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.rig-chip');
    if (!b) return;
    stop(e);
    e.preventDefault();
    pick(b.dataset.rig as RigId);
  });
}

export function syncRigPicker(root: ParentNode, current: RigId): void {
  root.querySelectorAll<HTMLElement>('.rig-chip').forEach((b) => b.classList.toggle('on', b.dataset.rig === current));
}

/** One banner at a time. Higher `pri` jumps the queue and cuts a lesser banner short. */
interface Toast {
  title: string;
  sub: string;
  cls: string;
  pri: number;
  /** Seconds on screen. */
  dur: number;
}
const TOAST_MAX = 5;

/**
 * In-run HUD (section 5 of the brief):
 * - top-left distance; top-right score, the flow multiplier badge (pulses on every chained stunt,
 *   with a draining chain-timer) and the coin counter;
 * - bottom-centre: the curved Flux/Overdrive bar wrapped over the active rig's charge icon;
 * - banners (MISSION COMPLETE, OVERDRIVE, AEGIS SAVE, FLUX VAULT…) go through ONE priority toast
 *   slot high on the screen: never stacked, never over the centre lane. Stunt points float in
 *   the world (FloatingText);
 * - missions: a compact corner chip; it unfolds into the full list at run start / on completion,
 *   and always stays folded during a Sentinel fight;
 * - Sentinel attacks: a lane-lock icon in the top bar (the telegraph itself is on the track);
 * - game-over card: Score, Best, Peak Combo (+ distance, coins, close calls) and the rig picker.
 * DOM writes only when a displayed value changes.
 */
export class Hud implements System {
  readonly name = 'hud';
  private readonly root: HTMLDivElement;
  private readonly dist: HTMLSpanElement;
  private readonly score: HTMLDivElement;
  private readonly flow: HTMLDivElement;
  private readonly flowN: HTMLSpanElement;
  private readonly chainBar: HTMLDivElement;
  private readonly coins: HTMLSpanElement;
  private readonly warn: HTMLDivElement;
  private readonly warnBar: HTMLDivElement;
  private readonly fluxArc: SVGPathElement;
  private readonly fluxWrap: HTMLDivElement;
  private readonly rig: HTMLDivElement;
  private readonly rigRing: HTMLDivElement;
  private readonly rigGlyph: HTMLSpanElement;
  private readonly toastEl: HTMLDivElement;
  private readonly toasts: Toast[] = [];
  private toastCur: Toast | null = null;
  private toastUntil = 0;
  private readonly chip: HTMLDivElement;
  private readonly chipN: HTMLElement;
  private readonly chipBar: HTMLElement;
  private chipText = '';
  private chipAt = 0;
  private readonly lock: HTMLDivElement;
  private readonly lockCells: HTMLElement[];
  private readonly lockLabel: HTMLElement;
  private readonly shardChip: HTMLDivElement;
  private readonly shardN: HTMLElement;
  private shownShards = -1;
  private readonly over: HTMLDivElement;
  private readonly sentinel: HTMLDivElement;
  private readonly sentinelTitle: HTMLDivElement;
  private readonly sentinelBar: HTMLDivElement;
  private readonly pips: HTMLElement[];
  private readonly flash: HTMLDivElement;
  private readonly rank: HTMLElement;
  private readonly missions: HTMLDivElement;
  private shownRank = -1;
  private shownSentinel = '';
  private shownCells = -1;
  private threatUntil = 0;
  private shownDist = -1;
  private shownScore = -1;
  private shownCoins = -1;
  private shownFlow = -1;
  private shownFlux = -1;
  private shownRig = '';
  private shownCharge = -1;
  private shownRigState = '';
  private warnOn = false;
  private odOn = false;
  private coinPulse = 0;
  private flowPulse = 0;
  /** Called when the player picks a rig on the game-over card. */
  onPickRig: ((id: RigId) => void) | null = null;
  /** Game-over card: PLAY AGAIN (primary) and HOME (secondary). */
  onAgain: (() => void) | null = null;
  onHome: (() => void) | null = null;
  private readonly fps: HTMLDivElement;
  private fpsOn = false;
  private fpsFrames = 0;
  private fpsTime = 0;

  constructor(ctx: GameContext) {
    const hud = document.getElementById('hud')!;
    this.root = document.createElement('div');
    this.root.className = 'run-hud';
    this.root.innerHTML = `
      <div class="hud-dist"><span class="n">0</span><span class="u">m</span></div>
      <div class="hud-mchip" title="Missions"><i>◈</i><span class="n">0/3</span><div class="bar"><div></div></div></div>
      <div class="hud-missions"></div>
      <div class="hud-tr">
        <div class="hud-score">0</div>
        <div class="hud-rank" title="Permanent mission multiplier">MISSION <b>×1</b></div>
        <div class="hud-row">
          <div class="hud-flow"><span class="x">×</span><span class="n">1</span><div class="chain"><div></div></div></div>
          <div class="hud-coins"><i class="coin"></i><span class="n">0</span></div>
        </div>
        <div class="hud-shards"><i class="shard"></i><span class="n">0</span></div>
      </div>
      <div class="hud-warn"><div class="t">WARDEN ON YOUR TAIL</div><div class="bar"><div></div></div></div>
      <div class="hud-sentinel"><div class="t">SENTINEL</div><div class="bar"><div></div></div><div class="pips"><i></i><i></i><i></i></div>
        <div class="lock"><span><i></i><i></i><i></i></span><b></b></div></div>
      <div class="hud-flash"></div>
      <div class="hud-toast"></div>
      <div class="hud-flux">
        <svg viewBox="0 0 200 74" aria-hidden="true">
          <defs>
            <linearGradient id="fluxGrad" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stop-color="#3ff7ff"/><stop offset="0.6" stop-color="#9d7bff"/><stop offset="1" stop-color="#ff3fa4"/>
            </linearGradient>
          </defs>
          <path class="track" d="M30 66 A112 112 0 0 1 170 66" pathLength="100"/>
          <path class="fill" d="M30 66 A112 112 0 0 1 170 66" pathLength="100"/>
        </svg>
        <div class="flux-label">FLUX</div>
        <div class="hud-rig"><div class="ring"></div><span class="g"></span><kbd>Space</kbd></div>
      </div>`;
    hud.appendChild(this.root);
    const q = <T extends Element>(s: string): T => this.root.querySelector<T>(s)!;
    this.dist = q('.hud-dist .n');
    this.score = q('.hud-score');
    this.flow = q('.hud-flow');
    this.flowN = q('.hud-flow .n');
    this.chainBar = q('.hud-flow .chain > div');
    this.coins = q('.hud-coins .n');
    this.warn = q('.hud-warn');
    this.warnBar = q('.hud-warn .bar > div');
    this.fluxArc = q('.hud-flux .fill');
    this.fluxWrap = q('.hud-flux');
    this.rig = q('.hud-rig');
    this.rigRing = q('.hud-rig .ring');
    this.rigGlyph = q('.hud-rig .g');
    this.toastEl = q('.hud-toast');
    this.chip = q('.hud-mchip');
    this.chipN = q('.hud-mchip .n');
    this.chipBar = q('.hud-mchip .bar > div');
    this.lock = q('.hud-sentinel .lock');
    this.lockCells = [...this.root.querySelectorAll<HTMLElement>('.hud-sentinel .lock span i')];
    this.lockLabel = q('.hud-sentinel .lock b');
    this.shardChip = q('.hud-shards');
    this.shardN = q('.hud-shards .n');
    this.sentinel = q('.hud-sentinel');
    this.sentinelTitle = q('.hud-sentinel .t');
    this.sentinelBar = q('.hud-sentinel .bar > div');
    this.pips = [...this.root.querySelectorAll<HTMLElement>('.hud-sentinel .pips i')];
    this.flash = q('.hud-flash');
    this.rank = q('.hud-rank b');
    this.missions = q('.hud-missions');

    this.over = document.createElement('div');
    this.over.className = 'gameover hidden';
    hud.appendChild(this.over);
    wireRigPicker(this.over, (id) => {
      this.onPickRig?.(id);
      syncRigPicker(this.over, id);
    });
    const act = (e: Event): void => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-go]');
      if (!el) return;
      e.stopPropagation();
      e.preventDefault();
      if (el.dataset.go === 'home') this.onHome?.();
      else this.onAgain?.();
    };
    this.over.addEventListener('pointerdown', act);
    // Keyboard activation (Tab + Enter) arrives as a click with no pointer behind it.
    this.over.addEventListener('click', (e) => e.detail === 0 && act(e));
    this.fps = document.createElement('div');
    this.fps.className = 'hud-fps';
    hud.appendChild(this.fps);

    const bus = ctx.bus;
    bus.on('coin', () => (this.coinPulse = 1));
    bus.on('flowChange', () => (this.flowPulse = 1));
    // Stunt points float in the world (FloatingText); banners go through the toast queue.
    bus.on('overdrive', ({ on }) => on && this.toast('OVERDRIVE', 'smash through barriers', 'od', 5, 1.3));
    bus.on('shockwave', ({ source }) => this.toast(source === 'aegis' ? 'AEGIS SAVE' : 'OVERDRIVE SAVE', 'track cleared', 'save', 5, 1.2));
    bus.on('rigActivate', ({ rig }) => {
      const info = RIGS.find((r) => r.id === rig)!;
      this.toast(info.name.toUpperCase(), rig === 'aegis' ? 'shield armed' : rig === 'pulse' ? '2× jump · magnet' : '', 'rig', 1, 0.8);
    });
    bus.on('rigReady', () => this.rig.classList.add('ready-pop'));
    bus.on('gameOver', (r) => this.showOver(ctx, r));

    // Districts, warp, Sentinel.
    bus.on('district', ({ index, name, tagline }) => {
      // Through the same single toast slot as every other banner, so nothing can stack on it.
      this.toast(name.toUpperCase(), `district ${String(index + 1).padStart(2, '0')} · ${tagline}`, 'district', 2, 2.2);
    });
    bus.on('warp', ({ on }) => {
      if (!on) this.restart(this.flash, 'go');
    });
    bus.on('sentinel', ({ state }) => {
      if (state === 'warn') this.toast('SENTINEL INBOUND', 'grab 3 EMP cells to overload it', 'threat', 4, 1.6);
      if (state === 'down') this.toast('EMP OVERLOAD', 'sentinel destroyed · overdrive!', 'emp', 5, 1.5);
      if (state === 'evaded') this.toast('OUTRAN IT', 'sentinel breaks off', 'save', 4, 1.2);
    });
    // The lane-lock telegraph is on the track (crimson warning rails); the HUD only mirrors it as a
    // small icon in the Sentinel bar — nothing over the centre of the screen.
    bus.on('sentinelAttack', ({ kind, lanes, telegraph }) => {
      this.lock.dataset.kind = kind;
      this.lockCells.forEach((c, i) => c.classList.toggle('hit', kind !== 'lanes' || lanes.includes(i)));
      this.lockLabel.textContent = kind === 'lanes' ? 'MOVE' : kind === 'low' ? 'JUMP' : 'ROLL';
      this.threatUntil = performance.now() + telegraph * 1000 + 150;
      this.restart(this.lock, 'on');
    });
    bus.on('speedTier', ({ tier }) => this.toast(`PACE TIER ${tier + 1}`, 'permanent speed up', 'rig', 2, 1.1));

    // Split Gates / Flux Vault / parkour callouts.
    bus.on('splitGate', ({ route }) =>
      route === 'vault' ? this.toast('FLUX VAULT', '×3 coins · rapid flux · shards', 'vault', 3, 1.3) : this.toast('EXPRESS LINE', 'steady pace', 'express', 1, 0.8),
    );
    bus.on('vaultEnd', ({ cleared, coins, shards }) => cleared && this.toast('VAULT CLEARED', `+${coins} coins · +${shards} shard${shards === 1 ? '' : 's'}`, 'vault', 3, 1.3));
    bus.on('trick', ({ name, flow }) => this.toast(`${name} ×${flow}`, 'wall run ▸ grind ▸ roof drop', 'trick', 1, 0.85));

    // Missions.
    bus.on('runStart', () => this.showMissions(ctx, 4.5));
    bus.on('mission', ({ text, daily }) => {
      this.toast(daily ? 'DAILY CLEARED' : 'MISSION COMPLETE', daily ? `${text} · +300 coins` : text, 'mission', 3, 1.6);
      this.showMissions(ctx, 3.5);
    });
    bus.on('rankUp', ({ rank }) => {
      this.toast('RANK UP', `score multiplier ×${rank}`, 'rankup', 4, 1.5);
      this.restart(this.rank.parentElement!, 'bump');
    });
  }

  private missionsUntil = 0;

  /**
   * Unfold the mission list (top-left) for `s` seconds. During a Sentinel fight it stays folded —
   * the corner chip just pulses — so nothing covers the track while you're being shot at.
   */
  private showMissions(ctx: GameContext, s: number): void {
    this.syncChip(ctx, true);
    const boss = ctx.run.sentinel === 'warn' || ctx.run.sentinel === 'engaged';
    if (boss) {
      this.restart(this.chip, 'pulse');
      return;
    }
    const d = ctx.save.data;
    this.missions.innerHTML = d.missions.map((m) => missionRow(m)).join('');
    this.missions.classList.add('show');
    this.chip.classList.add('folded');
    this.missionsUntil = performance.now() + s * 1000;
  }

  private foldMissions(): void {
    this.missionsUntil = 0;
    this.missions.classList.remove('show');
    this.chip.classList.remove('folded');
  }

  /** Corner chip: missions done, and a bar for the one closest to completion. */
  private syncChip(ctx: GameContext, force = false): void {
    const now = performance.now();
    if (!force && now < this.chipAt) return;
    this.chipAt = now + 500;
    const ms = ctx.save.data.missions;
    let done = 0;
    let best = 0;
    for (let i = 0; i < ms.length; i++) {
      if (ms[i].done) done++;
      else best = Math.max(best, Math.min(1, ms[i].progress / ms[i].target));
    }
    const text = `${done}/${ms.length}|${best.toFixed(2)}`;
    if (text === this.chipText) return;
    this.chipText = text;
    this.chipN.textContent = `${done}/${ms.length}`;
    this.chipBar.style.transform = `scaleX(${best.toFixed(3)})`;
  }

  /** Short notice (mute toggle etc.). */
  notice(title: string, sub = ''): void {
    this.toast(title, sub, 'rig', 2, 0.9);
  }

  /** Restart a CSS animation class on an element. */
  private restart(el: HTMLElement, cls: string): void {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  reset(): void {
    this.over.classList.add('hidden');
    this.shownDist = this.shownScore = this.shownCoins = this.shownFlow = this.shownFlux = this.shownCharge = -1;
    this.shownRig = this.shownRigState = '';
    this.toasts.length = 0;
    this.toastCur = null;
    this.toastUntil = 0;
    this.toastEl.className = 'hud-toast';
    this.shownShards = -1;
    this.chipText = '';
    this.chipAt = 0;
    this.setOd(false);
    this.shownSentinel = '';
    this.shownCells = -1;
    this.sentinel.className = 'hud-sentinel';
    this.lock.classList.remove('on');
    this.foldMissions();
    this.shownRank = -1;
  }

  /**
   * Priority Toast Queue. Exactly one banner is on screen at a time, in a slot high above the
   * track. A more important banner cuts the current one short; equal or lesser ones wait their
   * turn (most important first). Duplicates are dropped; when the queue is full the least
   * important entry goes.
   */
  private toast(title: string, sub: string, cls: string, pri: number, dur = 1.2): void {
    if (this.toastCur?.title === title) return;
    const q = this.toasts;
    for (let i = 0; i < q.length; i++) if (q[i].title === title) return;
    let at = q.length;
    while (at > 0 && q[at - 1].pri < pri) at--;
    q.splice(at, 0, { title, sub, cls, pri, dur });
    if (q.length > TOAST_MAX) q.length = TOAST_MAX;
    if (this.toastCur && pri > this.toastCur.pri) this.toastUntil = 0;
  }

  private pumpToasts(now: number): void {
    if (now < this.toastUntil) return;
    const next = this.toasts.shift() ?? null;
    if (!next) {
      if (this.toastCur) {
        this.toastCur = null;
        this.toastEl.classList.remove('on');
      }
      return;
    }
    this.toastCur = next;
    this.toastUntil = now + next.dur * 1000;
    this.toastEl.innerHTML = `<b>${next.title}</b>${next.sub ? `<span>${next.sub}</span>` : ''}`;
    this.toastEl.className = `hud-toast ${next.cls}`;
    void this.toastEl.offsetWidth;
    this.toastEl.classList.add('on');
  }

  private setOd(on: boolean): void {
    if (on === this.odOn) return;
    this.odOn = on;
    this.root.classList.toggle('od', on);
  }

  private showOver(ctx: GameContext, r: GameEvents['gameOver']): void {
    const caught = ctx.run.deathCause === 'caught';
    const fmt = (n: number): string => Math.floor(n).toLocaleString('en-US');
    const ms = r.missions
      .map(
        (m) =>
          `<div class="gm${m.done ? ' done' : ''}${m.fresh ? ' fresh' : ''}"><span class="t">${m.daily ? '<i>DAILY</i>' : ''}${m.text}</span>` +
          `<span class="n">${m.done ? (m.fresh ? 'DONE!' : '✓') : `${fmt(m.from)} → ${fmt(m.to)} / ${fmt(m.target)}${m.unit ? ` ${m.unit}` : ''}`}</span>` +
          `<span class="bar"><i style="transform:scaleX(${Math.min(1, m.from / m.target).toFixed(3)})"></i><b style="transform:scaleX(${Math.min(1, m.to / m.target).toFixed(3)})"></b></span></div>`,
      )
      .join('');
    this.over.innerHTML = `
      <div class="go-title">${caught ? 'CAUGHT' : 'WIPEOUT'}</div>
      <div class="go-sub">${caught ? 'The Warden got you.' : 'Head-on into a train.'}</div>
      <div class="go-score"><span class="k">score</span><span class="v">${fmt(r.score)}</span>${r.newBest ? '<b>NEW BEST</b>' : r.place >= 0 ? `<b>#${r.place + 1} RUN</b>` : ''}</div>
      <div class="go-stats">
        <div><span class="k">best</span><span class="v">${fmt(r.best)}</span></div>
        <div><span class="k">peak combo</span><span class="v">×${r.peakFlow}</span></div>
        <div><span class="k">mission ×</span><span class="v">×${r.rank}${r.rankedUp ? '<b>RANK UP</b>' : ''}</span></div>
        <div><span class="k">distance</span><span class="v">${fmt(r.distance)} m</span></div>
        <div><span class="k">coins</span><span class="v">+${r.coins}<b>${fmt(r.bank)} banked</b></span></div>
        <div><span class="k">close calls</span><span class="v">${r.closeCalls}</span></div>
        <div><span class="k">vault shards</span><span class="v">+${ctx.run.shards}<b>${fmt(ctx.save.data.shards)} banked</b></span></div>
      </div>
      <div class="go-missions"><div class="k">missions progressed</div>${ms || '<div class="gm none">No mission progress this run.</div>'}</div>
      ${rigPickerHtml(ctx.run.rig)}
      <div class="go-actions">
        <button class="go-again" data-go="again">PLAY AGAIN<span><kbd>Space</kbd> / <kbd>R</kbd></span></button>
        <button class="go-home" data-go="home">HOME<span><kbd>H</kbd></span></button>
      </div>`;
    this.over.classList.remove('hidden');
  }

  /** Settings → live FPS counter. */
  showFps(on: boolean): void {
    this.fpsOn = on;
    this.fps.classList.toggle('on', on);
  }

  /** Re-highlight the chips (rig changed by keyboard on the game-over card). */
  syncRig(id: RigId): void {
    syncRigPicker(this.over, id);
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    if (this.fpsOn) {
      this.fpsFrames++;
      this.fpsTime += t.realDt;
      if (this.fpsTime >= 0.5) {
        this.fps.textContent = `${Math.round(this.fpsFrames / this.fpsTime)} FPS`;
        this.fpsFrames = 0;
        this.fpsTime = 0;
      }
    }
    const show = run.phase === 'running' || run.phase === 'dead' || run.phase === 'paused';
    this.root.style.display = show ? '' : 'none';
    if (!show) return;
    if (run.rank !== this.shownRank) {
      this.shownRank = run.rank;
      this.rank.textContent = `×${run.rank}`;
    }
    const nowMs = performance.now();
    const boss = run.sentinel === 'warn' || run.sentinel === 'engaged';
    if (this.missionsUntil && (nowMs > this.missionsUntil || boss)) this.foldMissions();
    this.syncChip(ctx);
    this.pumpToasts(nowMs);
    if (run.shards !== this.shownShards) {
      this.shownShards = run.shards;
      this.shardN.textContent = String(run.shards);
      this.shardChip.classList.toggle('on', run.shards > 0);
    }
    const d = Math.floor(run.distance);
    if (d !== this.shownDist) {
      this.shownDist = d;
      this.dist.textContent = String(d);
    }
    const sc = Math.floor(run.score);
    if (sc !== this.shownScore) {
      this.shownScore = sc;
      this.score.textContent = sc.toLocaleString('en-US');
    }
    if (run.coins !== this.shownCoins) {
      this.shownCoins = run.coins;
      this.coins.textContent = String(run.coins);
    }
    if (this.coinPulse > 0) {
      this.coinPulse = Math.max(0, this.coinPulse - t.realDt * 6);
      this.coins.style.transform = `scale(${1 + this.coinPulse * 0.25})`;
    }

    // Flow badge: tier colour via data attribute, pulse on each chained stunt, chain timer bar.
    if (run.flow !== this.shownFlow) {
      this.shownFlow = run.flow;
      this.flowN.textContent = String(run.flow);
      this.flow.dataset.flow = String(run.flow);
    }
    if (this.flowPulse > 0) {
      this.flowPulse = Math.max(0, this.flowPulse - t.realDt * 4);
      const k = this.flowPulse;
      this.flow.style.transform = `scale(${1 + k * k * 0.35})`;
    }
    this.chainBar.style.transform = `scaleX(${run.chain > 0 ? Math.max(0, run.chainLeft / Tuning.flux.chainWindow) : 0})`;

    // Flux arc (quantised to 0.5% to keep style writes rare).
    const fx = Math.round(run.flux * 200) / 200;
    if (fx !== this.shownFlux) {
      this.shownFlux = fx;
      this.fluxArc.style.strokeDashoffset = String(100 - fx * 100);
      this.fluxWrap.classList.toggle('full', fx >= 0.999 && run.overdrive <= 0);
    }
    this.setOd(run.overdrive > 0);

    // Rig icon: charge ring (conic), ready glow, armed / active states.
    if (run.rig !== this.shownRig) {
      this.shownRig = run.rig;
      this.rigGlyph.textContent = RIGS.find((r) => r.id === run.rig)!.glyph;
      this.rig.dataset.rig = run.rig;
    }
    const armed = run.shield || run.magnet > 0;
    const ring = armed ? run.rigActive : run.rigCharge;
    const ch = Math.round(ring * 100) / 100;
    if (ch !== this.shownCharge) {
      this.shownCharge = ch;
      this.rigRing.style.setProperty('--p', String(ch));
    }
    const state = armed ? 'active' : run.rigCharge >= 1 ? 'ready' : 'charging';
    if (state !== this.shownRigState) {
      this.shownRigState = state;
      this.rig.dataset.state = state;
      if (state !== 'ready') this.rig.classList.remove('ready-pop');
    }

    // Sentinel bar: encounter progress + EMP cell pips.
    const sp = run.sentinel === 'warn' || run.sentinel === 'engaged' ? run.sentinel : '';
    if (sp !== this.shownSentinel) {
      this.shownSentinel = sp;
      this.sentinel.className = `hud-sentinel${sp ? ` on ${sp}` : ''}`;
      this.sentinelTitle.textContent = sp === 'warn' ? 'SENTINEL INBOUND' : 'SENTINEL';
    }
    if (sp) {
      this.sentinelBar.style.transform = `scaleX(${1 - run.encounter})`;
      if (run.cells !== this.shownCells) {
        this.shownCells = run.cells;
        this.pips.forEach((p, i) => p.classList.toggle('got', i < run.cells));
      }
    }
    if (this.lock.classList.contains('on') && (nowMs > this.threatUntil || run.sentinel !== 'engaged')) this.lock.classList.remove('on');

    const left = run.phase === 'running' ? RunRules.chaseLeft(ctx) : 0;
    const on = left > 0;
    if (on !== this.warnOn) {
      this.warnOn = on;
      this.warn.classList.toggle('on', on);
    }
    if (on) this.warnBar.style.transform = `scaleX(${left / Tuning.stumble.window})`;
  }
}
