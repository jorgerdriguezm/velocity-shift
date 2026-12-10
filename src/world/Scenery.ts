import { BoxGeometry, ConeGeometry, CylinderGeometry, IcosahedronGeometry, Mesh, SphereGeometry, TorusGeometry, type BufferGeometry } from 'three';
import { hash1 } from '../core/MathUtil';
import type { FrameTime, GameContext, System } from '../core/Types';
import { Batch } from '../render/Batch';
import { WorldUniforms } from '../render/CurvedWorld';
import { Geo } from '../render/Geo';
import { Mats } from '../render/Materials';
import type { Renderer } from '../render/Renderer';
import { C } from './Obstacles';
import { zoneMixAt } from './Zones';

const PROP_STEP = 11;
const MESA_STEP = 46;
const ARCH_STEP = 170;
const VIEW = 560;

function spire(g: Geo): void {
  g.add(new CylinderGeometry(1.7, 2.7, 10, 7, 2), C.rockDark, { at: [0, -5, 0], jitter: 0.28, top: C.rock });
  g.add(new CylinderGeometry(2.0, 1.75, 0.55, 7), C.mossDark, { at: [0, 0.1, 0], top: C.moss });
}

/** Emerald Canopy: a rock spire crowned with a pine, a sapling and a leaning palm. */
function grove(): BufferGeometry {
  const g = new Geo();
  spire(g);
  const pine = (x: number, z: number, s: number): void => {
    g.add(new CylinderGeometry(0.16 * s, 0.24 * s, 1.6 * s, 6), C.trunk, { at: [x, 0.8 * s + 0.3, z] });
    for (let i = 0; i < 3; i++) g.add(new ConeGeometry((1.55 - i * 0.4) * s, 2.1 * s, 7), C.pineDark, { at: [x, (2.2 + i * 1.25) * s + 0.3, z], top: C.pine });
  };
  pine(-0.5, 0.2, 1.25);
  pine(0.9, -0.7, 0.72);
  // Palm: a trunk leaning out over the canyon and a crown of fronds.
  g.add(new CylinderGeometry(0.11, 0.17, 3.4, 6), C.trunk, { at: [0.85, 1.9, 0.75], rot: [0.26, 0, -0.3] });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    g.add(new ConeGeometry(0.3, 2.1, 4), C.moss, { at: [1.37 + Math.cos(a) * 0.8, 3.45, 1.2 + Math.sin(a) * 0.8], rot: [Math.sin(a) * 1.15, 0, -Math.cos(a) * 1.15], scale: [1, 1, 0.35], top: C.mossDark });
  }
  return g.build();
}

/** Forgotten Mist: a stepped temple, a giant glowing bloom and lantern mushrooms. */
function ruin(): BufferGeometry {
  const g = new Geo();
  spire(g);
  for (let i = 0; i < 4; i++) g.add(new BoxGeometry(3.3 - i * 0.74, 0.8, 3.3 - i * 0.74), i % 2 ? C.limeMid : C.limeDark, { at: [-0.25, 0.75 + i * 0.8, 0], top: C.lime });
  g.add(new BoxGeometry(0.5, 0.74, 0.1), C.obsidian, { at: [-0.25, 0.75, 1.66] });
  g.add(new BoxGeometry(0.7, 0.34, 0.7), C.brass, { at: [-0.25, 3.7, 0], glow: 0.2 });
  // The bloom.
  g.add(new CylinderGeometry(0.08, 0.14, 4.6, 5), 0x3f8f86, { at: [1.6, 2.4, 0.9], rot: [0.1, 0, -0.14] });
  g.add(new SphereGeometry(0.62, 8, 6), 0x5cf0e0, { at: [1.95, 4.9, 1.1], glow: 1.3 });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    g.add(new ConeGeometry(0.32, 1.1, 4), C.magenta, { at: [1.95 + Math.cos(a) * 0.62, 4.6, 1.1 + Math.sin(a) * 0.62], rot: [Math.sin(a) * 1.3, 0, -Math.cos(a) * 1.3], scale: [1, 1, 0.4], glow: 0.5 });
  }
  const shroom = (x: number, z: number, s: number): void => {
    g.add(new CylinderGeometry(0.1 * s, 0.16 * s, 1.5 * s, 6), C.cream, { at: [x, 0.75 * s + 0.3, z] });
    g.add(new SphereGeometry(0.75 * s, 9, 4, 0, Math.PI * 2, 0, Math.PI / 2), C.violet, { at: [x, 1.45 * s + 0.3, z], scale: [1, 0.6, 1], top: 0xd58cff, glow: 0.5 });
  };
  shroom(-1.5, 1.2, 1.1);
  shroom(1.1, -1.3, 0.7);
  return g.build();
}

/** A far canyon mesa: a flat-topped limestone stack with a green cap and a stand of pines. */
function mesa(): BufferGeometry {
  const g = new Geo();
  g.add(new CylinderGeometry(15, 20, 90, 9, 4), 0x7c6f8a, { at: [0, -45, 0], jitter: 1.5, top: 0xdcc9a0 });
  g.add(new CylinderGeometry(15.8, 15.2, 1.4, 9), C.mossDark, { at: [0, 0.2, 0], top: C.moss });
  g.add(new BoxGeometry(9, 3, 7), 0xc9b790, { at: [9, -14, 6], rot: [0, 0.5, 0], jitter: 0.6 });
  for (let i = 0; i < 8; i++) {
    const a = hash1(i * 4.1) * Math.PI * 2;
    const r = 3 + hash1(i * 2.7) * 10;
    const s = 2 + hash1(i * 8.3) * 2.2;
    g.add(new ConeGeometry(1.5 * s, 4.2 * s, 6), C.pineDark, { at: [Math.cos(a) * r, 2.1 * s + 0.8, Math.sin(a) * r], top: C.pine });
  }
  return g.build();
}

/** A strand of falling water, hung from y = 0 down to −1 (instances scale it to the cliff). */
function fall(): BufferGeometry {
  const g = new Geo();
  for (let i = 0; i < 3; i++) g.add(new CylinderGeometry(1, 1.2, 1, 5, 6, true, -0.9 + i * 0.6, 0.6), i === 1 ? 0xf4ffff : 0xbfeef2, { at: [0, -0.5, 0], glow: i * 0.31 });
  g.add(new SphereGeometry(1.6, 7, 4), 0xffffff, { at: [0, -1, 0.3], scale: [1, 0.05, 1], glow: 0.5 });
  return g.build();
}

/** A natural rock arch standing astride the causeway, far above anything the runner can reach. */
function rockArch(): BufferGeometry {
  const g = new Geo();
  g.add(new TorusGeometry(12, 1.7, 6, 16, Math.PI), C.rockDark, { jitter: 0.5, top: C.lime });
  for (const s of [-1, 1]) g.add(new CylinderGeometry(1.9, 2.6, 34, 7, 2), C.rockDark, { at: [s * 12, -17, 0], jitter: 0.4, top: C.rock });
  for (let i = 0; i < 7; i++) {
    const a = 0.5 + (i / 6) * (Math.PI - 1);
    g.add(new IcosahedronGeometry(1.5, 0), C.mossDark, { at: [Math.cos(a) * 12.6, Math.sin(a) * 13.3, (hash1(i) - 0.5) * 1.6], scale: [1.4, 0.5, 1.2], top: C.moss });
    g.add(new ConeGeometry(0.16, 2.6 + hash1(i * 3) * 2.4, 4), C.mossDark, { at: [Math.cos(a) * 10.6, Math.sin(a) * 10.4 - 1.6, 0.4], rot: [Math.PI, 0, 0] });
  }
  return g.build();
}

/** The Glass & Brass Sky Conservatory: the landmark every run heads toward. Original design. */
function conservatory(): BufferGeometry {
  const g = new Geo();
  const glass = 0x9fe9e2;
  const pale = 0xe9fffb;
  // The island it stands on.
  g.add(new CylinderGeometry(150, 70, 150, 11, 3), 0x6f6690, { at: [0, -75, 0], jitter: 9, top: 0xd9c9a2 });
  g.add(new CylinderGeometry(156, 150, 8, 11), C.mossDark, { at: [0, 2, 0], top: C.moss });
  // Brass plinth and the great dome.
  g.add(new CylinderGeometry(84, 90, 16, 16), C.brass, { at: [0, 13, 0], top: C.goldPale });
  g.add(new CylinderGeometry(78, 78, 40, 16, 1, true), glass, { at: [0, 41, 0], top: pale, glow: 0.22 });
  g.add(new SphereGeometry(78, 16, 7, 0, Math.PI * 2, 0, Math.PI / 2), glass, { at: [0, 61, 0], top: pale, glow: 0.3 });
  for (let i = 0; i < 8; i++) g.add(new TorusGeometry(79, 1.8, 4, 12, Math.PI), C.brass, { at: [0, 61, 0], rot: [0, (i / 8) * Math.PI, 0], glow: 0.12 });
  for (const y of [22, 60, 61]) g.add(new TorusGeometry(y === 22 ? 80 : 79.5, 2.2, 4, 20), C.brass, { at: [0, y, 0], rot: [Math.PI / 2, 0, 0], glow: 0.12 });
  // Lantern and spire.
  g.add(new CylinderGeometry(13, 16, 20, 8), C.brass, { at: [0, 146, 0], top: C.goldPale });
  g.add(new SphereGeometry(11, 8, 6), 0xfff1b0, { at: [0, 164, 0], glow: 1.4 });
  g.add(new ConeGeometry(7, 46, 8), C.brass, { at: [0, 194, 0], top: C.goldPale });
  // Wings: two lesser domes joined by glazed galleries.
  for (const s of [-1, 1]) {
    g.add(new CylinderGeometry(38, 41, 12, 12), C.brass, { at: [s * 112, 11, 12], top: C.goldPale });
    g.add(new CylinderGeometry(34, 34, 22, 12, 1, true), glass, { at: [s * 112, 28, 12], top: pale, glow: 0.22 });
    g.add(new SphereGeometry(34, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), glass, { at: [s * 112, 39, 12], top: pale, glow: 0.3 });
    g.add(new ConeGeometry(4, 22, 6), C.brass, { at: [s * 112, 84, 12] });
    g.add(new BoxGeometry(40, 20, 16), glass, { at: [s * 78, 20, 10], top: pale, glow: 0.2 });
    g.add(new BoxGeometry(42, 3, 18), C.brass, { at: [s * 78, 31.5, 10] });
    // A waterfall off each shoulder of the island.
    g.add(new BoxGeometry(11, 150, 2), 0xe6ffff, { at: [s * 62, -71, 132 - Math.abs(s) * 4], glow: 0.55 });
  }
  g.add(new BoxGeometry(16, 150, 2), 0xe6ffff, { at: [8, -71, 146], glow: 0.55 });
  // Trees along the rim for scale.
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + 0.2;
    const r = 118 + hash1(i * 5) * 26;
    const s = 5 + hash1(i * 9) * 4;
    g.add(new ConeGeometry(1.6 * s, 4.4 * s, 6), C.pineDark, { at: [Math.cos(a) * r, 2.2 * s + 5, Math.sin(a) * r], top: C.pine });
  }
  return g.build();
}

function cloud(): BufferGeometry {
  const g = new Geo();
  g.add(new IcosahedronGeometry(1, 1), 0xdfeef0, { scale: [1.5, 0.55, 1], jitter: 0.06, top: 0xffffff, glow: 0.2 });
  g.add(new IcosahedronGeometry(0.8, 1), 0xdfeef0, { at: [1.1, 0.12, 0.2], scale: [1.2, 0.6, 1], jitter: 0.05, top: 0xffffff, glow: 0.2 });
  g.add(new IcosahedronGeometry(0.7, 1), 0xdfeef0, { at: [-1.2, 0.05, -0.1], scale: [1.3, 0.55, 1], jitter: 0.05, top: 0xffffff, glow: 0.2 });
  return g.build();
}

function bird(): BufferGeometry {
  const g = new Geo();
  for (const s of [-1, 1]) g.add(new ConeGeometry(0.16, 0.9, 3), 0x1f3a44, { at: [s * 0.42, 0.14, 0], rot: [0, 0, s * (Math.PI / 2 - 0.32)], scale: [1, 1, 2.2] });
  g.add(new ConeGeometry(0.09, 0.5, 4), 0x1f3a44, { rot: [-Math.PI / 2, 0, 0] });
  return g.build();
}

/**
 * Everything beyond the causeway. None of it is stored: each prop's place, size and kind is a pure
 * function of its slot number along the track, so the island is endless, identical every time a
 * slot comes round, and costs no memory — and all of it is seven draw calls.
 *
 * Mid-ground groves / ruins give the strong parallax; mesas and waterfalls fill the canyon out to
 * the fog; a rock arch strides the path now and then; the Sky Conservatory, the clouds and the sun
 * stay fixed on the horizon.
 */
export class Scenery implements System {
  readonly name = 'scenery';
  private readonly groves: Batch;
  private readonly ruins: Batch;
  private readonly mesas: Batch;
  private readonly falls: Batch;
  private readonly arches: Batch;
  private readonly clouds: Batch;
  private readonly birds: Batch;
  private readonly landmark: Mesh;
  private time = 0;

  constructor(rc: Renderer) {
    const add = (b: Batch): Batch => {
      rc.scene.add(b.mesh);
      return rc.batches.add(b);
    };
    this.groves = add(new Batch(grove(), Mats.world, 40));
    this.ruins = add(new Batch(ruin(), Mats.world, 40));
    this.mesas = add(new Batch(mesa(), Mats.world, 48, { receive: false }));
    this.falls = add(new Batch(fall(), Mats.water, 24, { receive: false }));
    this.arches = add(new Batch(rockArch(), Mats.world, 5, { receive: false }));
    this.clouds = add(new Batch(cloud(), Mats.cloud, 16, { receive: false }));
    this.birds = add(new Batch(bird(), Mats.unlit, 12, { receive: false }));
    this.landmark = new Mesh(conservatory(), Mats.landmark);
    this.landmark.frustumCulled = false;
    this.landmark.matrixAutoUpdate = false;
    this.landmark.position.set(300, 50, -1500);
    this.landmark.scale.setScalar(1.7);
    this.landmark.rotation.y = -0.3;
    this.landmark.updateMatrix();
    rc.scene.add(this.landmark);
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    this.time += t.realDt;
    const time = this.time;
    WorldUniforms.uTime.value = time % 1000;
    const D = ctx.run.distance;

    // Groves (Emerald Canopy) and ruins (Forgotten Mist): the mix dithers from one to the other
    // across a zone border, so the props crossfade along with the light.
    const p0 = Math.floor((D - 40) / PROP_STEP);
    const p1 = Math.floor((D + 300) / PROP_STEP);
    for (let k = p0; k <= p1; k++) {
      for (let side = -1; side <= 1; side += 2) {
        const id = k * 2 + (side > 0 ? 1 : 0);
        const h = hash1(id * 1.37);
        if (h < 0.3) continue;
        const d = k * PROP_STEP + hash1(id * 2.9) * 5;
        const x = side * (8.6 + hash1(id * 5.3) * 10);
        // The opening stretch keeps its right-hand groves low in the canyon, so the home vista
        // and the first seconds of a run look straight out at the Sky Conservatory.
        const vista = side > 0 && d > 12 && d < 150;
        const y = -4.5 + hash1(id * 7.7) * 5.5 - (vista ? 9 : 0);
        const s = (0.85 + hash1(id * 3.3) * 0.75) * (vista ? 0.8 : 1);
        const b = hash1(id * 9.1) < zoneMixAt(d) ? this.ruins : this.groves;
        b.put(x, y, D - d, s, s, s, h * 6.283);
      }
    }

    // Mesas, two ranks deep on each side; some carry a waterfall facing the path.
    const m0 = Math.floor((D - 80) / MESA_STEP);
    const m1 = Math.floor((D + VIEW) / MESA_STEP);
    for (let k = m0; k <= m1; k++) {
      for (let j = 0; j < 4; j++) {
        const id = k * 4 + j;
        const side = j & 1 ? 1 : -1;
        const farRank = j > 1;
        const h = hash1(id * 1.91);
        if (farRank && h < 0.35) continue;
        const d = k * MESA_STEP + hash1(id * 4.7) * 30;
        const x = side * (farRank ? 150 + hash1(id * 3.1) * 150 : 44 + hash1(id * 3.1) * 58);
        const s = farRank ? 1.8 + hash1(id * 6.1) * 1.6 : 0.9 + hash1(id * 6.1) * 0.9;
        const y = (farRank ? 6 : -10) + hash1(id * 8.9) * (farRank ? 40 : 26);
        const z = D - d;
        this.mesas.put(x, y, z, s, 1, s, h * 6.283);
        if (hash1(id * 12.7) > 0.62) {
          const w = 1.6 + hash1(id * 2.3) * 2.2;
          this.falls.put(x - side * 15.6 * s, y - 0.4, z, w, 90, w, side > 0 ? -Math.PI / 2 : Math.PI / 2);
        }
      }
    }

    const a0 = Math.floor((D - 40) / ARCH_STEP);
    const a1 = Math.floor((D + VIEW) / ARCH_STEP);
    for (let k = a0; k <= a1; k++) {
      if (k < 1) continue;
      const s = 1 + hash1(k * 3.9) * 0.25;
      this.arches.put((hash1(k * 6.3) - 0.5) * 6, 3.2, D - (k * ARCH_STEP + 60), s, s, 1.4, (hash1(k * 2.1) - 0.5) * 0.5);
    }

    // Clouds drift across the sky; a flock wheels over the canyon ahead.
    for (let i = 0; i < 14; i++) {
      const span = 3200;
      const x = ((((hash1(i * 3.3) * span + time * (3 + hash1(i * 1.7) * 4)) % span) + span) % span) - span / 2;
      const s = 46 + hash1(i * 5.9) * 70;
      this.clouds.put(x, 170 + hash1(i * 7.1) * 260, -700 - hash1(i * 9.7) * 1300, s, s * 0.8, s);
    }
    for (let i = 0; i < 9; i++) {
      const a = time * 0.22 + i * 0.21 + hash1(i) * 0.3;
      const r = 46 + (i % 3) * 5;
      const flap = Math.sin(time * 7 + i * 1.9);
      this.birds.put(-24 + Math.cos(a) * r, 15 + Math.sin(a * 2 + i) * 2 + (i % 4), -96 + Math.sin(a) * r * 0.55, 1.5, 1.5 * (0.25 + flap * 0.9), 1.5, -a);
    }
  }
}
