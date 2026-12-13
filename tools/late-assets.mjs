// What a player on a slow connection gets: the glasshouse models held back, then refused.
//
//   node tools/late-assets.mjs [--dist dist] [--delay 12] [--out shots/sunwater/report]
//
// Case 1 holds glasshouse.glb for --delay seconds: the home screen must appear and a run must start
// without it, and the building must be raised, without a page error, when the file lands.
// Case 2 refuses the file: the game must play on with the code-built stand-in and, in a ?debug session,
// show the asset warning banner.
import { mkdirSync, writeFileSync } from 'node:fs';
import { VIEWPORTS, launch, parseArgs, serveDist, withDebug } from './lib/harness.mjs';

const args = parseArgs(process.argv.slice(2), { dist: 'dist', delay: '12', out: '' });
const server = await serveDist(args.dist);
const browser = await launch();
const results = [];
let failed = false;

async function run(name, route, check) {
  const ctx = await browser.newContext(VIEWPORTS.desktop);
  const page = await ctx.newPage();
  const errors = [];
  const warns = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => (m.type() === 'warning' && /\[assets\]/.test(m.text()) ? warns.push(m.text().slice(0, 140)) : 0));
  await page.route('**/models/glasshouse.glb', route);
  const t0 = Date.now();
  await page.goto(withDebug(server.url));
  await page.waitForFunction(() => !!window.__vs, null, { timeout: 60000 });
  const ready = (Date.now() - t0) / 1000;
  const state = () =>
    page.evaluate(() => {
      const g = window.__vs;
      return { settled: g.assetsSettled, house: g.scenery.world.houseUp === true, phase: g.run.phase, d: g.run.distance, banner: document.getElementById('asset-warning')?.textContent?.slice(0, 120) ?? null };
    });
  const atHome = await state();
  await page.keyboard.press('Space');
  await page.waitForTimeout(1500);
  const running = await state();
  const r = await check({ page, state, atHome, running, ready });
  const ok = r.ok && errors.length === 0;
  failed ||= !ok;
  results.push({ name, ok, ready, atHome, running, ...r, errors, warns });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(18)} ${r.note}${errors.length ? '  page errors: ' + errors.join(' | ') : ''}`);
  await ctx.close();
}

const delay = Number(args.delay) * 1000;
await run(
  'glasshouse-late',
  async (r) => {
    await new Promise((res) => setTimeout(res, delay));
    await r.continue();
  },
  async ({ page, state, atHome, running, ready }) => {
    const before = atHome.settled === false && !atHome.house;
    await page.waitForFunction(() => window.__vs.assetsSettled === true, null, { timeout: delay + 60000 });
    await page.waitForTimeout(500);
    const after = await state();
    return {
      ok: before && running.d > 1 && after.house && !after.banner,
      after,
      note: `home screen after ${ready.toFixed(1)} s without the glasshouse; run under way (${running.d?.toFixed(0)} m) while it was held ${args.delay} s; raised on arrival: ${after.house}; banner: ${after.banner ?? 'none'}`,
    };
  },
);
await run(
  'glasshouse-missing',
  (r) => r.fulfill({ status: 404, body: 'not found' }),
  async ({ page, state, running }) => {
    await page.waitForFunction(() => window.__vs.assetsSettled === true, null, { timeout: 60000 });
    await page.waitForTimeout(300);
    const after = await state();
    return { ok: running.d > 1 && !!after.banner, after, note: `run under way (${running.d?.toFixed(0)} m); stand-in used; banner: ${after.banner ?? 'MISSING'}` };
  },
);

await browser.close();
await server.close();
if (args.out) {
  mkdirSync(String(args.out), { recursive: true });
  writeFileSync(`${args.out}/late-assets.json`, JSON.stringify(results, null, 2));
}
process.exit(failed ? 1 : 0);
