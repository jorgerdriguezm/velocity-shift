import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import type { AudioEngine } from './Synth';

type Layer = 'pad' | 'pluck' | 'base' | 'hats' | 'hats16' | 'lead' | 'threat';
const LAYERS: Layer[] = ['pad', 'pluck', 'base', 'hats', 'hats16', 'lead', 'threat'];

interface Chord {
  /** Chord root, semitones above the key root. */
  r: number;
  /** Chord tones relative to the key root. */
  tones: number[];
}

interface Style {
  /** Key root (MIDI) — the bass plays an octave below. */
  root: number;
  prog: Chord[];
  /** 16-step bass rhythm: 0 rest, 1 root, 2 octave, 5 fifth. */
  bass: number[];
  /** Lead arpeggio walk over the chord tones (index into tones+octaves). */
  arp: number[];
}

const i = (r: number): Chord => ({ r, tones: [r, r + 3, r + 7] });
const I = (r: number): Chord => ({ r, tones: [r, r + 4, r + 7] });

/** One style per district (key, progression, groove), cross-switched on the next bar after a warp. */
const STYLES: Style[] = [
  // Metro Yard — A minor, i VI III VII, driving offbeat bass.
  { root: 57, prog: [i(0), I(8), I(3), I(10)], bass: [1, 0, 2, 0, 1, 0, 2, 0, 1, 0, 2, 0, 1, 0, 2, 5], arp: [0, 1, 2, 3, 2, 1, 2, 4] },
  // Skyline Overpass — F# minor, i VII VI VII, rolling 16ths.
  { root: 54, prog: [i(0), I(10), I(8), I(10)], bass: [1, 1, 2, 1, 1, 1, 2, 1, 1, 1, 2, 1, 1, 5, 2, 1], arp: [0, 2, 4, 2, 1, 3, 5, 3] },
  // Sunken Aqueduct — E minor, i iv VI VII, warmer and sparser.
  { root: 52, prog: [i(0), i(5), I(8), I(10)], bass: [1, 0, 0, 2, 0, 0, 1, 0, 1, 0, 0, 2, 0, 5, 1, 0], arp: [0, 1, 2, 4, 3, 2, 1, 2] },
  // Maglev Core — B minor, i III VII VI, syncopated and bright.
  { root: 59, prog: [i(0), I(3), I(10), I(8)], bass: [1, 0, 2, 1, 0, 2, 1, 0, 2, 1, 0, 2, 1, 0, 5, 2], arp: [0, 3, 1, 4, 2, 5, 3, 4] },
];

/**
 * Procedural, layered soundtrack. A look-ahead step sequencer (16ths, scheduled ~120 ms ahead on the
 * audio clock) drives per-layer gain buses, and the game state only moves layer *targets*:
 *
 * - title / game-over: pad + plucked arpeggio;
 * - running: base beat (four-on-the-floor kick, clap, bass) + pad;
 * - flow ×2: hi-hat layer; ×4 and up: 16th shimmer hats;
 * - Overdrive: synth lead arpeggio (with tempo delay);
 * - Sentinel encounter: pulsing threat stabs;
 * - tempo rises with the pace tier; the key/progression changes with the district (on a bar line);
 * - warp tunnel: music low-pass closes, then opens with the exit flash; death sweeps it shut.
 */
export class MusicEngine implements System {
  readonly name = 'music';
  private readonly gains = new Map<Layer, GainNode>();
  private readonly target = new Map<Layer, number>();
  private timer = 0;
  private step = 0;
  private nextT = 0;
  private bpm = 108;
  private style = 0;
  private pendingStyle = 0;

  constructor(
    private readonly eng: AudioEngine,
    ctx: GameContext,
  ) {
    for (const l of LAYERS) this.target.set(l, 0);
    eng.onUnlock(() => this.start());
    const bus = ctx.bus;
    bus.on('district', ({ biome }) => (this.pendingStyle = biome));
    bus.on('warp', ({ on }) => {
      if (on) this.eng.filterTo(700, 0.35);
      else this.eng.filterTo(18000, 0.12);
    });
    bus.on('runStart', () => {
      this.eng.filterTo(18000, 0.05);
      this.pendingStyle = ctx.run.biome;
    });
    bus.on('death', () => this.eng.filterTo(260, 0.25));
    bus.on('gameOver', () => this.eng.filterTo(2600, 1.2));
    bus.on('stumble', () => this.eng.duck(0.6, 0.5));
  }

  /** Key root of what's playing (SFX tune to it). */
  get root(): number {
    return STYLES[this.style].root;
  }

  private start(): void {
    const ac = this.eng.ac;
    if (!ac) return;
    for (const l of LAYERS) {
      const g = ac.createGain();
      g.gain.value = 0;
      g.connect(this.eng.musicIn);
      this.gains.set(l, g);
    }
    this.nextT = ac.currentTime + 0.1;
    this.timer = window.setInterval(() => this.pump(), 25);
  }

  dispose(): void {
    clearInterval(this.timer);
  }

  private on(l: Layer): boolean {
    return (this.target.get(l) ?? 0) > 0.01 || (this.gains.get(l)?.gain.value ?? 0) > 0.01;
  }

  private pump(): void {
    const ac = this.eng.ac;
    if (!ac || ac.state !== 'running') return;
    const now = ac.currentTime;
    if (this.nextT < now - 0.25) this.nextT = now + 0.05; // fell behind (throttled timer)
    while (this.nextT < now + 0.12) {
      this.schedule(this.step, this.nextT);
      this.nextT += 60 / this.bpm / 4;
      this.step++;
    }
  }

  private schedule(step: number, t: number): void {
    const e = this.eng;
    const s = step % 16;
    if (s === 0 && this.pendingStyle !== this.style) this.style = this.pendingStyle;
    const st = STYLES[this.style];
    const bar = Math.floor(step / 16) % 4;
    const ch = st.prog[bar];
    const beat = 60 / this.bpm;
    const g = (l: Layer): GainNode => this.gains.get(l)!;

    if (this.on('pad') && s === 0) e.pad(t, g('pad'), ch.tones.map((n) => st.root + n - 12), beat * 4);
    if (this.on('pluck') && s % 3 === 0) {
      const tones = ch.tones;
      e.pluck(t, g('pluck'), st.root + tones[(s / 3) % tones.length] + 12 * (s > 8 ? 1 : 0));
    }
    if (this.on('base')) {
      if (s % 4 === 0) e.kick(t, g('base'), s === 0 ? 1 : 0.9);
      if (s === 4 || s === 12) e.clap(t, g('base'));
      const b = st.bass[s];
      if (b) e.bass(t, g('base'), st.root - 24 + ch.r + (b === 2 ? 12 : b === 5 ? 7 : 0), beat * 0.22, s % 4 === 0 ? 1 : 0.8);
    }
    if (this.on('hats')) {
      if (s % 2 === 0) e.hat(t, g('hats'), s % 4 === 2, s % 4 === 2 ? 1 : 0.7);
    }
    if (this.on('hats16') && s % 2 === 1) e.hat(t, g('hats16'), false, 0.5);
    if (this.on('lead')) {
      const tones = ch.tones;
      const idx = st.arp[s % 8] + (s >= 8 ? 1 : 0);
      const m = st.root + 12 + tones[idx % 3] + 12 * Math.floor(idx / 3);
      e.lead(t, g('lead'), m, beat * 0.24);
    }
    if (this.on('threat') && (s === 0 || s === 3 || s === 6 || s === 8 || s === 11 || s === 14)) {
      e.stab(t, g('threat'), st.root + (s === 6 || s === 14 ? 1 : 0), s === 0 ? 1.2 : 0.9);
    }
  }

  private set(l: Layer, v: number, tau = 0.25): void {
    if (this.target.get(l) === v) return;
    this.target.set(l, v);
    const g = this.gains.get(l);
    if (g && this.eng.ac) g.gain.setTargetAtTime(v, this.eng.ac.currentTime, tau);
  }

  frameUpdate(ctx: GameContext, _t: FrameTime): void {
    if (!this.eng.ac || !this.gains.size) return;
    const run = ctx.run;
    const running = run.phase === 'running';
    const alive = running || run.phase === 'paused';
    this.set('pad', alive ? 0.55 : 0.9, 0.6);
    this.set('pluck', alive ? 0 : 0.8, 0.5);
    this.set('base', alive ? 1 : 0, alive ? 0.05 : 0.4);
    this.set('hats', alive && run.flow >= 2 ? 1 : 0, 0.15);
    this.set('hats16', alive && run.flow >= 4 ? 1 : 0, 0.15);
    this.set('lead', alive && run.overdrive > 0 ? 1 : 0, 0.12);
    this.set('threat', alive && (run.sentinel === 'warn' || run.sentinel === 'engaged') ? 1 : 0, 0.3);
    this.bpm = alive ? 124 + Math.min(4, run.speedTier) * 3 : 108;
  }
}
