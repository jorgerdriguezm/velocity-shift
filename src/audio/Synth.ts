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

/**
 * Web Audio core. Created lazily on the first user gesture (autoplay policy); until then every
 * call is a no-op so gameplay code never has to care.
 *
 * Graph:  music layers → musicIn → musicFilter (LP: pause / warp / death sweeps) → duck → musicVol ┐
 *         sfx voices   → sfxIn ───────────────────────────────────────────────────────→ sfxVol   ├→ master → comp → out
 *         sends        → reverb (procedural IR)  /  tempo delay ────────────────────────────────┘
 */
export class AudioEngine {
  ac: AudioContext | null = null;
  musicIn!: GainNode;
  musicFilter!: BiquadFilterNode;
  sfxIn!: GainNode;
  reverbIn!: GainNode;
  delayIn!: GainNode;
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
    this.master.gain.value = 0.9;
    this.master.connect(comp);

    this.musicVol = ac.createGain();
    this.musicVol.connect(this.master);
    this.duckGain = ac.createGain();
    this.duckGain.connect(this.musicVol);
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

    // Procedural reverb: decaying stereo noise impulse.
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
    this.delayIn = ac.createGain();
    this.delayIn.connect(this.delay);

    this.applySettings(this.settings);
  }

  applySettings(s: Settings): void {
    this.settings = s;
    if (!this.ac) return;
    const t = this.ac.currentTime;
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
    if (wet > 0) {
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

  // ------------------------------------------------------------------ music instruments

  kick(t: number, dest: AudioNode, v = 1): void {
    this.tone(t, { f0: 160, f1: 42, dur: 0.32, gain: 0.95 * v, dest });
    this.tone(t, { type: 'triangle', f0: 900, f1: 120, dur: 0.025, gain: 0.25 * v, dest });
  }

  clap(t: number, dest: AudioNode, v = 1): void {
    for (let i = 0; i < 3; i++) this.noiseHit(t + i * 0.011, { dur: 0.05, gain: 0.22 * v, filter: { type: 'bandpass', f0: 1500, q: 1.4 }, dest });
    this.noiseHit(t + 0.03, { dur: 0.2, gain: 0.25 * v, filter: { type: 'bandpass', f0: 1300, q: 1.1 }, dest, wet: 0.35 });
  }

  hat(t: number, dest: AudioNode, open: boolean, v = 1): void {
    this.noiseHit(t, { dur: open ? 0.16 : 0.035, gain: (open ? 0.16 : 0.13) * v, filter: { type: 'highpass', f0: open ? 6800 : 8200, q: 0.7 }, dest });
  }

  bass(t: number, dest: AudioNode, midi: number, dur: number, v = 1): void {
    const f = mtof(midi);
    this.tone(t, { type: 'sawtooth', f0: f, dur, gain: 0.32 * v, attack: 0.005, filter: { type: 'lowpass', f0: 1400, f1: 180, q: 5 }, dest });
    this.tone(t, { type: 'sine', f0: f / 2, dur, gain: 0.45 * v, attack: 0.005, dest });
  }

  pad(t: number, dest: AudioNode, midis: number[], dur: number, v = 1): void {
    const ac = this.ac;
    if (!ac) return;
    for (const m of midis) {
      for (const det of [-9, 9]) {
        const o = ac.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = mtof(m);
        o.detune.value = det;
        const f = ac.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.setValueAtTime(500, t);
        f.frequency.linearRampToValueAtTime(1500, t + dur * 0.5);
        f.frequency.linearRampToValueAtTime(700, t + dur);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.045 * v, t + dur * 0.3);
        g.gain.linearRampToValueAtTime(0.0001, t + dur * 1.05);
        o.connect(f).connect(g);
        this.out(g, dest, det > 0 ? 0.35 : -0.35, 0.5);
        o.start(t);
        o.stop(t + dur * 1.1);
      }
    }
  }

  lead(t: number, dest: AudioNode, midi: number, dur: number, v = 1): void {
    const f = mtof(midi);
    const filter: FilterSpec = { type: 'lowpass', f0: 4200, f1: 900, q: 6 };
    this.tone(t, { type: 'sawtooth', f0: f, dur, gain: 0.13 * v, filter, dest });
    this.tone(t, { type: 'square', f0: f, detune: 12, dur, gain: 0.07 * v, filter, dest });
    // Echo send.
    this.tone(t, { type: 'sawtooth', f0: f, dur, gain: 0.07 * v, filter, dest: this.delayIn });
  }

  pluck(t: number, dest: AudioNode, midi: number, v = 1): void {
    this.tone(t, { type: 'triangle', f0: mtof(midi), dur: 0.5, gain: 0.14 * v, filter: { type: 'lowpass', f0: 3000, f1: 400, q: 2 }, dest, wet: 0.6 });
  }

  stab(t: number, dest: AudioNode, midi: number, v = 1): void {
    const f = mtof(midi);
    this.tone(t, { type: 'square', f0: f, dur: 0.12, gain: 0.1 * v, filter: { type: 'bandpass', f0: 1800, f1: 600, q: 3 }, dest });
    this.tone(t, { type: 'sawtooth', f0: f * 1.006, dur: 0.12, gain: 0.07 * v, filter: { type: 'bandpass', f0: 1800, f1: 600, q: 3 }, dest });
  }
}
