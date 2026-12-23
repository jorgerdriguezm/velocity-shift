// The models, regrouped by when they are needed.
//
// public/models/*.glb are the masters, one file per place, as the art scripts write them. A first visit does not want them in
// that order: the home page shows the garden up close and the rest of the island only from far off. This Vite plugin deals the
// same pieces out into packs by when the player can first see them, and hands the game the list (`virtual:packs`). Nothing is
// re-encoded: every piece's compressed geometry is copied byte for byte (tools/load/check.mjs compares them with the masters).
//
//   <base>stream/<hash>/models/<pack>.glb     the packs, and the explorer with small maps
//   <base>stream/<hash>/maps/<name>.jpg       her full-size maps: the very files inside public/models/explorer.glb
//   <base>stream/<hash>/first/<name>.webp     the largest of the garden's surfaces, small (see `first-maps.mjs`)
//
// The hash names the contents, so an old page never meets a new pack. `vite` serves them from memory, a build writes them.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MESHOPT, readGlb, viewOf, writeGlb } from './glb.mjs';

export const WORLD = ['walk7', 'flora7', 'props7', 'gallery7', 'valley7', 'cross7', 'garden7', 'terrace7', 'house7', 'rotunda7', 'tree7', 'garden', 'gear', 'crossing', 'bridge', 'fork', 'terrace', 'glasshouse', 'spillway'];
const FIRST = 'src/graphics/first';
const all = () => true;

/** Which pack a piece travels in: the first rule that takes it. `home` is all the home page shows; the rest follow in this order. */
export const PLAN = [
  {
    pack: 'home',
    takes: {
      // The orchard she stands in: full detail as far as the root walls, the gate and what stands beyond it a level down.
      garden7: (n) => /^(Tree_(Trunk|Canopy|SHADOW)|RootWall_A|Awning|StepBeds|PottingBench|RootedTree_.|Border7_.|Terrace7_.|RillRail|Fern_.|FlowerBed_A|Shrub_Jade_.)(_LOD0)?$/.test(n) || /^(RootWall_B|ExitGate|Border7_.|Terrace7_.|RillRail)_LOD1$/.test(n),
      walk7: (n) => n.startsWith('GardenDeck_'),
      props7: (n) => n === 'SunCoin_LOD0',
      gear: all,
      // (Laid once, when the game starts, so they have to be here by then: 77 kB together.)
      gallery7: (n) => /^(WalkTile|CausewayTile)_LOD0$/.test(n),
      // The trees by the walk; the gorge, its cliffs and its towers as they look from the orchard: their far levels.
      valley7: (n) => /^((Bloom7_A|Cypress7|Shrub7_.)_LOD[012]|(Oak7_.|Pine7)_LOD[12]|Bloom7_B_LOD2|(Bloom7_A|Cypress7|Shrub7_.|Pine7)_SHADOW|(Cliff7|RockTower|RockFoot|Ledge|Shelf7)_._LOD2|Ridge7_.)$/.test(n),
      // The aqueduct and its wheel, seen between the gate's posts from 170 m.
      cross7: (n) => /^((LiftWheel|LiftWheelFrame|LiftFlume|AqBayHero)_LOD1|(AqBay1[48]|AqTower|AqPier|AqEnd|AqSpillway|FallPool7)_LOD2|AqFall\d\d_LOD[12]|ViaBay7_LOD[012]|Blooms_.*|Buds_.*)$/.test(n),
      crossing: (n) => n === 'LiftPool_LOD1',
      // The terrace's edge, across the gorge.
      terrace7: (n) => /^((LandingFace|CanopyTree|Planter|Channel|ChannelEnd|Balustrade7|TerraceBed7_.|Citrus7)_LOD2|PlanterWater_LOD0|BroadLeaf_A_LOD1)$/.test(n),
    },
  },
  {
    // Everything as far as the landing, and every deck and obstacle of the course. No run begins before this and `terrace` are in.
    // (The rock of the gorge comes with its middle level; its nearest follows in `valley`.)
    pack: 'course',
    takes: {
      garden7: all,
      walk7: all,
      props7: all,
      garden: all,
      crossing: all,
      bridge: all,
      fork: all,
      cross7: all,
      gallery7: (n) => n === 'BounceCap_LOD0',
      valley7: (n) => !/^(Spire7|Mesa7)_.$|^(Cliff7|RockTower|RockFoot|Ledge)_._LOD0$/.test(n),
    },
  },
  { pack: 'terrace', takes: { terrace7: all, terrace: all } },
  {
    // The glasshouse, outside and in, and all that grows there. The heaviest of its nearest levels follow in `inside`.
    pack: 'glasshouse',
    takes: {
      glasshouse: all,
      house7: all,
      flora7: all,
      gallery7: all,
      tree7: (n) => n !== 'CradleTree_LOD0',
      rotunda7: (n) => !/^(Shell_(Rotunda|Cistern)|EstateIn_.|EstateOut|GalleryWheel)_LOD0$/.test(n),
    },
  },
  // The water garden's own, and the canyon beyond.
  { pack: 'spillway', takes: { spillway: all, valley7: (n) => /^(Spire7|Mesa7)_/.test(n) } },
  // The gorge's rock from close by.
  { pack: 'valley', takes: { valley7: all } },
  // The glasshouse from within: until this lands its next level stands in.
  { pack: 'inside', takes: { rotunda7: all, tree7: all } },
];

const rootNodes = (g) => g.json.scenes[g.json.scene ?? 0].nodes.map((i) => ({ i, name: g.json.nodes[i].name }));

/**
 * One GLB out of whole nodes of others: indices are renumbered, every buffer view is copied as it is. (A meshopt view says where
 * its packed bytes lie and, in a second buffer that exists only as a size, where they would be unpacked.)
 */
export function gather(sources) {
  const out = { asset: { version: '2.0', generator: 'velocity-shift packs' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }] };
  const used = new Set();
  const required = new Set();
  const chunks = [];
  let at = 0;
  let loose = 0;
  const push = (list, item) => (out[list] ??= []).push(item) - 1;
  for (const { glb, nodes } of sources) {
    const { json } = glb;
    for (const e of json.extensionsUsed ?? []) used.add(e);
    for (const e of json.extensionsRequired ?? []) required.add(e);
    const memo = new Map();
    const once = (kind, i, make) => {
      const k = `${kind}${i}`;
      if (!memo.has(k)) memo.set(k, make());
      return memo.get(k);
    };
    const bytes = (data, rest = {}) => {
      const v = push('bufferViews', { ...rest, buffer: 0, byteOffset: at, byteLength: data.length });
      const fill = (4 - (data.length % 4)) % 4;
      chunks.push(data, Buffer.alloc(fill));
      at += data.length + fill;
      return v;
    };
    const view = (i) =>
      once('view', i, () => {
        const { buffer: _b, byteOffset: _o, byteLength, ...rest } = json.bufferViews[i];
        const v = bytes(viewOf(glb, i), rest);
        const packed = rest.extensions?.[MESHOPT];
        if (!packed) return v;
        const made = out.bufferViews[v];
        out.bufferViews[v] = { ...made, buffer: 1, byteOffset: loose, byteLength, extensions: { [MESHOPT]: { ...packed, buffer: 0, byteOffset: made.byteOffset } } };
        loose += byteLength + ((4 - (byteLength % 4)) % 4);
        return v;
      });
    const accessor = (i) =>
      once('acc', i, () => {
        const a = { ...json.accessors[i] };
        if (a.sparse) throw new Error('sparse accessors are not handled');
        if (a.bufferView !== undefined) a.bufferView = view(a.bufferView);
        return push('accessors', a);
      });
    const image = (i) =>
      once('img', i, () => {
        const im = json.images[i];
        return push('images', { ...im, bufferView: view(im.bufferView) });
      });
    const texture = (i) =>
      once('tex', i, () => {
        const t = { ...json.textures[i] };
        if (t.source !== undefined) t.source = image(t.source);
        if (t.sampler !== undefined) t.sampler = once('smp', t.sampler, () => push('samplers', { ...json.samplers[json.textures[i].sampler] }));
        return push('textures', t);
      });
    /** Every `…Texture: { index }` inside a material, extensions included. */
    const retex = (o) => {
      if (Array.isArray(o)) return o.map(retex);
      if (!o || typeof o !== 'object') return o;
      return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, /Texture$/.test(k) && v && typeof v.index === 'number' ? { ...v, index: texture(v.index) } : retex(v)]));
    };
    const material = (i) => once('mat', i, () => push('materials', retex(json.materials[i])));
    const mesh = (i) =>
      once('mesh', i, () => {
        const m = structuredClone(json.meshes[i]);
        for (const p of m.primitives) {
          if (p.targets) throw new Error('morph targets are not handled');
          for (const k of Object.keys(p.attributes)) p.attributes[k] = accessor(p.attributes[k]);
          if (p.indices !== undefined) p.indices = accessor(p.indices);
          if (p.material !== undefined) p.material = material(p.material);
          const d = p.extensions?.KHR_draco_mesh_compression;
          if (d) d.bufferView = view(d.bufferView);
        }
        return push('meshes', m);
      });
    const node = (i) => {
      const n = structuredClone(json.nodes[i]);
      if (n.skin !== undefined || n.camera !== undefined) throw new Error('skins and cameras are not handled');
      if (n.mesh !== undefined) n.mesh = mesh(n.mesh);
      if (n.children) n.children = n.children.map(node);
      return push('nodes', n);
    };
    for (const i of nodes) out.scenes[0].nodes.push(node(i));
  }
  if (used.size) out.extensionsUsed = [...used];
  if (required.size) out.extensionsRequired = [...required];
  out.buffers[0].byteLength = at;
  if (loose) out.buffers.push({ byteLength: loose, extensions: { [MESHOPT]: { fallback: true } } });
  return writeGlb(out, Buffer.concat(chunks));
}

/** The explorer exactly as she is, but for the size of her maps. */
function withSmallMaps(glb, small) {
  const json = structuredClone(glb.json);
  const swap = new Map(json.images.map((im) => [im.bufferView, small(im.name)]));
  const chunks = [];
  let at = 0;
  json.bufferViews.forEach((v, i) => {
    const data = swap.get(i) ?? viewOf(glb, i);
    const fill = (4 - (data.length % 4)) % 4;
    chunks.push(data, Buffer.alloc(fill));
    v.byteOffset = at;
    v.byteLength = data.length;
    at += data.length + fill;
  });
  for (const im of json.images) if (swap.get(im.bufferView)) im.mimeType = 'image/webp';
  json.buffers[0].byteLength = at;
  return writeGlb(json, Buffer.concat(chunks));
}

export function makePacks(root = process.cwd()) {
  const load = (f) => readGlb(join(root, 'public/models', `${f}.glb`));
  const small = (name) => {
    const f = join(root, FIRST, `${name}.webp`);
    return existsSync(f) ? readFileSync(f) : null;
  };
  const files = new Map();
  const packs = [];
  const world = WORLD.map((f) => ({ f, glb: load(f) }));
  const taken = new Set();
  for (const { pack, takes } of PLAN) {
    const sources = [];
    const names = [];
    for (const { f, glb } of world) {
      const mine = rootNodes(glb).filter(({ name }) => !taken.has(name) && takes[f]?.(name));
      if (!mine.length) continue;
      mine.forEach(({ name }) => (taken.add(name), names.push(name)));
      sources.push({ glb, nodes: mine.map((n) => n.i) });
    }
    const body = gather(sources);
    files.set(`models/${pack}.glb`, body);
    packs.push({ pack, file: `models/${pack}.glb`, bytes: body.length, nodes: names });
  }
  const names = world.flatMap(({ glb }) => rootNodes(glb).map((n) => n.name));
  const twice = names.filter((n, i) => names.indexOf(n) !== i);
  if (twice.length) throw new Error(`packs: in two files at once: ${twice.join(', ')}`);
  const lost = names.filter((n) => !taken.has(n));
  if (lost.length) throw new Error(`packs: no pack takes ${lost.join(', ')}`);

  const her = load('explorer');
  const first = withSmallMaps(her, small);
  files.set('models/explorer.glb', first);
  const maps = her.json.images.map((im) => {
    const data = viewOf(her, im.bufferView);
    const file = `maps/${im.name}.${im.mimeType === 'image/png' ? 'png' : 'jpg'}`;
    files.set(file, data);
    return { name: im.name, file, bytes: data.length, type: im.mimeType };
  });
  // Surfaces that open smaller than they are (`first-maps.mjs`); the full ones are fetched where they lie.
  const opening = {};
  for (const f of readdirSync(join(root, FIRST, 'p7')).filter((f) => f.endsWith('.webp'))) {
    const body = readFileSync(join(root, FIRST, 'p7', f));
    files.set(`first/${f}`, body);
    opening[f.replace('.webp', '')] = { file: `first/${f}`, bytes: body.length };
  }
  const hash = createHash('sha256');
  for (const [k, v] of files) hash.update(k).update(v);
  const dir = `stream/${hash.digest('hex').slice(0, 10)}/`;
  // (What else the home page fetches, for an honest figure on the loading card.)
  const sizes = Object.fromEntries(Object.values(opening).map((o) => [o.file, o.bytes]));
  for (const d of ['textures', 'textures/p7', 'textures/glider', 'models'])
    for (const f of readdirSync(join(root, 'public', d))) if (/\.(webp|glb)$/.test(f)) sizes[`${d}/${f}`] = statSync(join(root, 'public', d, f)).size;
  return { dir, files, index: { dir, packs, explorer: { file: 'models/explorer.glb', bytes: first.length }, maps, first: opening, sizes } };
}

export function packs() {
  const ID = 'virtual:packs';
  let root = process.cwd();
  let made = null;
  const get = () => (made ??= makePacks(root));
  return {
    name: 'vs-packs',
    configResolved(c) {
      root = c.root;
    },
    resolveId: (id) => (id === ID ? `\0${ID}` : null),
    load: (id) => (id === `\0${ID}` ? `export default ${JSON.stringify(get().index)}` : null),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/(stream\/[0-9a-f]+\/)([\w/.]+)$/.exec((req.url ?? '').split('?')[0]);
        const body = m && m[1] === get().dir ? get().files.get(m[2]) : null;
        if (!body) return next();
        res.setHeader('Content-Type', m[2].endsWith('.glb') ? 'model/gltf-binary' : m[2].endsWith('.webp') ? 'image/webp' : 'image/jpeg');
        res.setHeader('Content-Length', body.length);
        res.end(body);
      });
    },
    generateBundle() {
      for (const [f, source] of get().files) this.emitFile({ type: 'asset', fileName: get().dir + f, source });
    },
    // The two files the home page waits longest for start with the page itself, not after its code.
    transformIndexHtml(_html, ctx) {
      if (ctx.server) return [];
      return ['models/home.glb', 'models/explorer.glb'].map((f) => ({ tag: 'link', attrs: { rel: 'preload', as: 'fetch', crossorigin: 'anonymous', href: `./${get().dir}${f}` }, injectTo: 'head' }));
    },
  };
}
