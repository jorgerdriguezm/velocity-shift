// Repeatable art-review captures.
//
//   node tools/capture.mjs --out shots/sunwater/after [--dist dist | --url http://…] [--set matched,clean]
//                          [--only 150,262] [--query sunwater=1] [--base /velocity-shift/]
//
// Two sets, each at 1280×720 (desktop) and 390×844 @2x (portrait phone):
//
//   matched  The simulation is frozen and the runner placed at exactly 14 / 150 / 262 / 334 (airborne) /
//            352 m on the centre lane, plus the home camera. Fixed clock and seed. HUD visible. These
//            are for before/after art comparison: same spot, same camera, nothing else varies.
//   clean    A real scripted run (fixed 1/60 s steps, the same bot inputs every time) with the actual
//            gameplay camera — jumps, lane offsets and all — photographed as it passes the same
//            distances, HUD hidden.
//
// Extra distances can be added with --at 175,420,…
import { mkdirSync, writeFileSync } from 'node:fs';
import { VIEWPORTS, deterministic, installDriver, launch, openGame, parseArgs, serveDist, setHud, withDebug } from './lib/harness.mjs';

const args = parseArgs(process.argv.slice(2), { out: 'shots/capture', dist: 'dist', set: 'matched,clean', base: '/' });
const sets = String(args.set).split(',');
const only = args.only ? String(args.only).split(',') : null;
const extra = args.at ? String(args.at).split(',').map(Number) : [];
const SPOTS = [
  { name: 'home', home: true },
  { name: '014m', d: 14 },
  { name: '150m', d: 150 },
  { name: '262m', d: 262 },
  { name: '334m', d: 334, y: 5.5 },
  { name: '352m', d: 352 },
  ...extra.map((d) => ({ name: `${String(d).padStart(3, '0')}m`, d })),
].sort((a, b) => (a.d ?? -1) - (b.d ?? -1));
const wanted = (s) => !only || only.some((o) => s.name.includes(o));

let server = null;
let url = args.url;
if (!url) {
  server = await serveDist(args.dist, { base: args.base });
  url = server.url;
}
const gameUrl = withDebug(url, args.query ?? '');
mkdirSync(args.out, { recursive: true });
const browser = await launch();
const report = { url: gameUrl, when: new Date().toISOString(), frames: [], errors: [] };

for (const [vpName, vp] of Object.entries(VIEWPORTS)) {
  if (args.vp && args.vp !== vpName) continue;
  // ---- matched ------------------------------------------------------------------------------------
  if (sets.includes('matched'))
    for (const s of SPOTS) {
      if (!wanted(s)) continue;
      const ctx = await browser.newContext(vp);
      await deterministic(ctx);
      const page = await openGame(ctx, gameUrl, { errors: report.errors });
      await installDriver(page);
      const info = await page.evaluate((s) => {
        const drv = window.__drv;
        drv.takeClock();
        if (s.home) drv.step(150);
        else {
          window.__vs.launch();
          drv.step(50);
          drv.freezeAt(s.d, s.y);
          drv.step(120);
        }
        return drv.stats();
      }, s);
      await setHud(page, true);
      await page.evaluate(() => window.__drv.step(1));
      const file = `${args.out}/matched-${vpName}-${s.name}.png`;
      await page.screenshot({ path: file });
      report.frames.push({ set: 'matched', vp: vpName, spot: s.name, file, ...info });
      console.log('matched', vpName, s.name, JSON.stringify(info));
      await ctx.close();
    }

  // ---- clean --------------------------------------------------------------------------------------
  if (sets.includes('clean')) {
    const ctx = await browser.newContext(vp);
    await deterministic(ctx);
    const page = await openGame(ctx, gameUrl, { errors: report.errors });
    await installDriver(page);
    await setHud(page, false);
    await page.evaluate(() => {
      const drv = window.__drv;
      drv.takeClock();
      drv.step(90);
    });
    for (const s of SPOTS) {
      if (s.home) {
        if (wanted(s)) {
          const file = `${args.out}/clean-${vpName}-home.png`;
          await page.screenshot({ path: file });
          report.frames.push({ set: 'clean', vp: vpName, spot: 'home', file });
        }
        await page.evaluate(() => {
          window.__vs.launch();
          window.__drv.step(40);
        });
        continue;
      }
      const st = await page.evaluate((d) => window.__drv.runTo(d), s.d);
      if (st.phase !== 'running') {
        report.errors.push(`clean ${vpName}: run ended at ${st.d.toFixed(1)} m (${st.phase}, ${st.cause}) before ${s.name}`);
        console.log('clean', vpName, 'RUN ENDED', JSON.stringify(st));
        break;
      }
      if (!wanted(s)) continue;
      const info = await page.evaluate(() => window.__drv.stats());
      const file = `${args.out}/clean-${vpName}-${s.name}.png`;
      await page.screenshot({ path: file });
      report.frames.push({ set: 'clean', vp: vpName, spot: s.name, file, d: +st.d.toFixed(2), y: +st.y.toFixed(2), lane: st.lane, ...info });
      console.log('clean', vpName, s.name, `d=${st.d.toFixed(2)} y=${st.y.toFixed(2)}`, JSON.stringify(info));
    }
    report[`log-${vpName}`] = await page.evaluate(() => window.__drv.log);
    await ctx.close();
  }
}
await browser.close();
if (server) await server.close();
writeFileSync(`${args.out}/capture.json`, JSON.stringify(report, null, 2));
if (report.errors.length) {
  console.log('\nERRORS / WARNINGS');
  for (const e of report.errors) console.log('  ' + e);
}
