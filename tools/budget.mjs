// Geometry budget: where a frame's triangles go.
//
//   node tools/budget.mjs [--dist dist] [--at 150,262] [--base /] [--out file.json]
//
// Plays the same scripted run as tools/capture.mjs (fixed 1/60 s steps, fixed seed) to each distance
// and prints the triangles submitted there, per batch, colour pass and shadow pass separately.
import { writeFileSync } from 'node:fs';
import { VIEWPORTS, deterministic, installDriver, launch, openGame, parseArgs, serveDist, withDebug } from './lib/harness.mjs';

const args = parseArgs(process.argv.slice(2), { dist: 'dist', at: '150', base: '/' });
const server = args.url ? null : await serveDist(args.dist, { base: args.base });
const url = withDebug(args.url ?? server.url, args.query ?? '');
const browser = await launch();
const ctx = await browser.newContext(VIEWPORTS.desktop);
await deterministic(ctx);
const errors = [];
const page = await openGame(ctx, url, { errors });
await installDriver(page);
await page.evaluate(() => {
  window.__drv.takeClock();
  window.__vs.launch();
});
const report = [];
for (const d of String(args.at).split(',').map(Number)) {
  const r = await page.evaluate((d) => {
    const drv = window.__drv;
    const st = drv.runTo(d);
    drv.step(1);
    return { st, stats: drv.stats(), rows: drv.breakdown() };
  }, d);
  report.push({ d, ...r });
  const sum = (k) => r.rows.reduce((a, x) => a + x[k], 0);
  console.log(`\n== ${d} m (at ${r.st.distance?.toFixed?.(2) ?? '?'} m) — renderer: ${r.stats.tris} triangles, ${r.stats.calls} calls`);
  console.log(`   colour ${Math.round(sum('colour'))}  shadow ${Math.round(sum('shadow'))}`);
  for (const x of r.rows.slice(0, Number(args.top ?? 16))) console.log(`   ${String(Math.round(x.total)).padStart(9)}  ${String(x.copies).padStart(5)}×  ${x.name}${x.shadow ? '  [+shadow]' : ''}`);
  const by = (re) => Math.round(r.rows.filter((x) => re.test(x.name)).reduce((a, x) => a + x.total, 0));
  if (r.rows.some((x) => /^deck:/.test(x.name))) console.log(`   deck paving ${by(/^deck:pave/)}  deck trim ${by(/^deck:trim/)}`);
}
if (args.out) writeFileSync(args.out, JSON.stringify(report, null, 2));
await browser.close();
server?.close();
