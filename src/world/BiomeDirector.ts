import { Color, type Texture } from 'three';
import { biomeAt, biomeOfDistrict, districtAt, Tuning } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import type { Rng } from '../core/MathUtil';
import type { FrameTime, System } from '../core/System';
import { CurveUniforms } from '../render/CurvedWorld';
import type { Atmosphere } from './Atmosphere';
import { BIOMES, type AtmosLevels } from './biomes';
import type { SegmentTemplate } from './SegmentTemplates';
import { buildWarpTemplates } from './WarpTunnel';

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Runs the district schedule (a new biome every `Tuning.biomes.length` metres):
 * - owns every district's prebuilt segment templates plus the warp tunnel, and tells the track
 *   pool which template a segment at a given distance uses (tunnel segments straddle a boundary);
 * - while the runner is inside the tunnel, cross-fades lights, fog, exposure, sky, rim light,
 *   curvature and weather from district A to B, and swaps the PMREM environment at the midpoint —
 *   the tunnel walls hide the outside, so the swap is never seen;
 * - drives the warp juice (bloom swell, streaks, FOV kick) and announces the new district.
 */
export class BiomeDirector implements System {
  readonly name = 'biomes';
  readonly templates: SegmentTemplate[][];
  readonly warp: { entry: SegmentTemplate; exit: SegmentTemplate };
  private readonly envs: Texture[];
  private readonly atmos: AtmosLevels = { rain: 0, mist: 0, motes: 0 };
  private readonly rim = new Color();
  private shownDistrict = -1;
  private inTunnel = false;
  private flash = 0;
  private waterV = 0;
  /** 0..1 how deep into the tunnel (bell-shaped, peaks at the boundary). */
  warpLevel = 0;

  constructor(
    ctx: GameContext,
    private readonly atmosphere: Atmosphere,
  ) {
    ctx.bus.on('runStart', () => (this.shownDistrict = -1));
    const t0 = performance.now();
    this.templates = BIOMES.map((b) => b.build(b.palette));
    this.warp = buildWarpTemplates();
    const t1 = performance.now();
    this.envs = BIOMES.map((b) => ctx.rc.bakeEnvironment(b.palette));
    const n = this.templates.reduce((a, l) => a + l.length, 2);
    console.info(`[gfx] ${n} segment templates (${BIOMES.length} districts + warp) in ${(t1 - t0).toFixed(0)} ms, env bakes ${(performance.now() - t1).toFixed(0)} ms`);
  }

  /** Every template (for GPU pre-warming). */
  get allTemplates(): SegmentTemplate[] {
    return [...this.templates.flat(), this.warp.entry, this.warp.exit];
  }

  /**
   * Template for the segment starting at `startD`. Segment starts are multiples of the segment
   * length and district boundaries are multiples of it too, so the two tunnel halves land exactly.
   */
  templateFor(startD: number, rng: Rng, avoidVariant: string): SegmentTemplate {
    const B = Tuning.biomes;
    const k = Math.round(startD / B.length);
    if (k >= 1) {
      if (Math.abs(startD - (k * B.length - B.tunnelHalf)) < 1e-3) return this.warp.entry;
      if (Math.abs(startD - k * B.length) < 1e-3) return this.warp.exit;
    }
    const list = this.templates[biomeAt(startD + 1)];
    let t = rng.pick(list);
    for (let i = 0; i < 6 && t.variant === avoidVariant; i++) t = rng.pick(list);
    return t;
  }

  reset(ctx: GameContext): void {
    this.shownDistrict = -1;
    this.inTunnel = false;
    this.flash = 0;
    this.apply(ctx, 0);
    this.shownDistrict = districtAt(ctx.run.distance);
    ctx.run.biome = biomeAt(ctx.run.distance);
    ctx.run.district = this.shownDistrict;
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    this.apply(ctx, t.realDt);
    // Water flows; caustics drift.
    this.waterV = (this.waterV - t.dt * 0.06) % 1;
    ctx.gfx.atlas.setUvOffset('water', 0, this.waterV);
  }

  private apply(ctx: GameContext, realDt: number): void {
    const B = Tuning.biomes;
    const D = ctx.run.distance;
    const k = Math.round(D / B.length);
    const boundary = k * B.length;
    const inside = k >= 1 && Math.abs(D - boundary) < B.tunnelHalf;
    let a: number;
    let b: number;
    let mixT: number;
    let bell = 0;
    if (inside) {
      a = biomeOfDistrict(k - 1);
      b = biomeOfDistrict(k);
      const u = (D - (boundary - B.tunnelHalf)) / (2 * B.tunnelHalf);
      // The change happens deep inside, where only the self-lit tube is in view.
      mixT = smooth(0.2, 0.8, u);
      bell = Math.sin(Math.PI * Math.min(1, Math.max(0, u)));
    } else {
      a = b = biomeAt(D);
      mixT = 0;
    }
    const A = BIOMES[a];
    const Bd = BIOMES[b];
    const L = (x: number, y: number): number => x + (y - x) * mixT;
    ctx.rc.blendPalette(A.palette, Bd.palette, mixT, bell);
    ctx.rc.setEnvironment(this.envs[mixT < 0.5 ? a : b]);
    this.rim.copy(A.palette.rim).lerp(Bd.palette.rim, mixT);
    CurveUniforms.uRimColor.value.copy(this.rim);
    const W = Tuning.world;
    CurveUniforms.uCurveBend.value = L(A.bend, Bd.bend);
    const ph = D * W.swayPerMetre;
    CurveUniforms.uCurveSwayX.value = L(A.sway, Bd.sway) * (Math.sin(ph) * 0.75 + Math.sin(ph * 2.37 + 1.1) * 0.25);
    this.atmos.rain = L(A.atmos.rain, Bd.atmos.rain) * (1 - bell);
    this.atmos.mist = L(A.atmos.mist, Bd.atmos.mist) * (1 - bell);
    this.atmos.motes = L(A.atmos.motes, Bd.atmos.motes) * (1 - bell);
    this.warpLevel = bell;
    this.atmosphere.setLevels(this.atmos, bell);
    ctx.run.biome = mixT < 0.5 ? a : b;

    // Warp juice + announcements (only while actually running).
    const running = ctx.run.phase === 'running';
    if (inside && !this.inTunnel) {
      this.inTunnel = true;
      if (running) {
        ctx.cameraRig.kickFov(5);
        ctx.cameraRig.addTrauma(0.15);
        ctx.bus.emit('warp', { on: true, district: k });
      }
    } else if (!inside && this.inTunnel) {
      this.inTunnel = false;
      if (running && D > boundary) {
        this.flash = 1;
        ctx.cameraRig.kickFov(-3);
        ctx.bus.emit('warp', { on: false, district: k });
      }
    }
    const district = districtAt(D);
    ctx.run.district = district;
    if (running && district !== this.shownDistrict && !inside) {
      this.shownDistrict = district;
      const biome = biomeOfDistrict(district);
      const def = BIOMES[biome];
      ctx.bus.emit('district', { index: district, biome, name: def.name, tagline: def.tagline });
    }
    this.flash = Math.max(0, this.flash - realDt * 2.5);
    // The tunnel is self-lit neon: a gentle swell, and a short flash on bursting out.
    ctx.rc.bloomBoost = bell * 0.05 + this.flash * 0.22;
    ctx.rc.refreshBloom();
  }
}
