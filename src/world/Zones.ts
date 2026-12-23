import { Color, Vector3 } from 'three';
import { Tuning } from '../config/Tuning';
import type { GameContext, System } from '../core/Types';
import { WorldUniforms, setCurvePhase } from '../render/CurvedWorld';
import { SUN_DIR } from '../render/Renderer';
import { PLAN } from './Plan';
import type { Sky } from './Sky';
import { reviewLook } from '../config/Review';

/** Review overrides of the look (`?look=`), empty in production. */
const LOOK = reviewLook();

interface ZonePalette {
  name: string;
  tagline: string;
  skyTop: number;
  horizon: number;
  /** Height fog in the canyon below the causeway. */
  mist: number;
  sun: number;
  sunPower: number;
  hemiSky: number;
  hemiGround: number;
  hemiPower: number;
  /** Exponential-squared distance haze. */
  fogDensity: number;
  /** World colour grade (display space): saturation, contrast, shadow warmth. See `WorldUniforms.uGrade`. */
  grade: [number, number, number];
}

export const ZONES: readonly ZonePalette[] = [
  {
    name: 'EMERALD CANOPY',
    tagline: 'sunlit gardens · old bridges',
    skyTop: 0x2c86cf,
    horizon: 0xd5e2e6,
    mist: 0xa9d3dc,
    sun: 0xffe2b4,
    sunPower: 3.9,
    hemiSky: 0xcfeef0,
    hemiGround: 0x8f7c55,
    hemiPower: 0.32,
    fogDensity: 0.0021,
    grade: [1.12, 1.08, 0.4],
  },
  {
    name: 'FORGOTTEN MIST',
    tagline: 'stepped ruins · glowing flora',
    skyTop: 0x4b5fd2,
    horizon: 0xe0c4f0,
    mist: 0x8d5ccb,
    sun: 0xffd6e6,
    sunPower: 2.5,
    hemiSky: 0xc8b6ff,
    hemiGround: 0x5e4e8c,
    hemiPower: 0.5,
    fogDensity: 0.004,
    grade: [1.08, 1.04, 0.2],
  },
];

const smooth = (t: number): number => t * t * (3 - 2 * t);

/**
 * The world's sky fill (image-based light), Phase 4: a clear blue zenith, a warm pale horizon and sunlit stone and
 * earth below, so shade on cream limestone stays warm instead of falling to green-grey. The explorer keeps the fill
 * she was approved under (`HeroLight`).
 */
export const WORLD_FILL = { top: 0xaabdca, horizon: 0xe6e0cc, ground: 0x9a8a6c };

/**
 * The terrace's own light (Phase 02B): late-morning sun that has warmed, a cooler and slightly stronger sky in
 * the shadows, cleaner air. It comes up over the jump onto the landing and is gone again inside the gate.
 */
const TERRACE_LIGHT = { sun: 0xffd08e, sunPower: 4.9, hemiSky: 0xb9bdf2, hemiGround: 0xc49258, hemiPower: 0.46, fogDensity: 0.0015 };
export function terraceLight(d: number): number {
  const up = Math.min(1, Math.max(0, (d - (PLAN.landing - 30)) / 34));
  const down = Math.min(1, Math.max(0, (PLAN.gate + 14 - d) / 30));
  return smooth(up) * smooth(down);
}

/**
 * The zone clock starts late: the whole authored route — out through the far side of the glasshouse —
 * is Emerald Canopy weather, and the first change comes 120 m into the endless course, as it always did.
 */
const ZONE_SHIFT = PLAN.end - 480;
export const zoneClock = (d: number): number => Math.max(0, d - ZONE_SHIFT);

/** 0 = Emerald Canopy, 1 = Forgotten Mist at track distance `d`, crossfading across each border. */
export function zoneMixAt(d: number): number {
  const L = Tuning.zone.length;
  const B = Tuning.zone.blend;
  const dd = zoneClock(d);
  const k = Math.floor(dd / L);
  const u = dd - k * L;
  const cur = k % 2;
  if (u < B / 2 && k > 0) return cur + (1 - cur - cur) * (1 - smooth(0.5 + u / B));
  if (u > L - B / 2) return cur + (1 - cur - cur) * smooth((u - (L - B / 2)) / B);
  return cur;
}

const lerpHex = (out: Color, a: number, b: number, t: number, tmp: Color): Color => out.setHex(a).lerp(tmp.setHex(b), t);
/** Display-space (sRGB) components of a colour, for uniforms that are mixed in after tone mapping. */
const display = (c: Color, out: Vector3): void => {
  out.set(Math.pow(c.r, 1 / 2.2), Math.pow(c.g, 1 / 2.2), Math.pow(c.b, 1 / 2.2));
};

/**
 * Drives the atmosphere from the distance run: sky, sun, hemisphere light, distance fog and the
 * canyon's height fog all crossfade between the two zone palettes, so a zone border is a change of
 * weather you run through, never a tunnel or a cut.
 */
export class ZoneDirector implements System {
  readonly name = 'zones';
  private readonly c = new Color();
  private readonly t = new Color();
  private lastIndex = -1;

  constructor(private readonly sky: Sky) {
    WorldUniforms.uSunDir.value.copy(SUN_DIR);
    // Valley haze: from just under the deck down to the valley floor.
    WorldUniforms.uMistRange.value.set(-16, -112, 0.8);
  }

  reset(ctx: GameContext): void {
    this.lastIndex = -1;
    this.frameUpdate(ctx);
  }

  frameUpdate(ctx: GameContext): void {
    const run = ctx.run;
    const rc = ctx.rc;
    // The air ahead is what fills the frame, so the palette leads the runner a little.
    const m = zoneMixAt(run.distance + 45);
    run.zoneMix = m;
    const idx = Math.floor(zoneClock(run.distance) / Tuning.zone.length);
    if (idx !== this.lastIndex) {
      run.zoneIndex = idx;
      if (this.lastIndex >= 0) ctx.bus.emit('zone', { index: idx, mist: idx % 2 === 1 });
      this.lastIndex = idx;
    }
    const A = ZONES[0];
    const B = ZONES[1];
    const c = this.c;
    const t = this.t;

    lerpHex(c, A.horizon, B.horizon, m, t);
    rc.fog.color.copy(c);
    display(c, WorldUniforms.uHazeColor.value);
    this.sky.horizon.copy(WorldUniforms.uHazeColor.value);
    const T = TERRACE_LIGHT;
    const tl = terraceLight(run.distance) * (1 - m);
    rc.fog.density = A.fogDensity + (B.fogDensity - A.fogDensity) * m + (T.fogDensity - A.fogDensity) * tl;

    display(lerpHex(c, A.skyTop, B.skyTop, m, t), this.sky.top);
    display(lerpHex(c, A.mist, B.mist, m, t), WorldUniforms.uMist.value);
    this.sky.mist.copy(WorldUniforms.uMist.value);

    lerpHex(rc.sun.color, A.sun, B.sun, m, t).lerp(t.setHex(T.sun), tl);
    rc.sun.intensity = A.sunPower + (B.sunPower - A.sunPower) * m + (T.sunPower - A.sunPower) * tl;
    display(rc.sun.color, this.sky.sun);
    WorldUniforms.uSunCol.value.set(rc.sun.color.r, rc.sun.color.g, rc.sun.color.b).multiplyScalar(rc.sun.intensity * 0.32);
    lerpHex(rc.hemi.color, A.hemiSky, B.hemiSky, m, t).lerp(t.setHex(T.hemiSky), tl);
    lerpHex(rc.hemi.groundColor, A.hemiGround, B.hemiGround, m, t).lerp(t.setHex(T.hemiGround), tl);
    rc.hemi.intensity = A.hemiPower + (B.hemiPower - A.hemiPower) * m + (T.hemiPower - A.hemiPower) * tl;
    if (LOOK.sun !== undefined) rc.sun.intensity *= LOOK.sun / A.sunPower;
    if (LOOK.hemi !== undefined) rc.hemi.intensity *= LOOK.hemi / A.hemiPower;
    const G = WorldUniforms.uGrade.value;
    G.set(
      LOOK.sat ?? A.grade[0] + (B.grade[0] - A.grade[0]) * m,
      LOOK.con ?? A.grade[1] + (B.grade[1] - A.grade[1]) * m,
      LOOK.warm ?? A.grade[2] + (B.grade[2] - A.grade[2]) * m,
      LOOK.grade ?? 1,
    );
    if (LOOK.env !== undefined) rc.scene.environmentIntensity = LOOK.env;
    if (LOOK.tm !== undefined) WorldUniforms.uTone.value = LOOK.tm;
    if (LOOK.fogc !== undefined) {
      rc.fog.color.setHex(LOOK.fogc);
      display(rc.fog.color, WorldUniforms.uHazeColor.value);
      this.sky.horizon.copy(WorldUniforms.uHazeColor.value);
    }
    if (LOOK.exp !== undefined) rc.renderer.toneMappingExposure = LOOK.exp;

    setCurvePhase(run.distance);
    this.sky.follow(rc.camera.position);
  }
}
