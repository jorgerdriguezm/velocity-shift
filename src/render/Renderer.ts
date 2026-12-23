import {
  type Material,
  type Object3D,
  type Texture,
  ACESFilmicToneMapping,
  BackSide,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  Mesh,
  MeshDepthMaterial,
  PMREMGenerator,
  ShaderMaterial,
  SphereGeometry,
  PCFSoftShadowMap,
  PerspectiveCamera,
  SRGBColorSpace,
  Scene,
  Vector3,
  WebGLRenderer,
  type InstancedMesh,
} from 'three';
import type { QualityMode } from '../meta/SaveSystem';
import { Frame, laneToFrame } from '../world/Path';
import { BatchSet } from './Batch';
import { bindWorldLight } from './CurvedWorld';
import { HeroLight, WorldLight } from './HeroLight';
export { HeroLight } from './HeroLight';

/** Direction TO the sun: mid-morning, ahead and to the left, so forms are side-lit and shadows fall toward the camera. */
export const SUN_DIR = new Vector3(-0.52, 0.62, -0.58).normalize();

/** Half-size of the sun's shadow window, which follows the runner and leans ahead of them. */
const SHADOW_HALF = 34;
const SHADOW_AHEAD = 22;
/** How far up the sun's ray the shadow camera sits: high enough to see the dome's ribs and the canopy. */
const SUN_BACK = 150;
const _c = { x: 0, z: 0, ry: 0 };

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
  readonly fog: FogExp2;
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
    r.toneMappingExposure = 0.92;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFSoftShadowMap;
    r.info.autoReset = false;
    this.renderer = r;

    this.camera = new PerspectiveCamera(62, 1, 0.3, 2600);
    this.fog = new FogExp2(0xbfe6dc, 0.0032);
    this.scene.fog = this.fog;

    this.hemi = new HemisphereLight(0xcfeef0, 0x8a7a52, 0.35);
    this.scene.add(this.hemi);

    const sun = new DirectionalLight(0xffe7c2, 3.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -SHADOW_HALF;
    sc.right = SHADOW_HALF;
    sc.top = SHADOW_HALF;
    sc.bottom = -SHADOW_HALF;
    sc.near = 1;
    sc.far = SUN_BACK + 110;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = 3;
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

  /**
   * The tight shadow window follows the runner along the route. The sun is fixed in the world, so in
   * the runner's frame it swings as the path bends; the window's centre is snapped to the shadow
   * map's texel grid *in world space*, which keeps every shadow edge still on the stone while the
   * runner moves and turns.
   */
  updateSun(x: number, baseY: number): void {
    laneToFrame(x, -SHADOW_AHEAD, _c);
    const c = Frame.cos;
    const s = Frame.sin;
    // Sun direction and the shadow camera's right / up axes, in the runner's frame.
    const dx = SUN_DIR.x * c + SUN_DIR.z * s;
    const dz = -SUN_DIR.x * s + SUN_DIR.z * c;
    const dy = SUN_DIR.y;
    const rl = Math.hypot(dx, dz);
    const rx = dz / rl;
    const rz = -dx / rl;
    const ux = dy * rz;
    const uy = dz * rx - dx * rz;
    const uz = -dy * rx;
    // The frame's origin in frame-oriented world coordinates: the grid is anchored to the world.
    const ox = Frame.x * c + Frame.z * s;
    const oz = -Frame.x * s + Frame.z * c;
    const texel = (SHADOW_HALF * 2) / this.sun.shadow.mapSize.x;
    const a = (_c.x + ox) * rx + (_c.z + oz) * rz;
    const b = (_c.x + ox) * ux + baseY * uy + (_c.z + oz) * uz;
    const da = Math.round(a / texel) * texel - a;
    const db = Math.round(b / texel) * texel - b;
    const tx = _c.x + da * rx + db * ux;
    const ty = baseY + db * uy;
    const tz = _c.z + da * rz + db * uz;
    this.sun.target.position.set(tx, ty, tz);
    this.sun.position.set(tx + dx * SUN_BACK, ty + dy * SUN_BACK, tz + dz * SUN_BACK);
    this.sun.target.updateMatrixWorld();
    // The image-based light is the same sky: it turns with the world.
    this.scene.environmentRotation.y = Frame.th;
    HeroLight.rotation.y = Frame.th;
    WorldLight.rotation.y = Frame.th;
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

  /** The picture has had to shed resolution to keep pace: whatever is only there for richness can thin out too. */
  get lean(): boolean {
    return this.quality === 'auto' && this.ratio < this.maxRatio - 0.35;
  }

  get pixelRatio(): number {
    return this.ratio;
  }

  resetStats(): void {
    this.peakCalls = 0;
  }

  /**
   * Image-based light: the sky gradient (zenith, horizon, a warm sun glow and a sunlit-earth floor)
   * prefiltered once. It gives every standard material a cool, sky-coloured fill in shadow and a
   * soft reflection for brass and glass — the only "ambient" besides a weak hemisphere light.
   */
  buildEnvironment(top: Vector3, horizon: Vector3, ground: Vector3, sun: Vector3): Texture {
    const tex = this.envFrom(top, horizon, ground, sun);
    this.scene.environment = tex;
    this.scene.environmentIntensity = 0.6;
    WorldLight.env = tex;
    bindWorldLight();
    return tex;
  }

  /** A prefiltered sky for one set of colours (also used for the explorer's own, unchanged fill; see `HeroLight`). */
  envFrom(top: Vector3, horizon: Vector3, ground: Vector3, sun: Vector3): Texture {
    const mat = new ShaderMaterial({
      side: BackSide,
      uniforms: { uTop: { value: top }, uHorizon: { value: horizon }, uGround: { value: ground }, uSun: { value: sun }, uSunDir: { value: SUN_DIR } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uGround; uniform vec3 uSun; uniform vec3 uSunDir; varying vec3 vDir;
        void main(){ vec3 d = normalize(vDir); float up = d.y;
          vec3 c = up > 0.0 ? mix(uHorizon, uTop, pow(up, 0.6)) : mix(uHorizon, uGround, pow(min(1.0, -up * 3.0), 0.7));
          float s = max(dot(d, uSunDir), 0.0); c += uSun * (pow(s, 64.0) * 6.0 + pow(s, 6.0) * 0.35);
          gl_FragColor = vec4(c, 1.0); }`,
    });
    const sky = new Mesh(new SphereGeometry(10, 32, 16), mat);
    const scene = new Scene();
    scene.add(sky);
    const pm = new PMREMGenerator(this.renderer);
    const rt = pm.fromScene(scene, 0, 0.1, 100);
    pm.dispose();
    sky.geometry.dispose();
    mat.dispose();
    return rt.texture;
  }

  private readonly warmed = new WeakSet<Object3D>();
  /** Phase 4: a shadow-depth material of its own for each textured, uncut caster material (see `pinDepth`). */
  private readonly depthFor = new Map<string, MeshDepthMaterial>();

  /**
   * three draws every caster without a cut-out into the sun's depth map with one shared depth material,
   * copying the caster's texture slot onto it each draw, and picks a new program only when something
   * like instancing or skinning changes between draws, from whichever caster is drawing then. Which
   * programs exist therefore depends on draw order, and the warm-up frame could not promise them: the
   * instanced, textured variant was first needed at 705 m, a 90–115 ms compile mid-run. Giving each
   * such material its own depth material makes the program depend on the caster alone, so the hidden
   * warm-up frame compiles exactly what play will use. The shadow drawn is unchanged.
   */
  private pinDepth(o: Object3D): void {
    const m = o as Mesh & { isSkinnedMesh?: boolean; isInstancedMesh?: boolean };
    if (!m.isMesh || !m.castShadow || m.customDepthMaterial || m.isSkinnedMesh || Array.isArray(m.material)) return;
    const mat = m.material as Material & { map?: Texture | null };
    if (!mat.map || mat.alphaTest > 0) return;
    const key = `${mat.uuid}:${m.isInstancedMesh ? 'i' : 'p'}`;
    let depth = this.depthFor.get(key);
    if (!depth) this.depthFor.set(key, (depth = new MeshDepthMaterial()));
    m.customDepthMaterial = depth;
  }

  /**
   * Compile every program (shadow-depth variants included) and upload every buffer before the first
   * frame is shown: one hidden frame with culling off and everything visible. Without it, ANGLE/Metal
   * compiles a program the first time its object scrolls into view, a half-second stall mid-run.
   */
  prewarm(): void {
    const all: Object3D[] = [];
    this.scene.traverse((o) => {
      this.warmed.add(o);
      this.pinDepth(o);
      all.push(o);
    });
    this.shown(all, () => {
      this.renderer.compile(this.scene, this.camera);
      this.renderer.render(this.scene, this.camera);
    });
  }

  /** `fn` with every one of `list` in the picture: visible, not culled, and at least one copy of whatever is instanced. */
  private shown(list: Object3D[], fn: () => void): void {
    const saved = list.map((o) => [o.visible, o.frustumCulled, (o as InstancedMesh).isInstancedMesh ? (o as InstancedMesh).count : -1] as const);
    for (const o of list) {
      o.visible = true;
      o.frustumCulled = false;
      if ((o as InstancedMesh).isInstancedMesh && (o as InstancedMesh).count === 0) (o as InstancedMesh).count = 1;
    }
    try {
      fn();
    } finally {
      list.forEach((o, i) => {
        o.visible = saved[i][0];
        o.frustumCulled = saved[i][1];
        if (saved[i][2] >= 0) (o as InstancedMesh).count = saved[i][2];
      });
    }
  }

  /**
   * The same for objects added after boot (models that stream in). Their colour programs are compiled in
   * the background first (parallel shader compile where the driver has it); then one hidden frame, drawn
   * into a single pixel, compiles the shadow-depth variants and uploads the buffers of every level of
   * detail, and the real frame is drawn again over it. Without the hidden frame a depth program was
   * compiled the first time a new shadow caster came into range: a 125 ms stall at 571 m.
   */
  warm(root: Object3D): void {
    const fresh: Object3D[] = [];
    root.traverse((o) => {
      if (!this.warmed.has(o)) fresh.push(o);
    });
    if (!fresh.length) return;
    for (const o of fresh) {
      this.warmed.add(o);
      this.pinDepth(o);
    }
    // What they hang on may be hidden just now (the gallery is, from the garden), and a hidden parent hides them all: the
    // hidden frame would warm nothing, and every piece would cost its 80–120 ms the first time it comes into view.
    const lit = new Set(fresh);
    for (const o of fresh) for (let up = o.parent; up && up !== this.scene && !lit.has(up); up = up.parent) lit.add(up);
    const list = [...lit];
    const shown = (fn: () => void): void => this.shown(list, fn);
    let compiled: Promise<unknown> = Promise.resolve();
    shown(() => {
      compiled = this.renderer.compileAsync(this.scene, this.camera).catch(() => undefined);
    });
    void compiled.then(() => {
      const r = this.renderer;
      r.setScissor(0, 0, 1, 1);
      r.setScissorTest(true);
      shown(() => r.render(this.scene, this.camera));
      r.setScissorTest(false);
      r.render(this.scene, this.camera);
    });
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
