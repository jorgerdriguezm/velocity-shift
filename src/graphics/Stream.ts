import index from 'virtual:packs';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { ImageLoader, Texture } from 'three';

export { index as packIndex };

const BASE = import.meta.env.BASE_URL;
/** Under the packs' own folder (see `tools/load/packs.mjs`). */
export const packUrl = (file: string): string => `${BASE}${index.dir}${file}`;

/**
 * The older models are Draco-compressed (about a third of the plain size), Phase 7's with meshopt. three's loader carries its own decoder (Google Draco,
 * Apache-2.0): the bundler emits the WebAssembly build next to the game's code and the loader fetches it from there, whatever
 * base path the game is hosted under. One decoder for every file, asked for before the first of them is here.
 */
let decoder: DRACOLoader | null = null;
export function draco(): DRACOLoader {
  if (!decoder) {
    decoder = new DRACOLoader();
    decoder.preload();
  }
  return decoder;
}
/** Everything is in: the decoder's workers can go. */
export function dropDraco(): void {
  decoder?.dispose();
  decoder = null;
}

export const parseGlb = (buf: ArrayBuffer): Promise<GLTF> => new GLTFLoader().setDRACOLoader(draco()).setMeshoptDecoder(MeshoptDecoder).parseAsync(buf, '');

/** The GLB magic, "glTF": a dev server answers a missing file with index.html. */
export const isGlb = (buf: ArrayBuffer): boolean => buf.byteLength >= 12 && new DataView(buf).getUint32(0, true) === 0x46546c67;

/** A line that drops for a moment is asked again; a file that is not there is not. */
const AGAIN = [700, 2000, 5000, 9000];
const wait = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

/** What one stage of the loading waits for, in bytes, and how much of it is here. */
export class Meter {
  private want = 0;
  private got = 0;
  private ahead = 0;
  onChange: ((share: number) => void) | null = null;
  /** Called once, when all of it is here. */
  onFull: (() => void) | null = null;

  /** (`foreseen`: these bytes were announced by `foresee`.) */
  expect(bytes: number, foreseen = false): void {
    this.want += bytes;
    if (foreseen) this.ahead = Math.max(0, this.ahead - bytes);
  }

  /** Bytes that will be expected later on: in the share from the start, so that it never runs backwards. */
  foresee(bytes: number): void {
    this.ahead += bytes;
  }

  add(bytes: number): void {
    this.got += bytes;
    this.onChange?.(this.share);
    if (this.got >= this.want && this.onFull) {
      const f = this.onFull;
      this.onFull = null;
      f();
    }
  }

  /** Bytes in, and bytes in all. */
  get here(): number {
    return this.got;
  }

  get whole(): number {
    return this.want;
  }

  get share(): number {
    const all = this.want + this.ahead;
    return all > 0 ? Math.min(1, Math.max(0, this.got / all)) : 0;
  }
}

/** What has come down the line lately, and the time it took while anything was coming: both fade over some ten seconds. */
const FADE_MS = 10000;
const lately = { bytes: 0, ms: 0, at: 0, open: 0 };
function tally(n: number): void {
  const now = performance.now();
  if (lately.open > 0) {
    const dt = now - lately.at;
    const k = Math.exp(-dt / FADE_MS);
    lately.bytes = lately.bytes * k + n;
    lately.ms = lately.ms * k + dt;
  }
  lately.at = now;
}
/** Bytes a second the line has given lately. */
export function pace(): number {
  tally(0);
  return (lately.bytes / Math.max(1, lately.ms)) * 1000;
}

/** Download a file whole, counting it as it comes. Throws when it cannot be had. */
export async function download(url: string, meter?: Meter): Promise<ArrayBuffer> {
  for (let n = 0; ; n++) {
    let got = 0;
    let gone = false;
    tally(0);
    lately.open++;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        gone = res.status >= 400 && res.status < 500;
        throw new Error(`HTTP ${res.status}`);
      }
      if (!res.body) return await res.arrayBuffer();
      const chunks: Uint8Array[] = [];
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        tally(value.length);
        meter?.add(value.length);
      }
      const out = new Uint8Array(got);
      let at = 0;
      for (const c of chunks) {
        out.set(c, at);
        at += c.length;
      }
      return out.buffer;
    } catch (err) {
      meter?.add(-got);
      if (gone || n >= AGAIN.length) throw err;
      await wait(AGAIN[n]);
    } finally {
      tally(0);
      lately.open--;
    }
  }
}

type Picture = ImageBitmap | HTMLImageElement;

/** Whether the browser turns a picture over as it decodes it (asked once, with a picture two pixels tall). */
let turns: Promise<boolean> | null = null;
const canTurn = (): Promise<boolean> =>
  (turns ??= (async () => {
    try {
      const c = document.createElement('canvas');
      [c.width, c.height] = [1, 2];
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.fillStyle = '#f00';
      g.fillRect(0, 0, 1, 1);
      const b = await createImageBitmap(c, { imageOrientation: 'flipY' });
      g.clearRect(0, 0, 1, 2);
      g.drawImage(b, 0, 0);
      b.close();
      return g.getImageData(0, 0, 1, 1).data[3] === 0;
    } catch {
      return false;
    }
  })());

/** A picture ready for a texture with this `flipY`: decoded off the main thread where the browser can. */
export async function decode(blob: Blob, flipY: boolean): Promise<Picture> {
  if (await canTurn()) return createImageBitmap(blob, { ...(flipY ? { imageOrientation: 'flipY' as const } : {}), premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const url = URL.createObjectURL(blob);
  try {
    return await new ImageLoader().loadAsync(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A texture of one of the files `sizes` lists (from `url`), counted as it comes and asked for again when the line drops. */
export async function picture(file: string, url: string, flipY: boolean, meter: Meter): Promise<Texture> {
  const bytes = index.sizes[file] ?? 0;
  meter.expect(bytes);
  try {
    const t = new Texture(await decode(new Blob([await download(url, meter)], { type: 'image/webp' }), flipY));
    t.flipY = flipY;
    t.needsUpdate = true;
    return t;
  } catch (err) {
    // Done with, all the same: nothing waits for it.
    meter.add(bytes);
    throw err;
  }
}

/** Change the picture behind textures that share one: they stay the textures they are, on every material that wears them. */
export function repaint(list: Texture[], now: Picture, upload: (t: Texture) => void): void {
  const was = list[0].source.data as Picture | HTMLCanvasElement;
  for (const t of list) t.dispose();
  for (const s of new Set(list.map((t) => t.source))) s.data = now;
  for (const t of list) {
    t.needsUpdate = true;
    upload(t);
  }
  if ('close' in was) was.close();
}

/** Room for a frame between two pictures. */
export const breath = (): Promise<void> => new Promise((ok) => setTimeout(ok, 40));
