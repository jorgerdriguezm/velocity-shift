import {
  type Material,
  Object3D,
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

/** The layer of what is in the world but not in the picture yet. */
const UNSEEN = 1;
/** The layer of the few being drawn unseen just now (the rest of those waiting must not be drawn along with them). */
const TRYING = 2;
/** Whether a piece is in the picture (see `Renderer.gather`). */
export const isWarm = (o: Object3D): boolean => (o.layers.mask & 1) !== 0;
/** A handful of objects to compile, wherever they hang. */
class Bag extends Object3D {
  list: Object3D[] = [];
  override traverse(f: (o: Object3D) => void): void {
    this.list.forEach(f);
  }
}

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

  /** What has come since and is not ready to be drawn: first to have its programs compiled, then to be drawn once unseen. */
  private toCompile: Object3D[] = [];
  private toDraw: Object3D[] = [];
  private compiling = 0;
  private whenWarm: (() => void)[] = [];
  private frames = 0;
  /** A run is on: warm in small bites. */
  calm = false;

  /**
   * The same for objects added after boot (models that stream in), a few milliseconds a frame: the glasshouse landing in the
   * middle of a run used to take one frame of a fifth of a second. Their programs are compiled in the background (parallel
   * shader compile where the driver has it); then each is drawn once into a single pixel, which compiles the shadow-depth
   * variants and uploads its buffers, and the real frame is drawn over it.
   *
   * With `hide`, what is new stays out of the picture until then (on a layer of its own: see `isWarm`). Call it with nothing
   * built yet to take note of what is already on show.
   */
  gather(hide: boolean): void {
    this.scene.traverse((o) => {
      if (this.warmed.has(o)) return;
      this.warmed.add(o);
      this.pinDepth(o);
      const m = o as Mesh & { isPoints?: boolean; isLine?: boolean; isSprite?: boolean };
      if (!m.isMesh && !m.isPoints && !m.isLine && !m.isSprite) return;
      if (hide) o.layers.set(UNSEEN);
      this.toCompile.push(o);
    });
  }

  /** Settles when everything gathered so far can be drawn at no more than its own cost. */
  warm(): Promise<void> {
    if (!this.toCompile.length && !this.toDraw.length && !this.compiling) return Promise.resolve();
    return new Promise((ok) => {
      this.whenWarm.push(ok);
      // (No frames are drawn in a tab nobody looks at.)
      let last = this.frames;
      const nudge = (): void => {
        if (!this.whenWarm.includes(ok)) return;
        if (this.frames === last) this.render();
        last = this.frames;
        window.setTimeout(nudge, 100);
      };
      window.setTimeout(nudge, 100);
    });
  }

  /** (`compileAsync` looks only at each material's latest program; one that several kinds of mesh wear has several.) */
  private async linked(): Promise<void> {
    const programs = this.renderer.info.programs as unknown as { isReady(): boolean }[] | null;
    for (let n = 0; n < 200 && programs?.some((p) => !p.isReady()); n++) await new Promise((ok) => window.setTimeout(ok, 10));
  }

  private warmSome(): void {
    if (!this.whenWarm.length && !this.toCompile.length && !this.toDraw.length) return;
    const r = this.renderer;
    const until = performance.now() + (document.hidden ? 1000 : this.calm ? 3 : 9);
    let first = true;
    const time = (): boolean => first || performance.now() < until;
    for (; this.toDraw.length && time(); first = false) {
      const some = this.toDraw.splice(0, 6);
      const { camera } = this;
      const seen = some.map((o) => o.layers.mask);
      const mask = camera.layers.mask;
      const lights: Object3D[] = [];
      this.scene.traverse((o) => (o as Object3D & { isLight?: boolean }).isLight && lights.push(o));
      for (const o of [...some, ...lights]) o.layers.enable(TRYING);
      camera.layers.set(TRYING);
      // What they hang on may be hidden just now (the gallery is, from the garden), and a hidden parent hides them all: the
      // hidden frame would warm nothing, and every piece would cost its 80-120 ms the first time it comes into view.
      const lit = new Set(some);
      for (const o of some) for (let up = o.parent; up && up !== this.scene && !lit.has(up); up = up.parent) lit.add(up);
      r.setScissor(0, 0, 1, 1);
      r.setScissorTest(true);
      this.shown([...lit], () => r.render(this.scene, camera));
      r.setScissorTest(false);
      camera.layers.mask = mask;
      for (const o of lights) o.layers.disable(TRYING);
      some.forEach((o, i) => (o.layers.mask = seen[i] === 1 << UNSEEN ? 1 : seen[i]));
    }
    for (; this.toCompile.length && time(); first = false) {
      const some = this.toCompile.splice(0, 6);
      this.compiling++;
      const bag = new Bag();
      bag.list = some;
      void r
        .compileAsync(bag, this.camera, this.scene)
        .catch(() => undefined)
        .then(() => this.linked())
        .then(() => {
          this.compiling--;
          this.toDraw.push(...some);
        });
    }
    if (!this.toCompile.length && !this.toDraw.length && !this.compiling) for (const ok of this.whenWarm.splice(0)) ok();
  }

  render(): void {
    this.frames++;
    this.warmSome();
    const info = this.renderer.info;
    info.reset();
    this.renderer.render(this.scene, this.camera);
    this.calls = info.render.calls;
    this.triangles = info.render.triangles;
    if (this.calls > this.peakCalls) this.peakCalls = this.calls;
  }
}
