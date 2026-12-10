import {
  ACESFilmicToneMapping,
  DirectionalLight,
  Fog,
  HemisphereLight,
  PCFSoftShadowMap,
  PerspectiveCamera,
  SRGBColorSpace,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import type { QualityMode } from '../meta/SaveSystem';
import { BatchSet } from './Batch';

/** Direction TO the sun (golden hour: low, ahead and to the left). */
export const SUN_DIR = new Vector3(-0.46, 0.6, -0.655).normalize();

const SHADOW_HALF = 17;

/**
 * Renderer, scene, camera and the two lights. There is deliberately no post-processing chain: the
 * frame is one forward pass with ACES tone mapping and MSAA, and the look comes from the palette —
 * that is what keeps it at the display's refresh rate on integrated and mobile GPUs.
 */
export class Renderer {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly sun: DirectionalLight;
  readonly hemi: HemisphereLight;
  readonly fog: Fog;
  readonly batches = new BatchSet();
  readonly isTouch = matchMedia('(pointer: coarse)').matches;
  aspect = 1;
  /** Draw calls of the last frame and the most seen since `resetStats()`. */
  calls = 0;
  peakCalls = 0;
  triangles = 0;
  private quality: QualityMode = 'auto';
  private ratio = 1;
  private maxRatio = 1;
  private slowT = 0;
  private fastT = 0;
  private shadowsOn = true;

  constructor(readonly canvas: HTMLCanvasElement) {
    const r = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    r.outputColorSpace = SRGBColorSpace;
    r.toneMapping = ACESFilmicToneMapping;
    r.toneMappingExposure = 1.02;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFSoftShadowMap;
    r.info.autoReset = false;
    this.renderer = r;

    this.camera = new PerspectiveCamera(62, 1, 0.3, 2600);
    this.fog = new Fog(0xbff1e2, 70, 520);
    this.scene.fog = this.fog;

    this.hemi = new HemisphereLight(0x9af0e0, 0x6f9a52, 1.25);
    this.scene.add(this.hemi);

    const sun = new DirectionalLight(0xfff0c4, 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -SHADOW_HALF;
    sc.right = SHADOW_HALF;
    sc.top = SHADOW_HALF;
    sc.bottom = -SHADOW_HALF;
    sc.near = 1;
    sc.far = 90;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.035;
    this.scene.add(sun, sun.target);
    this.sun = sun;
    this.updateSun(0, 0);

    this.maxRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.ratio = this.maxRatio;
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.aspect = w / Math.max(1, h);
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Vertical FOV for a design FOV authored at 16:9. Narrow (portrait) screens widen it so all three
   * lanes stay in frame at the runner's feet.
   */
  verticalFovFor(deg: number): number {
    if (this.aspect >= 1.25) return deg;
    const need = (2 * Math.atan(Math.tan((27 * Math.PI) / 180) / this.aspect) * 180) / Math.PI;
    return Math.min(88, Math.max(deg, need));
  }

  /** The tight shadow window follows the runner; snapped to the texel grid so edges never crawl. */
  updateSun(x: number, baseY: number): void {
    const texel = (SHADOW_HALF * 2) / this.sun.shadow.mapSize.x;
    const sx = Math.round(x / texel) * texel;
    const sy = Math.round(baseY / texel) * texel;
    this.sun.target.position.set(sx, sy, -7);
    this.sun.position.set(sx + SUN_DIR.x * 46, sy + SUN_DIR.y * 46, -7 + SUN_DIR.z * 46);
    this.sun.target.updateMatrixWorld();
  }

  setQuality(mode: QualityMode): void {
    this.quality = mode;
    this.maxRatio = Math.min(window.devicePixelRatio || 1, mode === 'performance' ? 1 : 2);
    this.ratio = this.maxRatio;
    this.slowT = this.fastT = 0;
    const size = mode === 'performance' ? 1024 : 2048;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.resize();
  }

  setShadows(on: boolean): void {
    if (on === this.shadowsOn) return;
    this.shadowsOn = on;
    this.sun.castShadow = on;
  }

  /** Auto quality: shed resolution when frames run long, win it back when there is headroom. */
  adapt(realDt: number): void {
    if (this.quality !== 'auto') return;
    if (realDt > 1 / 50) this.slowT += realDt;
    else this.slowT = Math.max(0, this.slowT - realDt * 0.5);
    if (realDt < 1 / 58) this.fastT += realDt;
    else this.fastT = 0;
    if (this.slowT > 1.2 && this.ratio > 0.75) {
      this.ratio = Math.max(0.75, this.ratio - 0.2);
      this.slowT = 0;
      this.fastT = 0;
      this.resize();
    } else if (this.fastT > 6 && this.ratio < this.maxRatio) {
      this.ratio = Math.min(this.maxRatio, this.ratio + 0.1);
      this.fastT = 0;
      this.resize();
    }
  }

  get pixelRatio(): number {
    return this.ratio;
  }

  resetStats(): void {
    this.peakCalls = 0;
  }

  /** Compile every program and upload every buffer before the first frame is shown. */
  prewarm(): void {
    this.renderer.compile(this.scene, this.camera);
  }

  render(): void {
    const info = this.renderer.info;
    info.reset();
    this.renderer.render(this.scene, this.camera);
    this.calls = info.render.calls;
    this.triangles = info.render.triangles;
    if (this.calls > this.peakCalls) this.peakCalls = this.calls;
  }
}
