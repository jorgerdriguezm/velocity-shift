// Repeatable art-review captures: fixed seed, fixed clock, frozen simulation, fixed camera spots.
// Usage: node tools/shots.mjs <outDir> [baseUrl]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
const require = createRequire(homedir() + '/.claude/skills/playwright-skill/package.json');
const { chromium } = require('playwright');

const out = process.argv[2] ?? 'shots';
const base = process.argv[3] ?? 'http://localhost:5173/';
mkdirSync(out, { recursive: true });

const DESK = { width: 1600, height: 900, deviceScaleFactor: 1 };
const PORT = { width: 430, height: 932, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const SHOTS = [
  { name: '0-home-desktop', vp: DESK, home: true },
  { name: '1-entrance', vp: DESK, d: 14 },
  { name: '1b-obstacles', vp: DESK, d: 226 },
  { name: '2-bridge-reveal', vp: DESK, d: 150 },
  { name: '3-conservatory-approach', vp: DESK, d: 262 },
  { name: '4-terrace-landing', vp: DESK, d: 352 },
  { name: '4b-gap-flight', vp: DESK, d: 334, y: 5.5 },
  { name: '5b-portrait-gap', vp: PORT, d: 334, y: 5.5 },
  { name: '5-portrait-gameplay', vp: PORT, d: 150 },
  { name: '6-home-portrait', vp: PORT, home: true },
  { name: '7-portrait-entrance', vp: PORT, d: 14 },
];
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;

const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
for (const s of SHOTS) {
  if (only && !only.some((o) => s.name.includes(o))) continue;
  const ctx = await browser.newContext({ viewport: { width: s.vp.width, height: s.vp.height }, deviceScaleFactor: s.vp.deviceScaleFactor, isMobile: !!s.vp.isMobile, hasTouch: !!s.vp.hasTouch });
  await ctx.addInitScript(() => {
    const t0 = 1700000000000;
    Date.now = () => t0;
    let seed = 12345;
    Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    localStorage.setItem('vs-shot', '1');
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  await page.goto(base + (base.includes('?') ? '&' : '?') + 'shot=1');
  await page.waitForFunction(() => !!window.__vs, null, { timeout: 20000 });
  const info = await page.evaluate(async ({ s }) => {
    const g = window.__vs;
    g.stop();
    let now = performance.now();
    const step = (n) => { for (let i = 0; i < n; i++) { now += 1000 / 60; g.tick(now); } };
    if (!s.home) {
      g.launch();
      step(50);
      // Freeze the simulation (rules + player) but keep every frame system animating.
      g.fixed.splice(0);
      const run = g.run;
      run.distance = s.d;
      g.gen.fill(g.course, s.d);
      g.course.cull(s.d);
      const p = g.player;
      p.x = 0;
      const f = g.course.floorAt(0, s.d, 50);
      p.y = p.supportY = f > -1e9 ? f : 0;
      p.grounded = true;
      if (s.y !== undefined) { p.supportY = 0; p.y = s.y; p.grounded = false; p.vy = 2; }
      for (const el of ['#pause']) document.querySelector(el)?.classList.add('hidden');
      step(120);
    } else step(150);
    const gl = g.rc.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return { gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '?', calls: g.rc.calls, tris: g.rc.triangles, ratio: g.rc.pixelRatio };
  }, { s });
  await page.evaluate(() => { const b = document.getElementById('boot'); if (b) b.style.display = 'none'; });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${out}/${s.name}.png` });
  console.log(s.name, JSON.stringify(info));
  await ctx.close();
}
await browser.close();
