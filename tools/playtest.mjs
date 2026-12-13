// Real-time play test of the authored section through the real keyboard controls.
// A simple bot reads the course ahead and presses keys; the script logs every lane change, take-off,
// landing and the gap crossing, then checks death → game over → restart and save persistence.
// Frame intervals are sampled with requestAnimationFrame for the profile.
// Usage: node tools/playtest.mjs [baseUrl] [--headed] [--uncapped] [--video dir]
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
const require = createRequire(homedir() + '/.claude/skills/playwright-skill/package.json');
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith('http')) ?? 'http://localhost:5173/';
const headed = args.includes('--headed');
const uncapped = args.includes('--uncapped');
const vIdx = args.indexOf('--video');
const videoDir = vIdx >= 0 ? args[vIdx + 1] : null;
const W = Number(process.env.W ?? 1600);
const H = Number(process.env.H ?? 900);
const DPR = Number(process.env.DPR ?? 2);

const flags = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'];
if (uncapped) flags.push('--disable-gpu-vsync', '--disable-frame-rate-limit');
const browser = await chromium.launch({ headless: !headed, args: flags });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR, ...(videoDir ? { recordVideo: { dir: videoDir, size: { width: 960, height: 540 } } } : {}) });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(base);
await page.waitForFunction(() => !!window.__vs, null, { timeout: 20000 });
await page.waitForTimeout(1500);

// Frame sampler.
await page.evaluate(() => {
  const s = (window.__frames = []);
  let last = performance.now();
  const f = (t) => {
    s.push(t - last);
    if (t - last > 40) (window.__hitches ??= []).push({ ms: +(t - last).toFixed(1), d: +window.__vs.run.distance.toFixed(1), phase: window.__vs.run.phase });
    last = t;
    requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
});

const before = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.includes('save') || k.includes('vs')) ?? '') ?? 'null'));

await page.keyboard.press('Space'); // launch from home
const log = [];
const ev = (s) => {
  log.push(s);
  console.log(s);
};
let prev = null;
let lastKey = 0;
let gap = { minY: 99, maxY: -99, landed: null };
let tickInfo = [];
const ratios = [];
let tris = 0;
const lanePlan = [[20, 'ArrowLeft'], [90, 'ArrowRight'], [140, 'ArrowRight'], [200, 'ArrowLeft'], [262, 'ArrowLeft'], [300, 'ArrowRight'], [370, 'ArrowRight'], [425, 'ArrowLeft']];
const t0 = Date.now();
let mode = 'play';
while (Date.now() - t0 < 70000) {
  const st = await page.evaluate(() => {
    const g = window.__vs;
    const p = g.player;
    const r = g.run;
    const obs = g.course.obs.items.filter((o) => o.d > r.distance - 1 && o.d < r.distance + 40).map((o) => ({ k: o.kind, d: o.d - r.distance, x: o.x, y: o.y }));
    return { phase: r.phase, d: r.distance, speed: r.speed, lane: p.lane, x: p.x, y: p.y, grounded: p.grounded, rolling: p.rollT > 0, gliding: p.gliding, alive: p.alive, cause: r.deathCause, obs, calls: g.rc.calls, ratio: g.rc.pixelRatio, tris: g.rc.triangles };
  });
  tickInfo.push(st.calls);
  ratios.push(st.ratio);
  tris = Math.max(tris, st.tris ?? 0);
  if (prev) {
    if (st.lane !== prev.lane) ev(`${st.d.toFixed(1)}m  lane ${prev.lane} → ${st.lane}`);
    if (prev.grounded && !st.grounded) ev(`${st.d.toFixed(1)}m  take-off (y ${st.y.toFixed(2)})`);
    if (!prev.grounded && st.grounded) ev(`${st.d.toFixed(1)}m  landed at y ${st.y.toFixed(2)}, x ${st.x.toFixed(2)}`);
    if (!prev.rolling && st.rolling) ev(`${st.d.toFixed(1)}m  roll`);
    if (!prev.gliding && st.gliding) ev(`${st.d.toFixed(1)}m  glide`);
    if (prev.alive && !st.alive) ev(`${st.d.toFixed(1)}m  DIED (${st.cause})`);
    if (prev.phase !== st.phase) ev(`${st.d.toFixed(1)}m  phase ${prev.phase} → ${st.phase}`);
  }
  if (st.d > 326 && st.d < 346) {
    gap.minY = Math.min(gap.minY, st.y);
    gap.maxY = Math.max(gap.maxY, st.y);
    if (st.grounded && st.d > 340 && !gap.landed) gap.landed = { d: st.d, y: st.y };
  }
  prev = st;
  if (st.phase === 'over') break;
  if (st.d > 520 && mode === 'play') {
    mode = 'crash';
    ev(`${st.d.toFixed(1)}m  section complete; bot stops avoiding to test game over`);
  }
  // ---- Bot -------------------------------------------------------------------------------------
  if (mode === 'play' && st.phase === 'running' && Date.now() - lastKey > 90) {
    const look = Math.max(4, st.speed * 0.32);
    const lethal = (o) => [0, 1, 2, 3, 4, 5, 6].includes(o.k);
    const inLane = (o, lane) => Math.abs(o.x - lane * 2) < 1.05;
    const ahead = st.obs.filter((o) => o.d > 0.4 && o.d < look && inLane(o, st.lane) && lethal(o));
    const near = ahead.sort((a, b) => a.d - b.d)[0];
    let key = null;
    if (near) {
      const jumpable = [0, 5, 6].includes(near.k);
      const rollable = [1, 4].includes(near.k);
      if (jumpable && st.grounded && near.d < st.speed * 0.26) key = 'ArrowUp';
      else if (rollable && st.grounded && !st.rolling && near.d < st.speed * 0.22) key = 'ArrowDown';
      else if (!jumpable && !rollable) {
        const free = [-1, 0, 1].filter((l) => l !== st.lane && !st.obs.some((o) => o.d > -0.5 && o.d < 14 && inLane(o, l) && lethal(o)));
        free.sort((a, b) => Math.abs(a - st.lane) - Math.abs(b - st.lane));
        if (free.length) key = free[0] < st.lane ? 'ArrowLeft' : 'ArrowRight';
      }
    }
    if (!key && lanePlan.length && st.d > lanePlan[0][0] && st.grounded) key = lanePlan.shift()[1];
    if (key) {
      await page.keyboard.press(key);
      lastKey = Date.now();
    }
  }
  await page.waitForTimeout(12);
}
await page.waitForTimeout(1200);
const overState = await page.evaluate(() => ({ phase: window.__vs.run.phase, d: window.__vs.run.distance }));
ev(`state after crash: ${JSON.stringify(overState)}`);
const frames = await page.evaluate(() => window.__frames.slice(30));
const hitches = await page.evaluate(() => window.__hitches ?? []);
// Restart with Space and confirm a fresh run.
await page.keyboard.press('Space');
await page.waitForTimeout(1500);
const restarted = await page.evaluate(() => ({ phase: window.__vs.run.phase, d: window.__vs.run.distance, alive: window.__vs.player.alive }));
ev(`after restart: ${JSON.stringify(restarted)}`);
const key = await page.evaluate(() => Object.keys(localStorage));
const saved = await page.evaluate(() => {
  const k = Object.keys(localStorage).find((k) => localStorage.getItem(k)?.includes('bestDistance'));
  return k ? { k, v: JSON.parse(localStorage.getItem(k)) } : null;
});
await page.reload();
await page.waitForFunction(() => !!window.__vs, null, { timeout: 20000 });
const reloaded = await page.evaluate(() => ({ best: window.__vs.save?.data?.bestDistance, runs: window.__vs.save?.data?.runsCompleted }));

frames.sort((a, b) => a - b);
const pct = (q) => frames[Math.min(frames.length - 1, Math.floor(q * frames.length))];
const mean = frames.reduce((a, b) => a + b, 0) / frames.length;
const callsSorted = tickInfo.slice().sort((a, b) => a - b);
console.log('\n--- summary');
console.log(JSON.stringify({
  viewport: `${W}x${H}@${DPR}`,
  uncapped,
  headed,
  frames: frames.length,
  meanMs: +mean.toFixed(2),
  fps: +(1000 / mean).toFixed(1),
  p50: +pct(0.5).toFixed(2),
  p95: +pct(0.95).toFixed(2),
  p99: +pct(0.99).toFixed(2),
  max: +frames[frames.length - 1].toFixed(2),
  over16_7: frames.filter((f) => f > 16.7 * 1.5).length,
  ratio: { min: Math.min(...ratios), max: Math.max(...ratios), end: ratios[ratios.length - 1] },
  maxTriangles: tris,
  calls: { min: callsSorted[0], median: callsSorted[callsSorted.length >> 1], max: callsSorted[callsSorted.length - 1] },
  gap,
  hitches,
  storageKeys: key,
  saveBefore: before ? { best: before.bestDistance, runs: before.runsCompleted } : null,
  saveAfter: saved ? { best: saved.v.bestDistance, runs: saved.v.runsCompleted } : null,
  reloaded,
  errors,
}, null, 1));
await ctx.close();
await browser.close();
