import type { Settings } from '../meta/SaveSystem';

export const mtof = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

export interface FilterSpec {
  type: BiquadFilterType;
  f0: number;
  /** Sweep target (exponential) over the note. */
  f1?: number;
  q?: number;
}

export interface ToneSpec {
  type?: OscillatorType;
  f0: number;
  /** Pitch sweep target (exponential) over `dur`. */
  f1?: number;
  dur: number;
  gain: number;
  attack?: number;
  detune?: number;
  pan?: number;
  filter?: FilterSpec;
  dest?: AudioNode;
  /** Also feed the reverb send at this level. */
  wet?: number;
}

export interface NoiseSpec {
  dur: number;
  gain: number;
  attack?: number;
  pan?: number;
  filter?: FilterSpec;
  dest?: AudioNode;
  wet?: number;
}

/** Headroom on the master bus; Settings' master volume scales it. */
const MASTER_GAIN = 0.9;

/**
 * Web Audio core. Created lazily on the first user gesture (autoplay policy); until then every
 * call is a no-op so gameplay code never has to care.
 *
 * Graph:  music stems → musicIn → musicFilter (LP: warp / stumble / death sweeps) → duck → drop → musicVol ┐
 *         music sends → music reverb / tempo delay → musicFilter (so sweeps and beat-drops catch the tails) │
 *         sfx voices  → sfxIn ─────────────────────────────────────────────────────────────────→ sfxVol   ├→ master → comp → out
 *         sfx sends   → sfx reverb ────────────────────────────────────────────────────────────────────────┘
 */
export class AudioEngine {
  ac: AudioContext | null = null;
  musicIn!: GainNode;
  musicFilter!: BiquadFilterNode;
  sfxIn!: GainNode;
  reverbIn!: GainNode;
  /** Reverb send for music stems (its return runs through the music filter and the beat-drop gate). */
  musicVerbIn!: GainNode;
  delayIn!: GainNode;
  private dropGain!: GainNode;
  private delayOut!: GainNode;
  delay!: DelayNode;
  private duckGain!: GainNode;
  private musicVol!: GainNode;
  private sfxVol!: GainNode;
  private master!: GainNode;
  noise!: AudioBuffer;
  private settings: Settings;
  private readonly unlockFns: (() => void)[] = [];

  constructor(settings: Settings) {
    this.settings = settings;
  }

  get ready(): boolean {
    return !!this.ac && this.ac.state === 'running';
  }

  get now(): number {
    return this.ac ? this.ac.currentTime : 0;
  }

  onUnlock(fn: () => void): void {
    if (this.ac) fn();
    else this.unlockFns.push(fn);
  }

  /** Call from a user gesture. Creates or resumes the context. */
  unlock(): void {
    const Ctor = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    if (this.ac) {
      if (this.ac.state === 'suspended' && !this.held) void this.ac.resume();
      return;
    }
    const ac = new Ctor({ latencyHint: 'interactive' });
    this.ac = ac;
    this.build(ac);
    if (ac.state === 'suspended' && !this.held) void ac.resume();
    for (const fn of this.unlockFns.splice(0)) fn();
  }

  private held = false;

  /** Pause / resume all sound (pause menu, hidden tab). */
  hold(on: boolean): void {
    this.held = on;
    if (!this.ac) return;
    if (on && this.ac.state === 'running') void this.ac.suspend();
    if (!on && this.ac.state === 'suspended') void this.ac.resume();
  }

  private build(ac: AudioContext): void {
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    comp.connect(ac.destination);
    this.master = ac.createGain();
    this.master.gain.value = MASTER_GAIN * this.settings.master;
    this.master.connect(comp);

    this.musicVol = ac.createGain();
    this.musicVol.connect(this.master);
    this.dropGain = ac.createGain();
    this.dropGain.connect(this.musicVol);
    this.duckGain = ac.createGain();
    this.duckGain.connect(this.dropGain);
    this.musicFilter = ac.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 18000;
    this.musicFilter.Q.value = 0.8;
    this.musicFilter.connect(this.duckGain);
    this.musicIn = ac.createGain();
    this.musicIn.gain.value = 0.55;
    this.musicIn.connect(this.musicFilter);

    this.sfxVol = ac.createGain();
    this.sfxVol.connect(this.master);
    this.sfxIn = ac.createGain();
    this.sfxIn.gain.value = 0.6;
    this.sfxIn.connect(this.sfxVol);

    // Noise source shared by every percussive voice.
    const len = Math.floor(ac.sampleRate * 2);
    this.noise = ac.createBuffer(1, len, ac.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) nd[i] = Math.random() * 2 - 1;

    // Procedural reverb: decaying stereo noise impulse. One instance for SFX (straight to the
    // master) and one for music, whose return goes back through the music filter / drop gate.
    const rl = Math.floor(ac.sampleRate * 1.8);
    const ir = ac.createBuffer(2, rl, ac.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < rl; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / rl, 3.2);
    }
    const verb = ac.createConvolver();
    verb.buffer = ir;
    const verbOut = ac.createGain();
    verbOut.gain.value = 0.32;
    verb.connect(verbOut).connect(this.master);
    this.reverbIn = ac.createGain();
    this.reverbIn.connect(verb);
    const mVerb = ac.createConvolver();
    mVerb.buffer = ir;
    const mVerbOut = ac.createGain();
    mVerbOut.gain.value = 0.6;
    mVerb.connect(mVerbOut).connect(this.musicFilter);
    this.musicVerbIn = ac.createGain();
    this.musicVerbIn.connect(mVerb);

    // Tempo delay (dotted eighth-ish) for the lead.
    this.delay = ac.createDelay(1.5);
    this.delay.delayTime.value = 0.36;
    const fb = ac.createGain();
    fb.gain.value = 0.34;
    const dl = ac.createBiquadFilter();
    dl.type = 'lowpass';
    dl.frequency.value = 3200;
    this.delay.connect(dl).connect(fb).connect(this.delay);
    const dOut = ac.createGain();
    dOut.gain.value = 0.42;
    dl.connect(dOut).connect(this.musicFilter);
    this.delayOut = dOut;
    this.delayIn = ac.createGain();
    this.delayIn.connect(this.delay);

    this.applySettings(this.settings);
  }

  applySettings(s: Settings): void {
    this.settings = s;
    if (!this.ac) return;
    const t = this.ac.currentTime;
    this.master.gain.setTargetAtTime(s.master * MASTER_GAIN, t, 0.05);
    this.musicVol.gain.setTargetAtTime(s.muted ? 0 : s.music, t, 0.05);
    this.sfxVol.gain.setTargetAtTime(s.muted ? 0 : s.sfx, t, 0.05);
  }

  /** Sidechain-ish dip on the music bus (impacts). */
  duck(depth: number, release = 0.35): void {
    if (!this.ac) return;
    const g = this.duckGain.gain;
    const t = this.ac.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(1 - depth, t + 0.015);
    g.setTargetAtTime(1, t + 0.05, release / 3);
  }

  /**
   * Beat-drop: the whole music bus (and its echo tail) goes silent from `t0` for `dur` seconds,
   * then snaps back. SFX keep playing, so a riser / whoosh is all that's left in the gap.
   */
  dropout(t0: number, dur: number): void {
    if (!this.ac) return;
    const g = this.dropGain.gain;
    g.cancelScheduledValues(t0);
    g.setValueAtTime(g.value, t0);
    g.linearRampToValueAtTime(0, t0 + 0.012);
    g.setValueAtTime(0, t0 + dur - 0.004);
    g.linearRampToValueAtTime(1, t0 + dur);
    const d = this.delayOut.gain;
    d.cancelScheduledValues(t0);
    d.setValueAtTime(0, t0);
    d.setValueAtTime(0, t0 + dur + 0.45);
    d.linearRampToValueAtTime(0.42, t0 + dur + 0.6);
  }

  /** Tempo-sync the echo (dotted eighth). */
  setDelayTime(sec: number, at: number): void {
    if (this.ac) this.delay.delayTime.setTargetAtTime(Math.min(1.4, sec), at, 0.05);
  }

  /** Sweep the music low-pass to `hz` (time constant `tau`). */
  filterTo(hz: number, tau = 0.2, at?: number): void {
    if (!this.ac) return;
    const t = at ?? this.ac.currentTime;
    this.musicFilter.frequency.cancelScheduledValues(t);
    this.musicFilter.frequency.setTargetAtTime(hz, t, tau);
  }

  /** Route a voice: optional pan, optional reverb send, into `dest`. */
  private out(node: AudioNode, dest: AudioNode, pan = 0, wet = 0): void {
    const ac = this.ac!;
    let n = node;
    if (pan) {
      const p = ac.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      n.connect(p);
      n = p;
    }
    n.connect(dest);
    // Per-voice reverb is for SFX; music stems carry their own send (see MusicEngine).
    if (wet > 0 && dest === this.sfxIn) {
      const w = ac.createGain();
      w.gain.value = wet;
      n.connect(w).connect(this.reverbIn);
    }
  }

  private filter(spec: FilterSpec, t: number, dur: number): BiquadFilterNode {
    const f = this.ac!.createBiquadFilter();
    f.type = spec.type;
    f.frequency.setValueAtTime(spec.f0, t);
    if (spec.f1 !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(20, spec.f1), t + dur);
    if (spec.q !== undefined) f.Q.value = spec.q;
    return f;
  }

  /** Enveloped oscillator voice with optional pitch + filter sweep. */
  tone(t: number, s: ToneSpec): void {
    const ac = this.ac;
    if (!ac) return;
    const o = ac.createOscillator();
    o.type = s.type ?? 'sine';
    o.frequency.setValueAtTime(s.f0, t);
    if (s.f1 !== undefined) o.frequency.exponentialRampToValueAtTime(Math.max(10, s.f1), t + s.dur);
    if (s.detune) o.detune.value = s.detune;
    const g = ac.createGain();
    const a = s.attack ?? 0.003;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(s.gain, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a + 0.01, s.dur));
    let n: AudioNode = o;
    if (s.filter) n = n.connect(this.filter(s.filter, t, s.dur));
    n.connect(g);
    this.out(g, s.dest ?? this.sfxIn, s.pan, s.wet);
    o.start(t);
    o.stop(t + s.dur + 0.05);
  }

  /** Enveloped noise burst through an optional (sweeping) filter. */
  noiseHit(t: number, s: NoiseSpec): void {
    const ac = this.ac;
    if (!ac) return;
    const src = ac.createBufferSource();
    src.buffer = this.noise;
    const g = ac.createGain();
    const a = s.attack ?? 0.002;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(s.gain, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a + 0.01, s.dur));
    let n: AudioNode = src;
    if (s.filter) n = n.connect(this.filter(s.filter, t, s.dur));
    n.connect(g);
    this.out(g, s.dest ?? this.sfxIn, s.pan, s.wet);
    src.start(t, Math.random() * 1.5);
    src.stop(t + s.dur + 0.05);
  }

  /** A looping noise bed (grind / wall scrape); returns its gain + filter for live control. */
  loop(filterType: BiquadFilterType, hz: number, q: number): { gain: GainNode; filter: BiquadFilterNode } | null {
    const ac = this.ac;
    if (!ac) return null;
    const src = ac.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ac.createBiquadFilter();
    f.type = filterType;
    f.frequency.value = hz;
    f.Q.value = q;
    const g = ac.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(this.sfxIn);
    src.start();
    return { gain: g, filter: f };
  }

  /** Two-operator FM voice: sine carrier, sine modulator at `ratio`, index decaying `index → index1`. */
  fm(t: number, s: { f0: number; ratio: number; index: number; index1?: number; dur: number; gain: number; attack?: number; pan?: number; dest?: AudioNode; wet?: number }): void {
    const ac = this.ac;
    if (!ac) return;
    const car = ac.createOscillator();
    car.frequency.setValueAtTime(s.f0, t);
    const mod = ac.createOscillator();
    mod.frequency.setValueAtTime(s.f0 * s.ratio, t);
    const mg = ac.createGain();
    mg.gain.setValueAtTime(s.index * s.f0, t);
    mg.gain.exponentialRampToValueAtTime(Math.max(0.01, (s.index1 ?? 0.05) * s.f0), t + s.dur);
    mod.connect(mg).connect(car.frequency);
    const g = ac.createGain();
    const a = s.attack ?? 0.003;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(s.gain, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a + 0.01, s.dur));
    car.connect(g);
    this.out(g, s.dest ?? this.sfxIn, s.pan, s.wet);
    car.start(t);
    mod.start(t);
    car.stop(t + s.dur + 0.05);
    mod.stop(t + s.dur + 0.05);
  }

  // ------------------------------------------------------------------ music instruments

  kick(t: number, dest: AudioNode, v = 1): void {
    this.tone(t, { f0: 160, f1: 42, dur: 0.3, gain: 0.95 * v, dest });
    this.tone(t, { type: 'triangle', f0: 900, f1: 120, dur: 0.025, gain: 0.25 * v, dest });
  }

  snare(t: number, dest: AudioNode, v = 1): void {
    this.noiseHit(t, { dur: 0.15, gain: 0.34 * v, filter: { type: 'bandpass', f0: 1900, q: 0.8 }, dest });
    this.noiseHit(t, { dur: 0.07, gain: 0.12 * v, filter: { type: 'highpass', f0: 5200 }, dest });
    this.tone(t, { type: 'triangle', f0: 215, f1: 140, dur: 0.09, gain: 0.26 * v, dest });
  }

  hat(t: number, dest: AudioNode, open: boolean, v = 1): void {
    this.noiseHit(t, { dur: open ? 0.14 : 0.03, gain: (open ? 0.15 : 0.12) * v, filter: { type: 'highpass', f0: open ? 7000 : 8600, q: 0.7 }, dest });
  }

  crash(t: number, dest: AudioNode, v = 1): void {
    this.noiseHit(t, { dur: 1.5, gain: 0.2 * v, filter: { type: 'highpass', f0: 4200, f1: 7500 }, dest });
    this.noiseHit(t, { dur: 0.25, gain: 0.2 * v, filter: { type: 'bandpass', f0: 3000, q: 0.6 }, dest });
  }

  /**
   * Bass voices. funk = FM growl with a short filtered-saw bite; synth = detuned saws (synthwave);
   * warm = soft FM; acid = resonant saw with an accent envelope and a slide from the previous note.
   */
  bass(t: number, dest: AudioNode, midi: number, dur: number, voice: 'funk' | 'synth' | 'warm' | 'acid', v = 1, accent = false, slideFrom = 0): void {
    const ac = this.ac;
    if (!ac) return;
    const f = mtof(midi);
    if (voice === 'funk') {
      this.fm(t, { f0: f, ratio: 1, index: accent ? 3.2 : 2.2, index1: 0.25, dur, gain: 0.5 * v, dest });
      this.tone(t, { type: 'sawtooth', f0: f, dur: dur * 0.8, gain: 0.14 * v, filter: { type: 'lowpass', f0: 1100, f1: 220, q: 3 }, dest });
    } else if (voice === 'synth') {
      const filter: FilterSpec = { type: 'lowpass', f0: accent ? 1700 : 1150, f1: 260, q: 4 };
      this.tone(t, { type: 'sawtooth', f0: f, dur, gain: 0.2 * v, attack: 0.005, detune: -7, filter, dest });
      this.tone(t, { type: 'sawtooth', f0: f, dur, gain: 0.2 * v, attack: 0.005, detune: 7, filter, dest });
      this.tone(t, { f0: f, dur, gain: 0.34 * v, attack: 0.005, dest });
    } else if (voice === 'warm') {
      this.fm(t, { f0: f, ratio: 2, index: 1.1, index1: 0.08, dur, gain: 0.46 * v, attack: 0.008, dest });
      this.tone(t, { type: 'triangle', f0: f, dur, gain: 0.16 * v, attack: 0.008, filter: { type: 'lowpass', f0: 700 }, dest });
    } else {
      const o = ac.createOscillator();
      o.type = 'sawtooth';
      if (slideFrom) {
        o.frequency.setValueAtTime(mtof(slideFrom), t);
        o.frequency.exponentialRampToValueAtTime(f, t + 0.045);
      } else o.frequency.setValueAtTime(f, t);
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = accent ? 15 : 11;
      lp.frequency.setValueAtTime(accent ? 3000 : 1300, t);
      lp.frequency.exponentialRampToValueAtTime(190, t + dur);
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime((accent ? 0.3 : 0.22) * v, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(lp).connect(g).connect(dest);
      o.start(t);
      o.stop(t + dur + 0.05);
      this.tone(t, { f0: f, dur, gain: 0.3 * v, attack: 0.004, dest });
    }
  }

  /** Sustained chord bed: two detuned oscillators per note through a slow-opening low-pass. */
  pad(t: number, dest: AudioNode, midis: readonly number[], dur: number, v = 1, type: OscillatorType = 'sawtooth', lo = 500, hi = 1500, det = 9): void {
    const ac = this.ac;
    if (!ac) return;
    for (let i = 0; i < midis.length; i++) {
      for (let k = -1; k <= 1; k += 2) {
        const o = ac.createOscillator();
        o.type = type;
        o.frequency.value = mtof(midis[i]);
        o.detune.value = k * det;
        const f = ac.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.setValueAtTime(lo, t);
        f.frequency.linearRampToValueAtTime(hi, t + dur * 0.5);
        f.frequency.linearRampToValueAtTime(lo * 1.3, t + dur);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.045 * v, t + dur * 0.25);
        g.gain.linearRampToValueAtTime(0.0001, t + dur * 1.04);
        o.connect(f).connect(g);
        this.out(g, dest, k * 0.35);
        o.start(t);
        o.stop(t + dur * 1.1);
      }
    }
  }

  /** Short chord hit: clav (funk comping) or gated pulse (cyber). */
  stab(t: number, dest: AudioNode, midis: readonly number[], v: number, pulse: boolean, dur = 0.11): void {
    for (let i = 0; i < midis.length; i++) {
      const f = mtof(midis[i]);
      if (pulse) this.tone(t, { type: 'square', f0: f, dur, gain: 0.05 * v, filter: { type: 'lowpass', f0: 2200, f1: 700, q: 2 }, dest, pan: i % 2 ? 0.3 : -0.3 });
      else this.tone(t, { type: 'square', f0: f, dur, gain: 0.06 * v, filter: { type: 'bandpass', f0: 2100, f1: 700, q: 2.6 }, dest, pan: i % 2 ? 0.25 : -0.25 });
    }
  }

  /** FM bell / crystal (Lydian arps, pickups). */
  bell(t: number, dest: AudioNode, midi: number, v = 1, dur = 0.9, pan = 0): void {
    const f = mtof(midi);
    this.fm(t, { f0: f, ratio: 3.5, index: 2.4, index1: 0.05, dur, gain: 0.1 * v, dest, pan });
    this.tone(t, { f0: f * 2, dur: dur * 0.5, gain: 0.03 * v, dest, pan });
  }

  /** Arpeggio note in the district's voice. */
  arp(t: number, dest: AudioNode, midi: number, dur: number, voice: 'mute' | 'saw' | 'bell' | 'blip', v = 1): void {
    const f = mtof(midi);
    if (voice === 'bell') this.bell(t, dest, midi, 0.8 * v, 0.7);
    else if (voice === 'saw') this.tone(t, { type: 'sawtooth', f0: f, dur, gain: 0.1 * v, filter: { type: 'lowpass', f0: 3400, f1: 500, q: 3 }, dest });
    else if (voice === 'blip') this.tone(t, { type: 'square', f0: f, dur: dur * 0.7, gain: 0.07 * v, filter: { type: 'lowpass', f0: 2600, f1: 400, q: 5 }, dest });
    else this.tone(t, { type: 'triangle', f0: f, dur: dur * 0.8, gain: 0.13 * v, filter: { type: 'lowpass', f0: 1800, f1: 500, q: 2 }, dest });
  }

  /** Lead hook note in the district's voice. */
  lead(t: number, dest: AudioNode, midi: number, dur: number, voice: 'funk' | 'wave' | 'bell' | 'cyber', v = 1): void {
    const f = mtof(midi);
    if (voice === 'bell') {
      this.bell(t, dest, midi, 1.5 * v, Math.max(0.6, dur * 1.6));
      this.tone(t, { type: 'triangle', f0: f, dur, gain: 0.07 * v, attack: 0.01, dest });
    } else if (voice === 'funk') {
      const filter: FilterSpec = { type: 'bandpass', f0: 2800, f1: 900, q: 2.2 };
      this.tone(t, { type: 'square', f0: f, dur, gain: 0.13 * v, filter, dest });
      this.tone(t, { type: 'sawtooth', f0: f, detune: 8, dur, gain: 0.06 * v, filter, dest });
    } else if (voice === 'cyber') {
      const filter: FilterSpec = { type: 'lowpass', f0: 5200, f1: 700, q: 8 };
      this.tone(t, { type: 'square', f0: f, dur, gain: 0.09 * v, filter, dest });
      this.tone(t, { type: 'sawtooth', f0: f * 2, detune: -6, dur: dur * 0.6, gain: 0.04 * v, filter, dest });
    } else {
      const filter: FilterSpec = { type: 'lowpass', f0: 4200, f1: 900, q: 6 };
      this.tone(t, { type: 'sawtooth', f0: f, dur, gain: 0.12 * v, attack: 0.008, detune: -8, filter, dest });
      this.tone(t, { type: 'sawtooth', f0: f, dur, gain: 0.12 * v, attack: 0.008, detune: 8, filter, dest });
    }
  }

  /** Soft marimba / crystal pluck (coin pickups). */
  marimba(t: number, midi: number, gain: number, pan: number, crystal: boolean): void {
    const f = mtof(midi);
    this.tone(t, { f0: f, dur: 0.2, gain, attack: 0.004, pan });
    this.tone(t, { f0: f * 4, dur: 0.05, gain: gain * 0.3, attack: 0.002, pan });
    if (crystal) this.fm(t, { f0: f * 2, ratio: 3.5, index: 1.6, index1: 0.05, dur: 0.32, gain: gain * 0.45, pan, wet: 0.5 });
  }
}
