import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  Fog,
  HalfFloatType,
  HemisphereLight,
  NoToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  SRGBColorSpace,
  Scene,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  type InstancedMesh,
  type Object3D,
  type Texture,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { Tuning } from '../config/Tuning';
import type { BiomePalette } from '../config/Palettes';
import { PostPass } from './PostFX';
import { Sky } from './Sky';

interface ShaderMaterialLike {
  dispose(): void;
}

/**
 * Renderer, scene, lights, fog, sky, image-based ambient and post-processing.
 *
 * Lighting rig ("stylised 3-point"):
 *  - Hemisphere: warm peach sky / violet bounce — shadows lean coloured, never muddy.
 *  - Sun (directional): follows the runner with a tight ortho shadow frustum (2048² PCF, soft radius).
 *  - Rim: Fresnel patch on hero materials (see CurvedWorld) + PMREM sky environment for specular.
 * Shadows are computed in *flat* world space and bent with the geometry by the curved-world shader,
 * so casters and receivers always agree.
 */
export class RenderContext {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly hemi: HemisphereLight;
  readonly sun: DirectionalLight;
  readonly fog: Fog;
  readonly sky: Sky;
  readonly composer: EffectComposer;
  /** Bloom + Overdrive grade + tone mapping, all in one pass (see PostFX). */
  readonly post: PostPass;
  private gradeAmount = 0;
  /** Calm, readable bloom: only HDR neon / lamps / telegraphs cross the 0.90 threshold. */
  private readonly baseBloom = 0.26;
  /** Draw calls of the last frame: whole frame, and the scene alone (main + shadow passes). */
  readonly stats = { calls: 0, sceneCalls: 0, triangles: 0 };
  /** 0 = full quality; each level steps bloom / shadow resolution (then pixel ratio) down. */
  quality = 0;
  private readonly shadowSize: number;
  readonly isTouch: boolean;
  readonly maxAnisotropy: number;
  private envMap: Texture | null = null;

  private readonly sunOffset = new Vector3();
  private readonly maxPixelRatio: number;
  private pixelRatio: number;
  private slowTime = 0;
  private fastTime = 0;
  private frameAvg = 1 / 60;

  constructor(
    readonly canvas: HTMLCanvasElement,
    palette: BiomePalette,
  ) {
    this.isTouch = matchMedia('(pointer: coarse)').matches;
    this.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.pixelRatio = this.maxPixelRatio;

    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = palette.exposure;
    this.renderer.shadowMap.enabled = true;
    // r187 removed PCFSoftShadowMap; PCFShadowMap + shadow.radius is its soft-filtered replacement.
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.info.autoReset = false;
    this.maxAnisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

    this.camera = new PerspectiveCamera(Tuning.camera.fov, 1, 0.1, 1000);

    this.fog = new Fog(palette.fog.clone(), palette.fogNear, palette.fogFar);
    this.scene.fog = this.fog;
    this.scene.background = palette.skyHorizon.clone();

    this.hemi = new HemisphereLight(palette.hemiSky, palette.hemiGround, palette.hemiIntensity);
    this.sun = new DirectionalLight(palette.key, palette.keyIntensity);
    this.sun.castShadow = true;
    const sm = this.isTouch ? 1024 : 2048;
    this.shadowSize = sm;
    this.sun.shadow.mapSize.set(sm, sm);
    const cam = this.sun.shadow.camera;
    cam.left = -16;
    cam.right = 16;
    cam.top = 30;
    cam.bottom = -18;
    cam.near = 1;
    cam.far = 80;
    cam.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 2.5;
    // Key light from above-right and behind the camera → shadows fall forward-left onto the track,
    // where the player reads them (the sky's sun disc ahead is a deliberate stylised cheat).
    this.sunOffset.set(13, 28, 12);
    this.scene.add(this.hemi, this.sun, this.sun.target);

    this.sky = new Sky(palette);
    this.scene.add(this.sky.mesh);
    this.scene.environment = this.envMap = this.bakeEnvironment(palette);
    this.scene.environmentIntensity = 0.45;

    // Post: MSAA HDR target → one pass doing bloom (bright HDR only), Overdrive grade, tone map + sRGB.
    const rt = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: this.isTouch ? 2 : 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.post = new PostPass();
    this.post.strength = this.baseBloom;
    this.composer.addPass(this.post);
    // The scene pass renders first each frame, so the counter here is "main + shadow" draws.
    this.scene.onAfterRender = () => {
      this.stats.sceneCalls = this.renderer.info.render.calls;
    };

    this.resize();
    window.addEventListener('resize', this.resize);
    window.visualViewport?.addEventListener('resize', this.resize);
  }

  /**
   * Image-based ambient/specular from a palette's sky (PMREM bake). Every biome bakes at the same
   * resolution, so swapping `scene.environment` between them never changes shader defines.
   */
  bakeEnvironment(palette: BiomePalette): Texture {
    const pmrem = new PMREMGenerator(this.renderer);
    const envScene = new Scene();
    const sky = new Sky(palette);
    envScene.add(sky.mesh);
    const prevTM = this.renderer.toneMapping;
    this.renderer.toneMapping = NoToneMapping; // bake linear radiance
    const tex = pmrem.fromScene(envScene, 0.02, 0.1, 100).texture;
    this.renderer.toneMapping = prevTM;
    pmrem.dispose();
    sky.mesh.geometry.dispose();
    (sky.mesh.material as ShaderMaterialLike).dispose();
    return tex;
  }

  setEnvironment(tex: Texture): void {
    if (this.envMap === tex) return;
    this.envMap = tex;
    this.scene.environment = tex;
  }

  readonly resize = (): void => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.pixelRatio);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  /** Keep all three lanes visible on portrait screens by widening vertical FOV. */
  verticalFovFor(baseFov: number): number {
    const aspect = this.camera.aspect;
    if (aspect >= 1) return baseFov;
    const hFov = 2 * Math.atan(Math.tan((baseFov * Math.PI) / 360));
    const v = (2 * Math.atan(Math.tan(hFov / 2) / aspect) * 180) / Math.PI;
    return Math.min(v, 100);
  }

  /** Move the sun + shadow frustum with the runner (snapped to shadow texels to avoid shimmer). */
  updateSun(playerX: number): void {
    const texel = (this.sun.shadow.camera.right - this.sun.shadow.camera.left) / this.sun.shadow.mapSize.x;
    const x = Math.round(playerX / texel) * texel;
    this.sun.target.position.set(x, 0, -4);
    this.sun.position.copy(this.sun.target.position).add(this.sunOffset);
  }

  /**
   * Quality guard (unscaled dt). If the rolling frame rate stays under 52 FPS for more than 2 s,
   * step down — first bloom and shadow-map resolution, then shadow resolution again, then the pixel
   * ratio in 0.25 steps. Six seconds of healthy frames (≥ 58 FPS) steps back up, one level at a time.
   */
  adapt(realDt: number): void {
    if (this.qualityMode !== 'auto') return;
    this.frameAvg += (realDt - this.frameAvg) * 0.05;
    if (this.frameAvg > 1 / 52) {
      this.slowTime += realDt;
      this.fastTime = 0;
    } else if (this.frameAvg < 1 / 58) {
      this.fastTime += realDt;
      this.slowTime = 0;
    }
    if (this.slowTime > 2) {
      this.slowTime = 0;
      if (this.quality < 2) this.setQuality(this.quality + 1);
      else if (this.pixelRatio > 0.75) this.setPixelRatio(Math.max(0.75, this.pixelRatio - 0.25));
    } else if (this.fastTime > 6) {
      this.fastTime = 0;
      if (this.pixelRatio < this.maxPixelRatio) this.setPixelRatio(Math.min(this.maxPixelRatio, this.pixelRatio + 0.25));
      else if (this.quality > 0) this.setQuality(this.quality - 1);
    }
  }

  /** Settings preset: `auto` adapts to the frame rate, the other two pin the level. */
  qualityMode: 'auto' | 'high' | 'performance' = 'auto';

  setQualityMode(mode: 'auto' | 'high' | 'performance'): void {
    if (mode === this.qualityMode) return;
    this.qualityMode = mode;
    this.slowTime = this.fastTime = 0;
    const pr = mode === 'performance' ? Math.min(this.maxPixelRatio, 1) : this.maxPixelRatio;
    if (pr !== this.pixelRatio) this.setPixelRatio(pr);
    const level = mode === 'performance' ? 2 : 0;
    if (level !== this.quality) this.setQuality(level);
  }

  private bloomOn = true;

  /** Settings toggle: bloom off leaves tone mapping and grading untouched. */
  setBloom(on: boolean): void {
    this.bloomOn = on;
    this.refreshBloom();
  }

  /** 0: full · 1: half-res bloom + half-res shadows · 2: quarter-res shadows. */
  setQuality(level: number): void {
    this.quality = Math.max(0, Math.min(2, level));
    this.post.setBloomScale(this.quality === 0 ? 1 : 0.5);
    const size = Math.max(512, this.shadowSize >> this.quality);
    const sh = this.sun.shadow;
    if (sh.mapSize.x !== size) {
      sh.mapSize.set(size, size);
      sh.map?.dispose();
      sh.map = null;
    }
    console.info(`[gfx] quality level ${this.quality} (shadow ${size}², bloom ×${this.quality === 0 ? 1 : 0.5})`);
  }

  private setPixelRatio(pr: number): void {
    this.pixelRatio = pr;
    this.renderer.setPixelRatio(pr);
    this.resize();
  }

  get currentPixelRatio(): number {
    return this.pixelRatio;
  }

  /** Lights, fog, exposure and sky for a cross-fade between two palettes (t = 0 → a, 1 → b). */
  blendPalette(a: BiomePalette, b: BiomePalette, t: number, fogPull = 0): void {
    const L = (x: number, y: number): number => x + (y - x) * t;
    this.fog.color.copy(a.fog).lerp(b.fog, t);
    this.fog.near = L(a.fogNear, b.fogNear) * (1 - fogPull * 0.6);
    this.fog.far = L(a.fogFar, b.fogFar) * (1 - fogPull * 0.45);
    (this.scene.background as Color).copy(a.skyHorizon).lerp(b.skyHorizon, t);
    this.hemi.color.copy(a.hemiSky).lerp(b.hemiSky, t);
    this.hemi.groundColor.copy(a.hemiGround).lerp(b.hemiGround, t);
    this.hemi.intensity = L(a.hemiIntensity, b.hemiIntensity);
    this.sun.color.copy(a.key).lerp(b.key, t);
    this.sun.intensity = L(a.keyIntensity, b.keyIntensity);
    this.renderer.toneMappingExposure = L(a.exposure, b.exposure);
    this.sky.blend(a, b, t);
  }

  /** Extra bloom on top of the base (warp tunnel flash); Overdrive adds a little of its own. */
  bloomBoost = 0;

  /** Overdrive look, 0..1: speed-lines, chromatic edge accent, slightly stronger bloom. */
  setOverdrive(amount: number, time: number): void {
    this.gradeAmount = amount;
    this.post.overdrive = amount;
    this.post.time = time;
    this.refreshBloom();
  }

  /** Re-apply bloom when only the boost changed. */
  refreshBloom(): void {
    this.post.strength = this.bloomOn ? this.baseBloom + this.gradeAmount * 0.08 + this.bloomBoost : 0;
  }

  /**
   * Draw `objects` once into a tiny offscreen target (forced visible, never culled) so their
   * shaders compile and their buffers upload now, not the first time they come into view.
   */
  prewarm(objects: Object3D[]): number {
    const t0 = performance.now();
    const restore: (() => void)[] = [];
    for (const root of objects) {
      if (!root.parent) {
        this.scene.add(root);
        restore.push(() => this.scene.remove(root));
      }
      root.traverse((o) => {
        const v = o.visible;
        const fc = o.frustumCulled;
        o.visible = true;
        o.frustumCulled = false;
        // An instanced mesh with no copies draws nothing — give it one so its program compiles.
        const inst = o as InstancedMesh;
        const n = inst.isInstancedMesh ? inst.count : -1;
        if (n === 0) inst.count = 1;
        restore.push(() => {
          o.visible = v;
          o.frustumCulled = fc;
          if (n === 0) inst.count = 0;
        });
      });
    }
    const rt = new WebGLRenderTarget(64, 64, { type: HalfFloatType });
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    rt.dispose();
    for (let i = restore.length - 1; i >= 0; i--) restore[i]();
    return performance.now() - t0;
  }

  render(): void {
    // Composer issues several renderer.render() calls; reset stats once per frame instead.
    const info = this.renderer.info;
    info.reset();
    this.composer.render();
    this.stats.calls = info.render.calls;
    this.stats.triangles = info.render.triangles;
  }
}
