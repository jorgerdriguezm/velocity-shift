import { LANE } from '../config/Tuning';
import type { EventBus, GameEvents } from '../core/EventBus';
import type { FrameTime, GameContext, System } from '../core/Types';
import { leafCount, type LeafWay, type Leaves } from '../meta/Canopy';
import { REPAIR_WHEEL } from '../meta/Expedition';
import type { WearId } from '../meta/Wearables';
import { PLAN } from '../world/Plan';
import { openSpill } from '../world/Route';
import { CROWN, DRY, MARKS, MARK_R, ROOTS, SPILL, SpillWater, TREE_D } from '../world/Spillway';
import type { Crossing } from './Crossing';
import type { Rules } from './Rules';

/** The tree starts to open once she can see it, wherever the last link was made. */
const BLOOM_FROM = 572;
/** Where the water waits for the gate, and how fast it comes: let into the spillway, and on to the roots once they are open. */
const FEEDER = SPILL.gate - 17;
const FLOW_SPILL = 32;
const FLOW_ROOTS = 150;
/** The relay's finish line, and the end of the chapter: the last paving of the court. */
export const CHAPTER_END = 752;
/** Past here a gate, or the roots, left as they were is a gate missed. */
const GATE_BY = SPILL.handle.d + 5;
const ROOTS_BY = 612;
const LINK_POINTS = 20;

export type Entry = 'caught' | 'upright' | 'early' | 'late' | 'stone';
export type Exit = 'crest' | 'late' | 'spout';

/** Everything the gallery saw on this run. Written by the rules of the chapter, read by the picture, the HUD and the results. */
export interface Trip {
  /** She has the relic of the landing with her. */
  carried: boolean;
  gateNow: 'carried' | 'handle' | null;
  rootsNow: boolean;
  /** At the sluice: how she met it, and how far from it (m, + = after it) her roll began. */
  entry: Entry | null;
  rollAt: number;
  /** How she left the water, how far past the start of the lift zone, and the throw she had gathered. */
  exit: Exit | null;
  exitAt: number;
  charge: number;
  /** A skip off the water before the crest: metres short of the lift zone (0: none). */
  early: number;
  cut: number;
  rebound: boolean;
  /** Wake marks touched (of 3) and dry arches rolled (of 2). */
  marks: number;
  dry: number;
  crown: 'hit' | 'missed' | null;
  /** How far off the crown's middle she passed (m, + = right of it; and above it). */
  offX: number;
  offY: number;
  valve1: boolean;
  root: boolean;
  valve2: boolean;
  roots: LeafWay | null;
  perch: 'walk' | 'stone' | null;
  perchX: number;
  /** The relay: each leaf made (or not), and the coins in hand as it was judged. */
  leaves: Leaves;
  judged: number;
  at: [number, number, number];
}
export const freshTrip = (): Trip => ({
  carried: false,
  gateNow: null,
  rootsNow: false,
  entry: null,
  rollAt: 0,
  exit: null,
  exitAt: 0,
  charge: 0,
  early: 0,
  cut: 0,
  rebound: false,
  marks: 0,
  dry: 0,
  crown: null,
  offX: 0,
  offY: 0,
  valve1: false,
  root: false,
  valve2: false,
  roots: null,
  perch: null,
  perchX: 0,
  leaves: [null, null, null],
  judged: 0,
  at: [0, 0, 0],
});

const GATE: GameEvents['gate'] = { how: 'carried', first: false, d: 0 };
const SPILLED: GameEvents['spillOpen'] = { d: 0 };
const MARK: GameEvents['mark'] = { i: 0, hit: false, n: 0, d: 0 };
const VALVE: GameEvents['valve'] = { i: 0, ok: false, linked: false, x: 0, d: 0 };
const CROWNED: GameEvents['crown'] = { hit: false, x: 0, y: 0, d: 0 };
const FREED: GameEvents['roots'] = { way: 'high', first: false, x: 0, y: 0, d: 0 };
const BLOOM: GameEvents['bloom'] = { first: false, d: 0 };
const LEAF: GameEvents['leaf'] = { i: 0, way: null, n: 0, ahead: null, coins: 0 };

/**
 * The second half of the first chapter (Phase 6): the water gate, the ride, the roots, the crown; and the relay run over
 * the same ground. Like `Crossing` it mostly watches. What it decides (a gate opened, roots released, a leaf made) it
 * decides here once, writes at once, and says on the bus; the picture, the sound, the HUD and the tools all hear the
 * same events.
 */
export class Chapter implements System {
  readonly name = 'chapter';
  private ctx: GameContext | null = null;
  private lastD = 0;
  private exited = false;

  constructor(
    private readonly bus: EventBus,
    private readonly rules: Rules,
    private readonly crossing: Crossing,
  ) {
    const on = (f: (ctx: GameContext, t: Trip) => void): void => {
      const c = this.ctx;
      if (c && c.run.mode === 'expedition') f(c, c.run.trip);
    };
    bus.on('relic', () => on((c, t) => {
      if (Math.abs(c.run.distance - PLAN.relic) < 12) t.carried = true;
    }));
    bus.on('roll', () => on((c, t) => {
      if (t.entry === null) t.rollAt = c.run.distance - SPILL.arch;
    }));
    bus.on('caught', () => on((_, t) => (t.entry = 'caught')));
    bus.on('jump', () => on((c, t) => {
      const D = c.run.distance;
      const p = c.player;
      if (p.ride.active) t.early = SPILL.lift0 - D;
      // Off the end of the channel after the crest: the player has already let go of the water.
      else if (t.entry === 'caught' && !t.exit && D > SPILL.lift1 - 1) this.leave(c, t, 'late', D);
    }));
    bus.on('cutback', (e) => on((_, t) => (t.cut = e.d)));
    bus.on('crest', (e) => on((c, t) => {
      if (e.rebound) t.rebound = true;
      else {
        t.charge = e.charge;
        this.leave(c, t, 'crest', e.d);
      }
    }));
    bus.on('spout', (e) => on((c, t) => this.leave(c, t, 'spout', e.d)));
    bus.on('land', () => on((c) => {
      // Down on her feet after the ride, by whichever end she left it: the spillway is cleared.
      if (!this.exited || c.player.ride.active) return;
      this.exited = false;
      if (c.run.practice || !c.canopy.has('gate')) return;
      c.canopy.note('cleared');
      this.crossing.earn('sash');
    }));
    bus.on('perch', (e) => on((c, t) => {
      t.perch = c.player.y > 2 ? 'walk' : 'stone';
      t.perchX = e.x;
    }));
    bus.on('rolled', (e) => on((c, t) => {
      if (Math.abs(e.d - ROOTS.arch) < 1) t.root = true;
      if (DRY.some((a) => Math.abs(a.d - e.d) < 1)) {
        t.dry++;
        this.rules.reward(c, 1, LINK_POINTS, 'dry arch');
        if (t.dry === DRY.length) this.leaf(c, 1, 'low');
      }
    }));
    bus.on('crossed', (e) => on((c) => {
      const way: LeafWay | null = e.route === 'wind' ? (e.caught && e.clean ? 'high' : null) : e.clean && e.links >= 2 ? 'low' : null;
      this.leaf(c, 0, way);
    }));
  }

  reset(ctx: GameContext): void {
    this.ctx = ctx;
    this.lastD = ctx.run.distance;
    this.exited = false;
  }

  /** Wheel, gate and roots together: whether water reaches the tree. Never stored. */
  static restored(ctx: GameContext): boolean {
    return ctx.expedition.has(REPAIR_WHEEL) && ctx.canopy.has('gate') && ctx.canopy.has('roots');
  }

  private leave(ctx: GameContext, t: Trip, how: Exit, d: number): void {
    t.exit = how;
    t.exitAt = d - SPILL.lift0;
    this.exited = true;
    void ctx;
  }

  /** The brass flower was turned by hand, or the relic turned the gate as she came up to it. */
  openGate(ctx: GameContext, how: 'carried' | 'handle'): void {
    const run = ctx.run;
    if (run.gate) return;
    run.gate = true;
    run.trip.gateNow = how;
    // The relic has done it: the brass flower goes, with its light and its arrows, or they would call her to nothing.
    const K = ctx.course.picks;
    for (let i = K.n - 1; i >= 0; i--) if (K.items[i].handle && K.items[i].gate) K.remove(i);
    const first = !run.practice && ctx.canopy.reach('gate');
    GATE.how = how;
    GATE.first = first;
    GATE.d = run.distance;
    this.bus.emit('gate', GATE);
    this.link(ctx);
  }

  /** A link was made (here, or the wheel's): water runs as far as it can, and the tree opens if it was the last one. */
  link(ctx: GameContext): void {
    const run = ctx.run;
    if (run.mode !== 'expedition') return;
    if (!run.spill && run.gate && ctx.expedition.has(REPAIR_WHEEL) && run.distance < SPILL.gate) {
      run.spill = true;
      openSpill(ctx.course);
      SpillWater.front = FEEDER;
      SPILLED.d = run.distance;
      this.bus.emit('spillOpen', SPILLED);
    }
    if (run.bloom === 0 && !run.practice && Chapter.restored(ctx)) {
      run.bloom = 1;
      this.crossing.earn('pin');
    }
  }

  private release(ctx: GameContext, way: LeafWay, x: number, y: number): void {
    const run = ctx.run;
    const t = run.trip;
    if (t.roots) return;
    t.roots = way;
    let first = false;
    if (!run.practice) {
      first = ctx.canopy.reach('roots');
      ctx.canopy.released(way);
    }
    run.roots = true;
    t.rootsNow = first;
    this.rules.reward(ctx, 2, LINK_POINTS * 2, way === 'high' ? 'crown' : 'roots');
    FREED.way = way;
    FREED.first = first;
    FREED.x = x;
    FREED.y = y;
    FREED.d = run.distance;
    this.bus.emit('roots', FREED);
    this.leaf(ctx, 2, way);
    this.link(ctx);
  }

  /** One of the relay's three, judged once. `ahead`: against her best run at the same place, or null without one. */
  private leaf(ctx: GameContext, i: number, way: LeafWay | null): void {
    const run = ctx.run;
    const t = run.trip;
    if (!run.relay || t.judged & (1 << i)) return;
    t.judged |= 1 << i;
    t.leaves[i] = way;
    t.at[i] = run.coins;
    const best = ctx.canopy.data.relay.best;
    LEAF.i = i;
    LEAF.way = way;
    LEAF.n = leafCount(t.leaves);
    LEAF.ahead = best ? LEAF.n - leafCount(best.leaves.slice(0, i + 1)) : null;
    if (best && LEAF.ahead === 0) LEAF.coins = run.coins - best.at[i];
    else LEAF.coins = 0;
    this.bus.emit('leaf', LEAF);
  }

  fixedUpdate(ctx: GameContext, time: FrameTime): void {
    const run = ctx.run;
    if (run.phase !== 'running' || run.mode !== 'expedition') return;
    const D = run.distance;
    const D0 = this.lastD;
    this.lastD = D;
    if (D < SPILL.carry - 20 || D0 > CHAPTER_END + 20) return;
    // The water's own way: to the end of the plunge pool, and past it only by open roots.
    if (run.spill && SpillWater.front < 1e8) {
      const on = SpillWater.front >= SPILL.pool1;
      if (!on || run.roots) SpillWater.front += (on ? FLOW_ROOTS : FLOW_SPILL) * time.dt;
      if (!run.roots) SpillWater.front = Math.min(SpillWater.front, SPILL.pool1);
      else if (SpillWater.front > PLAN.cistern0 + 40) SpillWater.front = 1e9;
    }
    const p = ctx.player;
    const t = run.trip;
    const past = (d: number): boolean => D0 < d && D >= d;

    // --- The gate.
    if (!run.gate && t.carried && D >= SPILL.carry && D < SPILL.gate) this.openGate(ctx, 'carried');
    if (past(GATE_BY) && !run.gate && !run.practice) ctx.canopy.note('pastGate');

    // --- The sluice.
    if (past(SPILL.arch - 12) && !run.practice) ctx.canopy.note('reached');
    if (past(SPILL.catch + 1.3) && t.entry === null) {
      const rolled = t.rollAt < 0 && t.rollAt > -30;
      t.entry = p.lane !== SPILL.lane ? 'stone' : !rolled ? 'upright' : p.rollT <= 0 ? 'early' : 'stone';
      if (!rolled) t.rollAt = 0;
    }
    if (t.entry === 'upright' && t.rollAt === 0 && p.rollT > 0 && D < SPILL.catch + 9) {
      t.entry = 'late';
      t.rollAt = D - SPILL.arch;
    }

    // --- On the water: the three wake marks.
    for (let i = 0; i < MARKS.length; i++) {
      const m = MARKS[i];
      if (!past(m.d) || !run.spill) continue;
      const hit = p.ride.active && Math.abs(p.ride.u - m.u) < MARK_R;
      if (hit) {
        t.marks++;
        this.rules.reward(ctx, 1, LINK_POINTS, 'wake');
      }
      if (!p.ride.active) continue;
      MARK.i = i;
      MARK.hit = hit;
      MARK.n = t.marks;
      MARK.d = m.d;
      this.bus.emit('mark', MARK);
      if (t.marks === MARKS.length) this.leaf(ctx, 1, 'high');
    }
    if (past(SPILL.end + 1)) this.leaf(ctx, 1, null);

    // --- The roots, from below.
    if (past(ROOTS.valve1.d)) this.valve(ctx, 0, ROOTS.valve1.lane);
    if (past(ROOTS.valve2.d)) this.valve(ctx, 1, ROOTS.valve2.lane);
    // --- And from above: through the crown of leaves.
    if (past(CROWN.d) && !p.grounded && p.y > 3) {
      t.offX = p.x - CROWN.x;
      t.offY = p.y - CROWN.y;
      const hit = Math.abs(t.offX) < CROWN.r && Math.abs(t.offY) < CROWN.up;
      t.crown = hit ? 'hit' : 'missed';
      CROWNED.hit = hit;
      CROWNED.x = CROWN.x;
      CROWNED.y = CROWN.y;
      CROWNED.d = CROWN.d;
      this.bus.emit('crown', CROWNED);
      if (hit) this.release(ctx, 'high', CROWN.x, CROWN.y);
    }
    if (past(ROOTS_BY)) {
      if (!run.roots && !run.practice) ctx.canopy.note('pastRoots');
      this.leaf(ctx, 2, null);
    }

    // --- The tree.
    if (run.bloom === 1 && D >= BLOOM_FROM && D < PLAN.cistern0 && SpillWater.front >= TREE_D) {
      run.bloom = 2;
      BLOOM.first = !ctx.canopy.data.bloomed;
      BLOOM.d = D;
      ctx.canopy.note('bloomed');
      this.bus.emit('bloom', BLOOM);
    }
  }

  private valve(ctx: GameContext, i: 0 | 1, lane: number): void {
    const p = ctx.player;
    const t = ctx.run.trip;
    const ok = p.y < 1.5 && Math.abs(p.x - lane * LANE) < 1.05;
    if (i === 0) t.valve1 = ok;
    else t.valve2 = ok;
    const linked = i === 0 ? ok : ok && t.valve1 && t.root;
    VALVE.i = i;
    VALVE.ok = ok;
    VALVE.linked = linked;
    VALVE.x = lane * LANE;
    VALVE.d = i === 0 ? ROOTS.valve1.d : ROOTS.valve2.d;
    this.bus.emit('valve', VALVE);
    if (i === 1 && linked) this.release(ctx, 'low', lane * LANE, 0.6);
  }
}

// --- What the results say ------------------------------------------------------------------------------------------------

export interface TripReport {
  /** What came off, in the order it happened. */
  did: string[];
  /** Where it was missed, only ever what the run itself recorded; and what to try. */
  miss: string;
  tip: string;
  /** Which practice would help, and a piece she owns that would. */
  drill: 'crossing' | 'spillway' | null;
  suggest: WearId | null;
}

const m1 = (v: number): string => `${Math.abs(v).toFixed(Math.abs(v) < 10 ? 1 : 0)} m`;

/** The gallery's part of a finished run, in words. Every line is a fact the run recorded; nothing is guessed. */
export function tripReport(ctx: GameContext, touch: boolean): TripReport {
  const run = ctx.run;
  const t = run.trip;
  const own = (id: WearId): WearId | null => (ctx.wear.has(id) && !ctx.gear[id] ? id : null);
  const roll = touch ? 'swipe down' : '↓';
  const jump = touch ? 'swipe up' : '↑';
  const did: string[] = [];
  const out: TripReport = { did, miss: '', tip: '', drill: null, suggest: null };
  if (t.gateNow) did.push(t.gateNow === 'carried' ? 'Opened the water gate with the relic' : 'Opened the water gate by hand');
  if (t.entry === 'caught') did.push('Caught the wave');
  if (t.cut) did.push('Cut across the wall');
  if (t.marks === MARKS.length) did.push('Rode the whole marked wake');
  if (t.dry === DRY.length) did.push('Threaded the dry arches');
  if (t.exit === 'crest') did.push(t.charge > 0.6 ? 'Took the crest with the wall behind you' : 'Took the crest');
  if (t.rebound) did.push('Rebounded off the white water');
  if (t.roots) did.push(t.roots === 'high' ? 'Released the seed from the crown' : 'Turned both root valves');
  if (t.perch === 'walk') did.push('Landed on the walkway');

  const D = run.distance;
  const say = (miss: string, tip: string, drill: TripReport['drill'], suggest: WearId | null = null): TripReport => {
    out.miss = miss;
    out.tip = tip;
    out.drill = drill;
    out.suggest = suggest;
    return out;
  };
  if (D > GATE_BY && !run.gate) return say('The water gate is still shut.', `Carry the relic from the landing (middle lane, ${PLAN.relic} m), or take the brass flower in the left lane at ${SPILL.handle.d} m.`, null);
  if (t.roots || D < SPILL.catch) return out;
  const flown = t.exit === 'crest' || t.exit === 'late' || t.rebound;
  if (t.crown === 'missed' && !flown) {
    // Up here off the mushroom in the middle lane: it reaches the walkway, never the crown.
    if (t.valve1) return say('Turned the first valve, then bounced over the second.', `Follow the rill: left, and roll (${roll}) under the root at ${Math.round(ROOTS.arch)} m.`, 'spillway');
    return say('The mushroom falls short of the crown.', `${run.spill ? 'The crest of the wave' : 'With the water running, the crest of the wave'} throws you that high. Or turn the two root valves underneath.`, 'spillway');
  }
  if (t.crown === 'missed') {
    const x = t.offX;
    if (Math.abs(x) >= CROWN.r) {
      const left = x < 0;
      return say(`Passed ${m1(x)} ${left ? 'left' : 'right'} of the crown.`, left ? 'Start the right turn sooner after take-off, or hold the wall longer: a full bank throws you across.' : 'Let go of the turn a little sooner.', 'spillway', left ? own('brooch') : own('clasp'));
    }
    return say(`Passed ${m1(t.offY)} ${t.offY < 0 ? 'under' : 'over'} the crown.`, 'Take the crest from higher up the wall.', 'spillway');
  }
  if (t.exit === 'late') return say(`Jumped ${m1(t.exitAt - (SPILL.lift1 - SPILL.lift0))} after the crest.`, `${jump === '↑' ? 'Press ↑' : 'Swipe up'} on the brass lip, while the wall still stands beside you.`, 'spillway', own('pin'));
  if (t.exit === 'spout') {
    if (t.early > 0) return say(`Jumped ${m1(t.early)} before the crest, and came back down on the water.`, 'Wait for the brass lip.', 'spillway');
    if (!t.valve1) return say('Rode out low, and past the first valve.', 'Follow the rill out of the pool: the first valve stands in the middle lane.', 'spillway', own('pin'));
  }
  if (run.spill && t.entry === 'late') return say(`Rolled ${m1(t.rollAt)} after the sluice.`, `Roll (${roll}) a stride before it, in the left lane.`, 'spillway');
  if (run.spill && t.entry === 'upright') return say('Met the sluice standing up.', `Roll (${roll}) a stride before it.`, 'spillway');
  if (run.spill && t.entry === 'early') return say(`Rolled ${m1(t.rollAt)} before the sluice, and stood up too soon.`, 'Roll later: one stride before it is enough.', 'spillway');
  if (D > ROOTS.valve2.d) {
    if (t.valve1 && !t.root) return say('Turned the first valve, but not the root behind it.', `Follow the rill: left, and roll (${roll}) under the root at ${Math.round(ROOTS.arch)} m.`, 'spillway');
    if (t.valve1 && !t.valve2) return say('One valve short.', 'Stay in the left lane out of the roll: the second valve stands right behind the root.', 'spillway');
    return say('The roots are still closed.', 'Follow the rill: middle lane, then left and under the root. Or over the top, through the crown of leaves.', 'spillway');
  }
  return out;
}
