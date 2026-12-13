// Validate every exported model by loading it through Three.js (the same GLTFLoader the game uses,
// in a real browser) and checking what arrived — not what the generator meant to write.
//
//   node tools/validate-assets.mjs [--out shots/sunwater/evidence/assets.json]
//
// Checks, per GLB in public/models/:
//   loads; no failed requests; finite positions and UVs; unit normals; indices in range; textures resolve;
//   level-of-detail families (Name_LOD0/1/2, Name_SHADOW) get lighter as they go; pivots and bounds reported;
//   every piece the game places (the names in src/world/World.ts) exists in the kit;
//   the hero is 1.5 m tall with feet on Y = 0 and carries Idle / Run / Jump / Fall / Roll / Glide;
//   the manifest fragment written by the generator matches the file (bytes, triangles).
// Exit code 1 on any error. Warnings do not fail the run.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, parseArgs, serveDist } from './lib/harness.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = parseArgs(process.argv.slice(2), {});
const MODELS = join(ROOT, 'public/models');
const files = readdirSync(MODELS).filter((f) => f.endsWith('.glb')).sort();

// The contract: every kit piece the world asks for by name.
const worldSrc = readFileSync(join(ROOT, 'src/world/World.ts'), 'utf8');
const wanted = new Set([...worldSrc.matchAll(/(?:st\.prop|section)\(\s*[`']([A-Za-z0-9_]+)[`']/g)].map((m) => m[1]));
for (const m of worldSrc.matchAll(/\[((?:'[A-Za-z0-9_]+',?\s*)+)\]\.map\(\(n\) => st\.prop/g)) for (const n of m[1].matchAll(/'([A-Za-z0-9_]+)'/g)) wanted.add(n[1]);
for (const s of ['Nave', 'Rotunda', 'WingL', 'WingR', 'Cistern']) {
  wanted.delete(s);
  wanted.add(`Shell_${s}`);
  if (s !== 'Cistern') wanted.add(`Glass_${s}`);
}
for (let i = 0; i < 8; i++) wanted.add(`Petal_0${i}`);
const HERO_CLIPS = ['Idle', 'Run', 'Jump', 'Fall', 'Roll', 'Glide'];

const server = await serveDist(ROOT, { base: '/' });
const browser = await launch();
const page = await browser.newPage();
const failed = [];
page.on('requestfailed', (r) => failed.push(r.url()));
page.on('response', (r) => r.status() >= 400 && !r.url().endsWith('favicon.ico') && failed.push(`${r.status()} ${r.url()}`));
await page.goto(server.url + 'tools/lib/validate.html');
await page.waitForFunction(() => window.ready === true, null, { timeout: 30000 });

const report = { when: new Date().toISOString(), files: {}, errors: [], warnings: [] };
const err = (f, m) => report.errors.push(`${f}: ${m}`);
const warn = (f, m) => report.warnings.push(`${f}: ${m}`);
const have = new Set();

for (const f of files) {
  const r = await page.evaluate((u) => window.inspect(u), `${server.url}public/models/${f}`);
  report.files[f] = r;
  for (const e of r.errors) err(f, e);
  const disk = statSync(join(MODELS, f)).size;
  if (r.bytes && r.bytes !== disk) err(f, `served ${r.bytes} bytes, file is ${disk}`);
  const by = new Map(r.nodes.map((n) => [n.name, n]));
  // Level-of-detail families.
  const fam = new Map();
  for (const n of r.nodes) {
    const m = /^(.*)_(LOD\d|SHADOW|FAR)$/.exec(n.name);
    if (!m) continue;
    if (!fam.has(m[1])) fam.set(m[1], {});
    fam.get(m[1])[m[2]] = n;
    have.add(m[1]);
  }
  for (const n of r.nodes) {
    have.add(n.name);
    have.add(n.name.replace(/_(LOD\d|SHADOW)$/, ''));
  }
  for (const [base, lv] of fam) {
    if (!lv.LOD0 && !lv.SHADOW && !lv.FAR) continue;
    if (!lv.LOD0 && lv.LOD1) err(f, `${base}: has _LOD1 but no _LOD0`);
    if (lv.LOD0 && lv.LOD1 && lv.LOD1.tris >= lv.LOD0.tris) err(f, `${base}: LOD1 (${lv.LOD1.tris}) is not lighter than LOD0 (${lv.LOD0.tris})`);
    if (lv.LOD1 && lv.LOD2 && lv.LOD2.tris >= lv.LOD1.tris) err(f, `${base}: LOD2 (${lv.LOD2.tris}) is not lighter than LOD1 (${lv.LOD1.tris})`);
    if (lv.LOD0 && lv.SHADOW && lv.SHADOW.tris > lv.LOD0.tris * 0.7) warn(f, `${base}: shadow proxy (${lv.SHADOW.tris}) is not much lighter than LOD0 (${lv.LOD0.tris})`);
    for (const k of ['LOD1', 'LOD2', 'SHADOW']) {
      const a = lv.LOD0, b = lv[k];
      if (!a || !b) continue;
      if (a.pivot.some((x, i) => Math.abs(x - b.pivot[i]) > 0.01)) err(f, `${base}: _${k} pivot ${b.pivot} differs from _LOD0 ${a.pivot}`);
      const size = Math.max(...a.max.map((x, i) => x - a.min[i]));
      const drift = Math.max(...a.max.map((x, i) => Math.abs(x - b.max[i])), ...a.min.map((x, i) => Math.abs(x - b.min[i])));
      if (drift > Math.max(0.6, size * 0.12)) warn(f, `${base}: _${k} bounds differ from _LOD0 by ${drift.toFixed(2)} m (size ${size.toFixed(1)} m)`);
    }
  }
  if (f !== 'explorer.glb') {
    for (const n of r.nodes) {
      if (!n.uv) warn(f, `${n.name}: no UVs`);
      if (!n.colour && !/SHADOW/.test(n.name)) warn(f, `${n.name}: no vertex colours (COLOR_0)`);
      if (n.tris === 0) err(f, `${n.name}: empty mesh`);
    }
    if (r.clips.length) warn(f, `carries ${r.clips.length} animation clip(s); the game animates kit pieces itself`);
  } else {
    const lod0 = r.nodes.find((n) => /LOD0/.test(n.name)) ?? r.nodes[0];
    if (!lod0) err(f, 'no mesh');
    else {
      const h = lod0.max[1] - lod0.min[1];
      if (Math.abs(h - 1.5) > 0.03) err(f, `hero is ${h.toFixed(3)} m tall in bind pose, expected 1.5`);
      if (Math.abs(lod0.min[1]) > 0.02) err(f, `hero feet at Y = ${lod0.min[1]}, expected 0`);
      if (!lod0.skinned) err(f, 'hero mesh is not skinned');
    }
    for (const c of HERO_CLIPS) if (!r.clips.some((k) => k.name === c)) err(f, `clip "${c}" is missing`);
    for (const c of r.clips) {
      if (c.bad) err(f, `clip ${c.name}: ${c.bad} tracks with non-finite keys`);
      if (!(c.duration > 0.1)) err(f, `clip ${c.name}: duration ${c.duration}`);
    }
  }
  // Manifest fragment against the file.
  const fragPath = join(MODELS, 'manifest.d', f.replace('.glb', '.json'));
  if (!existsSync(fragPath)) warn(f, 'no manifest fragment');
  else {
    const frag = JSON.parse(readFileSync(fragPath, 'utf8'));
    if (frag.bytes !== undefined && frag.bytes !== disk) err(f, `manifest says ${frag.bytes} bytes, file is ${disk}`);
    const tri = frag.triangles ?? frag.tris ?? {};
    for (const [name, n] of Object.entries(tri)) {
      const node = by.get(name);
      if (typeof n !== 'number') continue;
      if (!node) warn(f, `manifest lists ${name}, not in the file`);
      else if (Math.round(node.tris) !== n) err(f, `manifest says ${name} has ${n} triangles, loaded ${Math.round(node.tris)}`);
    }
    if (frag.clips && r.clips.length !== frag.clips.length) err(f, `manifest lists ${frag.clips.length} clips, file has ${r.clips.length}`);
  }
}
for (const u of failed) report.errors.push(`request failed: ${u}`);
const missing = [...wanted].filter((n) => !have.has(n)).sort();
for (const n of missing) report.errors.push(`the world places "${n}" but no model provides it`);

await browser.close();
await server.close();

for (const f of files) {
  const r = report.files[f];
  const tris = (re) => Math.round(r.nodes.filter((n) => re.test(n.name)).reduce((a, n) => a + n.tris, 0));
  console.log(`\n${f}  ${(r.bytes / 1e6).toFixed(2)} MB  ${r.nodes.length} nodes  ${r.materials.length} materials  LOD0 ${tris(/_LOD0$/)}  LOD1 ${tris(/_LOD1$/)}  shadow ${tris(/_SHADOW$/)} triangles${r.clips.length ? `  clips: ${r.clips.map((c) => `${c.name} ${c.duration}s`).join(', ')}` : ''}`);
  if (args.verbose) for (const n of r.nodes) console.log(`   ${n.name.padEnd(28)} ${String(Math.round(n.tris)).padStart(7)} tris  pivot ${n.pivot.join(', ')}  size ${n.max.map((x, i) => (x - n.min[i]).toFixed(1)).join(' × ')}`);
}
console.log(`\n${report.warnings.length} warning(s)`);
for (const w of report.warnings) console.log(`  warn  ${w}`);
console.log(`${report.errors.length} error(s)`);
for (const e of report.errors) console.log(`  ERROR ${e}`);
if (args.out) {
  mkdirSync(dirname(resolve(args.out)), { recursive: true });
  writeFileSync(args.out, JSON.stringify(report, null, 2));
}
process.exit(report.errors.length ? 1 : 0);
