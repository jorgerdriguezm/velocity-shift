import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { mtof, type AudioEngine } from './Synth';

/** Length of the beat-drop silence before OVERDRIVE and on bursting out of a warp tunnel (s). */
export const DROP = 0.2;
/** Seconds from pressing RUN to control: the pad cuts, a riser plays, the first downbeat lands. */
export const LAUNCH_LEAD = 0.18;

/**
 * Mixer buses. The five musical STEMS are bass · drums (kick / snare, with the hats on their own
 * fader) · chords · arp · lead; `boss` is the Sentinel ostinato overlay and `ambient` the menu pad.
 */
type Stem = 'bass' | 'drums' | 'hats' | 'chords' | 'arp' | 'lead' | 'boss' | 'ambient';
const STEMS: readonly Stem[] = ['bass', 'drums', 'hats', 'chords', 'arp', 'lead', 'boss', 'ambient'];
const WET: Record<Stem, number> = { bass: 0, drums: 0.06, hats: 0.03, chords: 0.45, arp: 0.3, lead: 0.24, boss: 0.16, ambient: 0.65 };
const ECHO: Record<Stem, number> = { bass: 0, drums: 0, hats: 0, chords: 0, arp: 0.26, lead: 0.34, boss: 0, ambient: 0 };

interface Bus {
  /** Voices connect here; swapped out wholesale to cut every ringing note on a beat-drop. */
  inp: GainNode;
  gain: GainNode;
  /** Level the game state asks for… */
  want: number;
  /** …and the level actually set (changes land on bar lines). */
  set: number;
}

const mask = (...steps: number[]): number => steps.reduce((m, s) => m | (1 << s), 0);

interface Mode {
  name: string;
  /** Tonic (MIDI). Chords sit around it, the bass an octave below. */
  root: number;
  /** The seven scale steps (semitones above the tonic). */
  scale: readonly number[];
  /** Five-note subset SFX pickups are locked to. */
  penta: readonly number[];
  /** Eight bars of chord roots, as scale degrees. */
  prog: readonly number[];
  seventh: boolean;
  /** 16 steps: 0 rest · 1 root · 2 octave · 3 fifth · 4 colour tone. */
  bass: readonly number[];
  /** Scale-degree offset of the bass colour tone (♭7 below in Dorian, ♭2 in Phrygian, ♯4 in Lydian). */
  colour: number;
  bassVoice: 'funk' | 'synth' | 'warm' | 'acid';
  kick: number;
  snare: number;
  ghost: number;
  /** 16 steps: 0 none · 1 closed · 2 open. */
  hat: readonly number[];
  /** Steps with a rhythmic chord stab on top of the pad (0 = pad only). */
  stab: number;
  pulse: boolean;
  pad: { type: OscillatorType; lo: number; hi: number; det: number };
  /** 16 steps of chord-tone index (−1 rest). */
  arp: readonly number[];
  arpVoice: 'mute' | 'saw' | 'bell' | 'blip';
  leadVoice: 'funk' | 'wave' | 'bell' | 'cyber';
  /** The 8-bar lead hook: [step 0‥127, scale degree, length in 16ths]. */
  hook: readonly (readonly [number, number, number])[];
}

/** One musical identity per district. */
const MODES: readonly Mode[] = [
  {
    // Metro Yard — D Dorian funk: Dm7 ⇄ G7 vamp, syncopated FM bass, clav comping.
    name: 'D Dorian',
    root: 50,
    scale: [0, 2, 3, 5, 7, 9, 10],
    penta: [0, 3, 5, 7, 10],
    prog: [0, 3, 0, 3, 0, 3, 6, 3],
    seventh: true,
    bass: [1, 0, 0, 1, 0, 4, 1, 0, 0, 1, 0, 2, 0, 3, 4, 0],
    colour: -1,
    bassVoice: 'funk',
    kick: mask(0, 3, 8, 10),
    snare: mask(4, 12),
    ghost: mask(7, 15),
    hat: [1, 0, 1, 1, 1, 0, 2, 1, 1, 0, 1, 1, 1, 0, 2, 1],
    stab: mask(3, 6, 11, 14),
    pulse: false,
    pad: { type: 'sawtooth', lo: 420, hi: 1150, det: 8 },
    arp: [0, -1, 1, 2, -1, 1, -1, 2, 0, -1, 1, 3, -1, 2, 1, -1],
    arpVoice: 'mute',
    leadVoice: 'funk',
    hook: [
      [0, 4, 2], [3, 6, 1], [4, 7, 4], [10, 6, 2], [12, 4, 3],
      [16, 5, 2], [19, 4, 1], [20, 3, 4], [26, 1, 2], [28, 3, 3],
      [32, 4, 2], [35, 6, 1], [36, 7, 2], [38, 8, 2], [40, 9, 4], [46, 7, 2],
      [48, 8, 3], [51, 7, 1], [52, 5, 4], [58, 4, 2], [60, 3, 4],
      [64, 4, 2], [67, 6, 1], [68, 7, 4], [74, 6, 2], [76, 4, 3],
      [80, 5, 2], [83, 4, 1], [84, 3, 4], [90, 1, 2], [92, 3, 3],
      [96, 6, 2], [98, 8, 2], [100, 10, 4], [106, 8, 2], [108, 6, 4],
      [112, 5, 2], [114, 7, 2], [116, 8, 2], [118, 7, 2], [120, 4, 8],
    ],
  },
  {
    // Skyline Overpass — F♯ minor synthwave: i VI III VII, pumping 8th bass, 16th saw arp, crisp hats.
    name: 'F# minor',
    root: 54,
    scale: [0, 2, 3, 5, 7, 8, 10],
    penta: [0, 3, 5, 7, 10],
    prog: [0, 5, 2, 6, 0, 5, 2, 6],
    seventh: false,
    bass: [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 2, 0],
    colour: -1,
    bassVoice: 'synth',
    kick: mask(0, 4, 8, 12),
    snare: mask(4, 12),
    ghost: 0,
    hat: [1, 1, 2, 1, 1, 1, 2, 1, 1, 1, 2, 1, 1, 1, 2, 1],
    stab: 0,
    pulse: false,
    pad: { type: 'sawtooth', lo: 650, hi: 2300, det: 13 },
    arp: [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 4, 3, 2, 1, 2],
    arpVoice: 'saw',
    leadVoice: 'wave',
    hook: [
      [0, 4, 6], [6, 2, 2], [8, 4, 4], [12, 7, 4],
      [16, 9, 8], [24, 7, 4], [28, 9, 4],
      [32, 8, 6], [38, 6, 2], [40, 8, 4], [44, 9, 4],
      [48, 6, 12], [60, 8, 4],
      [64, 7, 6], [70, 9, 2], [72, 11, 4], [76, 9, 4],
      [80, 9, 8], [88, 7, 4], [92, 5, 4],
      [96, 8, 6], [102, 9, 2], [104, 11, 4], [108, 9, 4],
      [112, 8, 8], [120, 6, 4], [124, 8, 4],
    ],
  },
  {
    // Sunken Aqueduct — A Lydian: I ⇄ II with the ♯4 ringing, FM bells and plucks over a warm bass.
    name: 'A Lydian',
    root: 57,
    scale: [0, 2, 4, 6, 7, 9, 11],
    penta: [0, 2, 4, 7, 9],
    prog: [0, 1, 0, 1, 5, 1, 0, 4],
    seventh: true,
    bass: [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 4, 0, 1, 0, 3, 0],
    colour: 3,
    bassVoice: 'warm',
    kick: mask(0, 6, 8, 14),
    snare: mask(4, 12),
    ghost: 0,
    hat: [1, 0, 1, 0, 1, 0, 2, 0, 1, 0, 1, 0, 1, 0, 2, 1],
    stab: 0,
    pulse: false,
    pad: { type: 'triangle', lo: 900, hi: 2600, det: 6 },
    arp: [0, -1, 2, -1, 1, -1, 3, -1, 2, -1, 4, -1, 3, -1, 1, -1],
    arpVoice: 'bell',
    leadVoice: 'bell',
    hook: [
      [0, 4, 4], [4, 3, 4], [8, 2, 4], [12, 4, 4],
      [16, 3, 6], [22, 5, 2], [24, 8, 8],
      [32, 9, 4], [36, 7, 4], [40, 6, 4], [44, 4, 4],
      [48, 5, 8], [56, 3, 8],
      [64, 7, 4], [68, 9, 4], [72, 11, 6], [78, 9, 2],
      [80, 10, 8], [88, 8, 8],
      [96, 9, 4], [100, 7, 4], [104, 6, 4], [108, 7, 4],
      [112, 8, 6], [118, 6, 2], [120, 4, 8],
    ],
  },
  {
    // Maglev Core — C Phrygian cyber-pulse: gated square chords, ♭II stabs, 16th acid bass with slides.
    name: 'C Phrygian',
    root: 48,
    scale: [0, 1, 3, 5, 7, 8, 10],
    penta: [0, 3, 5, 7, 10],
    prog: [0, 0, 1, 0, 0, 6, 1, 0],
    seventh: false,
    bass: [1, 1, 2, 1, 0, 1, 4, 1, 1, 2, 1, 1, 0, 1, 4, 2],
    colour: 1,
    bassVoice: 'acid',
    kick: mask(0, 4, 8, 12),
    snare: mask(4, 12),
    ghost: mask(10),
    hat: [0, 1, 2, 1, 0, 1, 2, 1, 0, 1, 2, 1, 0, 1, 2, 1],
    stab: mask(0, 2, 4, 6, 8, 10, 12, 14),
    pulse: true,
    pad: { type: 'square', lo: 320, hi: 900, det: 5 },
    arp: [0, 2, 1, 2, 0, 2, 1, 3, 0, 2, 1, 2, 0, 3, 2, 1],
    arpVoice: 'blip',
    leadVoice: 'cyber',
    hook: [
      [0, 7, 1], [2, 7, 1], [3, 8, 1], [4, 7, 2], [8, 4, 2], [10, 6, 2], [12, 7, 4],
      [16, 7, 1], [18, 7, 1], [19, 8, 1], [20, 7, 2], [24, 9, 2], [26, 8, 2], [28, 7, 4],
      [32, 8, 2], [34, 10, 2], [36, 12, 4], [40, 10, 2], [42, 8, 2], [44, 5, 4],
      [48, 7, 6], [54, 4, 2], [56, 2, 4], [60, 4, 4],
      [64, 7, 1], [66, 7, 1], [67, 8, 1], [68, 7, 2], [72, 4, 2], [74, 6, 2], [76, 7, 4],
      [80, 6, 2], [82, 8, 2], [84, 10, 4], [88, 8, 2], [90, 6, 2], [92, 8, 4],
      [96, 8, 2], [98, 10, 2], [100, 12, 2], [102, 10, 2], [104, 8, 4], [108, 5, 4],
      [112, 7, 8], [120, 4, 4], [124, 7, 4],
    ],
  },
];

/** Hook lookup: per mode, step (0‥127) → index into `hook` (−1 none). */
const HOOK_AT: Int16Array[] = MODES.map((m) => {
  const at = new Int16Array(128).fill(-1);
  m.hook.forEach((h, i) => (at[h[0]] = i));
  return at;
});

// Sentinel: a tense, syncopated two-bar ostinato (semitones over the tonic: ♭2 and tritone bite).
const BOSS_STEPS = mask(0, 3, 6, 8, 11, 14);
const BOSS_KICK = mask(0, 3, 6, 10, 12);
const BOSS_NOTES = [
  [0, 0, 1, 0, 6, 5],
  [0, 0, 1, 0, 8, 7],
];

const degree = (m: Mode, d: number): number => {
  const o = Math.floor(d / 7);
  return m.root + m.scale[d - o * 7] + 12 * o;
};
/** Fold a note into [lo, lo + 12). */
const fold = (n: number, lo: number): number => lo + ((((n - lo) % 12) + 12) % 12);

/**
 * Adaptive, fully synthesised soundtrack on one master clock (126–140 BPM, rising with the pace tier).
 *
 * A look-ahead sequencer schedules 16ths on the audio clock. Game state never touches a playing
 * note: it only moves stem *targets*, and those — like the district's key / groove and the tempo —
 * are applied on the next bar line, so every change is quantized:
 *
 * - menu / game over: a warm ambient pad, nothing else;
 * - Flow ×1: bass + beat + quiet chords;   Flow ×2: hats and the arp fade in on the next bar;
 * - Flow ×4 / Overdrive: the 8-bar lead hook and octave bass;
 * - Sentinel: chords thin to bare fifths and a syncopated ostinato takes over, with lock-on pulses
 *   ticking through every attack telegraph;
 * - each district has its own mode, progression, groove and voices (see MODES);
 * - warp tunnels and stumbles sweep the music low-pass down to 320 Hz;
 * - OVERDRIVE and the burst out of a warp tunnel get a 200 ms beat-drop: every voice is cut, only
 *   the SFX riser is left, and the band slams back in on a downbeat.
 */
export class MusicEngine implements System {
  readonly name = 'music';
  private readonly buses = new Map<Stem, Bus>();
  private sidechain: GainNode | null = null;
  private timer = 0;
  private step = 0;
  private bar = 7;
  private nextT = 0;
  private bpm = 126;
  private wantBpm = 126;
  private mode = 0;
  private pendingMode = 0;
  /** Intensity 0‥3 and boss flag, as applied on the last bar line. */
  private level = 1;
  private wantLevel = 1;
  private boss = false;
  private wantBoss = false;
  private alive = false;
  /** Between RUN and control: the run's stems are already cued. */
  private launching = false;
  private launchedAt = -1;
  private inWarp = false;
  /** Crash + restart accent owed on the next downbeat (after a beat-drop). */
  private slam = false;
  /** Audio time until which the Sentinel is telegraphing a strike. */
  private lockUntil = 0;
  private lastBass = 0;
  private readonly chord: number[] = [];
  /** Counters for the Phase-4 smoke test. */
  readonly stats = { bars: 0, drops: 0, modeChanges: 0, sweeps: 0 };

  constructor(
    private readonly eng: AudioEngine,
    private readonly ctx: GameContext,
  ) {
    eng.onUnlock(() => this.start());
    const bus = ctx.bus;
    bus.on('district', ({ biome }) => (this.pendingMode = biome % MODES.length));
    bus.on('warp', ({ on }) => {
      this.inWarp = on;
      if (on) this.sweep(0.35);
      else this.drop();
    });
    bus.on('overdrive', ({ on }) => on && this.drop());
    // Launch from the home page: the pad drops out under the SFX riser for exactly the launch lead,
    // and the band's first downbeat lands as control begins.
    bus.on('launch', () => {
      const ac = this.eng.ac;
      this.inWarp = false;
      this.pendingMode = ctx.run.biome % MODES.length;
      this.launching = true;
      if (!ac || !this.buses.size) return;
      this.eng.filterTo(18000, 0.05);
      this.eng.dropout(ac.currentTime, LAUNCH_LEAD);
      this.alive = true;
      this.restart(LAUNCH_LEAD);
      this.slam = true;
      this.launchedAt = ac.currentTime;
    });
    bus.on('runStart', () => {
      const launched = this.launching && this.eng.now - this.launchedAt < 0.6;
      this.launching = false;
      this.inWarp = false;
      this.pendingMode = ctx.run.biome % MODES.length;
      this.eng.filterTo(18000, 0.05);
      this.alive = true;
      // Run again from the game-over card: straight in.
      if (!launched) this.restart(0.03);
    });
    bus.on('home', () => {
      this.launching = false;
      this.pendingMode = ctx.run.biome % MODES.length;
      this.eng.filterTo(18000, 0.4);
    });
    bus.on('stumble', () => {
      this.eng.duck(0.5, 0.5);
      this.sweep(0.07);
      if (!this.inWarp) this.eng.filterTo(18000, 0.3, this.eng.now + 0.6);
    });
    bus.on('death', () => this.eng.filterTo(260, 0.25));
    bus.on('gameOver', () => this.eng.filterTo(18000, 1.2));
    bus.on('sentinelAttack', ({ telegraph }) => (this.lockUntil = this.eng.now + telegraph));
  }

  /** Tonic of what's playing (MIDI) — SFX tune to it. */
  get root(): number {
    return MODES[this.mode].root;
  }

  /** The district's pentatonic (semitones over `root`). */
  get penta(): readonly number[] {
    return MODES[this.mode].penta;
  }

  /** A note of the current mode by scale degree (0 = tonic, 7 = octave…). */
  note(d: number): number {
    return degree(MODES[this.mode], d);
  }

  get modeName(): string {
    return MODES[this.mode].name;
  }

  get tempo(): number {
    return this.bpm;
  }

  /** Stem levels currently set (smoke test / debug overlay). */
  get mix(): string {
    let s = '';
    for (const k of STEMS) {
      const b = this.buses.get(k);
      if (b && b.set > 0.01) s += `${k} `;
    }
    return s.trim();
  }

  private start(): void {
    const ac = this.eng.ac;
    if (!ac) return;
    this.sidechain = ac.createGain();
    this.sidechain.connect(this.eng.musicIn);
    for (const k of STEMS) {
      const gain = ac.createGain();
      gain.gain.value = 0;
      gain.connect(k === 'chords' ? this.sidechain : this.eng.musicIn);
      this.buses.set(k, { inp: this.makeInput(ac, k, gain), gain, want: 0, set: 0 });
    }
    this.nextT = ac.currentTime + 0.1;
    this.timer = window.setInterval(() => this.pump(), 25);
    // First gesture on the home page: the warm pad fades in over ~600 ms (never a hard start).
    this.refreshTargets();
    this.applyMix(ac.currentTime, 0.2);
  }

  /** A fresh voice input for a stem, with the stem's reverb / echo sends. */
  private makeInput(ac: AudioContext, k: Stem, gain: GainNode): GainNode {
    const inp = ac.createGain();
    inp.connect(gain);
    if (WET[k] > 0) {
      const w = ac.createGain();
      w.gain.value = WET[k];
      gain.connect(w).connect(this.eng.musicVerbIn);
    }
    if (ECHO[k] > 0) {
      const w = ac.createGain();
      w.gain.value = ECHO[k];
      gain.connect(w).connect(this.eng.delayIn);
    }
    return inp;
  }

  /** Cut every ringing voice: the old inputs fade in 12 ms and new ones take their place. */
  private cutVoices(t0: number): void {
    const ac = this.eng.ac!;
    for (const b of this.buses.values()) {
      const old = b.inp;
      old.gain.setValueAtTime(1, t0);
      old.gain.linearRampToValueAtTime(0, t0 + 0.012);
      window.setTimeout(() => old.disconnect(), 2500);
      const inp = ac.createGain();
      inp.connect(b.gain);
      b.inp = inp;
    }
  }

  dispose(): void {
    clearInterval(this.timer);
  }

  /** Low-pass the music down to 320 Hz (warp tunnels, stumbles). */
  private sweep(tau: number): void {
    this.stats.sweeps++;
    this.eng.filterTo(320, tau);
  }

  /** Restart the phrase on a downbeat `delay` seconds from now, with the mix applied at once. */
  private restart(delay: number): void {
    const ac = this.eng.ac;
    if (!ac || !this.buses.size) return;
    const t0 = ac.currentTime;
    this.cutVoices(t0);
    this.step = 0;
    this.bar = 7;
    this.nextT = t0 + delay;
    this.refreshTargets();
    this.applyMix(t0 + delay, 0.02);
  }

  /**
   * Beat-drop: 200 ms of silence (the SFX riser / whoosh plays through it), then the band comes
   * back on a downbeat with a crash — and with the new intensity's stems already in.
   */
  private drop(): void {
    const ac = this.eng.ac;
    if (!ac || !this.buses.size || !this.alive) return;
    this.stats.drops++;
    const t0 = ac.currentTime;
    this.eng.dropout(t0, DROP);
    this.restart(DROP);
    this.slam = true;
    if (!this.inWarp) this.eng.filterTo(18000, 0.02, t0 + DROP - 0.02);
  }

  private pump(): void {
    const ac = this.eng.ac;
    if (!ac || ac.state !== 'running') return;
    const now = ac.currentTime;
    if (this.nextT < now - 0.25) this.nextT = now + 0.05; // fell behind (throttled timer)
    while (this.nextT < now + 0.12) {
      this.schedule(this.step, this.nextT);
      this.nextT += 60 / this.bpm / 4;
      this.step = (this.step + 1) & 15;
    }
  }

  /** Stem levels for the current game state. */
  private refreshTargets(): void {
    const run = this.ctx.run;
    const alive = run.phase === 'running' || run.phase === 'paused' || this.launching;
    const boss = alive && (run.sentinel === 'warn' || run.sentinel === 'engaged');
    const L = !alive ? 0 : run.overdrive > 0 || run.flow >= 4 ? 3 : run.flow >= 2 ? 2 : 1;
    this.wantLevel = L;
    this.wantBoss = boss;
    this.wantBpm = 126 + Math.min(4, run.speedTier) * 3.5;
    const w = (k: Stem, v: number): void => {
      const b = this.buses.get(k);
      if (b) b.want = v;
    };
    w('ambient', alive ? 0 : 1);
    w('bass', alive ? 1 : 0);
    w('drums', alive ? 1 : 0);
    w('hats', !alive ? 0 : boss ? 0.6 : L >= 2 ? 1 : 0);
    w('chords', !alive ? 0 : boss ? 0.3 : L === 1 ? 0.45 : L === 2 ? 0.7 : 0.9);
    w('arp', alive && !boss && L >= 2 ? 0.85 : 0);
    w('lead', alive && !boss && L >= 3 ? 1 : 0);
    w('boss', boss ? 1 : 0);
  }

  /** Move every stem to its target at audio time `t`. */
  private applyMix(t: number, tau: number): void {
    for (const b of this.buses.values()) {
      if (b.want === b.set) continue;
      b.set = b.want;
      b.gain.gain.cancelScheduledValues(t);
      b.gain.gain.setTargetAtTime(b.want, t, b.want > 0 ? tau : tau * 1.6);
    }
    this.level = this.wantLevel;
    this.boss = this.wantBoss;
  }

  /** Bar line: everything quantized lands here. */
  private onBar(t: number): void {
    this.stats.bars++;
    this.bar = (this.bar + 1) & 7;
    if (this.pendingMode !== this.mode) {
      this.mode = this.pendingMode;
      this.bar = 0;
      this.stats.modeChanges++;
    }
    if (this.bpm !== this.wantBpm) this.bpm = this.wantBpm;
    this.eng.setDelayTime((60 / this.bpm) * 0.75, t);
    this.applyMix(t, 0.12);
  }

  private schedule(s: number, t: number): void {
    if (s === 0) this.onBar(t);
    const e = this.eng;
    const m = MODES[this.mode];
    const beat = 60 / this.bpm;
    const sixteenth = beat / 4;
    const bus = (k: Stem): Bus => this.buses.get(k)!;
    const on = (k: Stem): boolean => bus(k).set > 0.01;
    const bit = 1 << s;
    const boss = this.boss;
    const cd = m.prog[this.bar];

    // Menu: a warm two-bar pad, alternating the first two chords of the district's progression.
    if (on('ambient') && s === 0 && (this.bar & 1) === 0) {
      const d = m.prog[(this.bar >> 1) & 1];
      const c = this.chord;
      c.length = 0;
      c.push(fold(degree(m, d), 43), fold(degree(m, d + 4), 50), fold(degree(m, d + 2), 57), fold(degree(m, d + 8), 62));
      e.pad(t, bus('ambient').inp, c, beat * 8.4, 1.5, 'sawtooth', 240, 760, 7);
      e.tone(t, { f0: mtof(fold(degree(m, d), 31)), dur: beat * 8, gain: 0.16, attack: beat * 2, dest: bus('ambient').inp });
    }

    // CHORDS — bar-long pad (sidechained to the kick) + the district's rhythmic stabs.
    if (on('chords')) {
      const c = this.chord;
      if (s === 0 || m.stab & bit) {
        c.length = 0;
        if (boss) c.push(fold(m.root, 52), fold(m.root + 7, 52));
        else {
          c.push(fold(degree(m, cd), 55), fold(degree(m, cd + 2), 55), fold(degree(m, cd + 4), 55));
          if (m.seventh) c.push(fold(degree(m, cd + 6), 55));
        }
      }
      if (s === 0) e.pad(t, bus('chords').inp, c, beat * 4, 1, m.pad.type, m.pad.lo, m.pad.hi, m.pad.det);
      if (!boss && m.stab & bit) e.stab(t, bus('chords').inp, c, this.level >= 2 ? 1 : 0.7, m.pulse, m.pulse ? sixteenth * 1.3 : 0.11);
    }

    // DRUMS — kick / snare (+ ghost notes), crash on the downbeat after a beat-drop.
    if (on('drums')) {
      const d = bus('drums').inp;
      if ((boss ? BOSS_KICK : m.kick) & bit) {
        e.kick(t, d, s === 0 ? 1 : 0.9);
        // Sidechain: the chord bed ducks under every kick and swells back over half a beat.
        const sc = this.sidechain!.gain;
        sc.setValueAtTime(0.32, t);
        sc.linearRampToValueAtTime(1, t + beat * 0.45);
      }
      if (m.snare & bit) e.snare(t, d, 1);
      else if (!boss && m.ghost & bit && this.level >= 2) e.snare(t, d, 0.28);
      if (this.slam && s === 0) {
        this.slam = false;
        e.crash(t, d, 1);
      }
    }
    if (on('hats')) {
      const h = boss ? (s & 1 ? 1 : s % 4 === 2 ? 2 : 1) : m.hat[s];
      if (h) e.hat(t, bus('hats').inp, h === 2, h === 2 ? 1 : s % 4 === 0 ? 0.85 : 0.6);
    }

    // BASS — the district's pattern; octave fills at full intensity; the ostinato under a Sentinel.
    if (on('bass')) {
      const b = bus('bass').inp;
      if (boss) {
        if (BOSS_STEPS & bit) {
          const n = fold(m.root, 36) + BOSS_NOTES[this.bar & 1][this.bossIndex(s)];
          e.bass(t, b, n, sixteenth * 1.6, m.bassVoice === 'warm' ? 'synth' : m.bassVoice, 1, s === 0, this.lastBass);
          this.lastBass = n;
        }
      } else {
        const p = m.bass[s];
        const base = fold(degree(m, cd), 36);
        if (p) {
          const n = p === 2 ? base + 12 : p === 3 ? fold(degree(m, cd + 4), 36) : p === 4 ? base + (degree(m, cd + m.colour) - degree(m, cd)) : base;
          const len = m.bassVoice === 'synth' ? sixteenth * 1.7 : m.bassVoice === 'warm' ? sixteenth * 2.6 : sixteenth * 0.95;
          e.bass(t, b, n, len, m.bassVoice, s % 4 === 0 ? 1 : 0.85, s === 0 || p === 4, m.bassVoice === 'acid' && p !== 1 ? this.lastBass : 0);
          this.lastBass = n;
        } else if (this.level >= 3 && s & 1) {
          e.bass(t, b, base + 12, sixteenth * 0.8, m.bassVoice, 0.6);
        }
      }
    }

    // ARP — chord tones over two octaves.
    if (on('arp')) {
      const i = m.arp[s];
      if (i >= 0) {
        const n = fold(degree(m, cd + 2 * (i % 3)), 62) + 12 * Math.floor(i / 3);
        e.arp(t, bus('arp').inp, n, sixteenth * 1.1, m.arpVoice, s % 4 === 0 ? 1 : 0.8);
      }
    }

    // LEAD — the 8-bar hook.
    if (on('lead')) {
      const i = HOOK_AT[this.mode][this.bar * 16 + s];
      if (i >= 0) {
        const h = m.hook[i];
        e.lead(t, bus('lead').inp, degree(m, h[1]) + 12, sixteenth * h[2] * 0.92, m.leadVoice, 1);
      }
    }

    // BOSS — ostinato stabs an octave over the bass, and lock-on pulses through each telegraph.
    if (on('boss')) {
      const d = bus('boss').inp;
      if (BOSS_STEPS & bit) {
        const n = fold(m.root, 48) + BOSS_NOTES[this.bar & 1][this.bossIndex(s)];
        e.tone(t, { type: 'sawtooth', f0: mtof(n), dur: 0.13, gain: s === 0 ? 0.13 : 0.1, filter: { type: 'bandpass', f0: 1700, f1: 600, q: 3 }, dest: d });
        e.tone(t, { type: 'square', f0: mtof(n + 12), dur: 0.1, gain: 0.05, filter: { type: 'lowpass', f0: 2400 }, dest: d });
      }
      const left = this.lockUntil - t;
      if (left > 0 && (left < 0.45 || (s & 1) === 0)) {
        e.tone(t, { type: 'square', f0: mtof(fold(m.root, 84) + (left < 0.45 ? 1 : 0)), dur: 0.04, gain: 0.05, filter: { type: 'lowpass', f0: 5000 }, dest: d });
      }
    }
  }

  /** Which of the six ostinato notes falls on step `s`. */
  private bossIndex(s: number): number {
    return s === 0 ? 0 : s === 3 ? 1 : s === 6 ? 2 : s === 8 ? 3 : s === 11 ? 4 : 5;
  }

  frameUpdate(ctx: GameContext, _t: FrameTime): void {
    if (!this.eng.ac || !this.buses.size) return;
    const phase = ctx.run.phase;
    const alive = phase === 'running' || phase === 'paused' || this.launching;
    this.refreshTargets();
    if (alive !== this.alive) {
      this.alive = alive;
      // Into / out of the menu is immediate (the run's own stems land on bar lines).
      if (!alive) this.applyMix(this.eng.now, 0.35);
    }
  }
}
