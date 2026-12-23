import { Tuning } from '../config/Tuning';
import type { Game } from '../core/Game';
import type { FrameTime, GameContext, System } from '../core/Types';
import type { GameEvents } from '../core/EventBus';
import { HANDLES, REPAIR_WHEEL, repairClue } from '../meta/Expedition';
import { MAX_RANK } from '../meta/Goals';
import { TRIALS, wearable, type WearId } from '../meta/Wearables';
import { FORK } from '../world/Fork';
import { Ob } from '../world/Obstacles';
import { ZONES } from '../world/Zones';
import { PLAN } from '../world/Plan';
import { ROOTS, SPILL } from '../world/Spillway';
import { ASK, leafLine, leafMarks, links, relayCard, tripList } from './Isle';
import { nextLine, picker, runReport, unlocked, wearIcon, wornText } from './Wear';

const fmt = (n: number): string => Math.floor(n).toLocaleString('en-US');

const CAUSE: Record<string, string> = {
  crash: 'CRASHED',
  caught: 'CAUGHT BY THE GUARDIAN',
  fall: 'LOST TO THE CANYON',
  poison: 'POISON MIST',
};
/**
 * The stretch where the middle of the picture belongs to the route (Phase 6): from the brass flower to the landing after
 * the canopy, nothing is written across it. What must be said there is said on the chip, or at the foot of the screen.
 */
const QUIET: readonly [number, number] = [436, 700];

/** Storage refused a write: said plainly, never dressed up as progress kept. */
const UNSAVED = '<p class="go-unsaved">This browser would not save this. It stays only until the page is closed.</p>';

/** A practice crossing as the card lists it. Kept for the session only: nothing about practice is saved. */
interface Tried {
  worn: WearId[];
  route: 'bridge' | 'wind' | null;
  died: boolean;
  coins: number;
  swept: number;
  stamp: boolean;
  time: number;
  /** Eddies threaded, or bridge links made; and whether the pair's trial was met. */
  links: number;
  trial: boolean;
  /** Phase 6: which practice it was, and what the ride came to in a few words. */
  drill: 'crossing' | 'spillway';
  ride: string;
}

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
  private readonly goal: HTMLElement;
  /** Objective chip: its look and its words, as last written ('' hidden). */
  private vGoal = '';
  /** Good news on the chip for a moment ("SAIL CLASP EARNED"), before the next objective takes its place. */
  private newsT = 0;
  private news = '';
  /** How the last crossing went (for the results and practice cards). */
  private cross: GameEvents['crossed'] | null = null;
  /** Newly earned pieces the main button of the results card will put on. */
  private pending: WearId[] = [];
  private swapped = false;
  private lastOver: (() => void) | null = null;
  private tried: Tried[] = [];
  /** The end of the chapter, over the held run. */
  private readonly chapter: HTMLElement;
  /** Cues already given this run (each is said once). */
  private cued = 0;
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
          <div class="hud-goal"></div>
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
      <div class="gameover hidden" role="dialog" aria-label="Run results"></div>
      <div class="gameover chapter hidden" role="dialog" aria-label="End of the chapter"></div>`;
    const q = (sel: string): HTMLElement => root.querySelector(sel) as HTMLElement;
    this.run = q('.run-hud');
    this.dist = q('.hud-dist b');
    this.score = q('.hud-score');
    this.coins = q('.hud-coins b');
    this.relics = q('.hud-relics b');
    this.rankEl = q('.hud-rank');
    this.goal = q('.hud-goal');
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
    // Phase 4 refinement: set every hint's and toast's kind of text once while the home page is up. A Chrome trace
    // of the recurring stall at the first bounce cap (327.4 m) found ~40 ms of style and layout for three elements,
    // the first time the glide tip appeared: the browser's first heavy, small text in the HUD face and the arrow
    // glyph's fallback font. Laid out here, out of sight, that work is done before the run.
    const warm = document.createElement('div');
    warm.setAttribute('aria-hidden', 'true');
    warm.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none';
    warm.innerHTML = `<div class="hud-hint show" style="position:static;transform:none">HOLD ↑ / W in the air to GLIDE · KEEP HOLDING after the swipe · RIGHT LANE ▶ · +3 SHARDS · DOUBLE-TAP to DASH × · HOLD ◀ ▶ OR A / D</div>
      <div class="hud-goal todo" style="position:static">◇ ROLL UNDER TWO ARCHES 1/2 ✓</div><div class="hud-goal relay" style="position:static">${leafMarks(['high', 'low', null], 3, 2)}<b>3 WAKE HOOPS</b><span>or both dry arches</span></div><div class="hud-goal done" style="position:static">✓ SAIL CLASP EARNED</div>
      <div class="hud-toast" style="position:static;transform:none"><b>FLOW ×2 · NEAR MISS</b><span>+3 relic shards · flow surge ▶</span></div>`;
    document.body.appendChild(warm);
    requestAnimationFrame(() => requestAnimationFrame(() => warm.remove()));
    this.over = q('.gameover');
    this.chapter = q('.chapter');

    q('.hud-pause').addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      game.togglePause();
    });
    const act = (e: Event): void => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-go], [data-wear]');
      if (!el) return e.currentTarget === this.chapter ? e.stopPropagation() : undefined;
      e.stopPropagation();
      e.preventDefault();
      if (el.dataset.wear) return this.swap(el.dataset.wear as WearId);
      const go = el.dataset.go;
      if (go === 'again') this.retry();
      else if (go === 'over') game.restart('start');
      else if (go === 'practice') game.practise();
      else if (go === 'ride') game.practise('spillway');
      else if (go === 'relay') game.relay();
      else if (go === 'on' || go === 'rebound' || go === 'garden') game.leaveChapter(go === 'garden' ? 'relay' : go);
      else if (go === 'play') game.go('expedition', 'checkpoint');
      else game.home();
    };
    game.onRetry = () => this.retry();
    this.over.addEventListener('pointerdown', act);
    this.over.addEventListener('click', (e) => e.detail === 0 && act(e));
    this.chapter.addEventListener('pointerdown', act);
    this.chapter.addEventListener('click', (e) => e.detail === 0 && act(e));

    const bus = game.bus;
    bus.on('runStart', () => {
      this.cross = null;
      this.over.classList.add('hidden');
      this.chapter.classList.add('hidden');
      this.rankEl.textContent = `×${game.run.rank}`;
      const run = game.run;
      // The first thing an Expedition says is where it is going.
      const worn = game.wear.worn.some((id) => id) ? wornText(game.wear.worn).toLowerCase() : '';
      // (Set out from the spillway itself, she has two seconds to the sluice: said at the foot of the screen, not across it.)
      if (run.drill === 'spillway') this.tip('start', game.lent ? `PRACTICE · ${wearable(game.lent).name.toUpperCase()} LENT FOR THIS` : `SPILLWAY PRACTICE${worn ? ` · ${worn.toUpperCase()}` : ''}`, 1.5);
      // (From the gate the chip has it already.)
      else if (run.mode === 'expedition' && run.startDistance > QUIET[0]) this.hush();
      else if (run.relay) this.say('GARDEN RELAY', worn || 'three leaves');
      else if (run.mode === 'expedition' && run.startDistance > 300) this.say('TO THE WATER GATE', worn || 'its water is waiting');
      else if (run.mode !== 'expedition') this.say(ZONES[0].name, ZONES[0].tagline);
      else if (run.practice) this.say('PRACTICE CROSSING', worn || 'nothing here is saved');
      else if (!game.expedition.has(REPAIR_WHEEL)) this.say('RESTART THE WATERWHEEL', 'find its valve handle');
      else if (run.startDistance > 0) this.say('FROM THE WHEEL', worn || 'its water is running');
      else this.say(ZONES[0].name, worn || 'the waterwheel is running');
    });
    bus.on('repair', (e) => {
      // Said at the bottom of the screen and on the chip: nothing is put over the stones at 182 m.
      this.tip('repair', e.shards > 0 ? `WATERWHEEL RESTORED · +${e.shards} SHARDS` : 'WATERWHEEL RESTORED', 1.7);
      this.announce('✓ WATERWHEEL RESTORED', 2);
    });
    // The water has reached the fork: what to do about it, while there are still two seconds to do it in.
    bus.on('windOpen', () => {
      const run = game.run;
      if (!game.wear.has('clasp') && !run.practice) this.tip('wind', 'RIGHT LANE ▶ · JUMP INTO THE WIND', 3);
    });
    bus.on('takeoff', () => {
      const w = game.wear;
      if (!w.has('clasp') || w.data.stamp.landed === 0 || game.run.practice) this.tip('steer', game.rc.isTouch ? 'DRAG AND HOLD ◀ ▶ TO STEER' : 'HOLD ◀ ▶ OR A / D TO STEER', 2.2);
    });
    bus.on('stamp', () => this.tip('stamp', 'BRASS LEAF · NOW LAND IT', 1.6));
    // Glider round: each link of a route's chain, said with the Flow it has reached.
    bus.on('eddy', (e) => {
      if (e.hit) this.say(`EDDY ${e.n}/3`, `flow ×${game.run.flow}`);
    });
    bus.on('link', (e) => this.say(`${e.kind === 'arch' ? 'UNDER THE ARCH' : e.kind === 'hop' ? 'OVER THE STONES' : 'THROUGH THE DRONE'} ${e.n}/3`, `flow ×${game.run.flow}`));
    bus.on('line', (e) => this.say(e.route === 'wind' ? 'WIND LINE' : 'BRIDGE LINE', `${e.route === 'wind' ? 'all three eddies' : 'arch, stones, drone, untouched'} · flow ×${game.run.flow}`));
    // --- Phase 6: the gate, the ride, the tree, the relay.
    bus.on('gate', (e) => {
      this.announce('✓ THE WATER GATE OPENS', 2);
      // (With the wheel turning the water comes at once, and says so itself.)
      if (e.first && !game.expedition.has(REPAIR_WHEEL)) this.tip('gate', 'NOTHING FEEDS IT YET · THE WHEEL IS DRY', 2.6);
    });
    bus.on('caught', () => {
      this.learnt('sluice');
      if (this.hintKey === 'sluice') this.hush();
      if (this.novice('ride', 1)) this.tip('carve', game.rc.isTouch ? 'DRAG AND HOLD ◀ UP · ▶ DOWN' : 'HOLD ◀ UP · ▶ DOWN', 1.9);
    });
    bus.on('cutback', () => {
      this.learnt('cut');
      if (this.hintKey === 'cut') this.hush();
    });
    bus.on('crest', (e) => {
      if (e.rebound) {
        this.learnt('rebound');
        if (this.hintKey === 'slam') this.hush();
      }
      this.learnt('lip');
      if (this.hintKey === 'lip') this.hush();
    });
    bus.on('mark', (e) => {
      if (e.hit && !game.run.relay) this.announce(`✓ WAKE ${e.n}/3`, 0.9);
    });
    bus.on('valve', (e) => {
      if (e.ok && !game.run.relay && !game.run.trip.roots) this.announce(`✓ ROOT VALVE ${e.i + 1}/2`, 1);
    });
    bus.on('roots', (e) => {
      if (!e.first) return;
      this.announce('✓ THE ROOTS ARE OPEN', 2.4);
      if (game.run.bloom === 0) this.tip('roots', game.expedition.has(REPAIR_WHEEL) ? 'NO WATER YET · THE GATE IS SHUT' : 'NO WATER YET · THE WHEEL IS DRY', 3);
    });
    bus.on('bloom', (e) => {
      if (e.first) this.announce('✓ THE HANGING TREE OPENS', 4);
    });
    bus.on('leaf', (e) => this.announce(leafLine(e), 2.1));
    bus.on('chapter', () => this.closing());
    bus.on('trial', (e) => this.announce(`✓ TRIAL · ${TRIALS[e.pair].name.toUpperCase()}${e.practice ? ' (PRACTICE)' : ''}`, 3)); 
    bus.on('earned', (e) => {
      this.announce(`✓ ${wearable(e.id).name.toUpperCase()} EARNED`, 3.2);
      // (The brooch comes with the repair, which has its own line.)
      if (e.id !== 'brooch') this.tip('earned', `${wearable(e.id).name.toUpperCase()} · WEAR IT NEXT RUN`, 2.4);
    });
    bus.on('crossed', (e) => {
      this.cross = { ...e };
      if (this.hintKey === 'earned' && this.hintT > 0) return;
      const coins = `${e.coins} COIN${e.coins === 1 ? '' : 'S'}`;
      if (e.route === 'wind') {
        const s = e.stamp;
        const eddies = e.links > 0 ? `${e.links}/3 EDDIES` : coins;
        const leaf = s ? (s.newPair ? `WITH PAIR ${game.wear.data.stamp.pairs.length} OF 6` : s.streak > 1 ? `${s.streak} IN A ROW` : eddies) : eddies;
        this.tip('crossed', e.caught && e.clean ? `BRASS LEAF HOME · ${leaf}` : `${e.clean ? 'SAFE LANDING' : 'ROUGH LANDING'} · ${eddies}`, 1.8);
      } else this.tip('crossed', `${e.clean ? 'BRIDGE CLEAR' : 'BRIDGE CROSSED'} · ${coins}${e.swept > 0 ? ` · ${e.swept} SWEPT` : ''}`, 1.8);
    });
    bus.on('practiceOver', (r) => this.practised(r));
    bus.on('home', () => {
      this.over.classList.add('hidden');
      this.chapter.classList.add('hidden');
    });
    bus.on('pause', (e) => e.paused || this.chapter.classList.add('hidden'));
    bus.on('zone', (e) => this.say(ZONES[e.mist ? 1 : 0].name, ZONES[e.mist ? 1 : 0].tagline));
    bus.on('nearMiss', () => this.say('NEAR MISS', ''));
    bus.on('split', (e) => this.say(e.route === 'wilds' ? 'WILDS SHORTCUT' : 'SAFE STONE PATH', e.route === 'wilds' ? 'relic ahead' : ''));
    bus.on('relic', () => this.say('ANCIENT RELIC', game.run.trip.carried && !game.run.gate ? 'it fits the water gate ahead' : '+3 relic shards · flow surge'));
    bus.on('goal', (e) => {
      // Over the crossing the middle of the picture belongs to the fork: said on the chip instead.
      const run = game.run;
      if (run.mode === 'expedition' && ((run.distance > 140 && run.distance < 300) || this.quiet)) this.announce('✓ GOAL COMPLETE', 2);
      else this.say('GOAL COMPLETE', e.text);
    });
    // (Done: the line that asked for it goes.)
    bus.on('dash', () => {
      if (this.hintKey === 'dash') this.hush();
    });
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

  private get quiet(): boolean {
    const run = this.game.run;
    return run.mode === 'expedition' && run.phase === 'running' && run.distance > QUIET[0] && run.distance < QUIET[1];
  }

  /** A first lesson: shown until it has been done `n` times (kept with the other things she has seen; never from a practice). */
  private novice(what: string, n: number): boolean {
    const seen = this.game.save.data.seen;
    if (this.game.run.practice) return true;
    for (let i = 1; i <= n; i++)
      if (!seen[`p6.${what}.${i}`]) {
        seen[`p6.${what}.${i}`] = true;
        return true;
      }
    return false;
  }

  private learnt(what: string): void {
    if (!this.game.run.practice) this.game.save.data.seen[`p6.${what}`] = true;
  }

  private say(title: string, sub: string): void {
    if (this.quiet) return;
    this.toast.innerHTML = sub ? `<b>${title}</b><span>${sub}</span>` : `<b>${title}</b>`;
    this.toast.classList.remove('show');
    void this.toast.offsetWidth;
    this.toast.classList.add('show');
    this.toastT = 1.7;
  }

  /** Good news on the objective chip: it flashes, stays a moment, and the next objective follows. */
  private announce(text: string, seconds: number): void {
    this.news = text;
    this.newsT = seconds;
    this.goal.classList.remove('flash');
    void this.goal.offsetWidth;
    this.goal.classList.add('flash');
  }

  /**
   * The one thing worth saying about what to do next, by where she is and what she has: the wheel first; then, at the
   * crossing, what the way she is on can still earn; the brass leaf once there is nothing left to earn.
   */
  private objective(ctx: GameContext): string {
    const run = ctx.run;
    if (run.mode !== 'expedition') return '';
    const w = this.game.wear;
    // The worn pair's trial, until it is met (once kept, it is not asked again; in practice it can always be tried).
    const pair = w.pair && w.pair in TRIALS ? w.pair : null;
    const trial = pair && run.trial !== pair && (run.practice || !w.data.trials.includes(pair)) ? `◇ TRIAL · ${TRIALS[pair].chip}` : '';
    if (run.drill === 'spillway') return this.gallery(ctx) || 'PRACTICE · NOTHING IS SAVED';
    if (run.practice) return trial ? trial.replace('◇ TRIAL', 'PRACTICE TRIAL') : 'PRACTICE · NOTHING IS SAVED';
    const D = run.distance;
    // Past the last thing the wheel can be asked for, or past the crossing: the gate, the ride and the tree have the chip.
    if (D > HANDLES.terrace.d + 4 || (run.fork && D > FORK.end + 36)) return this.gallery(ctx);
    if (!this.game.expedition.has(REPAIR_WHEEL)) return '◇ RESTART THE WATERWHEEL';
    const rolls = `◇ ROLL UNDER TWO LOW ARCHES ${Math.min(2, run.rolls.length)}/2`;
    if (!run.fork || D > FORK.end + 6) return w.has('cuffs') ? (run.fork && D < FORK.end + 36 ? trial : '') : rolls;
    if (run.crossing === 'bridge') return !w.has('boots') && run.hits === 0 ? '◇ CLEAR THE BRIDGE UNTOUCHED' : trial || (w.has('cuffs') ? '' : rolls);
    if (run.crossing === null && w.has('clasp')) {
      if (!w.has('boots')) return '◇ CLEAR THE BRIDGE UNTOUCHED';
      if (!w.has('cuffs')) return rolls;
    }
    if (!w.has('clasp')) return '◇ LAND THE WIND ROUTE';
    if (trial) return trial;
    const s = w.data.stamp;
    if (s.landed === 0) return '◇ BRING THE LEAF HOME';
    if (pair && !s.pairs.includes(pair)) return `◇ LEAF WITH THIS PAIR · ${s.pairs.filter((k) => k in TRIALS).length}/6`;
    return s.streak > 0 ? `LEAF HOME · ${s.streak} IN A ROW` : '◇ BRING THE LEAF HOME';
  }

  /** From the landing on: the one thing the stretch ahead of her still asks, and nothing once it has been given. */
  private gallery(ctx: GameContext): string {
    const run = ctx.run;
    const t = run.trip;
    const D = run.distance;
    const isle = this.game.canopy.data;
    if (!run.gate) {
      if (t.carried) return 'THE RELIC TURNS THE GATE';
      if (D < PLAN.relic) return '◇ RELIC TO THE WATER GATE';
      return D < SPILL.handle.d ? '◇ BRASS FLOWER · LEFT LANE' : D < QUIET[1] ? 'THE GATE STAYS SHUT THIS TIME' : '';
    }
    if (run.spill && D < SPILL.lift1 + 4) {
      if (D < SPILL.catch + 2) return this.game.wear.has('sash') && isle.roots && !run.practice ? '' : '◇ RIDE THE SPILLWAY';
      // (On the water the picture is hers: nothing is asked until she has left it, high or low.)
      if (t.entry === 'caught' && !ctx.player.flight.active) return '';
    }
    if (D < PLAN.galleryEnd && !t.roots && (run.practice || !isle.roots)) return ctx.player.flight.active ? '◇ THROUGH THE CROWN' : t.valve1 ? '◇ ROOT VALVES 1/2' : D < ROOTS.valve1.d ? '◇ ROOT VALVES 0/2' : '◇ RELEASE THE HANGING TREE';
    return '';
  }

  /** The relay on the chip: three leaves, and only what is asked next in words. */
  private relayChip(ctx: GameContext): string {
    const t = ctx.run.trip;
    const now = [0, 1, 2].find((i) => !(t.judged & (1 << i))) ?? -1;
    const D = ctx.run.distance;
    const ask = now === 0 && D < FORK.from - 30 ? '' : now >= 0 ? `<b>${ASK[now][0]}</b><span>${ASK[now][1]}</span>` : '<b>TO THE END OF THE COURT</b>';
    return `${leafMarks(t.leaves, t.judged, now)}${ask}`;
  }

  /** The end of the chapter: what is running now, what she has from it, and three ways on. */
  private closing(): void {
    const game = this.game;
    const got = [...game.run.earned];
    this.chapter.innerHTML = `
      <div class="go-card end">
        <div class="go-cause calm">CHAPTER ONE</div>
        <h2>The garden has its water back.</h2>
        ${links(true, true, true)}
        ${unlocked(got.slice(-1))}
        <div class="go-actions">
          <button class="hm-run go-again" data-go="on"><b>RUN ON</b><kbd>Space</kbd></button>
          <button class="go-home wide" data-go="rebound"><b>Try the rebound</b><span>spillway practice, with the pin on</span></button>
          <button class="go-home wide" data-go="garden"><b>Garden Relay</b><span>three leaves, one run, from the wheel</span></button>
        </div>
        ${game.canopy.unsaved || game.expedition.unsaved ? UNSAVED : ''}
      </div>`;
    this.chapter.classList.remove('hidden');
  }

  /** The main button of the results: whatever was just earned goes on first. */
  private retry(): void {
    for (const id of this.pending) this.game.wear.equip(id);
    this.pending = [];
    this.game.restart();
  }

  /** A piece tapped on the results card: the player is choosing, so nothing is put on for them any more. */
  private swap(id: WearId): void {
    if (!this.game.toggleWear(id)) return;
    this.swapped = true;
    this.pending = [];
    this.lastOver?.();
  }

  private practised(r: GameEvents['practiceOver']): void {
    const w = this.game.wear;
    const worn = [...(this.game.lastReport?.worn ?? [])];
    if (this.tried[0] && this.tried[0].drill !== r.drill) this.tried = [];
    const t = this.game.run.trip;
    const ride = [t.entry === 'caught' ? (t.cut ? 'cut back' : t.marks === 3 ? 'whole wake' : 'rode it') : 'kept to the stone', t.rebound ? 'rebound' : t.exit === 'crest' ? 'off the crest' : t.exit === 'late' ? 'jumped late' : t.exit === 'spout' ? 'out low' : '', t.roots === 'high' ? 'crown' : t.roots === 'low' ? 'both valves' : t.crown === 'missed' ? 'past the crown' : ''].filter(Boolean).join(' · ');
    this.tried.unshift({ drill: r.drill, ride, worn, route: r.route, died: r.died, coins: r.coins, swept: r.swept, stamp: r.stamp, time: r.time, links: this.cross?.links ?? 0, trial: this.game.run.trial !== null });
    this.tried.length = Math.min(this.tried.length, 4);
    this.pending = [];
    this.swapped = false;
    this.countT = -1;
    this.lastOver = () => {
      const spill = r.drill === 'spillway';
      const how = (t: Tried): string => (t.drill === 'spillway' ? `${t.died ? 'fell · ' : ''}${t.ride}` : t.died ? 'fell short' : t.route === 'wind' ? `${t.stamp ? 'wind, leaf caught' : 'by the wind'}${t.links ? ` · ${t.links}/3 eddies` : ''}` : `by the bridge${t.links ? ` · ${t.links}/3 links` : ''}`);
      const rows = this.tried
        .map((t, i) => `<li class="${i === 0 ? 'now' : ''}"><span class="g">${t.worn.length ? t.worn.map(wearIcon).join('') : '<u></u>'}</span><span>${how(t)}${t.trial ? ' · <em>trial ✓</em>' : ''}<small>${t.died ? '' : `${t.time.toFixed(2)} s`}${t.swept ? `${t.died ? '' : ' · '}${t.swept} swept` : ''}</small></span><b>${t.coins}<i></i></b></li>`)
        .join('');
      const rep = this.game.lastReport;
      this.over.innerHTML = `
        <div class="go-card practice">
          <div class="go-col">
            <div class="go-cause calm">${spill ? 'SPILLWAY PRACTICE' : 'PRACTICE CROSSING'}</div>
            <p class="go-note">Same start, same speed, same course every time. Nothing here is saved.</p>
            <ul class="go-tried">${rows}</ul>
            ${rep ? (spill ? tripList(rep.trip!, true) : runReport(rep, 'THIS TRY')) : ''}
          </div>
          <div class="go-col">
          <div class="go-wear"><p class="go-h">WEAR NEXT</p>${picker(w)}${rep ? nextLine(w, rep.worn) : ''}</div>
          <div class="go-actions three">
            <button class="hm-run go-again" data-go="again"><b>${this.swapped ? 'TRY THIS PAIR' : 'AGAIN'}</b><kbd>Space</kbd></button>
            <button class="go-home" data-go="play">EXPEDITION<kbd>R</kbd></button>
            <button class="go-home" data-go="home">HOME<kbd>H</kbd></button>
            ${spill ? '<button class="go-link" data-go="practice">Practice the crossing</button>' : this.game.canRide ? '<button class="go-link" data-go="ride">Practice the spillway</button>' : ''}
          </div>
          </div>
        </div>`;
    };
    this.lastOver();
    this.over.classList.remove('hidden');
  }

  /** What was asked has been done: the line goes at once. */
  private hush(): void {
    this.hintT = 0;
    this.hint.classList.remove('show');
  }

  /**
   * Phase 6: the keys of the second half. Where to go and what is there the course says itself (`SpillSigns`), and the chip
   * says what for; this line only ever names a key, and never again once it has been used there.
   */
  private guide(ctx: GameContext): void {
    const run = ctx.run;
    const D = run.distance;
    const p = ctx.player;
    if (!run.gate) return;
    const seen = this.game.save.data.seen;
    if (run.spill && D > SPILL.arch - 24 && D < SPILL.arch - 6 && !seen['p6.sluice']) this.cue(256, 'sluice', this.game.rc.isTouch ? 'SWIPE DOWN TO ROLL IN' : '↓ TO ROLL IN', 1.7);
    const r = p.ride;
    if (r.active && D > SPILL.lift0 - 11 && D < SPILL.lift0 && !seen['p6.lip']) this.cue(512, 'lip', this.game.rc.isTouch ? 'SWIPE UP ON THE BRASS' : '↑ ON THE BRASS', 1.4);
    if (r.active && r.sash === 1 && !seen['p6.cut']) this.cue(1024, 'cut', r.armed < 0 ? 'HARD ▶ CUTS BACK' : 'HARD ◀ CUTS BACK', 1);
    if (ctx.gear.pin && !p.grounded && !p.poolUsed && run.trip.exit === 'spout' && D < SPILL.pool1 && !seen['p6.rebound']) this.cue(2048, 'slam', this.game.rc.isTouch ? 'SWIPE DOWN INTO THE FEATHER' : '↓ INTO THE FEATHER', 1);
  }

  private tip(key: string, text: string, seconds = 2.6): void {
    if (this.hintKey === key && this.hintT > 0) return;
    this.hintKey = key;
    this.hint.textContent = text;
    this.hint.classList.add('show');
    this.hintT = seconds;
  }

  /** Say a cue once per run. */
  private cue(bit: number, key: string, text: string, seconds = 2.6): void {
    if (this.cued & bit) return;
    this.cued |= bit;
    this.tip(key, text, seconds);
  }

  private results(r: GameEvents['gameOver']): void {
    // (The run's own list is emptied with the next run.)
    const earned = [...r.earned];
    const game = this.game;
    this.pending = earned.filter((id) => !game.wear.worn.includes(id)).slice(-2);
    this.swapped = false;
    this.countTo = r.score;
    this.countT = 0;
    this.lastOver = () => this.card(r, earned);
    this.lastOver();
    this.over.classList.remove('hidden');
  }

  private card(r: GameEvents['gameOver'], earned: readonly WearId[]): void {
    const xp = r.mode === 'expedition';
    const wear = this.game.wear;
    const anyWear = xp && wear.data.earned.length > 0;
    // An Expedition's card leads with the goal: what was mended, or what to do differently to mend it. Once it has been
    // said that the wheel is turning, what is new goes first.
    const rep = xp ? this.game.lastReport : null;
    const drill = rep?.trip?.drill === 'spillway' && this.game.canRide ? 'ride' : 'practice';
    const ranWith = rep?.worn ?? [];
    const isle = links(r.repaired, r.gate, r.roots);
    const next = r.next && !r.relay ? `<p class="nx"><i>NEXT</i><b>${r.next.text}</b>${r.next.why ? ` ${r.next.why}` : ''}</p>` : '';
    const story = !xp || r.relay
      ? ''
      : r.restored
        ? `<div class="go-xp done"><b>THE HANGING TREE IS OPEN</b>${isle}${next}</div>`
      : r.repaired && !r.repairedNow && (r.gate || r.roots || r.distance > PLAN.relic)
        ? `<div class="go-xp done"><b>${r.now.gate ? 'THE WATER GATE IS OPEN' : r.now.roots ? 'THE ROOTS ARE OPEN' : 'WATERWHEEL RESTORED'}</b>${isle}${next}</div>`
      : r.repaired
        ? `<div class="go-xp done"><b>WATERWHEEL RESTORED</b><p>${r.repairedNow ? 'It is turning, and it will still be turning next time.' : 'Still turning.'} You can go on from the wheel.</p></div>`
        : `<div class="go-xp"><b>THE WATERWHEEL IS STILL DRY</b><p>${repairClue(r.cause, r.obstacle, r.distance, this.game.rc.isTouch)}</p></div>`;
    const equip = this.pending.length > 0 || this.swapped;
    const go = equip ? 'EQUIP &amp; RETRY' : r.relay ? 'RUN THE RELAY AGAIN' : r.checkpoint ? `CONTINUE FROM ${r.checkpoint.replace('water ', '').toUpperCase()}` : 'TRY AGAIN';
    const actions = !xp
      ? `<div class="go-actions">
          <button class="hm-run go-again" data-go="again"><b>RUN AGAIN</b><kbd>Space</kbd></button>
          <button class="go-home" data-go="home">HOME<kbd>H</kbd></button>
        </div>`
      : r.checkpoint
        ? `<div class="go-actions three">
          <button class="hm-run go-again" data-go="again"><b>${go}</b><kbd>Space</kbd></button>
          ${r.restored && !r.relay ? `<button class="go-home relay" data-go="relay">${leafMarks(this.game.canopy.data.relay.best?.leaves ?? [null, null, null], this.game.canopy.data.relay.best ? 7 : 0)}GARDEN RELAY</button>` : ''}
          <button class="go-home" data-go="${r.relay ? 'play' : 'over'}">${r.relay ? 'EXPEDITION' : 'START OVER'}<kbd>R</kbd></button>
          <button class="go-home" data-go="home">HOME<kbd>H</kbd></button>
          <button class="go-link" data-go="${drill}">Practice the ${drill === 'ride' ? 'spillway' : 'crossing'}</button>
        </div>`
        : `<div class="go-actions">
          <button class="hm-run go-again" data-go="again"><b>${go}</b><kbd>Space</kbd></button>
          <button class="go-home" data-go="home">HOME<kbd>H</kbd></button>
        </div>`;
    const goals = r.goals
      .map(
        (g) => `<li class="${g.done ? 'done' : ''}"><span>${g.text}</span><em>${g.done ? '✓' : `${fmt(g.progress)} / ${fmt(g.target)}`}</em><u><s style="width:${Math.round(Math.min(1, g.progress / g.target) * 100)}%"></s></u></li>`,
      )
      .join('');
    // Refinement pass: an Expedition's card is two halves side by side on a wide screen (stacked on a phone). On the
    // left, what this run was, fixed as it ended; on the right, the score, what she will wear next and the way on. A
    // piece swapped on the right never changes the left.
    const head = r.relay ? (r.home ? 'GARDEN RELAY · HOME' : `GARDEN RELAY · ${CAUSE[r.cause] ?? 'RUN OVER'}`) : r.home ? 'CHAPTER ONE' : (CAUSE[r.cause] ?? 'RUN OVER');
    this.over.innerHTML = xp
      ? `
      <div class="go-card xp">
        <div class="go-col">
          <div class="go-cause${r.home ? ' calm' : ''}">${head}</div>
          ${r.kept ? '' : UNSAVED}
          ${r.relay ? relayCard(r.relay) : ''}
          ${unlocked(earned)}
          ${earned.length && !r.repairedNow && !r.now.gate && !r.now.roots ? '' : story}
          ${rep?.trip ? tripList(rep.trip, !this.swapped) : ''}
          ${rep && (rep.route || (rep.worn.length && r.distance < PLAN.landing)) ? runReport(rep, 'THIS RUN') : ''}
        </div>
        <div class="go-col">
          <div class="go-score xp"><b>${this.countT < 0 ? fmt(r.score) : '0'}</b><span class="go-prev">${r.relay ? 'garden relay' : 'expedition'}</span></div>
          <div class="go-stats">
            <div><b>${fmt(r.distance)} m</b><span>distance</span></div>
            <div><b>${fmt(r.coins)}</b><span>sun-coins</span></div>
            <div><b>${fmt(r.relics)}</b><span>relics</span></div>
            <div><b>×${r.peakFlow}</b><span>peak flow</span></div>
          </div>
          ${anyWear ? `<div class="go-wear"><p class="go-h">WEAR NEXT</p>${picker(wear)}${nextLine(wear, ranWith)}</div>` : ''}
          ${actions}
        </div>
        <div class="go-col">
          <ul class="go-goals">${goals}</ul>
          <div class="go-rank${r.rankedUp ? ' up' : ''}"><span>EXPEDITION RANK</span><b>×${r.rank}</b><u><s style="width:${Math.round((r.rank / MAX_RANK) * 100)}%"></s></u>${r.rankedUp ? '<em>RANK UP</em>' : ''}</div>
        </div>
      </div>`
      : `
      <div class="go-card">
        <div class="go-cause">${CAUSE[r.cause] ?? 'RUN OVER'}</div>
        <div class="go-score"><b>${this.countT < 0 ? fmt(r.score) : '0'}</b>${r.newBest ? '<span class="go-best">NEW BEST</span>' : `<span class="go-prev">best ${fmt(r.best)}</span>`}</div>
        <div class="go-stats">
          <div><b>${fmt(r.distance)} m</b><span>distance</span></div>
          <div><b>${fmt(r.coins)}</b><span>sun-coins</span></div>
          <div><b>${fmt(r.relics)}</b><span>relics</span></div>
          <div><b>×${r.peakFlow}</b><span>peak flow</span></div>
        </div>
        <ul class="go-goals">${goals}</ul>
        <div class="go-rank${r.rankedUp ? ' up' : ''}"><span>EXPEDITION RANK</span><b>×${r.rank}</b><u><s style="width:${Math.round((r.rank / MAX_RANK) * 100)}%"></s></u>${r.rankedUp ? '<em>RANK UP</em>' : ''}</div>
        ${actions}
      </div>`;
  }

  reset(): void {
    this.vDist = this.vScore = this.vCoins = this.vRelics = this.vDash = this.vGlide = this.vWarn = -1;
    this.vFlow = 0;
    this.vBar = -1;
    this.hint.classList.remove('show');
    this.toast.classList.remove('show');
    this.hintT = this.toastT = 0;
    this.cued = 0;
    this.newsT = 0;
    this.vGoal = '\0';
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
    // (The wind carries her on its route: there is no meter to watch.)
    const glide = !p.flight.active && !p.grounded && (p.gliding || p.glideLeft < Tuning.player.glideMax) ? Math.ceil((Math.max(0, p.glideLeft) / Tuning.player.glideMax) * 40) : -2;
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

    // The Expedition's objective, and the cues toward it. Each cue is said once, at the bottom of the
    // screen, and costs nothing if it is missed.
    const xp = run.mode === 'expedition';
    const mended = xp && this.game.expedition.has(REPAIR_WHEEL);
    if (this.newsT > 0) this.newsT -= dt;
    const relay = xp && run.relay;
    const goal = !xp ? '' : this.newsT > 0 ? this.news : relay ? this.relayChip(ctx) : this.objective(ctx);
    if (goal !== this.vGoal) {
      this.vGoal = goal;
      if (relay && this.newsT <= 0) {
        this.goal.className = 'hud-goal relay';
        this.goal.innerHTML = goal;
      } else {
      const look = !goal ? '' : goal[0] === '✓' ? ' done' : ' todo';
      const flash = this.goal.classList.contains('flash') && this.newsT > 0 ? ' flash' : '';
      this.goal.className = `hud-goal${look}${goal.length > 24 ? ' long' : ''}${flash}`;
      this.goal.textContent = goal;
      }
    }
    if (xp && !mended && run.phase === 'running') {
      const D = run.distance;
      const b = HANDLES.bridge.d;
      const tr = HANDLES.terrace.d;
      if (D > 30 && D < 60) this.cue(1, 'valve', 'A VALVE NEEDS ITS HANDLE');
      else if (D > 100 && D < 118) this.cue(2, 'h1', 'VALVE HANDLE AHEAD · RIGHT LANE ▶');
      else if (D > 127 && D < b - 4) this.cue(4, 'h1b', 'RIGHT LANE ▶ FOR THE HANDLE');
      else if (D > b + 1.5 && D < b + 30) this.cue(8, 'miss1', 'MISSED · ONE MORE ON THE TERRACE', 3.2);
      else if (D > tr - 28 && D < tr - 4) this.cue(16, 'h2', 'VALVE HANDLE · RIGHT LANE ▶');
      else if (D > tr + 1.5 && D < tr + 30) this.cue(32, 'miss2', 'THE WHEEL STAYS DRY THIS TIME', 3.2);
    }

    if (xp && run.phase === 'running') this.guide(ctx);

    // A cracked barrier dead ahead and the dash never used: say how.
    if (run.phase === 'running' && this.game.save.data.runsCompleted < 3 && this.hintT <= 0 && p.dashT <= 0) {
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
