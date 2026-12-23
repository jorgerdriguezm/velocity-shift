import { LANE, Tuning } from '../config/Tuning';
import type { EventBus, GameEvents } from '../core/EventBus';
import type { FrameTime, GameContext, System } from '../core/Types';
import { TRIALS, pairKey, type WearId } from '../meta/Wearables';
import { Ob } from '../world/Obstacles';
import { BRIDGE_ARCH, BRIDGE_LINE, EDDIES, EDDY_R, EDDY_UP, FORK, eddyX, eddyY } from '../world/Fork';
import type { TripReport } from './Chapter';
import type { Rules } from './Rules';

const ROUTE: { route: 'bridge' | 'wind' } = { route: 'bridge' };
const EDDY: GameEvents['eddy'] = { i: 0, hit: false, n: 0, x: 0, y: 0, d: 0 };
const LINK: GameEvents['link'] = { kind: 'arch', n: 0, x: 0, d: 0 };
const LINE: GameEvents['line'] = { route: 'wind' };
const TRIAL: GameEvents['trial'] = { pair: '', first: false, practice: false };
/** A trial can still be met up to here (the sweeps after the 290 m row). */
const TRIAL_BY = FORK.end + 36;
const IDS: readonly WearId[] = ['brooch', 'clasp', 'boots', 'cuffs', 'sash', 'pin'];
/** The pair whose trial the crossing watches: only the first six have one (the spillway's pieces do nothing out here). */
const trialOf = (pair: string | null): string | null => (pair !== null && pair in TRIALS ? pair : null);
/** The bridge's chain: under the arch, over the stones, through the drone (as long as the wind's three eddies). */
const BRIDGE_LINKS = 3;
/** What a link is worth, at the Flow it reaches; a whole line is worth more and one more link. */
const LINK_POINTS = 20;
const LINE_POINTS = 80;
/** Coins a bridge-master crossing has to bring across, and sweeps the two sweep trials ask for. */
const ACROSS = 20;
const SWEEP = 3;
const LANES = ['left lane', 'middle lane', 'right lane'];

/** One condition of the worn pair's trial, as this run left it (refinement pass). `note`: how far it got. */
export interface TrialCond {
  text: string;
  done: boolean;
  note: string;
}
/** One worn piece, and what it did on this run. `n`: how often it acted. */
export interface PieceUse {
  id: WearId;
  n: number;
  text: string;
}
/**
 * What a run was, for the results card and the Style drawer (refinement pass): the pieces it was run with, every
 * condition of that pair's trial met or missed, and each piece at work. Built when the run ends and never changed
 * after, so the card keeps saying what happened while the player changes what she wears. Session only.
 */
export interface RunReport {
  worn: WearId[];
  pair: string | null;
  route: 'wind' | 'bridge' | null;
  practice: boolean;
  /** Met on this run; or done on an earlier one (and not asked again until practice). */
  met: boolean;
  kept: boolean;
  conds: TrialCond[];
  uses: PieceUse[];
  /** The route's chain: eddies threaded or bridge links; and the crossing's own numbers. */
  links: number;
  line: boolean;
  clean: boolean;
  caught: boolean;
  coins: number;
  swept: number;
  score: number;
  distance: number;
  /** Phase 6: what happened in the gallery, in words; and a piece that was only lent for a practice. */
  trip: TripReport | null;
  lent: WearId | null;
}

/**
 * What a crossing was (Phase 5): which way she went, whether it was clean, and what it earned.
 *
 * It only watches. The choice itself is the jump (`Player.takeOff`); this notices it, or its absence, judges each route
 * where it ends, and hands out the four one-time wearables. In practice it says the same things and records none.
 *
 * Each route is also a chain of skills (glider round): on the wind, three eddies to thread; on the bridge, the roll
 * under its arch, the hop over its stones and not a stone touched. Every link feeds Flow, and the whole line feeds it
 * once more, so a crossing flown or run well carries a higher multiplier on into the rest of the run. Score only:
 * nothing here is kept between runs.
 */
export class Crossing implements System {
  readonly name = 'crossing';
  private ctx: GameContext | null = null;
  private hitsAt = 0;
  private coinsAt = 0;
  private open = false;
  private done = false;
  /** The next eddy to judge, and how many were threaded; the bridge's links made. */
  private eddy = 0;
  private threaded = 0;
  private links = 0;
  private hopped = false;
  /** What the worn pair's trial watches for. */
  private readonly tr = { pair: null as string | null, met: false, landed: false, lane: 0, heel: false, heelMs: 0, drone: false, sweptAt: 0, coins: 0, wind: false, bridge: false, clean: false, arch: false, hop: false, dlink: false };
  /** The trial's conditions, filled in place (no allocation on the step); `nc` of them are this pair's. */
  private readonly cs: TrialCond[] = Array.from({ length: 6 }, () => ({ text: '', done: false, note: '' }));
  /** Each piece at work over the whole run: turns the brooch bent, quick stops, kept dashes (and the last one's wait), sweeps. */
  private readonly use = { deep: 0, stops: 0, heels: 0, heelMs: 0, sweeps: 0, flew: false };
  private deepNow = false;
  private steerT = 0;

  constructor(
    private readonly bus: EventBus,
    private readonly rules: Rules,
  ) {
    bus.on('takeoff', () => {
      const run = this.ctx?.run;
      if (!run) return;
      run.crossing = 'wind';
      ROUTE.route = 'wind';
      bus.emit('route', ROUTE);
    });
    bus.on('touchdown', (e) => {
      const ctx = this.ctx;
      if (!ctx) return;
      if (!e.rough) this.earn('clasp');
      this.tr.landed = !e.rough;
      this.tr.lane = e.lane;
      this.tr.sweptAt = ctx.run.swept;
      this.finish(ctx, !e.rough);
    });
    bus.on('heel', (e) => {
      const ctx = this.ctx;
      if (!ctx) return;
      this.use.heels++;
      this.use.heelMs = e.ms;
      if (ctx.run.distance < FORK.from) return;
      this.tr.heel = true;
      this.tr.heelMs = e.ms;
      this.trial(ctx);
    });
    bus.on('shatter', (e) => {
      const ctx = this.ctx;
      if (e.kind !== Ob.Drone || !ctx || Math.abs(e.d - BRIDGE_LINE.drone) > 2) return;
      // The bridge's last link: the brass drone cut through at a dash before the deck ends.
      if (ctx.run.crossing === 'bridge' && !this.done) this.link(ctx, 'drone', e.x, e.d);
      this.tr.drone = true;
      this.trial(ctx);
    });
    bus.on('rolled', (e) => {
      const ctx = this.ctx;
      if (!ctx) return;
      if (e.sweep) this.use.sweeps++;
      if (ctx.run.crossing === 'bridge' && !this.done && Math.abs(e.d - BRIDGE_ARCH) < 1.5) this.link(ctx, 'arch', e.x, e.d);
      const row = Math.round(e.d);
      const rolls = ctx.run.rolls;
      if (rolls.includes(row)) return;
      rolls.push(row);
      if (rolls.length === 2) this.earn('cuffs');
    });
  }

  reset(ctx: GameContext): void {
    this.ctx = ctx;
    this.open = this.done = this.hopped = false;
    this.hitsAt = this.coinsAt = 0;
    this.eddy = this.threaded = this.links = 0;
    const t = this.tr;
    t.pair = null;
    t.met = t.landed = t.heel = t.drone = t.wind = t.bridge = t.clean = t.arch = t.hop = t.dlink = false;
    t.lane = t.sweptAt = t.coins = t.heelMs = 0;
    const u = this.use;
    u.deep = u.stops = u.heels = u.heelMs = u.sweeps = 0;
    u.flew = this.deepNow = false;
    this.steerT = 0;
    // Set out from beyond the fork (a start by the gate, or by the spillway): there is no crossing on this run, and nothing for one.
    this.done = ctx.run.startDistance > FORK.from;
  }

  /** One-time, and never in practice or in Endless. */
  earn(id: WearId): void {
    const ctx = this.ctx;
    if (!ctx || ctx.run.practice || ctx.run.mode !== 'expedition') return;
    if (!ctx.wear.earn(id)) return;
    ctx.run.earned.push(id);
    this.bus.emit('earned', { id });
  }

  fixedUpdate(ctx: GameContext, t: FrameTime): void {
    this.ctx = ctx;
    const run = ctx.run;
    // The air pieces at work: a turn held long enough for the brooch to bend it, a turn let go that the clasp stops.
    const f = ctx.player.flight;
    if (run.phase === 'running' && f.active) {
      this.use.flew = true;
      const steering = Math.abs(f.steer) > 0.05;
      // (The brooch starts to bend a turn once it has been held `bankFrom` s, and is at full strength from `bankTo`.)
      const deep = ctx.gear.brooch && steering && f.hold > Tuning.gear.bankFrom;
      if (deep && !this.deepNow) this.use.deep++;
      this.deepNow = deep;
      if (steering) this.steerT += t.dt;
      else {
        if (ctx.gear.clasp && this.steerT >= Tuning.wind.minTurn) this.use.stops++;
        this.steerT = 0;
      }
    }
    // A trial can still be met after the crossing: a sweep beyond the landing.
    if (this.done && run.phase === 'running' && this.tr.pair && !this.tr.met && this.tr.landed && run.swept > this.tr.sweptAt && run.distance < TRIAL_BY) this.trial(ctx);
    if (run.phase !== 'running' || !run.fork || this.done) return;
    const D = run.distance;
    if (!this.open && D >= FORK.from) {
      this.open = true;
      // Read here, not at the reset: the attempt's gear is put on after the systems are reset.
      this.tr.pair = run.mode === 'expedition' ? trialOf(pairKey(IDS.filter((id) => ctx.gear[id]))) : null;
      this.hitsAt = run.hits;
      this.coinsAt = run.coins;
    }
    if (run.crossing === null && D > FORK.to) {
      run.crossing = 'bridge';
      ROUTE.route = 'bridge';
      this.bus.emit('route', ROUTE);
    }
    const p = ctx.player;
    // The eddies: judged as she passes each one's metre.
    while (run.crossing === 'wind' && this.eddy < EDDIES.length && D >= EDDIES[this.eddy].d) {
      const i = this.eddy++;
      const hit = p.flight.active && Math.abs(p.x - eddyX(i)) < EDDY_R && Math.abs(p.y - eddyY(i)) < EDDY_UP;
      if (hit) {
        this.threaded++;
        this.rules.reward(ctx, 1, LINK_POINTS, 'eddy');
      }
      EDDY.i = i;
      EDDY.hit = hit;
      EDDY.n = this.threaded;
      EDDY.x = eddyX(i);
      EDDY.y = eddyY(i);
      EDDY.d = EDDIES[i].d;
      this.bus.emit('eddy', EDDY);
      if (i === EDDIES.length - 1 && this.threaded === EDDIES.length) this.line(ctx, 'wind');
    }
    // The hop: in the air over its stones (the left lane has none to hop), not a stone touched on the way.
    if (run.crossing === 'bridge' && !this.hopped && D >= BRIDGE_LINE.hop) {
      this.hopped = true;
      if (!p.grounded && p.x > -LANE * 0.5 && run.hits === this.hitsAt) this.link(ctx, 'hop', p.x, BRIDGE_LINE.hop);
    }
    if (run.crossing === 'bridge' && D >= FORK.end) {
      const clean = run.hits === this.hitsAt;
      if (clean) this.earn('boots');
      if (clean && this.links === BRIDGE_LINKS) this.line(ctx, 'bridge');
      this.finish(ctx, clean);
    }
  }

  private link(ctx: GameContext, kind: GameEvents['link']['kind'], x: number, d: number): void {
    this.links++;
    if (kind === 'arch') this.tr.arch = true;
    else if (kind === 'hop') this.tr.hop = true;
    else this.tr.dlink = true;
    this.rules.reward(ctx, 1, LINK_POINTS, kind);
    LINK.kind = kind;
    LINK.n = this.links;
    LINK.x = x;
    LINK.d = d;
    this.bus.emit('link', LINK);
  }

  private line(ctx: GameContext, route: 'bridge' | 'wind'): void {
    this.rules.reward(ctx, 1, LINE_POINTS, `${route} line`);
    LINE.route = route;
    this.bus.emit('line', LINE);
  }

  private finish(ctx: GameContext, clean: boolean): void {
    if (this.done) return;
    this.done = true;
    const run = ctx.run;
    const wind = run.crossing === 'wind';
    const record = !run.practice && run.mode === 'expedition';
    let stamp = null;
    if (wind && record) {
      if (run.stamp && clean) stamp = ctx.wear.stampLanded();
      else ctx.wear.stampMissed();
    }
    const links = wind ? this.threaded : this.links;
    const line = wind ? links === EDDIES.length : clean && links === BRIDGE_LINKS;
    const t = this.tr;
    t.coins = run.coins - this.coinsAt;
    if (!wind) t.landed = clean;
    t.clean = clean;
    t.wind = wind && clean;
    t.bridge = !wind && line;
    this.bus.emit('crossed', { route: wind ? 'wind' : 'bridge', clean, coins: t.coins, swept: run.swept, caught: run.stamp, stamp, links, line });
    this.trial(ctx);
  }

  /**
   * The worn pair's trial: met the moment everything it asks for has happened on this crossing (some of it after the
   * landing: the drone, a sweep beyond). Kept once, as a mark; in practice it is only said. Its conditions are the ones
   * the results card lists, filled by the one `fill`, so the card can never say otherwise than the game decided.
   */
  private trial(ctx: GameContext): void {
    const t = this.tr;
    const run = ctx.run;
    if (!t.pair || t.met || !this.done || run.distance > TRIAL_BY || run.phase !== 'running') return;
    const n = this.fill(ctx);
    for (let i = 0; i < n; i++) if (!this.cs[i].done) return;
    t.met = true;
    run.trial = t.pair;
    TRIAL.pair = t.pair;
    TRIAL.practice = run.practice;
    TRIAL.first = !run.practice && ctx.wear.trialDone(t.pair);
    this.bus.emit('trial', TRIAL);
  }

  /** Write the worn pair's conditions as they stand into `cs`; how many there are. */
  private fill(ctx: GameContext): number {
    const t = this.tr;
    const run = ctx.run;
    let n = 0;
    const put = (text: string, done: boolean, note: string): void => {
      const c = this.cs[n++];
      c.text = text;
      c.done = done;
      c.note = note;
    };
    const wind = run.crossing === 'wind';
    const flown = wind && this.done;
    const reached = run.crossing !== null;
    const swept = Math.max(0, run.swept - t.sweptAt);
    const leaf = () => put('Catch the brass leaf', run.stamp, run.stamp ? 'caught' : !reached ? 'not reached' : wind ? 'missed' : 'by the bridge');
    const safe = (text: string) => put(text, t.wind, t.wind ? 'safe' : !flown ? (run.crossing === 'bridge' ? 'by the bridge' : 'not reached') : 'rough');
    const lane = () => put('Land in the left lane', t.wind && t.lane === -1, flown ? LANES[t.lane + 1] : '—');
    const heel = (text: string) => put(text, t.heel, t.heel ? `${Math.round(t.heelMs)} ms early` : 'none');
    const sweep = () => put(`Roll, then sweep in ${SWEEP} coins`, t.landed && wind && swept >= SWEEP, `${Math.min(SWEEP, wind && t.landed ? swept : 0)}/${SWEEP}`);
    switch (t.pair) {
      case 'brooch+clasp':
        put('Thread all three eddies', this.threaded === EDDIES.length, `${this.threaded}/${EDDIES.length}`);
        leaf();
        safe('Land safely with it');
        break;
      case 'brooch+boots':
        leaf();
        safe('Land safely with it');
        heel('Leave the landing on a kept dash');
        break;
      case 'brooch+cuffs':
        leaf();
        safe('Land safely with it');
        sweep();
        break;
      case 'clasp+boots':
        safe('Cross by the wind, safe landing');
        lane();
        heel('Leave it on a kept dash');
        put('Dash straight through the drone', t.drone, t.drone ? 'sliced' : 'missed');
        break;
      case 'clasp+cuffs':
        safe('Cross by the wind, safe landing');
        lane();
        sweep();
        break;
      case 'boots+cuffs': {
        // Untouched as it stood at the end of the deck (a stumble further on is another stretch of the run).
        const clean = run.crossing === 'bridge' && (this.done ? t.clean : run.hits === this.hitsAt);
        const across = Math.max(0, (this.done ? t.coins : run.coins - this.coinsAt) * (run.crossing === 'bridge' ? 1 : 0));
        put('Roll under the arch', t.arch, t.arch ? 'clean' : run.crossing === 'wind' ? 'by the wind' : 'missed');
        put('Hop over the stones', t.hop, t.hop ? 'clean' : 'missed');
        put('Dash through the drone', t.dlink, t.dlink ? 'sliced' : 'missed');
        put('Not a stone touched', clean && this.open, run.crossing !== 'bridge' ? '—' : clean ? 'untouched' : 'hit');
        heel('Kept dash off the stones');
        put(`Bring ${ACROSS} coins across`, run.crossing === 'bridge' && across >= ACROSS, `${across}/${ACROSS}`);
        break;
      }
    }
    return n;
  }

  worn(ctx: GameContext): WearId[] {
    return IDS.filter((id) => ctx.gear[id]);
  }

  /** The run as the results card tells it. Called once, as the run ends. */
  report(ctx: GameContext): RunReport {
    const run = ctx.run;
    const worn = IDS.filter((id) => ctx.gear[id]);
    const pair = run.mode === 'expedition' ? trialOf(pairKey(worn)) : null;
    const u = this.use;
    const wind = run.crossing === 'wind';
    const uses: PieceUse[] = worn.map((id) => {
      if (id === 'brooch') return { id, n: u.deep, text: u.deep ? `${u.deep} turn${u.deep > 1 ? 's' : ''} bent further` : u.flew ? 'No turn held past ⅛ s' : 'Only works in the air' };
      if (id === 'clasp') return { id, n: u.stops, text: u.stops ? `${u.stops} quick stop${u.stops > 1 ? 's' : ''}` : u.flew ? 'No turn let go in the air' : 'Only works in the air' };
      if (id === 'boots') return { id, n: u.heels, text: u.heels ? `${u.heels} kept dash${u.heels > 1 ? 'es' : ''} · ${Math.round(u.heelMs)} ms early` : 'No dash tapped before a landing' };
      const t = run.trip;
      if (id === 'sash') return { id, n: t.cut ? 1 : 0, text: t.cut ? `One cut across the wall, at ${Math.round(t.cut)} m` : t.entry === 'caught' ? 'No hard turn back after a held carve' : 'Only works on the spillway' };
      if (id === 'pin') return { id, n: t.rebound ? 1 : 0, text: t.rebound ? 'One rebound off the white water' : t.exit ? 'No slam into the white water' : 'Only works at the plunge pool' };
      return { id, n: u.sweeps, text: u.sweeps ? `${u.sweeps} sweep${u.sweeps > 1 ? 's' : ''} · ${run.swept} coin${run.swept === 1 ? '' : 's'} pulled in` : 'No clean roll under an arch' };
    });
    // The pair this run was made with: its tracker may not have opened (a run that ended before the fork).
    if (!this.tr.pair && pair) this.tr.pair = pair;
    const n = pair ? this.fill(ctx) : 0;
    const t = this.tr;
    return {
      worn,
      pair,
      route: run.crossing,
      practice: run.practice,
      met: pair !== null && run.trial === pair,
      kept: pair !== null && ctx.wear.data.trials.includes(pair),
      conds: this.cs.slice(0, n).map((c) => ({ ...c })),
      uses,
      links: wind ? this.threaded : this.links,
      line: wind ? this.threaded === EDDIES.length : t.bridge,
      clean: this.done ? t.clean : false,
      caught: run.stamp,
      coins: this.done ? t.coins : run.crossing ? run.coins - this.coinsAt : 0,
      swept: run.swept,
      score: run.score,
      distance: Math.floor(run.distance),
      trip: null,
      lent: null,
    };
  }
}
