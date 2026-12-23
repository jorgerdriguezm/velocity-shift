import { BufferAttribute, BufferGeometry, Color, DataTexture, DoubleSide, DynamicDrawUsage, Group, LinearFilter, Mesh, MeshBasicMaterial, MeshStandardMaterial, RepeatWrapping, RGFormat, Shape, ShapeGeometry, Path as ShapePath, type Material } from 'three';
import type { EventBus } from '../core/EventBus';
import { clamp, hash1, smoothstep } from '../core/MathUtil';
import type { FrameTime, GameContext, System } from '../core/Types';
import type { Fx } from '../fx/Fx';
import type { SunwaterKit } from '../graphics/SunwaterKit';
import { patch, WorldUniforms } from '../render/CurvedWorld';
import type { Renderer } from '../render/Renderer';
import { AXIS_X } from './Path';
import { FEET, HIGH_RILL, KERB_R, RILL_END, SPILL, SpillWater, WALL_R, feederX, kerbTop, rillX, spillX, spillY, surfaceAt, wallTop, waterTop, type SurfacePoint } from './Spillway';
import { Skim, SprayFan, featherPlume, foamMap, plumeMap, sprayMap } from './Spray';
import { zOf } from './Terrain';

/** The view's own origin: metres are counted from here along −Z. */
const O = 500;
const FROM = 503;
const SPRAY: readonly [number, number, number] = [0.34, 0.5, 0.52];
const _s: SurfacePoint = { x: 0, y: 0, tilt: 0 };

/** Position, colour and metre UVs, built up strip by strip. */
class Strips {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];
  readonly extra: number[] = [];

  /** A sheet of quads: `rows` points across at every step along. `at` writes x, y, u, shade (and an extra triple) for (d, j). */
  sheet(d0: number, d1: number, step: number, rows: number, at: (d: number, j: number, out: number[]) => void, flip = false): this {
    const n = Math.max(1, Math.round((d1 - d0) / step));
    const base = this.pos.length / 3;
    const o: number[] = [];
    for (let i = 0; i <= n; i++) {
      const d = d0 + ((d1 - d0) * i) / n;
      for (let j = 0; j < rows; j++) {
        o.length = 0;
        at(d, j, o);
        this.pos.push(o[0], o[1], -(d - O));
        this.uv.push(o[2], d);
        const k = o[3] ?? 1;
        this.col.push(k, k, k);
        if (o.length > 4) this.extra.push(o[4], o[5], o[6]);
      }
      if (i === 0) continue;
      const a = base + (i - 1) * rows;
      const b = a + rows;
      for (let j = 0; j < rows - 1; j++) {
        if (flip) this.idx.push(a + j, b + j, a + j + 1, a + j + 1, b + j, b + j + 1);
        else this.idx.push(a + j, a + j + 1, b + j, a + j + 1, b + j + 1, b + j);
      }
    }
    return this;
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('glow', new BufferAttribute(new Float32Array(this.pos.length / 3), 1));
    if (this.extra.length) g.setAttribute('aSpill', new BufferAttribute(new Float32Array(this.extra), 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

/** The rill's two ends: to the near foot of the tree, and across under the walkway to the far one. */
const branchX = (d: number, s: number): number => {
  const from = rillX(d);
  return from + (s * FEET.x - from) * smoothstep(RILL_END - (s > 0 ? 9 : 2), FEET.d - 0.4, d);
};

/** A point of the channel's inner skin, `lift` metres off it. */
const skin = (d: number, u: number, lift: number): SurfacePoint => {
  surfaceAt(d, u, _s);
  _s.x += Math.sin(_s.tilt) * lift;
  _s.y += Math.cos(_s.tilt) * lift;
  return _s;
};

/**
 * The noise the water is made of, as a picture: the same lattice of random values the shader's own `cwNoise` works out from
 * eight hashes a time, two layers to a texel, so that one look-up does for all eight. The ride fills the screen with this
 * water, a phone's twice over, and that arithmetic was most of what it cost.
 */
function noiseTexture(): DataTexture {
  const N = 256;
  const v = new Uint8Array(N * N);
  let h = 0x2f6e2b1;
  for (let i = 0; i < v.length; i++) {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
    v[i] = ((h ^ (h >>> 13)) >>> 8) & 255;
  }
  const px = new Uint8Array(N * N * 2);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      px[(y * N + x) * 2] = v[y * N + x];
      px[(y * N + x) * 2 + 1] = v[((y + 17) % N) * N + ((x + 37) % N)];
    }
  const t = new DataTexture(px, N, N, RGFormat);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = t.magFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}
const NOISE_FROM = /float cwNoise\( vec3 x \) \{[\s\S]*?\n\}/;
const NOISE_TO = `uniform sampler2D uNoise;
float cwNoise( vec3 x ) {
  vec3 i = floor( x );
  vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  vec2 q = texture2D( uNoise, ( mod( i.xy + vec2( 37.0, 17.0 ) * i.z, 256.0 ) + f.xy + 0.5 ) / 256.0 ).rg;
  return mix( q.x, q.y, f.z );
}`;

/** The spillway's water: the game's own running water, let in as far as the front, white where it climbs and where it leads. */
function spillWater(): MeshStandardMaterial {
  const m = patch(new MeshStandardMaterial({ color: 0x27b9ad, vertexColors: true, roughness: 0.09, metalness: 0, envMapIntensity: 0.75, transparent: true, opacity: 0.86, emissive: 0x0fa79c, emissiveIntensity: 0.3 }), { flow: 7, ripple: 0.7, caustic: 0.24, tag: 'spill' }) as MeshStandardMaterial;
  const prev = m.onBeforeCompile;
  const noise = { value: noiseTexture() };
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    shader.uniforms.uSpill = SpillFront;
    shader.uniforms.uSpillT = WorldUniforms.uTime;
    shader.uniforms.uRide = RideAt;
    shader.uniforms.uNoise = noise;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aSpill;\nvarying vec3 vSpill;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpill = aSpill;');
    shader.fragmentShader = shader.fragmentShader
      .replace(NOISE_FROM, NOISE_TO)
      .replace('#include <common>', `#include <common>
        varying vec3 vSpill; uniform vec4 uSpill; uniform float uSpillT; uniform vec4 uRide;`)
      .replace('#include <color_fragment>', `#define spN( p ) cwNoise( vec3( p, 2.0 ) )
        #include <color_fragment>
        float spD = vSpill.x; float spU = vSpill.y; float spTop = vSpill.z;
        float behind = uSpill.x - spD;
        float run = spD - uSpillT * 5.0;
        // The leading edge is a torn tongue, the climbing edge laps.
        float tear = 2.6 * ( 1.0 - uSpill.y ) * spN( vec2( spU * 2.3, uSpillT * 3.0 ) );
        if ( behind < tear ) discard;
        float lap = spTop - 0.42 + 0.3 * spN( vec2( run * 0.5, 3.0 ) ) + 0.16 * spN( vec2( run * 1.7, 9.0 ) );
        // Where she rides, the water she displaces climbs with her: it is always there under her and under her hand.
        float ahead = spD - uRide.x;
        float bow = uRide.z * exp( -max( 0.0, ahead ) * 0.8 ) * exp( min( 0.0, ahead ) * 0.16 );
        lap = max( lap, mix( lap, uRide.y + 0.62 + 0.22 * spN( vec2( run * 1.3, 5.0 ) ), min( 1.0, bow * 1.5 ) ) );
        // (Just arrived, it has not climbed yet.)
        lap = min( lap, 0.45 + max( 0.0, behind ) * 0.24 );
        if ( spU > lap ) discard;
        float edge = 1.0 - smoothstep( 0.0, 0.34, lap - spU );
        // Long threads of foam lie along the current: what tells her speed, and which way the channel runs.
        float streak = spN( vec2( run * 0.22, spU * 3.4 ) ) * 0.65 + spN( vec2( run * 0.55, spU * 7.0 ) ) * 0.35;
        float thread = spN( vec2( run * 0.13, spU * 9.0 + 0.6 * streak ) );
        float ride = smoothstep( 0.62, 0.86, streak + 0.12 * smoothstep( 0.6, 2.8, spU ) );
        float head = ( 1.0 - 0.75 * uSpill.y ) * exp( -max( 0.0, behind - tear ) / 2.2 );
        float foam = clamp( edge * ( 0.55 + 0.6 * streak ) + ride * 0.42 + 0.5 * smoothstep( 0.68, 0.92, thread ) + head, 0.0, 1.0 );
        // The plunge pool boils.
        float boil = smoothstep( 566.2, 567.4, spD ) * ( 1.0 - smoothstep( 572.5, 577.5, spD ) );
        if ( boil > 0.0 ) foam = clamp( foam + boil * ( 0.25 + 0.9 * spN( vec2( spU * 3.1 + uSpillT * 1.3, spD * 1.7 - uSpillT * 5.0 ) ) ), 0.0, 1.0 );
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.9, 1.0, 0.985 ), foam );
        diffuseColor.a = mix( diffuseColor.a, 0.97, foam );
        totalEmissiveRadiance *= 1.0 - 0.8 * foam;`);
  };
  return m;
}
/** Half the width of the plunge pool at `d`: rounded at both ends. */
const poolW = (d: number): number => 1.02 * Math.sqrt(Math.max(0.02, 1 - Math.max(0, Math.abs(d - 572.2) - 4.4) ** 2 / 1.9));
/** Where she is on the water: metre, how far up the wall, how much (0 when she is not). */
const RideAt = { value: { x: -1e9, y: 0, z: 0, w: 0 } };
const SpillFront = { value: { x: -1e9, y: 0, z: 0, w: 0 } };

const WAKE = 28;
/** Points across the wake: the crest it throws up on either side, and the broken water between. */
const ACROSS = 6;

/**
 * The spillway as it stands and runs (Phase 6): a curved, glazed limestone channel on arches beside the gallery, dry until
 * the gate lets the water in. Every surface is swept from the same lines the ride is ridden on (`Spillway.ts`).
 */
export class SpillView implements System {
  readonly name = 'spill-view';
  readonly root = new Group();
  private readonly water: Mesh;
  /** The trough before the ride, the pool and rills after it, and the sheet that falls from the spout. */
  private readonly runs: Mesh;
  private readonly fall: Mesh;
  private readonly wake: Mesh;
  private readonly heel: SprayFan;
  private readonly palm: SprayFan;
  private readonly plumes: Mesh[] = [];
  private plumeK = 0.62;
  private readonly wakePos: Float32Array;
  private readonly wakeCol: Float32Array;
  private readonly wakeUv: Float32Array;
  /** The last metres of the ride: where, how far up, how wide open the wake is. */
  private readonly trail: { d: number; u: number; k: number; w: number }[] = Array.from({ length: WAKE }, () => ({ d: -1e9, u: 0, k: 0, w: 0 }));
  /** Whether she is over the pool with water in it, where, and the metre of her last splash there. */
  private inPool = false;
  private readonly her = { x: 0, d: 0 };
  /** Seconds left of the sheet that the lip throws up after her. */
  private flung = 0;
  /** And of the two that go up either side of her as she comes down in the pool. */
  private plop = 0;
  private time = 0;
  /** What grows where the channel runs: in an Expedition it is not drawn (the last triangles of each piece). */
  private readonly beds: { g: BufferGeometry; keep: number; all: number }[] = [];
  private cleared = false;

  constructor(
    rc: Renderer,
    private readonly fx: Fx,
    bus: EventBus,
    kit: SunwaterKit | null,
    private readonly world: Group,
  ) {
    void rc;
    // (The house may land after the first screen; `World` raises it on the same promise, before this is asked.)
    void (kit?.late ?? Promise.resolve()).then(() => this.clearBeds());
    this.root.name = 'spillway';
    this.root.position.set(AXIS_X, 0, zOf(O));
    this.root.updateMatrix();
    this.root.matrixAutoUpdate = false;
    world.add(this.root);
    const plain = patch(new MeshStandardMaterial({ color: 0xe9dcc0, vertexColors: true, roughness: 0.9 }));
    const mat = (name: string): Material => kit?.mats[name] ?? plain;
    const add = (g: BufferGeometry, m: Material, name: string, cast = true): Mesh => {
      const mesh = new Mesh(g, m);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.name = `spill:${name}`;
      this.root.add(mesh);
      return mesh;
    };
    this.buildChannel(add, mat);
    this.buildRuns(add, mat);
    const wet = spillWater();
    this.water = add(this.waterSheet(), wet, 'water', false);
    this.runs = add(this.runSheets(), wet, 'runs', false);
    this.runs.renderOrder = 2;
    this.fall = add(this.fallSheet(), mat('WaterFall'), 'spout fall', false);
    this.fall.renderOrder = 3;
    this.water.renderOrder = 2;
    this.water.frustumCulled = false;

    // The wake: broken water where her feet have been, and a crest opening on either side of it, laid on the surface from
    // where she has actually been. It starts ahead of her front foot, so that she stands in it.
    const g = new BufferGeometry();
    this.wakePos = new Float32Array(WAKE * ACROSS * 3);
    this.wakeCol = new Float32Array(WAKE * ACROSS * 4);
    this.wakeUv = new Float32Array(WAKE * ACROSS * 2);
    for (const [name, array, n] of [['position', this.wakePos, 3], ['color', this.wakeCol, 4], ['uv', this.wakeUv, 2]] as const) {
      const at = new BufferAttribute(array, n);
      at.setUsage(DynamicDrawUsage);
      g.setAttribute(name, at);
    }
    g.setAttribute('normal', new BufferAttribute(new Float32Array(WAKE * ACROSS * 3).fill(0.577), 3));
    g.setAttribute('glow', new BufferAttribute(new Float32Array(WAKE * ACROSS), 1));
    const idx: number[] = [];
    for (let i = 1; i < WAKE; i++)
      for (let j = 1; j < ACROSS; j++) {
        const a = (i - 1) * ACROSS + j - 1;
        const b = a + ACROSS;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    g.setIndex(idx);
    this.wake = add(g, patch(new MeshBasicMaterial({ map: foamMap(), vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide }), { lit: false }), 'wake', false);
    this.wake.frustumCulled = false;
    this.wake.renderOrder = 3;

    const sheet = sprayMap();
    this.heel = new SprayFan(O, sheet);
    this.palm = new SprayFan(O, sheet);
    this.root.add(this.heel.mesh, this.palm.mesh);
    const feather = plumeMap();
    for (const side of [1, -1]) {
      const m = featherPlume(1.15, 2.1, side, feather);
      m.position.set(SPILL.lane * 2 + side * 0.62, 0.02, -(SPILL.pool0 + 3.2 - O));
      m.visible = false;
      this.plumes.push(m);
      this.root.add(m);
    }

    bus.on('caught', (e) => this.fx.burst(e.x, e.y + 0.2, 0, 40, SPRAY, 6.5, 0.075, 0.6, 12, false, true));
    bus.on('cutback', (e) => {
      this.fx.burst(e.x, e.y + 0.3, 0, 44, SPRAY, 8, 0.075, 0.6, 12, false, true);
    });
    bus.on('spout', (e) => this.fx.burst(e.x, e.y, 0, 20, SPRAY, 4.2, 0.07, 0.5, 12, false, true));
    bus.on('crest', (e) => this.fx.burst(e.x, e.y + 0.1, 0, e.rebound ? 60 : 34, SPRAY, e.rebound ? 9 : 6.5, 0.08, 0.8, 11, false, true));
    bus.on('crest', (e) => (this.flung = e.rebound ? 0 : 0.34));
    // Down into the pool: how hard she comes in is how high it goes.
    bus.on('land', (e) => {
      if (!this.inPool) return;
      this.plop = 0.3;
      this.fx.burst(this.her.x, 0.12, -0.3, 26 + Math.round(26 * clamp(e.impact, 0, 1)), SPRAY, 5.5 + 2.5 * clamp(e.impact, 0, 1), 0.085, 0.65, 12, false, true);
    });
  }

  private buildChannel(add: (g: BufferGeometry, m: Material, name: string, cast?: boolean) => Mesh, mat: (n: string) => Material): void {
    const END = SPILL.end;
    const ROWS = 17;
    // The glazed inside, lip to spout; a dark wet seam along the bed and under the rim.
    add(
      new Strips()
        .sheet(FROM, END, 0.75, ROWS, (d, j, o) => {
          const lo = -kerbTop(d);
          const u = lo + ((wallTop(d) - lo) * j) / (ROWS - 1);
          const s = skin(d, u, 0);
          const seam = 1 - 0.32 * Math.exp(-u * u * 6) - 0.2 * smoothstep(0.5, 0, wallTop(d) - u);
          o.push(s.x, s.y, u, seam);
        }, true)
        .build(),
      mat('TileTurquoise'),
      'glaze',
      false,
    );
    // The rims: a rounded limestone coping on the outer wall and on the kerb.
    const COPE = [[0, 0], [0.02, 0.16], [0.14, 0.24], [0.3, 0.24], [0.42, 0.16], [0.44, -0.02]];
    const rim = (side: number): BufferGeometry =>
      new Strips()
        .sheet(FROM, END, 0.75, COPE.length, (d, j, o) => {
          const top = side > 0 ? wallTop(d) : -kerbTop(d);
          const s = skin(d, top, 0);
          const small = side > 0 ? smoothstep(504, 512, d) : smoothstep(515, 524, d);
          o.push(s.x - side * COPE[j][0], s.y + COPE[j][1] * (0.12 + 0.88 * small), j * 0.16, 0.94 + 0.06 * hash1(Math.floor(d / 1.5)));
        }, side > 0)
        .build();
    add(rim(1), mat('LimestoneCarved'), 'coping');
    add(rim(-1), mat('LimestoneCarved'), 'kerb');
    // Its back, from the outer rim to the ground.
    add(
      new Strips()
        .sheet(FROM + 6, END, 1, 3, (d, j, o) => {
          const s = skin(d, wallTop(d), 0);
          const y = s.y * (1 - j / 2);
          o.push(s.x - 0.42, y, y, 0.8 + 0.2 * (y / 4));
        }, false)
        .build(),
      mat('Limestone'),
      'back',
    );
    // The side the path sees: ashlar on arches, each opening cut through to a dark vault behind.
    const face = this.arcade();
    add(face.wall, mat('Limestone'), 'arcade');
    add(face.vault, mat('LimestoneDark'), 'vaults', false);
    add(face.ring, mat('LimestoneCarved'), 'voussoirs');
  }

  /** Deck-side face with its arches: outline and holes in (metres along, height), then laid along the kerb's own curve. */
  private arcade(): { wall: BufferGeometry; vault: BufferGeometry; ring: BufferGeometry } {
    const d0 = 519;
    const d1 = SPILL.end;
    const top = (d: number): number => {
      const s = skin(d, -kerbTop(d), 0);
      return s.y + 0.02;
    };
    const faceX = (d: number): number => skin(d, -kerbTop(d), 0).x + 0.42;
    const sh = new Shape();
    sh.moveTo(d0, -0.1);
    const N = 60;
    for (let i = 0; i <= N; i++) sh.lineTo(d0 + ((d1 - d0) * i) / N, top(d0 + ((d1 - d0) * i) / N));
    for (let i = N; i >= 0; i--) sh.lineTo(d0 + ((d1 - d0) * i) / N, -0.1);
    const vault = new Strips();
    const ring = new Strips();
    const BAY = 3.9;
    for (let c = 529; c < d1 - 1.6; c += BAY) {
      const h = top(c) - 0.42;
      const r = 1.18;
      const spring = Math.max(0.12, h - r * 0.62);
      if (h < 0.62) continue;
      const pts: [number, number][] = [];
      const M = 14;
      for (let i = 0; i <= M; i++) {
        const a = Math.PI * (i / M);
        pts.push([c - r * Math.cos(a), spring + (h - spring) * Math.sin(a)]);
      }
      const hole = new ShapePath();
      hole.moveTo(c - r, -0.05);
      for (const [d, y] of pts) hole.lineTo(d, y);
      hole.lineTo(c + r, -0.05);
      sh.holes.push(hole);
      // The vault behind it, and a raised ring of carved stones round it.
      const all: [number, number][] = [[c - r, -0.05], ...pts, [c + r, -0.05]];
      const put = (S: Strips, w0: number, w1: number, off0: number, off1: number, k0: number, k1: number, sink = 0): void => {
        const base = S.pos.length / 3;
        all.forEach(([d, y], i) => {
          const x = faceX(d);
          const nx = d - c;
          const ny = Math.max(0, y - spring);
          const l = Math.hypot(nx, ny) || 1;
          for (const [w, off, k, low] of [[w0, off0, k0, 0], [w1, off1, k1, sink]] as const) {
            S.pos.push(x + w, y * (1 - low) + (ny / l) * off, -(d + (nx / l) * off - O));
            S.uv.push(i * 0.3, w + off);
            S.col.push(k, k, k);
          }
          if (i > 0) {
            const q = base + (i - 1) * 2;
            S.idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3);
          }
        });
      };
      // (Its far end is lower: the bed over it dips, and the crown of a level vault stood up through the water.)
      put(vault, 0, -2.4, 0, 0, 0.72, 0.16, 0.24);
      put(ring, 0.07, 0.07, 0, 0.2, 1, 1);
      put(ring, 0.07, 0, 0.2, 0.2, 0.8, 0.8);
    }
    const flat = new ShapeGeometry(sh, 1);
    const P = flat.getAttribute('position');
    const n = P.count;
    const pos = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const col = new Float32Array(n * 3);
    const nor = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const d = P.getX(i);
      const y = P.getY(i);
      pos.set([faceX(d), y, -(d - O)], i * 3);
      uv.set([d, y], i * 2);
      const k = 0.78 + 0.22 * clamp(y / 1.2, 0, 1);
      col.set([k, k, k], i * 3);
      const slope = (faceX(d + 0.3) - faceX(d - 0.3)) / 0.6;
      const l = Math.hypot(1, slope);
      nor.set([1 / l, 0, slope / l], i * 3);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('normal', new BufferAttribute(nor, 3));
    g.setAttribute('uv', new BufferAttribute(uv, 2));
    g.setAttribute('color', new BufferAttribute(col, 3));
    g.setAttribute('glow', new BufferAttribute(new Float32Array(n), 1));
    // (Laid from (along, up) onto a face that looks right: the winding turns over.)
    const ix = flat.index!.array;
    const rev: number[] = [];
    for (let i = 0; i < ix.length; i += 3) rev.push(ix[i], ix[i + 1], ix[i + 2]);
    g.setIndex(rev);
    return { wall: g, vault: vault.build(), ring: ring.build() };
  }

  /** Beds for the water's way to the ride and on from it: a trough from the gate, the plunge pool, rills in the paving. */
  private buildRuns(add: (g: BufferGeometry, m: Material, name: string, cast?: boolean) => Mesh, mat: (n: string) => Material): void {
    // The trough stands a hand high beside the walk and sinks flush where it crosses into the left lane.
    const high = (d: number): number => 1 - smoothstep(491, 495, d);
    const bed = new Strips();
    const cope = new Strips();
    bed.sheet(481.5, FROM, 1, 5, (d, j, o) => o.push(feederX(d) + (j - 2) * 0.33, 0.028 + 0.05 * high(d), (j - 2) * 0.33, 0.8 + 0.1 * Math.abs(j - 2)));
    for (const s of [-1, 1])
      cope.sheet(481.5, FROM, 1, 4, (d, j, o) => {
        const h = 0.036 + 0.15 * high(d);
        const w = 0.66 + [0, 0, 0.2, 0.24][j] * (0.45 + 0.55 * high(d));
        o.push(feederX(d) + s * w, j === 0 || j === 3 ? 0.02 : h, j * 0.12, j === 0 ? 0.6 : 1);
      }, s < 0);
    // The plunge pool: a dark basin let into the left lane, rounded at both ends.
    bed.sheet(566.5, 578, 0.5, 5, (d, j, o) => o.push(-2 + (j - 2) * 0.5 * poolW(d), 0.03, (j - 2) * 0.5, 0.5));
    for (const s of [-1, 1])
      cope.sheet(566.5, 578, 0.5, 4, (d, j, o) => o.push(-2 + s * (poolW(d) + [0, 0, 0.2, 0.22][j]), j === 0 || j === 3 ? 0.02 : 0.05, j * 0.12, j === 0 ? 0.6 : 1), s < 0);
    // On through the roots, and out to both feet of the tree.
    const strip = (d0: number, d1: number, x: (d: number) => number, w: number, y = 0): void => {
      bed.sheet(d0, d1, 1, 3, (d, j, o) => o.push(x(d) + (j - 1) * w, y + 0.026, (j - 1) * w, 0.78));
      for (const s of [-1, 1]) cope.sheet(d0, d1, 1, 3, (d, j, o) => o.push(x(d) + s * (w + [0, 0.01, 0.12][j]), y + [0.02, 0.04, 0.036][j], j * 0.1, 0.95), s < 0);
    };
    strip(577.8, RILL_END, rillX, 0.34);
    for (const s of [-1, 1]) strip(RILL_END - (s > 0 ? 9 : 2), FEET.d + 0.6, (d) => branchX(d, s), 0.24);
    // And along the walkway, for whoever is up there.
    strip(HIGH_RILL.d0, HIGH_RILL.d1, () => 0, 0.4, HIGH_RILL.y);
    add(bed.build(), mat('TileDeep'), 'run beds', false);
    add(cope.build(), mat('LimestoneCarved'), 'run kerbs', false);

    // The lift zone, marked on the thing itself: brass ribs the water runs over, and two tall reeds with pennants where it opens.
    const ribs = new Strips();
    for (let k = 0; k < 5; k++) {
      const d0 = SPILL.lift0 + k * 3.55;
      const lo = -kerbTop(d0) + 0.06;
      ribs.sheet(d0, d0 + 0.42, 0.42, 13, (d, j, o) => {
        const u = lo + ((wallTop(d) - 0.05 - lo) * j) / 12;
        const s = skin(d, u, 0.13 - 0.03 * (d > d0 + 0.1 ? 0 : 1));
        o.push(s.x, s.y, u, 1);
      }, true);
    }
    add(ribs.build(), mat('Brass'), 'lift ribs', false);
  }

  private runSheets(): BufferGeometry {
    const S = new Strips();
    const flat = (d0: number, d1: number, x: (d: number) => number, w: number, y: (d: number) => number, step = 1): void => {
      S.sheet(d0, d1, step, 5, (d, j, o) => {
        const u = ((j - 2) / 2) * w;
        o.push(x(d) + u, y(d), u, 0.85, d, u, 3);
      });
    };
    // (Under the sluice it draws in to the width of the channel's own water, and runs into it.)
    const draw = (d: number): number => smoothstep(498.5, FROM - 0.4, d);
    S.sheet(481.4, FROM - 0.2, 1, 5, (d, j, o) => {
      const e = (j - 2) / 2;
      const u = e * 0.64 * (1 - draw(d)) + draw(d) * (e < 0 ? e * 0.52 : e * 0.2);
      o.push(feederX(d) + u, 0.05 + 0.1 * (1 - smoothstep(491, 495, d)) + 0.05 * draw(d), u, 0.85, d, u, 3);
    });
    // (The pool to its own rounded rim.)
    S.sheet(566.6, 577.9, 0.4, 5, (d, j, o) => {
      const u = ((j - 2) / 2) * (poolW(d) + 0.02);
      o.push(-2 + u, 0.06, u, 0.85, d, u, 3);
    });
    flat(577.6, RILL_END, rillX, 0.33, () => 0.05);
    for (const s of [-1, 1]) flat(RILL_END - (s > 0 ? 9 : 2), FEET.d + 0.6, (d) => branchX(d, s), 0.23, () => 0.054);
    flat(HIGH_RILL.d0, HIGH_RILL.d1, () => 0, 0.39, () => HIGH_RILL.y + 0.055);
    return S.build();
  }

  /** The sheet that leaves the spout and drops into the pool. */
  private fallSheet(): BufferGeometry {
    const S = new Strips();
    const E = SPILL.end;
    for (const [w, lift, reach] of [[0.95, 0.06, 2.7], [0.62, 0.2, 3.2]] as const)
      S.sheet(E - 0.2, E + reach, reach / 7, 5, (d, j, o) => {
        const t = clamp((d - E) / reach, 0, 1);
        const u = ((j - 2) / 2) * w * (1 + 0.25 * t);
        const s = skin(E, u * (1 - t), 0.1);
        o.push(s.x * (1 - t) + (-2 - u) * t, (s.y + lift) * (1 - t * t) + 0.05, 0.5 + u * 0.4, 1);
      }, true);
    return S.build();
  }

  private waterSheet(): BufferGeometry {
    const ROWS = 25;
    return new Strips()
      .sheet(FROM - 1, SPILL.end + 0.2, 0.6, ROWS, (d, j, o) => {
        const lo = -kerbTop(d) + 0.12;
        const top = waterTop(d);
        // (Built to the rim: it stands at `top`, and climbs past it only where she takes it.)
        const u = lo + ((wallTop(d) - 0.03 - lo) * j) / (ROWS - 1);
        const s = skin(d, u, 0.05 + 0.06 * Math.max(0, 1 - Math.abs(u)));
        const c = new Color(0x2fb5a6).lerp(new Color(0xffffff), 0.6);
        o.push(s.x, s.y, u, c.r, d, u, top);
      }, true)
      .build();
  }

  /**
   * The nave's left bays are planted where the channel now stands. The planting's triangles inside the channel's path go to
   * the end of each piece, so an Expedition can leave them out and Endless draws the garden it always had.
   */
  private clearBeds(): void {
    if (this.beds.length) return;
    const GROWS = ['FoliageJade', 'FoliageLight', 'LeafCard', 'Bark', 'Moss'];
    // (And what it was planted in: most of a pot is under the channel, but its rim stood up through the water.)
    const inTrough = (d: number, x: number, y: number): boolean => {
      const u = x - spillX(d);
      if (d < 508 || d > 565 || u < -2.75 || u > 1.5 || y > 3.6) return false;
      const r = u < 0 ? WALL_R : KERB_R;
      return y > spillY(d) + r - Math.sqrt(Math.max(0, r * r - u * u)) - 0.15;
    };
    for (const o of this.world.children) {
      const [node, name] = o.name.split(':');
      if (!node.startsWith('Shell_Nave_LOD')) continue;
      const grows = GROWS.includes(name);
      const g = (o as Mesh).geometry;
      const I = g.index;
      const P = g.getAttribute('position');
      if (!I) continue;
      const keep: number[] = [];
      const cut: number[] = [];
      for (let i = 0; i < I.count; i += 3) {
        const a = I.getX(i);
        const b = I.getX(i + 1);
        const c = I.getX(i + 2);
        const x = (P.getX(a) + P.getX(b) + P.getX(c)) / 3;
        const y = (P.getY(a) + P.getY(b) + P.getY(c)) / 3;
        const d = 484 - (P.getZ(a) + P.getZ(b) + P.getZ(c)) / 3;
        const inWay = !grows ? inTrough(d, x, y) : d > 501 && d < 578 && y > 0.05 && y < 12.5 && x > -12.4 && x < -3.2;
        (inWay ? cut : keep).push(a, b, c);
      }
      if (!cut.length) continue;
      I.array.set(keep, 0);
      I.array.set(cut, keep.length);
      I.needsUpdate = true;
      this.beds.push({ g, keep: keep.length, all: I.count });
    }
    this.setBeds(this.cleared);
  }

  private setBeds(clear: boolean): void {
    this.cleared = clear;
    for (const b of this.beds) b.g.setDrawRange(0, clear ? b.keep : b.all);
  }

  reset(ctx: GameContext): void {
    for (const p of this.trail) p.d = -1e9;
    this.setBeds(ctx.run.mode === 'expedition');
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const D = run.distance;
    const on = run.mode === 'expedition' && D > 330 && D < 705;
    this.root.visible = on;
    if (!on) return;
    this.time += t.dt;
    const f = SpillWater.front;
    SpillFront.value.x = f;
    // (Held at the end of the pool, it fills it to the rim instead of standing there as a torn tongue.)
    SpillFront.value.y = clamp(SpillFront.value.y + (f === SPILL.pool1 ? t.dt * 1.6 : -t.dt * 3), 0, 1);
    this.water.visible = f > FROM - 1 && D < 600;
    this.runs.visible = f > 470;
    this.fall.visible = f > SPILL.end && D < 600;
    this.drawWake(ctx, t.dt);
    const p = ctx.player;
    this.inPool = run.phase === 'running' && f > SPILL.pool1 - 1 && D > SPILL.end && D < SPILL.pool1 && Math.abs(p.x + 2) < 1.1;
    this.her.x = p.x;
    if (this.inPool && p.grounded && Math.abs(D - this.her.d) > 1.15) {
      // (A footfall in it, every stride.)
      this.her.d = D;
      this.fx.burst(p.x, 0.1, 0.1, 7, SPRAY, 3, 0.065, 0.4, 12, false, true);
    }
    const on_ = p.ride.active && run.phase === 'running';
    const R = RideAt.value;
    R.x = D;
    R.y += ((on_ ? p.ride.u : R.y) - R.y) * (on_ && R.z > 0.05 ? Math.min(1, t.dt * 20) : 1);
    R.z = clamp(R.z + (on_ && p.grounded ? t.dt * 6 : -t.dt * 3), 0, 1);
    if (on_ && t.dt > 0) {
      // Spray: a sheet off the rail under her back foot, thrown out of the turn, and one off the hand that lies in the wall.
      const r = p.ride;
      const h = clamp(r.u / 3.4, 0, 1);
      const turn = clamp(Math.abs(r.w) / 6 + 0.35 * Math.abs(r.steer) * (r.steer * r.w < 0 ? 1 : 0.4), 0, 1);
      const cut = r.cutT > 0 ? 1 : 0;
      const n = r.tilt;
      // (Off her downhill rail: + = to her right, down the wall when she climbs it, or holds herself up there.)
      const out = Math.abs(r.w) > 0.5 ? Math.sign(r.w) : r.u < -0.4 ? -1 : 1;
      const side = 1.9 + 3.2 * turn + 2.5 * cut;
      const up = 1.3 + 2.2 * turn + 2.2 * cut;
      const vx = Math.cos(n) * out * side + Math.sin(n) * up;
      const vy = -Math.sin(n) * out * side * 0.6 + Math.cos(n) * up + 0.8;
      this.heel.update(t.dt, D - 0.3, p.x + out * 0.12 * Math.cos(n), p.y - p.hopY + 0.03, vx, vy, p.grounded ? clamp(0.45 + 0.6 * turn + cut, 0, 1) : 0);
      // (The hand throws only what it touches: above the rim there is no water to throw.)
      const hu = r.u - (Skim.x - p.x) / Math.max(0.3, Math.cos(Math.min(1.25, n + 0.12)));
      const wet = Skim.k > 0.35 ? ((Skim.k - 0.35) / 0.65) * smoothstep(0.1, 0.5, wallTop(D) - hu) : 0;
      this.palm.update(t.dt, D - Skim.z, Skim.x, Skim.y, 1.5 - 0.5 * h, 1.7 + 0.9 * h, 0.7 * wet);
      if (p.grounded && hash1(this.time * 71.3) < 0.35 + 0.55 * turn) this.fx.burst(p.x + out * 0.2, p.y + 0.05, 0.3, 1 + Math.round(1.5 * turn), SPRAY, 2.6 + 2 * turn, 0.055, 0.42, 10, false, true);
      if (wet > 0.2 && hash1(this.time * 37.9) < 0.6) this.fx.burst(Skim.x, Skim.y, Skim.z + 0.1, 1, SPRAY, 2.4, 0.045, 0.35, 9, false, true);
    } else if (this.flung > 0 && p.flight.active && t.dt > 0) {
      // Off the lip: the water she was carving comes up after her, from the wall to her feet, and falls away.
      const k = this.flung / 0.34;
      this.flung = Math.max(0, this.flung - t.dt);
      this.heel.update(t.dt, D - 0.2, p.x + 0.1, p.y + 0.05, 3.2, -7 * k, k);
      this.palm.update(t.dt, D - 0.1, p.x - 0.1, p.y + 0.05, -2.6, -6 * k, 0.9 * k);
      this.fx.burst(p.x, p.y - 0.2, 0.3, 3, SPRAY, 2.4, 0.06, 0.5, 12, false, true);
    } else if (this.plop > 0 && t.dt > 0) {
      const k = this.plop / 0.3;
      this.plop = Math.max(0, this.plop - t.dt);
      this.heel.update(t.dt, D, p.x + 0.15, 0.08, 3.4, 4.6 * k, k);
      this.palm.update(t.dt, D, p.x - 0.15, 0.08, -3.4, 4.6 * k, k);
    } else {
      this.heel.update(t.dt, D, 0, 0, 0, 0, 0);
      this.palm.update(t.dt, D, 0, 0, 0, 0, 0);
    }
    // The feather over the plunge pool: always there while the spout runs, taller and bluer for someone who can use it.
    const pool = f > SPILL.end && D > 520 && D < SPILL.pool1 + 4;
    const can = ctx.gear.pin && !p.poolUsed;
    this.plumeK += ((can ? 1 : p.poolUsed ? 1.5 : 0.62) - this.plumeK) * Math.min(1, t.dt * (p.poolUsed ? 14 : 4));
    for (const [i, m] of this.plumes.entries()) {
      m.visible = pool;
      if (!pool) continue;
      const beat = 1 + 0.07 * Math.sin(this.time * 9 + i * 2.1) + 0.04 * Math.sin(this.time * 23 + i);
      m.scale.set(0.75 + 0.35 * this.plumeK, this.plumeK * beat, 1);
      m.rotation.z = (i ? -1 : 1) * (0.32 + 0.05 * Math.sin(this.time * 5 + i));
      const c = (m.material as MeshBasicMaterial).color;
      if (can) c.setRGB(0.62, 0.86, 1.1);
      else c.setRGB(1, 1, 1);
      (m.material as MeshBasicMaterial).opacity = can ? 0.95 : 0.7;
    }
  }

  private drawWake(ctx: GameContext, dt: number): void {
    const p = ctx.player;
    const T = this.trail;
    const D = ctx.run.distance;
    if (p.ride.active && dt > 0) {
      // (The first point goes with her; a new one is left behind every 0.4 m.)
      if (T[0].d < 0 || D - T[1].d > 0.4) T.unshift(T.pop()!);
      T[0].d = D;
      T[0].u = p.ride.u;
      T[0].k = p.grounded ? 1 : 0;
      T[0].w = p.ride.w;
    }
    const seen = T[0].d > D - 14 && T[0].d > 0;
    this.wake.visible = seen;
    if (!seen) return;
    const P = this.wakePos;
    const C = this.wakeCol;
    const U = this.wakeUv;
    for (let i = 0; i < WAKE; i++) {
      // (The first row is the bow, half a metre ahead of her feet.)
      const q = T[Math.max(0, i - 1)].d < 0 ? T[Math.max(0, i - 2)] : T[Math.max(0, i - 1)];
      const gone = q.d < 0;
      const d = clamp(q.d + (i === 0 ? 0.62 : 0), FROM, SPILL.end);
      const past = clamp((T[0].d - q.d) / 10.5, 0, 1);
      const hard = clamp(Math.abs(q.w) / 6, 0, 1);
      const half = i === 0 ? 0.05 : 0.2 + (0.35 + 0.3 * hard) * past ** 0.6;
      const open = half + 0.02 + (i === 0 ? 0 : 0.75 * past ** 0.8);
      const fat = 0.04 + 0.16 * past ** 0.5;
      const fade = gone ? 0 : q.k * (1 - past) ** 1.2 * (i === 0 ? 0.35 : 1);
      // A hard turn throws one side higher: the crest on the outside of it is the bright one.
      const lee = clamp(q.w / 5, -1, 1);
      for (let j = 0; j < ACROSS; j++) {
        const sg = j < 3 ? -1 : 1;
        const e = j < 3 ? j : 5 - j;
        const off = sg * (e === 0 ? open + fat : e === 1 ? open : half * 0.55);
        const s = skin(d, clamp(q.u + off, -kerbTop(d), wallTop(d) - 0.02), 0.095 + (e === 1 ? 0.05 * (1 - past) : 0));
        const o = i * ACROSS + j;
        P[o * 3] = s.x;
        P[o * 3 + 1] = s.y;
        P[o * 3 + 2] = -(d - O);
        C[o * 4] = 0.95;
        C[o * 4 + 1] = C[o * 4 + 2] = 1;
        C[o * 4 + 3] = fade * (e === 0 ? 0 : e === 1 ? 0.85 - 0.35 * sg * lee : 0.95 - 0.45 * past);
        U[o * 2] = 0.5 + off * 0.55;
        U[o * 2 + 1] = d * 0.42;
      }
    }
    for (const name of ['position', 'color', 'uv']) this.wake.geometry.getAttribute(name).needsUpdate = true;
  }
}
