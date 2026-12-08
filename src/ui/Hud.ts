import type { GameContext, RigId } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { RunRules } from '../gameplay/RunRules';
import { RIGS } from '../gameplay/RigSystem';
import { Tuning } from '../config/Tuning';
import type { GameEvents } from '../core/EventBus';
import { missionRow } from './Loadout';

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

const POPUP_MAX = 4;

/**
 * In-run HUD (section 5 of the brief):
 * - top-left distance; top-right score, the flow multiplier badge (pulses on every chained stunt,
 *   with a draining chain-timer) and the coin counter;
 * - bottom-centre: the curved Flux/Overdrive bar wrapped over the active rig's charge icon;
 * - centre: stunt popups (CLOSE CALL +250 …) and banners (OVERDRIVE, AEGIS SAVE);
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
  private readonly popups: HTMLDivElement;
  private readonly over: HTMLDivElement;
  private readonly sentinel: HTMLDivElement;
  private readonly sentinelTitle: HTMLDivElement;
  private readonly sentinelBar: HTMLDivElement;
  private readonly pips: HTMLElement[];
  private readonly district: HTMLDivElement;
  private readonly threat: HTMLDivElement;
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
  /** Game-over card → title loadout. */
  onLoadout: (() => void) | null = null;

  constructor(ctx: GameContext) {
    const hud = document.getElementById('hud')!;
    this.root = document.createElement('div');
    this.root.className = 'run-hud';
    this.root.innerHTML = `
      <div class="hud-dist"><span class="n">0</span><span class="u">m</span></div>
      <div class="hud-missions"></div>
      <div class="hud-tr">
        <div class="hud-score">0</div>
        <div class="hud-rank" title="Permanent mission multiplier">MISSION <b>×1</b></div>
        <div class="hud-row">
          <div class="hud-flow"><span class="x">×</span><span class="n">1</span><div class="chain"><div></div></div></div>
          <div class="hud-coins"><i class="coin"></i><span class="n">0</span></div>
        </div>
      </div>
      <div class="hud-warn"><div class="t">WARDEN ON YOUR TAIL</div><div class="bar"><div></div></div></div>
      <div class="hud-sentinel"><div class="t">SENTINEL</div><div class="bar"><div></div></div><div class="pips"><i></i><i></i><i></i></div></div>
      <div class="hud-district"></div>
      <div class="hud-threat"></div>
      <div class="hud-flash"></div>
      <div class="popups"></div>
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
    this.popups = q('.popups');
    this.sentinel = q('.hud-sentinel');
    this.sentinelTitle = q('.hud-sentinel .t');
    this.sentinelBar = q('.hud-sentinel .bar > div');
    this.pips = [...this.root.querySelectorAll<HTMLElement>('.hud-sentinel .pips i')];
    this.district = q('.hud-district');
    this.threat = q('.hud-threat');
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
    this.over.addEventListener('pointerdown', (e) => {
      if (!(e.target as HTMLElement).closest('[data-loadout]')) return;
      e.stopPropagation();
      e.preventDefault();
      this.onLoadout?.();
    });

    const bus = ctx.bus;
    bus.on('coin', () => (this.coinPulse = 1));
    bus.on('flowChange', () => (this.flowPulse = 1));
    // Stunt points float in the world (FloatingText); the HUD keeps the big banners.
    bus.on('overdrive', ({ on }) => on && this.popup('OVERDRIVE', 'smash through barriers', 'big od'));
    bus.on('shockwave', ({ source }) => this.popup(source === 'aegis' ? 'AEGIS SAVE' : 'OVERDRIVE SAVE', 'track cleared', 'big save'));
    bus.on('rigActivate', ({ rig }) => {
      const info = RIGS.find((r) => r.id === rig)!;
      this.popup(info.name.toUpperCase(), rig === 'aegis' ? 'shield armed' : rig === 'pulse' ? '2× jump · magnet' : '', 'rig');
    });
    bus.on('rigReady', () => this.rig.classList.add('ready-pop'));
    bus.on('gameOver', (r) => this.showOver(ctx, r));

    // Phase 4: districts, warp, Sentinel.
    bus.on('district', ({ index, name, tagline }) => {
      this.district.innerHTML = `<span class="n">DISTRICT ${String(index + 1).padStart(2, '0')}</span><b>${name}</b><span class="tg">${tagline}</span>`;
      this.restart(this.district, 'show');
    });
    bus.on('warp', ({ on }) => {
      if (!on) this.restart(this.flash, 'go');
    });
    bus.on('sentinel', ({ state }) => {
      if (state === 'warn') this.popup('SENTINEL INBOUND', 'grab 3 EMP cells to shoot it down', 'big threat');
      if (state === 'down') this.popup('EMP BLAST', 'sentinel destroyed', 'big save');
      if (state === 'evaded') this.popup('OUTRAN IT', 'sentinel breaks off', 'big save');
    });
    bus.on('sentinelAttack', ({ kind, telegraph }) => {
      this.threat.dataset.kind = kind;
      this.threat.textContent = kind === 'lanes' ? 'LANE LOCK — MOVE' : kind === 'low' ? 'LOW BEAM — JUMP' : 'HIGH BEAM — ROLL';
      this.threatUntil = performance.now() + telegraph * 1000 + 150;
      this.restart(this.threat, 'on');
    });
    bus.on('speedTier', ({ tier }) => this.popup(`PACE TIER ${tier + 1}`, 'permanent speed up', 'rig'));

    // Phase 5: missions.
    bus.on('runStart', () => this.showMissions(ctx, 4.5));
    bus.on('mission', ({ text, daily }) => {
      this.popup(daily ? 'DAILY CLEARED' : 'MISSION COMPLETE', daily ? `${text} · +300 coins` : text, 'mission');
      this.showMissions(ctx, 3.5);
    });
    bus.on('rankUp', ({ rank }) => {
      this.popup('RANK UP', `score multiplier ×${rank}`, 'big rankup');
      this.restart(this.rank.parentElement!, 'bump');
    });
  }

  private missionsUntil = 0;

  /** Flash the mission tracker (top-left) for `s` seconds. */
  private showMissions(ctx: GameContext, s: number): void {
    const d = ctx.save.data;
    this.missions.innerHTML = d.missions.map((m) => missionRow(m)).join('');
    this.missions.classList.add('show');
    this.missionsUntil = performance.now() + s * 1000;
  }

  /** Short centre notice (mute toggle etc.). */
  notice(title: string, sub = ''): void {
    this.popup(title, sub, 'rig');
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
    this.popups.textContent = '';
    this.setOd(false);
    this.shownSentinel = '';
    this.shownCells = -1;
    this.sentinel.className = 'hud-sentinel';
    this.district.classList.remove('show');
    this.threat.classList.remove('on');
    this.missions.classList.remove('show');
    this.shownRank = -1;
  }

  /** Stunt / banner popup; at most POPUP_MAX on screen (oldest dropped). */
  private popup(title: string, sub: string, cls: string): void {
    while (this.popups.childElementCount >= POPUP_MAX) this.popups.firstElementChild!.remove();
    const el = document.createElement('div');
    el.className = `pp ${cls}`;
    el.innerHTML = `<b>${title}</b>${sub ? `<span>${sub}</span>` : ''}`;
    el.addEventListener('animationend', () => el.remove(), { once: true });
    this.popups.appendChild(el);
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
      </div>
      <div class="go-missions"><div class="k">missions progressed</div>${ms || '<div class="gm none">No mission progress this run.</div>'}</div>
      ${rigPickerHtml(ctx.run.rig)}
      <div class="go-prompt">Press <kbd>Space</kbd> or tap to run again · <button class="go-loadout" data-loadout>Loadout <kbd>L</kbd></button></div>`;
    this.over.classList.remove('hidden');
  }

  /** Re-highlight the chips (rig changed by keyboard on the game-over card). */
  syncRig(id: RigId): void {
    syncRigPicker(this.over, id);
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const show = run.phase === 'running' || run.phase === 'dead' || run.phase === 'paused';
    this.root.style.display = show ? '' : 'none';
    if (!show) return;
    if (run.rank !== this.shownRank) {
      this.shownRank = run.rank;
      this.rank.textContent = `×${run.rank}`;
    }
    if (this.missionsUntil && performance.now() > this.missionsUntil) {
      this.missionsUntil = 0;
      this.missions.classList.remove('show');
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
    if (this.threat.classList.contains('on') && (performance.now() > this.threatUntil || run.sentinel !== 'engaged')) this.threat.classList.remove('on');

    const left = run.phase === 'running' ? RunRules.chaseLeft(ctx) : 0;
    const on = left > 0;
    if (on !== this.warnOn) {
      this.warnOn = on;
      this.warn.classList.toggle('on', on);
    }
    if (on) this.warnBar.style.transform = `scaleX(${left / Tuning.stumble.window})`;
  }
}
