import { CanvasTexture, Color, DataTexture, LinearMipmapLinearFilter, RedFormat, RepeatWrapping, SRGBColorSpace, Vector2, Vector3, type MeshStandardMaterial, type Texture } from 'three';
import { Leaves, Shade, TRI, type TriName } from '../render/CurvedWorld';
import { CloudMap } from '../world/Sky';
import { breath, decode, download, packIndex, packUrl, picture, repaint, type Meter } from './Stream';

/**
 * Phase 7: the surfaces of the Hanging Gardens (`public/textures/p7/`, drawn by `art/gardens/tex.mjs`). Each set is a
 * colour, a normal and a mask (occlusion, roughness, metal) image. They load with v running up, on UVs in metres.
 *
 * The whole island takes them, not only what Phase 7 modelled: a wall built in Phase 4 and a pier built now are cut from
 * the same limestone, and the code-built cliffs and crowns (which have no UVs) take theirs projected along the world axes.
 */
export const SETS7 = ['honed', 'ashlar', 'rock', 'bark', 'oak', 'tile', 'gilt', 'enamel', 'leafmass', 'meadow'] as const;
export type SetName = (typeof SETS7)[number];
/** Average colour of each set (sRGB): what a palette colour is measured against, so a tint stays the surface's mean. */
const MEAN: Record<SetName, number> = { honed: 0xe5dac6, ashlar: 0xe6dac2, rock: 0xa9997e, bark: 0x957861, oak: 0x714a2f, tile: 0x378e84, gilt: 0xfbf1db, enamel: 0xffffff, leafmass: 0x62933f, meadow: 0x648735 };
/** Metres one repeat covers. */
const SIZE: Record<SetName, [number, number]> = { honed: [2.4, 2.4], ashlar: [3.2, 3.2], rock: [7, 7], bark: [1.6, 1.6], oak: [1.2, 1.2], tile: [0.6, 0.6], gilt: [0.9, 0.9], enamel: [2, 1], leafmass: [2.6, 2.6], meadow: [3.4, 3.4] };

export interface Surface7 {
  c: Texture;
  n: Texture;
  m: Texture;
}
export type Surfaces = Partial<Record<SetName, Surface7>>;

/**
 * Pictures that are not here at full size yet: where each is, and every texture that shows it (a surface repeats at several
 * sizes, and those copies share one picture). The largest open at half their size or less, so the home page need not wait
 * for them (`tools/load/first-maps.mjs`); from its distance the difference is hard to find.
 */
const later: { file: string; list: Texture[] }[] = [];

/** A texture that is only wanted further on: clear until its picture comes. */
export function blank(file: string): Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 4;
  t.minFilter = LinearMipmapLinearFilter;
  t.flipY = false;
  t.colorSpace = SRGBColorSpace;
  later.push({ file: `textures/${file}`, list: [t] });
  return t;
}

/** Fetch the full pictures and put each behind its textures, one at a time so that no frame carries them all. */
export async function sharpenGardens(upload: (t: Texture) => void): Promise<void> {
  const all = later.splice(0);
  await Promise.all(
    all.map(async ({ file, list }) => {
      try {
        const body = await download(`${import.meta.env.BASE_URL}${file}`);
        const now = await decode(new Blob([body], { type: 'image/webp' }), list[0].flipY);
        await (turn = turn.then(breath));
        repaint(list, now, upload);
      } catch (err) {
        // The small one stays.
        console.warn(`[assets] ${file} could not be loaded (${(err as Error).message})`);
      }
    }),
  );
}
let turn: Promise<void> = Promise.resolve();

export async function loadGardens(meter: Meter, anisotropy: number, problem: (s: string) => void): Promise<Surfaces> {
  const base = `${import.meta.env.BASE_URL}textures/p7/`;
  const one = async (file: string, o: { srgb?: boolean; wrap?: boolean; one?: boolean; anis?: number } = {}): Promise<Texture | null> => {
    try {
      const small = packIndex.first[file];
      const t = small ? await picture(small.file, packUrl(small.file), true, meter) : await picture(`textures/p7/${file}.webp`, `${base}${file}.webp`, true, meter);
      if (small) later.push({ file: `textures/p7/${file}.webp`, list: [t] });
      if (o.wrap !== false) t.wrapS = t.wrapT = RepeatWrapping;
      t.anisotropy = o.anis ?? anisotropy;
      t.minFilter = LinearMipmapLinearFilter;
      if (o.srgb) t.colorSpace = SRGBColorSpace;
      if (o.one) t.format = RedFormat;
      return t;
    } catch {
      problem(`surface ${file}.webp is missing: what uses it is drawn plain`);
      return null;
    }
  };
  const out: Surfaces = {};
  await Promise.all([
    ...SETS7.map(async (k) => {
      const [c, n, m] = await Promise.all([one(`${k}_c`, { srgb: true }), one(`${k}_n`), one(`${k}_m`)]);
      if (!c || !n || !m) return;
      out[k] = { c, n, m };
      if (k in TRI) {
        const t = TRI[k as TriName];
        t.c.value = c;
        t.n.value = n;
        const q = new Color(MEAN[k]);
        t.k.value.set(1 / q.r, 1 / q.g, 1 / q.b);
        t.on.value = 1;
      }
    }),
    one('flora_c', { srgb: true, wrap: false }).then((t) => t && (Leaves.c.value = t)),
    one('flora_n', { wrap: false, anis: 1 }).then((t) => t && (Leaves.n.value = t)),
    one('flora_a', { wrap: false, one: true }).then((t) => t && (Leaves.a.value = t)),
    one('shade', { one: true, anis: 2 }).then((t) => t && (Shade.map.value = t)),
    one('clouds', { anis: 1 }).then((t) => t && (CloudMap.value = t)),
    one('water', { anis: 2 }).then((t) => t && (Leaves.water.value = t)),
    one('foam', { anis: 2 }).then((t) => t && (Leaves.foam.value = t)),
  ]);
  return out;
}

const cache = new Map<string, Texture>();
/**
 * Put a set on a material. `tint` is the colour the surface should average to (null leaves the set's own colour);
 * `size` scales its repeat; `flip` for UVs whose v runs down.
 */
export function dress(mat: MeshStandardMaterial, sets: Surfaces, name: SetName, o: { tint?: number | null; size?: number; normal?: number; rough?: number; metal?: number; colour?: boolean } = {}): MeshStandardMaterial {
  const s = sets[name];
  if (!s) return mat;
  const k = o.size ?? 1;
  const rep = (t: Texture, kind: string): Texture => {
    const id = `${name}${kind}${k}`;
    let c = cache.get(id);
    if (!c) {
      c = t.clone();
      later.find((l) => l.list[0] === t)?.list.push(c);
      c.repeat.set(1 / (SIZE[name][0] * k), 1 / (SIZE[name][1] * k));
      c.needsUpdate = true;
      cache.set(id, c);
    }
    return c;
  };
  if (o.colour !== false) {
    mat.map = rep(s.c, 'c');
    if (o.tint != null) {
      const a = new Color(o.tint);
      const m = new Color(MEAN[name]);
      mat.color.setRGB(a.r / m.r, a.g / m.g, a.b / m.b);
    } else mat.color.set(0xffffff);
  } else if (o.tint != null) mat.color.set(o.tint);
  mat.normalMap = rep(s.n, 'n');
  const q = o.normal ?? 1;
  mat.normalScale = new Vector2(q, q);
  mat.roughnessMap = rep(s.m, 'm');
  mat.roughness = o.rough ?? 1;
  if (o.metal !== undefined) {
    mat.metalnessMap = mat.roughnessMap;
    mat.metalness = o.metal;
  }
  return mat;
}

export const white = (): Texture => {
  const t = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
};
export const UP = new Vector3(0, 1, 0);
