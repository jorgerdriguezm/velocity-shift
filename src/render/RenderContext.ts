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
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  type Object3D,
  type Texture,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { Tuning } from '../config/Tuning';
import type { BiomePalette } from '../config/Palettes';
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
  readonly bloom: UnrealBloomPass;
  /** Overdrive neon grade (HDR, before tone mapping); disabled while amount is 0. */
  readonly grade: ShaderPass;
  private gradeAmount = 0;
  private readonly baseBloom = 0.35;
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

    // Post: MSAA HDR target → bloom (bright HDR only) → tone map + sRGB.
    const rt = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: this.isTouch ? 2 : 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new Vector2(256, 256), 0.35, 0.45, 0.85);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(NeonGradeShader);
    this.grade.enabled = false;
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());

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

  /** Adaptive resolution with hysteresis (unscaled dt). */
  adapt(realDt: number): void {
    this.frameAvg += (realDt - this.frameAvg) * 0.05;
    if (this.frameAvg > 1 / 52) {
      this.slowTime += realDt;
      this.fastTime = 0;
    } else if (this.frameAvg < 1 / 58) {
      this.fastTime += realDt;
      this.slowTime = 0;
    }
    if (this.slowTime > 1.5 && this.pixelRatio > 0.75) {
      this.setPixelRatio(Math.max(0.75, this.pixelRatio - 0.25));
      this.slowTime = 0;
    } else if (this.fastTime > 5 && this.pixelRatio < this.maxPixelRatio) {
      this.setPixelRatio(Math.min(this.maxPixelRatio, this.pixelRatio + 0.25));
      this.fastTime = 0;
    }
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

  /** Extra bloom on top of the base (warp tunnel flash); Overdrive adds its own. */
  bloomBoost = 0;

  /** Overdrive look, 0..1: neon grade + stronger bloom. */
  setOverdrive(amount: number, time: number): void {
    if (Math.abs(amount - this.gradeAmount) < 0.001 && amount === 0) return;
    this.gradeAmount = amount;
    this.grade.enabled = amount > 0.002;
    this.grade.uniforms.amount.value = amount;
    this.grade.uniforms.time.value = time;
    this.bloom.strength = this.baseBloom + amount * 0.45 + this.bloomBoost;
  }

  /** Re-apply bloom when only the boost changed. */
  refreshBloom(): void {
    this.bloom.strength = this.baseBloom + this.gradeAmount * 0.45 + this.bloomBoost;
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
        restore.push(() => {
          o.visible = v;
          o.frustumCulled = fc;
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
    this.renderer.info.reset();
    this.composer.render();
  }
}

/**
 * Overdrive grade (linear HDR in, before ACES): saturation + contrast push, shadows dragged toward
 * deep violet and highlights toward cyan/magenta split by screen side, plus a pulsing magenta edge.
 */
const NeonGradeShader = {
  name: 'NeonGrade',
  uniforms: {
    tDiffuse: { value: null },
    amount: { value: 0 },
    time: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float amount;
    uniform float time;
    varying vec2 vUv;
    void main() {
      vec4 src = texture2D(tDiffuse, vUv);
      vec3 c = src.rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      vec3 sat = max(mix(vec3(l), c, 1.0 + 0.9 * amount), 0.0);
      vec3 hiTint = mix(vec3(0.35, 1.25, 1.35), vec3(1.4, 0.35, 1.1), smoothstep(0.2, 0.8, vUv.x));
      vec3 loTint = vec3(0.55, 0.25, 1.15);
      float hl = smoothstep(0.08, 0.9, l);
      vec3 neon = sat * mix(loTint, hiTint, hl);
      neon = pow(neon, vec3(1.0 + 0.3 * amount)) * (1.0 + 0.15 * amount);
      vec2 d = vUv - 0.5;
      float edge = smoothstep(0.12, 0.5, dot(d, d) * 2.0);
      neon += vec3(1.0, 0.12, 0.7) * edge * (0.18 + 0.08 * sin(time * 9.0));
      gl_FragColor = vec4(mix(c, neon, amount), src.a);
    }`,
};
