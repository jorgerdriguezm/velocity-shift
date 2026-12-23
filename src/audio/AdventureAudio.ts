import type { EventBus } from '../core/EventBus';
import type { FrameTime, GameContext, System } from '../core/Types';
import type { Settings } from '../meta/SaveSystem';
import { Ob } from '../world/Obstacles';
import { SPILL, SpillWater } from '../world/Spillway';
import { Skim } from '../world/Spray';

/** Semitone offsets of the two modes, and the chord root (scale degree) of each bar of the 8-bar phrase. */
const MIXOLYDIAN = [0, 2, 4, 5, 7, 9, 10];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
/** Emerald Canopy: G Mixolydian, G G F C | G G F Dm.  Forgotten Mist: E Dorian, Em A Em D | Em A D Em. */
const BARS_EMERALD = [0, 0, 6, 3, 0, 0, 6, 4];
const BARS_MIST = [0, 3, 0, 6, 0, 3, 6, 0];
const ROOT_EMERALD = 55; // G3
const ROOT_MIST = 52; // E3

/** The 8-bar lead hook: [bar, sixteenth, scale degree above the root octave, length in sixteenths]. */
const HOOK: readonly (readonly number[])[] = [
  [0, 0, 4, 2], [0, 2, 5, 2], [0, 4, 7, 4], [0, 10, 5, 2], [0, 12, 4, 4],
  [1, 0, 2, 3], [1, 3, 4, 3], [1, 6, 5, 2], [1, 8, 4, 6],
  [2, 0, 6, 2], [2, 2, 7, 2], [2, 4, 8, 4], [2, 10, 7, 2], [2, 12, 5, 4],
  [3, 0, 7, 3], [3, 3, 5, 3], [3, 6, 4, 2], [3, 8, 3, 3], [3, 11, 4, 5],
  [4, 0, 4, 2], [4, 2, 5, 2], [4, 4, 7, 4], [4, 10, 8, 2], [4, 12, 9, 4],
  [5, 0, 11, 3], [5, 3, 9, 3], [5, 6, 8, 2], [5, 8, 7, 6],
  [6, 0, 8, 2], [6, 2, 7, 2], [6, 4, 6, 4], [6, 10, 5, 2], [6, 12, 6, 4],
  [7, 0, 4, 3], [7, 3, 5, 3], [7, 6, 6, 2], [7, 8, 7, 8],
];
/** Marimba figure: chord-tone index per sixteenth (−1 = rest). */
const MARIMBA = [0, -1, 2, 1, -1, 2, 0, -1, 1, 2, -1, 1, 0, 2, -1, 1];
/** Walking bass: degree offset from the chord root on each beat. */
const WALK = [0, 2, 4, 5];
const CLAVE = [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0];
const CONGA = [0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0];

/** Pentatonic degrees: major pentatonic of G and minor pentatonic of E are the same five notes. */
const PENT_MAJOR = [0, 1, 2, 4, 5];
const PENT_MINOR = [0, 2, 3, 4, 6];
const SHIMMER = [0, 2, 4, 7, 9];
const TRIAD_MAJOR = [0, 4, 7, 12, 16];
const TRIAD_MINOR = [0, 3, 7, 12, 15];

const hz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

/**
 * All of the game's sound, synthesised with the Web Audio API — no samples, no files.
 *
 * Music is five stems scheduled a few hundred milliseconds ahead on the audio clock, so every note
 * lands on a sixteenth of one shared grid (124 → 134 BPM with the run's speed) and stems can come
 * and go without ever drifting:
 *
 *   1. bouncy walking bass + plucked strings (always),
 *   2. tropical percussion — congas, clave, bright shaker — fading in at Flow ×2,
 *   3. marimba & harp arpeggios; G Mixolydian in the Emerald Canopy, E Dorian with steel-drum
 *      accents in the Forgotten Mist (the key changes on a bar line as the zones crossfade),
 *   4. the 8-bar lead hook (brass + flute) at Flow ×4 or while running the High Canopy,
 *   5. the Guardian's tension pulse — low strings and timpani — tracking how close it is.
 *
 * Gliding ducks the groove under a low-pass and brings up wind and chimes; the instant boots touch
 * stone the full mix snaps back inside 180 ms on a kick accent. The music is original.
 */
export class AdventureAudio implements System {
  readonly name = 'audio';
  private ac: AudioContext | null = null;
  ready = false;
  private master!: GainNode;
  private music!: GainNode;
  private sfx!: GainNode;
  private groove!: GainNode;
  private grooveLP!: BiquadFilterNode;
  private sBass!: GainNode;
  private sPerc!: GainNode;
  private sArp!: GainNode;
  private sLead!: GainNode;
  private sTension!: GainNode;
  private pluckLP!: BiquadFilterNode;
  private leadLP!: BiquadFilterNode;
  private stringLP!: BiquadFilterNode;
  private wind!: GainNode;
  private windBP!: BiquadFilterNode;
  private chimes!: GainNode;
  /** Phase 6, running water: the body of it under her, and the bright hiss of the hand in the wall. */
  private rush!: GainNode;
  private rushLP!: BiquadFilterNode;
  private skim!: GainNode;
  private skimBP!: BiquadFilterNode;
  private wet = false;
  private noiseBuf!: AudioBuffer;
  private settings: Settings | null = null;

  private step = 0;
  private nextT = 0;
  private bpm = 124;
  private mist = false;
  private wantMist = false;
  // Mix targets, refreshed every frame and applied when they change.
  private gBass = 0;
  private gPerc = 0;
  private gArp = 0;
  private gLead = 0;
  private gTension = 0;
  private gliding = false;
  private wasGliding = false;
  private lastCoin = 0;
  private coinRun = 0;
  private highT = 0;
  private phase = 'ready';

  constructor(bus: EventBus) {
    bus.on('launch', () => this.launch());
    bus.on('runStart', () => this.downbeat());
    bus.on('jump', () => this.sweep('sine', 300, 560, 0.11, 0.11));
    bus.on('roll', () => this.hiss(0.16, 0.1, 900, 2.5));
    bus.on('laneChange', (e) => this.hiss(0.08, 0.07, e.dir > 0 ? 2600 : 2100, 3));
    bus.on('laneBlocked', () => this.sweep('square', 150, 110, 0.08, 0.06));
    bus.on('land', (e) => {
      if (e.impact > 0.12) this.thud(70 + e.impact * 30, 0.14, 0.16 + e.impact * 0.3);
    });
    bus.on('slamStart', () => this.sweep('sawtooth', 700, 160, 0.2, 0.07));
    bus.on('slam', () => {
      this.thud(58, 0.3, 0.55);
      this.hiss(0.22, 0.3, 500, 0.8);
    });
    bus.on('dash', () => {
      this.hiss(0.24, 0.2, 1800, 1.2);
      this.sweep('triangle', 240, 760, 0.2, 0.1);
    });
    bus.on('glide', (e) => this.setGlide(e.on));
    bus.on('bounce', (e) => this.boing(e.chain));
    bus.on('hop', () => this.sweep('sine', 240, 420, 0.1, 0.14));
    bus.on('ring', () => this.shimmer());
    bus.on('shatter', (e) => this.crunch(e.kind === Ob.Drone));
    bus.on('nearMiss', () => this.hiss(0.14, 0.16, 3600, 4));
    bus.on('coin', () => this.coin());
    bus.on('relic', () => this.fanfare());
    // The valve seats and the wheel takes up: a rising chord with the shimmer of water over it.
    bus.on('repair', () => {
      this.chord([0, 7, 12, 16, 19, 24], 0.09, 1.1, 0.12);
      this.shimmer();
    });
    bus.on('flow', (e) => {
      if (e.up) this.flowUp(e.flow);
    });
    bus.on('flowLost', () => this.sweep('triangle', 520, 260, 0.25, 0.08));
    bus.on('stumble', () => {
      this.thud(90, 0.2, 0.4);
      this.sweep('sawtooth', 220, 120, 0.3, 0.12);
      this.growl();
    });
    bus.on('death', () => this.death());
    bus.on('goal', () => this.chord([12, 16, 19], 0.07, 0.5, 0.11));
    bus.on('rankUp', () => this.chord([0, 4, 7, 12, 16], 0.09, 0.8, 0.12));
    bus.on('split', (e) => {
      if (e.route === 'wilds') this.chord([7, 12, 14], 0.06, 0.35, 0.09);
    });
    bus.on('zone', () => this.shimmer());
    // Phase 5. The leaf opens: a soft climb over running water, under the repair's chord and after it.
    bus.on('windOpen', () => {
      this.chord([7, 12, 14, 19], 0.11, 0.9, 0.08);
      this.hiss(0.7, 0.09, 1400, 0.7);
    });
    bus.on('takeoff', () => {
      this.sweep('sine', 260, 880, 0.34, 0.14);
      this.hiss(0.4, 0.2, 1500, 0.8);
      this.setGlide(true);
    });
    bus.on('touchdown', (e) => {
      this.setGlide(false);
      this.thud(e.rough ? 96 : 74, 0.18, e.rough ? 0.42 : 0.3);
    });
    bus.on('stamp', () => {
      this.chord([12, 19, 24, 28], 0.045, 0.8, 0.12);
      this.shimmer();
    });
    // Glider round. An eddy threaded: a rising pair over a breath through the sail, a step higher each time.
    bus.on('eddy', (e) => {
      if (!e.hit) return;
      const step = [0, 4, 7][Math.min(2, e.n - 1)];
      this.chord([12 + step, 19 + step], 0.05, 0.45, 0.09);
      this.luff(0.38, 0.16);
    });
    bus.on('link', () => this.chord([7, 12], 0.04, 0.35, 0.08));
    bus.on('line', (e) => {
      this.chord(e.route === 'wind' ? [12, 16, 19, 24, 28] : [7, 12, 16, 19, 24], 0.055, 0.9, 0.1);
      if (e.route === 'wind') this.luff(0.6, 0.2);
    });
    // The kept dash rings off the brass heel.
    bus.on('heel', () => this.sweep('square', 1500, 2100, 0.1, 0.05));
    bus.on('rolled', (e) => e.sweep && this.sweep('triangle', 520, 980, 0.16, 0.09));
    bus.on('crossed', (e) => e.clean && this.chord(e.caught ? [0, 7, 12, 16, 24] : [7, 12, 16], 0.06, 0.6, 0.1));
    bus.on('earned', () => this.chord([4, 7, 12, 16, 19], 0.08, 0.9, 0.11));
    // Phase 6, the spillway. The gate: brass turning over, then the weight of the water let in behind it.
    bus.on('gate', (e) => {
      this.ratchet(5, 0.07);
      this.chord([0, 7, 12, 19], 0.08, 0.9, 0.1);
      this.pour(e.first ? 1.5 : 1, 0.3, 260, 900);
    });
    // Caught: a deep gulp as it takes her, the splash over it.
    bus.on('caught', () => {
      this.sweep('sine', 210, 74, 0.3, 0.42);
      this.pour(0.55, 0.34, 500, 2600);
      this.chord([7, 12], 0.05, 0.4, 0.07);
    });
    // Each mark of the wake a step higher; one gone by says nothing.
    bus.on('mark', (e) => e.hit && this.chord([[0, 4, 7][Math.min(2, e.n - 1)] + 12, [0, 4, 7][Math.min(2, e.n - 1)] + 19], 0.035, 0.5, 0.09));
    // The sash: a snap of cloth, and the water tearing across.
    bus.on('cutback', () => {
      if (!this.live()) return;
      this.burst(this.now(), 0.07, 0.5, this.sfx, 'bandpass', 2400, 1.1, 700);
      this.pour(0.5, 0.42, 3200, 700);
    });
    // The crest lets go of her: everything rises. The feather's rebound: a slap, then the same lift, brighter.
    bus.on('crest', (e) => {
      if (e.rebound) this.thud(64, 0.26, 0.5);
      this.pour(0.6, 0.26 + 0.12 * e.charge, 700, 4200);
      this.sweep('sine', e.rebound ? 330 : 260, (e.rebound ? 990 : 700) + 160 * e.charge, 0.36, 0.13);
      this.chord(e.rebound ? [12, 19, 24, 28] : [7, 12, 19], 0.05, 0.7, 0.08);
    });
    bus.on('spout', () => this.pour(0.4, 0.2, 1600, 500));
    bus.on('valve', (e) => {
      if (!e.ok) return;
      this.ratchet(3, 0.05);
      this.chord(e.linked ? [7, 12, 16, 19] : [7, 12], 0.05, 0.6, 0.1);
    });
    bus.on('roots', () => {
      this.thud(52, 0.5, 0.5);
      this.chord([0, 7, 12, 16, 19], 0.1, 1.2, 0.1);
      this.creak();
    });
    // The tree: a slow swell from the roots to the crown, leaves on top; it takes as long as the branches do.
    bus.on('bloom', () => this.bloom());
    bus.on('leaf', (e) => (e.way ? this.chord([[12, 16, 19][e.i], [19, 24, 28][e.i]], 0.06, 0.6, 0.1) : this.sweep('triangle', 420, 300, 0.2, 0.06)));
    bus.on('chapter', () => this.chord([0, 7, 12, 16, 19, 24, 28], 0.11, 1.6, 0.1));
    bus.on('pause', (e) => this.duck(e.paused ? 0.25 : 1, 0.12));
  }

  // ---------------------------------------------------------------------------------------------
  // Context

  /** Called on the first pointer / key event anywhere: browsers only allow audio after a gesture. */
  unlock(): void {
    if (this.ac) {
      if (this.ac.state === 'suspended') void this.ac.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ac = new AC({ latencyHint: 'interactive' });
    this.ac = ac;
    const g = (v: number, to: AudioNode): GainNode => {
      const n = ac.createGain();
      n.gain.value = v;
      n.connect(to);
      return n;
    };
    const lp = (f: number, to: AudioNode): BiquadFilterNode => {
      const n = ac.createBiquadFilter();
      n.type = 'lowpass';
      n.frequency.value = f;
      n.connect(to);
      return n;
    };
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    comp.connect(ac.destination);
    this.master = g(0, comp);
    this.music = g(0.7, this.master);
    this.sfx = g(0.9, this.master);
    this.grooveLP = lp(18000, this.music);
    this.groove = g(1, this.grooveLP);
    this.sBass = g(0, this.groove);
    this.sPerc = g(0, this.groove);
    this.sArp = g(0, this.groove);
    this.sLead = g(0, this.groove);
    this.sTension = g(0, this.music);
    this.pluckLP = lp(1900, this.sBass);
    this.leadLP = lp(2600, this.sLead);
    this.stringLP = lp(520, this.sTension);
    this.chimes = g(0.5, this.music);

    const len = ac.sampleRate;
    this.noiseBuf = ac.createBuffer(1, len, ac.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let s = 22222;
    for (let i = 0; i < len; i++) {
      s = (s * 16807) % 2147483647;
      d[i] = (s / 2147483647) * 2 - 1;
    }
    // Wind: one looping noise source behind a band-pass, silent until a glide.
    this.wind = g(0, this.music);
    this.windBP = ac.createBiquadFilter();
    this.windBP.type = 'bandpass';
    this.windBP.frequency.value = 700;
    this.windBP.Q.value = 0.6;
    this.windBP.connect(this.wind);
    const src = ac.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.connect(this.windBP);
    src.start();
    // Water: the same noise, low and round for the body of it, high and thin for the hand.
    this.rush = g(0, this.sfx);
    this.rushLP = lp(480, this.rush);
    src.connect(this.rushLP);
    this.skim = g(0, this.sfx);
    this.skimBP = ac.createBiquadFilter();
    this.skimBP.type = 'bandpass';
    this.skimBP.frequency.value = 4200;
    this.skimBP.Q.value = 0.9;
    this.skimBP.connect(this.skim);
    src.connect(this.skimBP);

    this.nextT = ac.currentTime + 0.08;
    this.ready = true;
    if (this.settings) this.setVolumes(this.settings);
    if (ac.state === 'suspended') void ac.resume();
  }

  setVolumes(s: Settings): void {
    this.settings = s;
    const ac = this.ac;
    if (!ac) return;
    const t = ac.currentTime;
    this.master.gain.setTargetAtTime(s.muted ? 0 : s.master, t, 0.03);
    this.music.gain.setTargetAtTime(s.music * 0.8, t, 0.03);
    this.sfx.gain.setTargetAtTime(s.sfx, t, 0.03);
  }

  // ---------------------------------------------------------------------------------------------
  // Voices

  private tone(type: OscillatorType, freq: number, t: number, dur: number, gain: number, dest: AudioNode, attack = 0.004, endFreq = 0): void {
    const ac = this.ac!;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (endFreq > 0) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private burst(t: number, dur: number, gain: number, dest: AudioNode, type: BiquadFilterType, freq: number, q: number, endFreq = 0): void {
    const ac = this.ac!;
    const src = ac.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ac.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (endFreq > 0) f.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    f.Q.value = q;
    const g = ac.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t, (t * 7.13) % 0.7);
    src.stop(t + dur + 0.02);
  }

  private now(): number {
    return this.ac!.currentTime;
  }

  private live(): boolean {
    return this.ready && this.ac!.state === 'running';
  }

  // ---------------------------------------------------------------------------------------------
  // Music

  private scale(): readonly number[] {
    return this.mist ? DORIAN : MIXOLYDIAN;
  }

  /** MIDI note of scale degree `deg` (may exceed one octave) above `root`. */
  private note(deg: number, octave = 0): number {
    const sc = this.scale();
    const n = sc.length;
    const o = Math.floor(deg / n);
    return (this.mist ? ROOT_MIST : ROOT_EMERALD) + sc[((deg % n) + n) % n] + 12 * (o + octave);
  }

  private schedule(step: number, t: number, dur: number): void {
    const s16 = step % 16;
    const bar = Math.floor(step / 16) % 8;
    // The key changes on a bar line, never mid-phrase.
    if (s16 === 0) this.mist = this.wantMist;
    const root = (this.mist ? BARS_MIST : BARS_EMERALD)[bar];
    const beat = s16 >> 2;
    const running = this.phase === 'running';

    // 1 — walking bass on the beat, plucked chord tones on the off-beats, a soft kick under both.
    if (s16 % 4 === 0) {
      const deg = root + WALK[(beat + (bar & 1)) % 4];
      const f = hz(this.note(deg, -2));
      this.tone('triangle', f, t, dur * 3.2, 0.5, this.sBass, 0.006);
      this.tone('sine', f / 2, t, dur * 2.6, 0.34, this.sBass, 0.006);
      if (running && (beat === 0 || beat === 2)) this.tone('sine', 120, t, 0.16, 0.5, this.sBass, 0.002, 46);
    }
    if (s16 % 4 === 2) {
      this.tone('sawtooth', hz(this.note(root + 2, -1)), t, dur * 1.8, 0.1, this.pluckLP, 0.003);
      this.tone('sawtooth', hz(this.note(root + 4, -1)), t + 0.012, dur * 1.8, 0.08, this.pluckLP, 0.003);
    }
    if (running) this.burst(t, 0.035, s16 % 4 === 2 ? 0.07 : 0.03, this.sBass, 'highpass', 7000, 0.7);

    // 2 — tropical percussion.
    const perc = this.gPerc > 0.01;
    if (perc && CONGA[s16]) this.tone('sine', s16 % 8 === 5 ? 250 : 190, t, 0.16, 0.32, this.sPerc, 0.002, s16 % 8 === 5 ? 180 : 140);
    if (perc && CLAVE[s16]) this.tone('triangle', 2100, t, 0.045, 0.2, this.sPerc, 0.001);
    if (perc) this.burst(t, 0.05, s16 % 2 === 0 ? 0.1 : 0.05, this.sPerc, 'highpass', 9000, 0.7);
    if (perc && (s16 === 4 || s16 === 12)) this.burst(t, 0.12, 0.2, this.sPerc, 'bandpass', 1800, 0.9);

    // 3 — marimba ostinato, a rising harp arpeggio every other bar, steel-drum off-beats in the Mist.
    const m = MARIMBA[s16];
    if (m >= 0) {
      const f = hz(this.note(root + m * 2, 0));
      this.tone('sine', f, t, 0.26, 0.2, this.sArp, 0.002);
      this.tone('sine', f * 4, t, 0.07, 0.05, this.sArp, 0.001);
    }
    if ((bar & 1) === 1 && s16 >= 8 && s16 % 2 === 0) {
      this.tone('triangle', hz(this.note(root + (s16 - 8), 1)), t, 0.5, 0.085, this.sArp, 0.003);
    }
    if (this.mist && (s16 === 3 || s16 === 6 || s16 === 11 || s16 === 14)) {
      const f = hz(this.note(root + (s16 % 3) * 2 + 2, 1));
      this.tone('sine', f, t, 0.34, 0.12, this.sArp, 0.002);
      this.tone('sine', f * 2.005, t, 0.22, 0.06, this.sArp, 0.002);
      this.tone('sine', f * 3.01, t, 0.12, 0.03, this.sArp, 0.002);
    }

    // 4 — the lead hook: brass body, flute doubling an octave up.
    for (let i = 0; i < HOOK.length && this.gLead > 0.01; i++) {
      const h = HOOK[i];
      if (h[0] !== bar || h[1] !== s16) continue;
      const f = hz(this.note(h[2], 1));
      const len = h[3] * dur * 0.92;
      this.tone('sawtooth', f, t, len, 0.11, this.leadLP, 0.03);
      this.tone('square', f * 1.003, t, len, 0.035, this.leadLP, 0.03);
      this.tone('sine', f * 2, t, len, 0.06, this.sLead, 0.05);
    }

    // 5 — Guardian tension: tremolo low strings on the root and its fifth, timpani on 1 and the "and" of 3.
    const tense = this.gTension > 0.01;
    if (tense && s16 % 2 === 0) {
      const f = hz(this.note(0, -2));
      this.tone('sawtooth', f, t, dur * 1.7, 0.4, this.stringLP, 0.02);
      this.tone('sawtooth', f * 1.498, t, dur * 1.7, 0.22, this.stringLP, 0.02);
    }
    if (tense && (s16 === 0 || s16 === 10)) this.tone('sine', 92, t, 0.42, 0.7, this.sTension, 0.003, 58);

    // Chimes while gliding: high pentatonic notes on the off-beats.
    if (this.gliding && s16 % 2 === 1) {
      const d = (this.mist ? PENT_MINOR : PENT_MAJOR)[(step * 3) % 5] + 7 * ((step >> 1) & 1);
      this.tone('sine', hz(this.note(d, 2)), t, 0.7, 0.07, this.chimes, 0.004);
    }
  }

  private setStem(node: GainNode, current: number, target: number, tc: number): number {
    if (current === target || (Math.abs(current - target) < 0.01 && target !== 0)) return current;
    node.gain.setTargetAtTime(target, this.now(), tc);
    return target;
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    if (!this.ready) return;
    const ac = this.ac!;
    if (ac.state !== 'running') return;
    const run = ctx.run;
    this.phase = run.phase;
    const playing = run.phase === 'running';
    this.wantMist = run.zoneMix > 0.5;

    // Mix.
    this.highT = playing && ctx.player.supportY > 2 ? this.highT + t.realDt : 0;
    // The wing: it snaps open as she takes hold, and its wind follows how fast and how hard she flies.
    const p = ctx.player;
    if (p.gliding && !this.wasGliding && playing) this.snap();
    this.wasGliding = p.gliding && playing;
    if (this.gliding && playing) {
      const f = p.flight;
      const bank = f.active ? Math.min(1, Math.abs(f.bank) / 2.15) : 0;
      const turn = f.active ? Math.min(1, Math.abs(f.vx) / 6) : 0;
      const now = ac.currentTime;
      this.wind.gain.setTargetAtTime(0.24 + 0.1 * run.speedNorm + 0.12 * bank + 0.06 * turn, now, 0.15);
      this.windBP.frequency.setTargetAtTime(900 + 450 * run.speedNorm + 700 * bank + 250 * turn, now, 0.2);
    }
    // Water: heard from the gate on as it runs beside her, all round her while it carries her, brighter up the wall.
    const D = run.distance;
    const near = playing && run.mode === 'expedition' && SpillWater.front > 470 && D > 440 && D < 640;
    if (near || this.wet) {
      const now = ac.currentTime;
      const r = p.ride;
      const beside = near ? Math.max(0, 1 - Math.abs(D - (SPILL.catch + SPILL.end) / 2) / 90) * 0.1 : 0;
      const up = r.active ? Math.min(1, Math.abs(r.u) / 3.4) : 0;
      const w = r.active ? Math.min(1, Math.abs(r.w) / 7) : 0;
      this.rush.gain.setTargetAtTime(near ? (r.active ? 0.2 + 0.1 * w : beside) : 0, now, r.active ? 0.05 : 0.14);
      this.rushLP.frequency.setTargetAtTime(r.active ? 520 + 900 * up + 700 * w : 420, now, 0.08);
      const hand = near && r.active ? Skim.k : 0;
      this.skim.gain.setTargetAtTime(0.16 * hand, now, 0.05);
      this.skimBP.frequency.setTargetAtTime(3400 + 1500 * up, now, 0.1);
      this.wet = near;
    }
    const menu = run.phase === 'ready';
    const over = run.phase === 'dead' || run.phase === 'over';
    this.gBass = this.setStem(this.sBass, this.gBass, menu ? 0.4 : over ? 0.35 : 1, 0.25);
    this.gArp = this.setStem(this.sArp, this.gArp, menu ? 0.75 : over ? 0.4 : 0.85, 0.3);
    this.gPerc = this.setStem(this.sPerc, this.gPerc, playing && run.flow >= 2 ? 0.9 : 0, playing && run.flow >= 2 ? 0.35 : 0.6);
    this.gLead = this.setStem(this.sLead, this.gLead, playing && (run.flow >= 4 || this.highT > 0.6) ? 0.85 : 0, 0.3);
    this.gTension = this.setStem(this.sTension, this.gTension, playing || run.phase === 'dead' ? Math.min(1, run.threat) * 0.8 : 0, 0.18);

    // Scheduler: keep ~150 ms of notes queued on the audio clock.
    const bpm = 124 + 10 * (playing ? run.speedNorm : 0);
    const now = ac.currentTime;
    if (this.nextT < now - 0.25) this.nextT = now + 0.05;
    while (this.nextT < now + 0.15) {
      // Tempo follows the run's speed, but only moves on a bar line.
      if (this.step % 16 === 0) this.bpm = bpm;
      const dur = 60 / this.bpm / 4;
      if (run.phase !== 'paused') this.schedule(this.step, this.nextT, dur);
      this.nextT += dur;
      this.step++;
    }
  }

  /** A mass of water let go: noise under a filter that opens (or shuts) as it goes by, swelling before it falls. */
  private pour(dur: number, gain: number, from: number, to: number): void {
    if (!this.live()) return;
    const ac = this.ac!;
    const t = this.now();
    const src = ac.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ac.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 1.1;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.09, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.sfx);
    src.start(t, (t * 3.7) % 0.6);
    src.stop(t + dur + 0.02);
  }

  /** Brass teeth going over. */
  private ratchet(n: number, gap: number): void {
    if (!this.live()) return;
    const t = this.now();
    for (let i = 0; i < n; i++) {
      this.tone('square', 1180 + 60 * i, t + i * gap, 0.03, 0.06, this.sfx, 0.001, 820);
      this.burst(t + i * gap, 0.03, 0.12, this.sfx, 'bandpass', 2300, 5);
    }
  }

  /** Old wood taking a load. */
  private creak(): void {
    if (!this.live()) return;
    const t = this.now();
    for (let i = 0; i < 7; i++) this.tone('sawtooth', 88 + 9 * Math.sin(i * 2.3) + i * 5, t + 0.12 + i * 0.075, 0.07, 0.07, this.stringLP, 0.01, 78);
  }

  private bloom(): void {
    if (!this.live()) return;
    const t = this.now();
    const root = this.mist ? ROOT_MIST : ROOT_EMERALD;
    // Low to high, wave on wave (roots, trunk, inner boughs, crown).
    const waves: readonly (readonly number[])[] = [[0, 7], [7, 12, 16], [12, 19, 24], [19, 24, 28, 31]];
    for (let w = 0; w < waves.length; w++)
      for (const n of waves[w]) {
        const f = hz(root + n);
        const at = t + w * 0.42;
        this.tone('sawtooth', f, at, 2 - w * 0.15, 0.045, this.leadLP, 0.35);
        this.tone('sine', f * 2, at, 1.8, 0.05, this.sfx, 0.3);
      }
    for (let i = 0; i < 16; i++) this.tone('sine', hz(this.note(SHIMMER[(i * 3) % 5], 2)) * (i % 2 ? 1 : 2), t + 0.5 + i * 0.085, 0.45, 0.04, this.sfx, 0.004);
    for (let i = 0; i < 10; i++) this.burst(t + 0.4 + i * 0.13, 0.16, 0.05, this.sfx, 'bandpass', 3200 + 900 * Math.sin(i * 2.7), 1.2);
  }

  /** The sail luffing: a quick ripple of cloth noise (a gust through it, the wing snapping full). */
  private luff(dur: number, gain: number): void {
    if (!this.live()) return;
    const t = this.now();
    const n = Math.max(3, Math.round(dur * 22));
    for (let i = 0; i < n; i++) {
      const k = 1 - i / n;
      this.burst(t + i / 22, 0.05, gain * (0.4 + 0.6 * k), this.sfx, 'bandpass', 900 + 500 * Math.sin(i * 1.9), 1.4);
    }
  }

  /** The wing opening over her: a snap of cloth taking the air, and a low thump of the frame. */
  private snap(): void {
    if (!this.live()) return;
    const t = this.now();
    this.burst(t, 0.12, 0.34, this.sfx, 'lowpass', 2600, 0.9, 380);
    this.tone('sine', 150, t, 0.12, 0.22, this.sfx, 0.002, 70);
    this.luff(0.25, 0.1);
  }

  /** Glide: the groove sinks under a low-pass, wind and chimes come up. Landing reverses it at once. */
  private setGlide(on: boolean): void {
    if (!this.live() || on === this.gliding) return;
    this.gliding = on;
    const t = this.now();
    if (on) {
      this.grooveLP.frequency.cancelScheduledValues(t);
      this.grooveLP.frequency.setTargetAtTime(520, t, 0.07);
      this.groove.gain.setTargetAtTime(0.55, t, 0.08);
      this.wind.gain.setTargetAtTime(0.32, t, 0.12);
      this.windBP.frequency.setTargetAtTime(1100, t, 0.5);
      this.burst(t, 0.5, 0.2, this.sfx, 'bandpass', 500, 0.8, 2200);
    } else {
      // The beat-drop: full mix back inside 180 ms, on a kick.
      this.grooveLP.frequency.cancelScheduledValues(t);
      this.grooveLP.frequency.setValueAtTime(Math.max(520, this.grooveLP.frequency.value), t);
      this.grooveLP.frequency.exponentialRampToValueAtTime(18000, t + 0.18);
      this.groove.gain.cancelScheduledValues(t);
      this.groove.gain.setValueAtTime(0.55, t);
      this.groove.gain.linearRampToValueAtTime(1, t + 0.18);
      this.wind.gain.setTargetAtTime(0, t, 0.05);
      this.windBP.frequency.setTargetAtTime(700, t, 0.1);
      this.tone('sine', 130, t, 0.2, 0.6, this.music, 0.002, 44);
    }
  }

  private duck(level: number, tc: number): void {
    if (!this.ready) return;
    this.groove.gain.setTargetAtTime(level, this.now(), tc);
  }

  private launch(): void {
    if (!this.live()) return;
    const t = this.now();
    // A harp run up the scale into the first downbeat.
    for (let i = 0; i < 6; i++) this.tone('triangle', hz(this.note(i * 2, 0)), t + i * 0.028, 0.4, 0.09, this.sfx, 0.003);
    this.burst(t, 0.3, 0.12, this.sfx, 'bandpass', 600, 0.8, 3000);
  }

  /** The run begins: restart the phrase so bar 1 lands with the first step. */
  private downbeat(): void {
    if (!this.live()) return;
    this.setGlide(false);
    this.step = 0;
    this.nextT = this.now() + 0.03;
    this.coinRun = 0;
    this.tone('sine', 140, this.nextT, 0.25, 0.6, this.music, 0.002, 44);
  }

  // ---------------------------------------------------------------------------------------------
  // SFX

  private sweep(type: OscillatorType, f0: number, f1: number, dur: number, gain: number): void {
    if (!this.live()) return;
    this.tone(type, f0, this.now(), dur, gain, this.sfx, 0.005, f1);
  }

  private hiss(dur: number, gain: number, freq: number, q: number): void {
    if (!this.live()) return;
    this.burst(this.now(), dur, gain, this.sfx, 'bandpass', freq, q);
  }

  private thud(freq: number, dur: number, gain: number): void {
    if (!this.live()) return;
    this.tone('sine', freq * 1.8, this.now(), dur, gain, this.sfx, 0.002, freq * 0.6);
  }

  private chord(semis: readonly number[], spread: number, dur: number, gain: number): void {
    if (!this.live()) return;
    const t = this.now();
    const root = this.mist ? ROOT_MIST + 12 : ROOT_EMERALD + 12;
    for (let i = 0; i < semis.length; i++) this.tone('triangle', hz(root + semis[i]), t + i * spread, dur, gain, this.sfx, 0.005);
  }

  /** Bounce-Mushroom: a rubbery pitch swoop that climbs with each bounce of a chain. */
  private boing(chain: number): void {
    if (!this.live()) return;
    const t = this.now();
    const f = 170 * Math.pow(1.12, Math.min(6, chain - 1));
    const ac = this.ac!;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 2.6, t + 0.09);
    o.frequency.exponentialRampToValueAtTime(f * 1.5, t + 0.2);
    o.frequency.exponentialRampToValueAtTime(f * 2.1, t + 0.3);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.36, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.4);
    this.tone('triangle', f * 4, t, 0.12, 0.08, this.sfx, 0.002, f * 6);
  }

  private shimmer(): void {
    if (!this.live()) return;
    const t = this.now();
    for (let i = 0; i < 5; i++) this.tone('sine', hz(this.note(SHIMMER[i], 2)), t + i * 0.035, 0.5, 0.07, this.sfx, 0.003);
    this.burst(t, 0.35, 0.1, this.sfx, 'highpass', 5000, 0.7);
  }

  /** Stone shatter: a low crack, gravel, and a few bright chips. A drone rings instead. */
  private crunch(metal: boolean): void {
    if (!this.live()) return;
    const t = this.now();
    this.tone('sine', 150, t, 0.2, 0.6, this.sfx, 0.002, 48);
    this.burst(t, 0.3, 0.5, this.sfx, 'lowpass', metal ? 4200 : 1500, 0.8, 300);
    for (let i = 0; i < 4; i++) this.burst(t + 0.03 + i * 0.045, 0.05, 0.16, this.sfx, 'bandpass', 2600 + i * 700, 6);
    if (metal) {
      this.tone('square', 1320, t, 0.3, 0.07, this.sfx, 0.002);
      this.tone('square', 1985, t, 0.22, 0.05, this.sfx, 0.002);
    }
  }

  /** Sun-Coins: a pentatonic run in the current key, climbing while the streak lasts; at most one per 80 ms. */
  private coin(): void {
    if (!this.live()) return;
    const t = this.now();
    if (t - this.lastCoin < 0.08) return;
    this.coinRun = t - this.lastCoin > 0.6 ? 0 : (this.coinRun + 1) % 10;
    this.lastCoin = t;
    const deg = (this.mist ? PENT_MINOR : PENT_MAJOR)[this.coinRun % 5] + 7 * Math.floor(this.coinRun / 5);
    const f = hz(this.note(deg, 2));
    this.tone('sine', f, t, 0.22, 0.1, this.sfx, 0.002);
    this.tone('sine', f * 2, t, 0.09, 0.03, this.sfx, 0.002);
  }

  /** Ancient Relic: a rolled brass chord with a bell on top. */
  private fanfare(): void {
    if (!this.live()) return;
    const t = this.now();
    const root = this.mist ? ROOT_MIST + 12 : ROOT_EMERALD + 12;
    const notes = this.mist ? TRIAD_MINOR : TRIAD_MAJOR;
    for (let i = 0; i < notes.length; i++) {
      const f = hz(root + notes[i]);
      this.tone('sawtooth', f, t + i * 0.055, 1.1 - i * 0.08, 0.075, this.sfx, 0.02);
      this.tone('sine', f * 2, t + i * 0.055, 0.9, 0.05, this.sfx, 0.01);
    }
    this.burst(t, 0.6, 0.08, this.sfx, 'highpass', 6000, 0.7);
  }

  private flowUp(flow: number): void {
    if (!this.live()) return;
    const t = this.now();
    const n = flow === 2 ? 3 : flow === 4 ? 4 : 5;
    for (let i = 0; i < n; i++) this.tone('triangle', hz(this.note(i * 2 + 2, 1)), t + i * 0.05, 0.25, 0.1, this.sfx, 0.004);
  }

  private growl(): void {
    if (!this.live()) return;
    const t = this.now();
    this.tone('sawtooth', 62, t, 0.7, 0.2, this.stringLP, 0.05, 48);
    this.tone('sine', 520, t + 0.1, 0.5, 0.05, this.sfx, 0.05, 380);
  }

  private death(): void {
    if (!this.live()) return;
    this.setGlide(false);
    const t = this.now();
    this.tone('sawtooth', 300, t, 0.6, 0.16, this.sfx, 0.005, 60);
    this.tone('sine', 180, t, 0.5, 0.4, this.sfx, 0.003, 40);
    this.burst(t, 0.4, 0.3, this.sfx, 'lowpass', 1200, 0.8, 200);
  }

  /** Menu feedback. */
  ui(kind: 'tap' | 'open' | 'deny' | 'buy'): void {
    if (!this.live()) return;
    const t = this.now();
    if (kind === 'tap') this.tone('sine', 880, t, 0.07, 0.08, this.sfx, 0.002, 1100);
    else if (kind === 'open') this.tone('triangle', 520, t, 0.12, 0.08, this.sfx, 0.003, 780);
    else if (kind === 'deny') this.tone('square', 160, t, 0.12, 0.05, this.sfx, 0.003, 120);
    else this.chord([0, 7, 12, 16], 0.05, 0.4, 0.09);
  }

  /** Settings → "Test sound". */
  ping(): void {
    this.chord([0, 4, 7], 0.06, 0.35, 0.12);
  }
}
