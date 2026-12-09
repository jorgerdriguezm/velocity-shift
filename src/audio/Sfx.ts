import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { DROP, LAUNCH_LEAD, type MusicEngine } from './MusicEngine';
import { mtof, type AudioEngine } from './Synth';

const LANE_PAN = 0.55 / 2.6;
/** Coin plucks: at most one note per 75 ms, however fast the pickups come. */
const COIN_GAP = 0.075;
const COIN_GAIN = 0.072;

/**
 * Every sound effect, synthesised on demand from event-bus traffic:
 * coin pickups are soft marimba plucks climbing the district's pentatonic (rate-limited, and ducked
 * under Overdrive / a Sentinel fight); lane swipes whoosh across the stereo field; near misses zing
 * past on the side the danger was; grinding drives a scrape bed with metallic spark ticks; slams
 * land as a sub thud that ducks the music; Split Gates chime, EMP overloads blast, and OVERDRIVE /
 * warp exits get a riser through the music's beat-drop. Nothing is sample-based.
 */
export class Sfx implements System {
  readonly name = 'sfx';
  private coinStep = 0;
  private lastCoin = -1;
  private grind: { gain: GainNode; filter: BiquadFilterNode } | null = null;
  private wall: { gain: GainNode; filter: BiquadFilterNode } | null = null;
  private grindOn = false;
  private wallOn = false;
  private lastLand = 0;
  private sparkAt = 0;

  constructor(
    private readonly eng: AudioEngine,
    private readonly music: MusicEngine,
    private readonly ctx: GameContext,
  ) {
    eng.onUnlock(() => {
      this.grind = eng.loop('bandpass', 2600, 4);
      this.wall = eng.loop('bandpass', 1300, 2.5);
    });
    this.wire();
  }

  private get t(): number {
    return this.eng.now;
  }

  private pan(x: number): number {
    return x * LANE_PAN;
  }

  /** UI tick for menus. */
  ui(kind: 'tick' | 'buy' | 'deny' = 'tick'): void {
    const e = this.eng;
    const t = this.t;
    if (kind === 'tick') e.tone(t, { type: 'triangle', f0: 1400, f1: 1800, dur: 0.05, gain: 0.12 });
    else if (kind === 'buy') [0, 4, 7, 12].forEach((n, i) => e.tone(t + i * 0.06, { type: 'triangle', f0: mtof(76 + n), dur: 0.22, gain: 0.14, wet: 0.4 }));
    else e.tone(t, { type: 'square', f0: 180, f1: 120, dur: 0.14, gain: 0.08, filter: { type: 'lowpass', f0: 1200 } });
  }

  /** Settings → Audio: a short in-key ping at the current levels. */
  ping(): void {
    const e = this.eng;
    const t = this.t;
    e.marimba(t, this.music.note(0) + 12, 0.2, 0, true);
    e.marimba(t + 0.11, this.music.note(4) + 12, 0.2, 0, true);
  }

  private wire(): void {
    const bus = this.ctx.bus;
    const e = this.eng;

    // Launch: the menu pad is silent for LAUNCH_LEAD, so this riser is all there is until the
    // downbeat, which lands with a kick-off thump and the Warden's two-tone pursuit cue.
    bus.on('launch', () => {
      const t = this.t;
      const L = LAUNCH_LEAD;
      e.tone(t, { type: 'sawtooth', f0: 180, f1: 1900, dur: L, gain: 0.1, attack: L * 0.7, filter: { type: 'lowpass', f0: 700, f1: 6000, q: 3 } });
      e.noiseHit(t, { dur: L, gain: 0.16, attack: L * 0.85, filter: { type: 'bandpass', f0: 700, f1: 6000, q: 1.4 } });
      e.noiseHit(t + L, { dur: 0.45, gain: 0.22, filter: { type: 'lowpass', f0: 5000, f1: 300 }, wet: 0.4 });
      e.tone(t + L, { f0: 90, f1: 34, dur: 0.4, gain: 0.5 });
      for (let i = 0; i < 4; i++) {
        e.tone(t + L + 0.12 + i * 0.16, { type: 'square', f0: i & 1 ? 660 : 880, dur: 0.13, gain: 0.045, pan: 0.35, filter: { type: 'bandpass', f0: 1400, q: 2 }, wet: 0.35 });
      }
    });

    bus.on('jump', () => {
      e.tone(this.t, { type: 'square', f0: 260, f1: 620, dur: 0.09, gain: 0.06, filter: { type: 'lowpass', f0: 2400 } });
      e.noiseHit(this.t, { dur: 0.08, gain: 0.08, filter: { type: 'bandpass', f0: 900, f1: 2600, q: 1.2 } });
    });
    bus.on('land', ({ impact }) => {
      if (impact < 5 || this.t - this.lastLand < 0.08) return;
      this.lastLand = this.t;
      const v = Math.min(1, impact / 18);
      e.tone(this.t, { f0: 120, f1: 48, dur: 0.14, gain: 0.35 * v });
      e.noiseHit(this.t, { dur: 0.06, gain: 0.12 * v, filter: { type: 'lowpass', f0: 1400 } });
    });
    bus.on('slamStart', () => e.noiseHit(this.t, { dur: 0.16, gain: 0.16, filter: { type: 'bandpass', f0: 3200, f1: 500, q: 1.5 } }));
    bus.on('slam', ({ impact }) => {
      // Slam thud: sub drop + body knock + a dull slap of grit, and the music ducks under it.
      const v = 0.75 + Math.min(0.25, impact / 120);
      e.tone(this.t, { f0: 105, f1: 28, dur: 0.5, gain: 0.9 * v });
      e.tone(this.t, { type: 'triangle', f0: 210, f1: 55, dur: 0.14, gain: 0.34 * v });
      e.tone(this.t, { type: 'square', f0: 70, f1: 40, dur: 0.07, gain: 0.12 * v, filter: { type: 'lowpass', f0: 500 } });
      e.noiseHit(this.t, { dur: 0.2, gain: 0.3 * v, filter: { type: 'lowpass', f0: 1800, f1: 160 } });
      e.noiseHit(this.t, { dur: 0.035, gain: 0.16 * v, filter: { type: 'bandpass', f0: 2600, q: 1 } });
      e.duck(0.55, 0.4);
    });
    bus.on('roll', ({ fromSlam }) => {
      if (!fromSlam) e.noiseHit(this.t, { dur: 0.18, gain: 0.08, filter: { type: 'bandpass', f0: 600, f1: 1800, q: 1 } });
    });
    bus.on('laneChange', ({ from, to }) => {
      // Lane-swipe whoosh: an airy band sweeping up, leaning toward the lane you land in.
      const dir = Math.sign(to - from);
      const pan = this.pan((to - 1) * 2.6) + dir * 0.12;
      e.noiseHit(this.t, { dur: 0.17, gain: 0.11, attack: 0.045, pan, filter: { type: 'bandpass', f0: 650, f1: 3400, q: 1.1 } });
      e.noiseHit(this.t + 0.02, { dur: 0.11, gain: 0.05, attack: 0.03, pan, filter: { type: 'highpass', f0: 4200 } });
    });
    bus.on('laneBlocked', ({ dir }) => e.tone(this.t, { type: 'triangle', f0: 140, f1: 90, dur: 0.1, gain: 0.25, pan: dir * 0.5 }));

    bus.on('coin', ({ x, kind }) => {
      // Soft marimba pluck on the district's pentatonic. Rate-limited to one note per 75 ms, and
      // tucked under the mix while Overdrive or a Sentinel fight owns the foreground.
      const now = this.t;
      if (now - this.lastCoin < COIN_GAP) return;
      this.coinStep = now - this.lastCoin < 0.45 ? Math.min(this.coinStep + 1, 12) : 0;
      this.lastCoin = now;
      const run = this.ctx.run;
      const busy = run.overdrive > 0 || run.sentinel === 'warn' || run.sentinel === 'engaged';
      const st = this.coinStep;
      const penta = this.music.penta;
      const m = this.music.root + 12 + penta[st % 5] + 12 * Math.floor(st / 5) + (kind ? 12 : 0);
      e.marimba(now, m, COIN_GAIN * (busy ? 0.45 : 1), this.pan(x), kind === 1);
    });

    bus.on('closeCall', ({ dir }) => {
      // Near-miss zing: the whoosh of the thing you just missed, with a bright glide slicing past.
      const t = this.t;
      e.noiseHit(t, { dur: 0.26, gain: 0.26, attack: 0.03, pan: dir * 0.8, filter: { type: 'bandpass', f0: 3600, f1: 500, q: 2.2 } });
      e.tone(t, { type: 'triangle', f0: 1700, f1: 5400, dur: 0.13, gain: 0.09, attack: 0.012, pan: dir * 0.7, wet: 0.45 });
      e.tone(t + 0.015, { f0: 3400, f1: 7600, dur: 0.1, gain: 0.04, attack: 0.01, pan: dir * 0.4, wet: 0.5 });
      e.tone(t + 0.05, { f0: mtof(this.music.root + 31), dur: 0.22, gain: 0.05, wet: 0.5 });
    });
    bus.on('flowChange', ({ flow }) => {
      if (flow < 2) return;
      const n = flow === 2 ? 0 : flow === 4 ? 4 : 7;
      e.tone(this.t, { type: 'triangle', f0: mtof(this.music.root + 24 + n), dur: 0.16, gain: 0.06 });
    });
    bus.on('stunt', ({ name }) => {
      if (name === 'GRIND' || name === 'WALL RUN') {
        e.tone(this.t, { f0: 520, dur: 0.3, gain: 0.07, wet: 0.3 });
        e.tone(this.t, { f0: 787, dur: 0.22, gain: 0.05 });
        e.noiseHit(this.t, { dur: 0.05, gain: 0.15, filter: { type: 'highpass', f0: 3000 } });
      }
    });

    bus.on('stumble', () => {
      e.noiseHit(this.t, { dur: 0.22, gain: 0.4, filter: { type: 'lowpass', f0: 1100, f1: 300 } });
      e.tone(this.t, { type: 'square', f0: 90, f1: 40, dur: 0.22, gain: 0.18, filter: { type: 'lowpass', f0: 700 } });
    });
    bus.on('death', ({ cause }) => {
      const t = this.t;
      e.noiseHit(t, { dur: 0.9, gain: 0.55, filter: { type: 'lowpass', f0: 2800, f1: 140 }, wet: 0.4 });
      e.tone(t, { f0: 80, f1: 24, dur: 0.9, gain: 0.8 });
      if (cause === 'caught') e.tone(t, { type: 'sawtooth', f0: 420, f1: 60, dur: 0.6, gain: 0.12, filter: { type: 'lowpass', f0: 1600 } });
    });

    bus.on('overdrive', ({ on }) => {
      const t = this.t;
      if (on) {
        // The music is silent for DROP seconds: only this riser is left, then the downbeat lands.
        e.tone(t, { type: 'sawtooth', f0: 220, f1: 2600, dur: DROP, gain: 0.11, attack: DROP * 0.7, filter: { type: 'lowpass', f0: 900, f1: 7000, q: 4 } });
        e.noiseHit(t, { dur: DROP, gain: 0.2, attack: DROP * 0.85, filter: { type: 'bandpass', f0: 900, f1: 7000, q: 1.6 } });
        e.noiseHit(t + DROP, { dur: 0.7, gain: 0.3, filter: { type: 'lowpass', f0: 6000, f1: 300 }, wet: 0.5 });
        e.tone(t + DROP, { f0: 82, f1: 30, dur: 0.6, gain: 0.75 });
      } else {
        e.tone(t, { type: 'sawtooth', f0: 900, f1: 120, dur: 0.45, gain: 0.08, filter: { type: 'lowpass', f0: 3000, f1: 300 } });
      }
    });
    bus.on('smash', ({ x }) => {
      e.noiseHit(this.t, { dur: 0.25, gain: 0.35, pan: this.pan(x), filter: { type: 'highpass', f0: 2200 } });
      e.tone(this.t, { type: 'square', f0: 700, f1: 160, dur: 0.18, gain: 0.08, pan: this.pan(x) });
      e.tone(this.t, { f0: 110, f1: 45, dur: 0.2, gain: 0.35 });
    });
    bus.on('shockwave', () => {
      e.tone(this.t, { f0: 70, f1: 22, dur: 0.9, gain: 0.9 });
      e.noiseHit(this.t, { dur: 0.8, gain: 0.4, filter: { type: 'lowpass', f0: 5000, f1: 160 }, wet: 0.6 });
      e.duck(0.75, 0.6);
    });
    bus.on('rigActivate', ({ rig }) => {
      const t = this.t;
      const r = this.music.root;
      if (rig === 'aegis') [0, 7, 12, 19].forEach((n, i) => e.tone(t + i * 0.04, { type: 'triangle', f0: mtof(r + 12 + n), dur: 0.5, gain: 0.09, wet: 0.6 }));
      else if (rig === 'blink') {
        e.tone(t, { type: 'sawtooth', f0: 2200, f1: 180, dur: 0.18, gain: 0.12, filter: { type: 'lowpass', f0: 5000 } });
        e.noiseHit(t, { dur: 0.2, gain: 0.25, filter: { type: 'bandpass', f0: 6000, f1: 800, q: 1.5 } });
      } else {
        e.tone(t, { f0: 90, f1: 40, dur: 0.3, gain: 0.5 });
        e.tone(t, { type: 'triangle', f0: 300, f1: 1200, dur: 0.4, gain: 0.09, wet: 0.4 });
      }
    });
    bus.on('rigReady', () => {
      const r = this.music.root;
      e.tone(this.t, { type: 'triangle', f0: mtof(r + 19), dur: 0.2, gain: 0.08 });
      e.tone(this.t + 0.09, { type: 'triangle', f0: mtof(r + 24), dur: 0.35, gain: 0.08, wet: 0.5 });
    });

    // Phase 4 set-pieces.
    bus.on('warp', ({ on }) => {
      const t = this.t;
      if (on) {
        e.noiseHit(t, { dur: 2.2, gain: 0.22, attack: 1.4, filter: { type: 'bandpass', f0: 400, f1: 6000, q: 2.5 } });
        e.tone(t, { type: 'sawtooth', f0: 80, f1: 640, dur: 2.2, gain: 0.05, attack: 1.2, filter: { type: 'lowpass', f0: 600, f1: 4000 } });
      } else {
        // Bursting out: a whoosh through the beat-drop, then the impact on the returning downbeat.
        e.noiseHit(t, { dur: DROP + 0.05, gain: 0.26, attack: DROP * 0.8, filter: { type: 'bandpass', f0: 600, f1: 6500, q: 1.4 } });
        e.noiseHit(t + DROP, { dur: 1.1, gain: 0.3, filter: { type: 'highpass', f0: 5000, f1: 1200 }, wet: 0.6 });
        e.tone(t + DROP, { f0: 66, f1: 30, dur: 0.7, gain: 0.7 });
      }
    });
    bus.on('district', () => {
      const r = this.music.root;
      [0, 7, 12].forEach((n, i) => e.tone(this.t + 0.25 + i * 0.12, { type: 'triangle', f0: mtof(r + 12 + n), dur: 0.6, gain: 0.07, wet: 0.7 }));
    });
    bus.on('sentinel', ({ state }) => {
      const t = this.t;
      if (state === 'warn') {
        for (let i = 0; i < 4; i++) e.tone(t + i * 0.32, { type: 'square', f0: i % 2 ? 660 : 880, dur: 0.28, gain: 0.07, filter: { type: 'lowpass', f0: 2400 } });
      } else if (state === 'engage') {
        e.tone(t, { type: 'sawtooth', f0: 120, f1: 60, dur: 0.6, gain: 0.15, filter: { type: 'lowpass', f0: 900 } });
      } else if (state === 'down') {
        // EMP blast: a zap tearing downward, a sub boom, a wash of static and crackle after it.
        e.tone(t, { type: 'sawtooth', f0: 3200, f1: 55, dur: 0.42, gain: 0.2, filter: { type: 'lowpass', f0: 7000, f1: 500, q: 9 } });
        e.tone(t, { type: 'square', f0: 1600, f1: 40, dur: 0.3, gain: 0.1, filter: { type: 'bandpass', f0: 2400, f1: 300, q: 4 } });
        e.tone(t, { f0: 72, f1: 22, dur: 1.2, gain: 0.9 });
        e.noiseHit(t, { dur: 1.3, gain: 0.45, filter: { type: 'bandpass', f0: 5200, f1: 180, q: 0.9 }, wet: 0.6 });
        for (let i = 0; i < 9; i++) {
          e.noiseHit(t + 0.12 + i * 0.045 + Math.random() * 0.03, { dur: 0.02, gain: 0.16 * (1 - i / 11), pan: Math.random() * 1.4 - 0.7, filter: { type: 'bandpass', f0: 3000 + Math.random() * 5000, q: 9 } });
        }
        [0, 2, 4, 7, 9].forEach((n, i) => e.bell(t + DROP + 0.2 + i * 0.07, e.sfxIn, this.music.note(n) + 12, 0.8, 0.6));
        e.duck(0.7, 0.8);
      } else {
        e.noiseHit(t, { dur: 1.0, gain: 0.18, attack: 0.1, filter: { type: 'bandpass', f0: 2000, f1: 300, q: 1.5 } });
        const r = this.music.root;
        [0, 5, 7].forEach((n, i) => e.tone(t + 0.2 + i * 0.1, { type: 'triangle', f0: mtof(r + 12 + n), dur: 0.45, gain: 0.07, wet: 0.5 }));
      }
    });
    bus.on('sentinelAttack', ({ kind, telegraph }) => {
      // Lock-on beeps that speed up into the strike.
      const t = this.t;
      const f = kind === 'lanes' ? 1320 : kind === 'low' ? 990 : 1760;
      let at = 0;
      let gap = 0.24;
      while (at < telegraph - 0.04) {
        e.tone(t + at, { type: 'square', f0: f, dur: 0.045, gain: 0.05, filter: { type: 'lowpass', f0: 3500 } });
        at += gap;
        gap = Math.max(0.06, gap * 0.78);
      }
    });
    bus.on('sentinelStrike', ({ hit }) => {
      const t = this.t;
      e.tone(t, { type: 'sawtooth', f0: 2400, f1: 90, dur: 0.28, gain: 0.12, filter: { type: 'lowpass', f0: 6000, f1: 800 } });
      e.noiseHit(t, { dur: 0.3, gain: hit ? 0.35 : 0.18, filter: { type: 'bandpass', f0: 2500, f1: 600, q: 1 } });
    });
    bus.on('shockDrop', ({ x }) => {
      e.tone(this.t, { f0: 140, f1: 55, dur: 0.16, gain: 0.25, pan: this.pan(x) });
      e.noiseHit(this.t, { dur: 0.12, gain: 0.12, pan: this.pan(x), filter: { type: 'bandpass', f0: 3600, q: 3 } });
    });
    bus.on('empCell', ({ count, x }) => {
      // Charging up: tonic, third, fifth of the district's mode as the three cells come in.
      const n = this.music.note([0, 2, 4][Math.max(0, Math.min(2, count - 1))]) + 24;
      e.tone(this.t, { type: 'sawtooth', f0: 300, f1: 1800, dur: 0.12, gain: 0.06, filter: { type: 'lowpass', f0: 3000 }, pan: this.pan(x) });
      [0, 12].forEach((o, i) => e.tone(this.t + i * 0.05, { type: 'sine', f0: mtof(n + o), dur: 0.35, gain: 0.12, pan: this.pan(x), wet: 0.5 }));
    });

    // Split Gates and the Flux Vault.
    bus.on('splitGate', ({ route }) => {
      const t = this.t;
      if (route === 'vault') {
        // Vault chime: a rising pentatonic shimmer over a low gong.
        const p = this.music.penta;
        for (let i = 0; i < 6; i++) e.bell(t + i * 0.055, e.sfxIn, this.music.root + 24 + p[i % 5] + 12 * Math.floor(i / 5), 1.1, 0.7, (i % 2 ? 0.4 : -0.4));
        e.fm(t, { f0: mtof(this.music.root), ratio: 1.41, index: 3, index1: 0.1, dur: 1.2, gain: 0.16, wet: 0.6 });
      } else {
        // Express chime: a clean two-note "all clear".
        e.bell(t, e.sfxIn, this.music.root + 24, 1, 0.5, -0.2);
        e.bell(t + 0.09, e.sfxIn, this.music.root + 31, 1, 0.7, 0.2);
      }
    });
    bus.on('shard', ({ x }) => {
      const r = this.music.root + 36;
      e.bell(this.t, e.sfxIn, r, 1.3, 0.6, this.pan(x));
      e.bell(this.t + 0.06, e.sfxIn, r + 7, 1.1, 0.8, this.pan(x));
    });
    bus.on('vaultEnd', ({ cleared }) => {
      if (!cleared) return;
      [0, 2, 4, 7, 9, 11].forEach((n, i) => e.bell(this.t + i * 0.06, e.sfxIn, this.music.note(n) + 24, 1, 0.8, i % 2 ? 0.3 : -0.3));
    });
    bus.on('trick', ({ links }) => {
      const n = this.music.note(links >= 3 ? 7 : 4) + 24;
      e.tone(this.t, { type: 'triangle', f0: mtof(n - 12), f1: mtof(n), dur: 0.14, gain: 0.08, wet: 0.4 });
      e.bell(this.t + 0.08, e.sfxIn, n, 0.9, 0.5);
    });
    bus.on('speedTier', () => {
      const r = this.music.root;
      e.tone(this.t, { type: 'sawtooth', f0: mtof(r), f1: mtof(r + 24), dur: 0.5, gain: 0.06, filter: { type: 'lowpass', f0: 1200, f1: 5000 } });
    });

    // Meta.
    bus.on('mission', () => {
      [0, 2, 4, 7].forEach((n, i) => e.tone(this.t + i * 0.07, { type: 'triangle', f0: mtof(this.music.note(n) + 24), dur: 0.3, gain: 0.1, wet: 0.5 }));
    });
    bus.on('rankUp', () => {
      const t = this.t + 0.4;
      [0, 2, 4, 7, 9, 11, 14].forEach((n, i) => e.tone(t + i * 0.06, { type: 'triangle', f0: mtof(this.music.note(n) + 12), dur: 0.6, gain: 0.09, wet: 0.6 }));
      e.tone(t, { f0: 60, f1: 30, dur: 0.6, gain: 0.5 });
    });
  }

  reset(): void {
    this.coinStep = 0;
    this.setLoop(this.grind, false, 0.25);
    this.setLoop(this.wall, false, 0.2);
    this.grindOn = this.wallOn = false;
  }

  private setLoop(l: { gain: GainNode } | null, on: boolean, level: number): void {
    if (!l || !this.eng.ac) return;
    l.gain.gain.setTargetAtTime(on ? level : 0, this.eng.ac.currentTime, on ? 0.03 : 0.08);
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    if (!this.eng.ac) return;
    const p = ctx.player;
    const running = ctx.run.phase === 'running';
    const g = running && p.onRail && p.grounded;
    const w = running && p.air === 'wall';
    if (g !== this.grindOn) {
      this.grindOn = g;
      this.setLoop(this.grind, g, 0.22);
    }
    if (w !== this.wallOn) {
      this.wallOn = w;
      this.setLoop(this.wall, w, 0.16);
    }
    // Scrape pitch wobbles with speed for a live, metallic grind…
    if (g && this.grind) this.grind.filter.frequency.value = 2200 + ctx.run.speed * 30 + Math.sin(t.simTime * 37) * 300;
    // …and sparks spit off the rail: tight, ringing ticks at irregular intervals.
    if (g) {
      const now = this.eng.now;
      if (now >= this.sparkAt) {
        this.sparkAt = now + 0.035 + Math.random() * 0.075;
        const f = 4200 + Math.random() * 5200;
        const pan = this.pan(p.x) + Math.random() * 0.5 - 0.25;
        this.eng.noiseHit(now, { dur: 0.028, gain: 0.1 + Math.random() * 0.07, pan, filter: { type: 'bandpass', f0: f, q: 11 } });
        if (Math.random() < 0.35) this.eng.tone(now, { type: 'triangle', f0: f * 0.62, f1: f * 0.5, dur: 0.07, gain: 0.03, pan, wet: 0.3 });
      }
    }
    if (w && this.wall) this.wall.filter.frequency.value = 1100 + ctx.run.speed * 18 + Math.sin(t.simTime * 23) * 160;
  }
}
