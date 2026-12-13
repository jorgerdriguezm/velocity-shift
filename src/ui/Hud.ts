import { Tuning } from '../config/Tuning';
import type { Game } from '../core/Game';
import type { FrameTime, GameContext, System } from '../core/Types';
import { MAX_RANK } from '../meta/Goals';
import { Ob } from '../world/Obstacles';
import { ZONES } from '../world/Zones';

const fmt = (n: number): string => Math.floor(n).toLocaleString('en-US');

const CAUSE: Record<string, string> = {
  crash: 'CRASHED',
  caught: 'CAUGHT BY THE GUARDIAN',
  fall: 'LOST TO THE CANYON',
  poison: 'POISON MIST',
};

/**
 * The in-run HUD and the results card. It is plain DOM over the canvas, and it only touches the
 * DOM when a value actually changes — numbers refresh ten times a second, not every frame.
 */
export class Hud implements System {
  readonly name = 'hud';
  private readonly run: HTMLElement;
  private readonly dist: HTMLElement;
  private readonly score: HTMLElement;
  private readonly coins: HTMLElement;
  private readonly relics: HTMLElement;
  private readonly flow: HTMLElement;
  private readonly flowN: HTMLElement;
  private readonly flowBar: HTMLElement;
  private readonly dash: HTMLElement;
  private readonly glide: HTMLElement;
  private readonly glideBar: HTMLElement;
  private readonly toast: HTMLElement;
  private readonly warn: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly fps: HTMLElement;
  private readonly over: HTMLElement;
  private readonly rankEl: HTMLElement;
  // Last values written (so unchanged values cost nothing).
  private vDist = -1;
  private vScore = -1;
  private vCoins = -1;
  private vRelics = -1;
  private vFlow = 0;
  private vBar = -1;
  private vDash = -1;
  private vGlide = -1;
  private vWarn = -1;
  private vShown = false;
  private slow = 0;
  private toastT = 0;
  private hintT = 0;
  private hintKey = '';
  private countT = -1;
  private countTo = 0;
  private fpsT = 0;

  constructor(
    root: HTMLElement,
    private readonly game: Game,
  ) {
    root.innerHTML = `
      <div class="run-hud off">
        <div class="hud-tl">
          <div class="hud-dist"><b>0</b><i>m</i></div>
          <div class="hud-score">0</div>
        </div>
        <div class="hud-tr">
          <span class="hud-rank">×1</span>
          <span class="hud-coins"><i></i><b>0</b></span>
          <span class="hud-relics"><i></i><b>0</b></span>
          <button class="hud-pause" aria-label="Pause"><i></i><i></i></button>
        </div>
        <div class="hud-flow" data-flow="1"><span>FLOW</span><b>×1</b><u><s></s></u></div>
        <div class="hud-bl">
          <div class="hud-dash" title="Dash-Shatter"><i></i><span>DASH</span></div>
          <div class="hud-glide"><span>GLIDE</span><u><s></s></u></div>
        </div>
        <div class="hud-warn"><span>GUARDIAN CLOSE</span></div>
        <div class="hud-toast"></div>
        <div class="hud-hint"></div>
      </div>
      <div class="hud-fps"></div>
      <div class="gameover hidden" role="dialog" aria-label="Run results"></div>`;
    const q = (sel: string): HTMLElement => root.querySelector(sel) as HTMLElement;
    this.run = q('.run-hud');
    this.dist = q('.hud-dist b');
    this.score = q('.hud-score');
    this.coins = q('.hud-coins b');
    this.relics = q('.hud-relics b');
    this.rankEl = q('.hud-rank');
    this.flow = q('.hud-flow');
    this.flowN = q('.hud-flow b');
    this.flowBar = q('.hud-flow s');
    this.dash = q('.hud-dash');
    this.glide = q('.hud-glide');
    this.glideBar = q('.hud-glide s');
    this.toast = q('.hud-toast');
    this.warn = q('.hud-warn');
    this.hint = q('.hud-hint');
    this.fps = q('.hud-fps');
    this.over = q('.gameover');

    q('.hud-pause').addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      game.togglePause();
    });
    const act = (e: Event): void => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-go]');
      if (!el) return;
      e.stopPropagation();
      e.preventDefault();
      if (el.dataset.go === 'again') game.restart();
      else game.home();
    };
    this.over.addEventListener('pointerdown', act);
    this.over.addEventListener('click', (e) => e.detail === 0 && act(e));

    const bus = game.bus;
    bus.on('runStart', () => {
      this.over.classList.add('hidden');
      this.rankEl.textContent = `×${game.run.rank}`;
      this.say(ZONES[0].name, ZONES[0].tagline);
    });
    bus.on('home', () => this.over.classList.add('hidden'));
    bus.on('zone', (e) => this.say(ZONES[e.mist ? 1 : 0].name, ZONES[e.mist ? 1 : 0].tagline));
    bus.on('nearMiss', () => this.say('NEAR MISS', ''));
    bus.on('split', (e) => this.say(e.route === 'wilds' ? 'WILDS SHORTCUT' : 'SAFE STONE PATH', e.route === 'wilds' ? 'relic ahead' : ''));
    bus.on('relic', () => this.say('ANCIENT RELIC', '+3 relic shards · flow surge'));
    bus.on('goal', (e) => this.say('GOAL COMPLETE', e.text));
    bus.on('shatter', (e) => this.say(e.kind === Ob.Drone ? 'DRONE SLICED' : 'SHATTERED', ''));
    bus.on('flow', (e) => {
      if (e.up) this.say(`FLOW ×${e.flow}`, '');
    });
    bus.on('stumble', () => this.say('STUMBLE', 'the Guardian is on you'));
    // Teach the two hold / press moves the first few times they matter.
    bus.on('bounce', () => {
      if (game.save.data.runsCompleted < 3) this.tip('glide', game.rc.isTouch ? 'KEEP HOLDING after the swipe to GLIDE' : 'HOLD ↑ / W in the air to GLIDE');
    });
    bus.on('gameOver', (r) => this.results(r));
  }

  private say(title: string, sub: string): void {
    this.toast.innerHTML = sub ? `<b>${title}</b><span>${sub}</span>` : `<b>${title}</b>`;
    this.toast.classList.remove('show');
    void this.toast.offsetWidth;
    this.toast.classList.add('show');
    this.toastT = 1.7;
  }

  private tip(key: string, text: string): void {
    if (this.hintKey === key && this.hintT > 0) return;
    this.hintKey = key;
    this.hint.textContent = text;
    this.hint.classList.add('show');
    this.hintT = 2.6;
  }

  private results(r: { distance: number; coins: number; relics: number; score: number; best: number; newBest: boolean; peakFlow: number; cause: string; goals: { text: string; progress: number; target: number; done: boolean }[]; rank: number; rankedUp: boolean }): void {
    const goals = r.goals
      .map(
        (g) => `<li class="${g.done ? 'done' : ''}"><span>${g.text}</span><em>${g.done ? '✓' : `${fmt(g.progress)} / ${fmt(g.target)}`}</em><u><s style="width:${Math.round(Math.min(1, g.progress / g.target) * 100)}%"></s></u></li>`,
      )
      .join('');
    this.over.innerHTML = `
      <div class="go-card">
        <div class="go-cause">${CAUSE[r.cause] ?? 'RUN OVER'}</div>
        <div class="go-score"><b>0</b>${r.newBest ? '<span class="go-best">NEW BEST</span>' : `<span class="go-prev">best ${fmt(r.best)}</span>`}</div>
        <div class="go-stats">
          <div><b>${fmt(r.distance)} m</b><span>distance</span></div>
          <div><b>${fmt(r.coins)}</b><span>sun-coins</span></div>
          <div><b>${fmt(r.relics)}</b><span>relics</span></div>
          <div><b>×${r.peakFlow}</b><span>peak flow</span></div>
        </div>
        <ul class="go-goals">${goals}</ul>
        <div class="go-rank${r.rankedUp ? ' up' : ''}"><span>EXPEDITION RANK</span><b>×${r.rank}</b><u><s style="width:${Math.round((r.rank / MAX_RANK) * 100)}%"></s></u>${r.rankedUp ? '<em>RANK UP</em>' : ''}</div>
        <div class="go-actions">
          <button class="hm-run go-again" data-go="again"><b>RUN AGAIN</b><kbd>Space</kbd></button>
          <button class="go-home" data-go="home">HOME<kbd>H</kbd></button>
        </div>
      </div>`;
    this.over.classList.remove('hidden');
    this.countTo = r.score;
    this.countT = 0;
  }

  reset(): void {
    this.vDist = this.vScore = this.vCoins = this.vRelics = this.vDash = this.vGlide = this.vWarn = -1;
    this.vFlow = 0;
    this.vBar = -1;
    this.hint.classList.remove('show');
    this.toast.classList.remove('show');
    this.hintT = this.toastT = 0;
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const p = ctx.player;
    const dt = t.realDt;
    const shown = run.phase === 'running' || run.phase === 'paused' || run.phase === 'dead';
    if (shown !== this.vShown) {
      this.vShown = shown;
      this.run.classList.toggle('off', !shown);
    }

    if (this.toastT > 0 && (this.toastT -= dt) <= 0) this.toast.classList.remove('show');
    if (this.hintT > 0 && (this.hintT -= dt) <= 0) this.hint.classList.remove('show');

    // Results: the score counts up over 0.7 s.
    if (this.countT >= 0) {
      this.countT += dt;
      const k = Math.min(1, this.countT / 0.7);
      const el = this.over.querySelector('.go-score b');
      if (el) el.textContent = fmt(this.countTo * (1 - (1 - k) * (1 - k)));
      if (k >= 1) this.countT = -1;
    }

    const s = this.game.save.data.settings;
    if (s.fps || ctx.debug.overlay) {
      this.fpsT -= dt;
      if (this.fpsT <= 0) {
        this.fpsT = 0.25;
        const rc = ctx.rc;
        this.fps.textContent = ctx.debug.overlay
          ? `${Math.round(this.game.fps)} fps · ${rc.calls} calls (peak ${rc.peakCalls}) · ${(rc.triangles / 1000).toFixed(0)}k tris · ${rc.batches.instances} inst · px ${rc.pixelRatio.toFixed(2)} · ${this.game.gen.lastKind} · fixed ${this.game.gen.repaired} · drop ${ctx.course.dropped}`
          : `${Math.round(this.game.fps)} FPS`;
        this.fps.classList.add('show');
      }
    } else if (this.fpsT !== -1) {
      this.fpsT = -1;
      this.fps.classList.remove('show');
    }
    if (!shown) return;

    // Continuous meters: written every frame, but only as a transform / width on one element each.
    const flow = run.flow * 100 + (run.chain > 0 ? 1 : 0);
    if (flow !== this.vFlow) {
      this.vFlow = flow;
      this.flow.dataset.flow = String(run.flow);
      this.flow.classList.toggle('on', run.chain > 0);
      this.flowN.textContent = `×${run.flow}`;
    }
    const bar = run.chain > 0 ? Math.ceil(Math.max(0, run.chainLeft / Tuning.flow.window) * 60) : 0;
    if (bar !== this.vBar) {
      this.vBar = bar;
      this.flowBar.style.transform = `scaleX(${(bar / 60).toFixed(3)})`;
    }

    const dash = p.dashCd > 0 ? Math.ceil((p.dashCd / Tuning.player.dashCooldown) * 10) : 0;
    if (dash !== this.vDash) {
      this.vDash = dash;
      this.dash.classList.toggle('ready', dash === 0);
      this.dash.style.setProperty('--cd', String(dash / 10));
    }
    const glide = !p.grounded && (p.gliding || p.glideLeft < Tuning.player.glideMax) ? Math.ceil((Math.max(0, p.glideLeft) / Tuning.player.glideMax) * 40) : -2;
    if (glide !== this.vGlide) {
      this.vGlide = glide;
      this.glide.classList.toggle('show', glide >= 0);
      if (glide >= 0) this.glideBar.style.transform = `scaleX(${(glide / 40).toFixed(3)})`;
    }
    const warn = Math.round(run.threat * 10);
    if (warn !== this.vWarn) {
      this.vWarn = warn;
      this.warn.style.opacity = String(Math.min(1, run.threat * 1.2));
      this.warn.classList.toggle('show', run.threat > 0.3);
    }

    // A cracked barrier dead ahead and the dash never used: say how.
    if (run.phase === 'running' && this.game.save.data.runsCompleted < 3 && this.hintT <= 0) {
      const O = ctx.course.obs.items;
      for (let i = 0; i < ctx.course.obs.n; i++) {
        const o = O[i];
        if (o.kind !== Ob.Cracked || Math.abs(o.x - p.x) > 1) continue;
        const rel = o.d - run.distance;
        if (rel > 4 && rel < run.speed * 1.5) {
          this.tip('dash', this.game.rc.isTouch ? 'DOUBLE-TAP to DASH through cracked stone' : 'SPACE to DASH through cracked stone');
          break;
        }
      }
    }

    // Numbers: ten times a second.
    this.slow -= dt;
    if (this.slow > 0) return;
    this.slow = 0.1;
    const d = Math.floor(run.distance);
    if (d !== this.vDist) {
      this.vDist = d;
      this.dist.textContent = fmt(d);
    }
    if (run.score !== this.vScore) {
      this.vScore = run.score;
      this.score.textContent = fmt(run.score);
    }
    if (run.coins !== this.vCoins) {
      this.vCoins = run.coins;
      this.coins.textContent = String(run.coins);
    }
    if (run.relics !== this.vRelics) {
      this.vRelics = run.relics;
      this.relics.textContent = String(run.relics);
    }
  }
}
