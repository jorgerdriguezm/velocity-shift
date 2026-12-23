import type { Object3D, Texture } from 'three';
import { loadExplorer, type ExplorerAsset } from './ExplorerLoader';
import { loadGlider, SAILS, type GliderAsset } from './GliderLoader';
import { sharpenGardens } from './Gardens';
import { draco, download, pace, dropDraco, Meter, packIndex, packUrl } from './Stream';
import { loadSunwaterKit, type KitPack, type SunwaterKit } from './SunwaterKit';

export type { ExplorerAsset } from './ExplorerLoader';

/** From here on (m) the water gate and the rest of the glasshouse have to be there; about how fast she runs (m/s); time to stand it up (s). */
const GATE_AT = 372;
const RUN_PACE = 16;
const STAND_S = 2.5;

/** What has to be here, besides the orchard and herself, before a home page staged at `start` metres can be shown. */
const around = (start: number): readonly KitPack[] => (start >= GATE_AT ? ['terrace', 'glasshouse', 'spillway', 'course'] : start > 0 ? ['terrace', 'course'] : []);

/** Where what has landed is stood up: the running game. */
export interface Stage {
  /** Settles when it stands and can be drawn without a stall. */
  arrived(): Promise<void>;
  upload(t: Texture): void;
}

/**
 * Everything the game downloads, in three helpings:
 *
 *   1. `loadFirst`  the hero and the garden: what the home page shows. The page opens on it.
 *   2. `follow`     behind the home page, the way as far as the terrace. `ready` settles then: a run may begin.
 *   3. (goes on)    the glasshouse and the spillway, the surfaces at full size, the valley's rock from close by, the glasshouse
 *                   from within, her full-size maps. `settled`: all of it. (What would be missing comes before what would be finer.)
 *
 * Every part is optional at run time: what cannot be had is reported and played without.
 */
export class AssetManager {
  explorer: ExplorerAsset | null = null;
  kit: SunwaterKit | null = null;
  /** The Canopy Glide wing (Phase 5 glider round). */
  glider: GliderAsset | null = null;
  /** Development only: the aqueduct study supplied with the brief, for comparison (`?sunwater=study`). */
  study: Object3D | null = null;

  /** How much of what the home page needs is here, and of what a run needs. */
  readonly first = new Meter();
  readonly way = new Meter();
  /** The glasshouse and what is in it. */
  readonly house = new Meter();
  private houseStands = false;
  readonly ready: Promise<void>;
  readonly settled: Promise<void>;
  private isReady!: () => void;
  private isSettled!: () => void;
  private sharp: Promise<void> | null = null;
  private upload: (t: Texture) => void = () => {};

  constructor() {
    this.ready = new Promise((ok) => (this.isReady = ok));
    this.settled = new Promise((ok) => (this.isSettled = ok));
  }

  /**
   * `start`: where the home page is staged. An Expedition to continue stands by the wheel, or at the door of the glasshouse, and
   * the page waits for what stands there as well.
   */
  async loadFirst(start: number): Promise<void> {
    const far = around(start);
    draco();
    // The line is never left idle: the next file is asked for when the last byte of this helping is in, before any of it is read.
    this.first.onFull = () => this.begin(far);
    for (const p of packIndex.packs) if (far.includes(p.pack)) this.first.foresee(p.bytes);
    const first = Promise.all([loadExplorer(this.first), loadSunwaterKit(this.first), loadStudy(), loadGlider(this.first)]);
    this.hands = first.then(() => undefined);
    [this.explorer, this.kit, this.study, this.glider] = await first;
    this.begin(far);
    for (const p of far) {
      await this.kit.take(p, false, undefined, this.body.get(p));
      this.body.delete(p);
    }
    this.kit.complete = far.includes('glasshouse');
  }

  /** Bytes that may still be on their way when a run from `start` metres begins, at the pace of the line: they come before she does. */
  private spare(start: number): number {
    return Math.max(0, (GATE_AT - start) / RUN_PACE - STAND_S) * pace();
  }

  /**
   * Whether a run from `start` metres can begin. The glasshouse may still be coming, as long as it will stand before she gets
   * there: on a very slow line she used to run into an empty lawn, with gates that nobody could see.
   */
  inTime(start: number): boolean {
    return this.houseStands || (start < GATE_AT && this.house.whole > 0 && this.house.whole - this.house.here <= this.spare(start));
  }

  /** How much of what such a run waits for is here. */
  toGo(start: number): number {
    const extra = this.houseStands ? 0 : Math.max(0, this.house.whole - this.spare(start));
    const all = this.way.whole + extra;
    return all > 0 ? Math.min(1, (this.way.here + Math.min(extra, this.house.here)) / all) : 0;
  }

  private hands: Promise<void> = Promise.resolve();
  private readonly body = new Map<KitPack, Promise<ArrayBuffer>>();
  private sails: Promise<void> = Promise.resolve();
  private surfaces: Promise<void> = Promise.resolve();
  private maps: Promise<void> = Promise.resolve();

  /**
   * Ask for the rest, one file after another in the order the player meets them, so that the nearest never waits for the
   * farthest. What comes in is held until `follow` stands it up.
   */
  private begin(far: readonly KitPack[]): void {
    if (this.body.size) return;
    this.first.onFull = null;
    let line: Promise<unknown> | null = null;
    const next = (pack: KitPack, meter?: Meter): void => {
      const { file, bytes } = packIndex.packs.find((p) => p.pack === pack)!;
      meter?.expect(bytes, meter === this.first);
      const get = (): Promise<ArrayBuffer> => download(packUrl(file), meter);
      const body = line ? line.then(get) : get();
      line = body.catch(() => undefined);
      this.body.set(pack, body);
    };
    for (const p of far) next(p, this.first);
    for (const p of ['course', 'terrace'] as const) if (!far.includes(p)) next(p, this.way);
    for (const f of SAILS) this.way.expect(packIndex.sizes[f]);
    line = this.sails = line!
      .then(() => this.hands)
      .then(() => this.glider?.paint((t) => this.upload(t), this.way))
      .catch(() => undefined);
    for (const p of ['glasshouse', 'spillway'] as const) if (!far.includes(p)) next(p, this.house);
    line = this.surfaces = line!.then(() => this.hands).then(() => sharpenGardens((t) => this.upload(t)));
    next('valley');
    next('inside');
    this.maps = line!.then(() => this.hands).then(() => this.sharpen());
  }

  /**
   * Stand up what comes in, on a `stage`: `arrived` builds what has just landed, `upload` hands a picture to the graphics card
   * ahead of its first use.
   */
  async follow(stage: Stage): Promise<void> {
    const kit = this.kit!;
    this.upload = stage.upload;
    const stand = async (pack: KitPack): Promise<void> => {
      const body = this.body.get(pack);
      if (!body) return;
      await kit.take(pack, true, undefined, body);
      this.body.delete(pack);
      await stage.arrived();
    };
    await stand('course');
    await stand('terrace');
    await this.sails;
    // (Staged at its door, the glasshouse was built with the rest of the island, before the page opened.)
    this.houseStands = kit.complete;
    this.isReady();
    await stand('glasshouse');
    await stand('spillway');
    kit.complete = true;
    await stage.arrived();
    this.houseStands = true;
    await this.surfaces;
    await stand('valley');
    await stand('inside');
    await this.maps;
    dropDraco();
    this.isSettled();
  }

  /** Her full-size maps: in their turn, or at once when the player goes to look at her up close. */
  sharpen(): Promise<void> {
    return (this.sharp ??= this.explorer?.sharpen?.(this.upload) ?? Promise.resolve());
  }
}

/**
 * The supplied study lives in art/reference/, which is never copied into a build: the dev server
 * serves it from the project root, a production build has no such file and never asks for it.
 */
async function loadStudy(): Promise<Object3D | null> {
  if (!import.meta.env.DEV) return null;
  const q = new URLSearchParams(location.search).get('sunwater');
  if (q !== 'study' && q !== '1') return null;
  try {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const { scene } = await new GLTFLoader().loadAsync('/art/reference/Sunwater.glb');
    scene.name = 'SunwaterStudy';
    scene.traverse((o) => {
      o.castShadow = true;
      o.receiveShadow = true;
    });
    console.info('[assets] ?sunwater=study: showing the supplied aqueduct study in place of the shipped arcade');
    return scene;
  } catch (error) {
    console.warn('[assets] Could not load the Sunwater study from art/reference/.', error);
    return null;
  }
}
