// Deterministic gameplay regression for a built copy of the game.
//
//   node tools/playtest.mjs [--dist dist | --url http://…] [--base /] [--out <dir>] [--allow-fallback]
//                           [--only boot,route] [--seeds 3] [--list]
//   node tools/playtest.mjs --write-fixture <baseline dist>     (re)create tools/fixtures/save-v1-baseline.json
//
// Every case opens a fresh browser context (clean localStorage), takes the game's clock and advances
// it in fixed 1/60 s frames, so a result is the same on every machine. Input is real input:
//   · single-action cases press keys through the browser (trusted keydown / keyup events);
//   · the portrait cases use real touch points (CDP Input.dispatchTouchEvent → trusted pointer events
//     of type "touch" on whatever element is under the finger);
//   · long scripted runs use the pilot (tools/lib/pilot.mjs), which dispatches KeyboardEvents on
//     `window` from inside the page — the same listener, but not browser-trusted events.
// Nothing calls into the simulation except `launch()` to leave the home page in cases that are not
// about launching, and the documented speed override of the speed-fairness cases.
//
// Exit code 1 when any case FAILs. WARN = a fallback tolerated by --allow-fallback. SKIP = the check
// could not be made faithfully (the reason says why).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VIEWPORTS, deterministic, launch, openGame, parseArgs, serveDist, withDebug } from './lib/harness.mjs';
import { installPilot } from './lib/pilot.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, 'fixtures', 'save-v1-baseline.json');
const SAVE_KEY = 'velocity-shift.canopy.v1';
const OLD_SUBWAY_KEY = 'velocity-shift.save.v1';
const PAGES_BASE = '/velocity-shift/';

const args = parseArgs(process.argv.slice(2), { dist: 'dist', base: '/' });
const allowFallback = !!args['allow-fallback'];
const only = args.only ? String(args.only).split(',') : null;
const seedCount = Math.max(1, Number(args.seeds ?? 3));

// ---------------------------------------------------------------------------------------------------
// Plumbing

const browser = await launch();
const servers = [];
async function serve(dir, base) {
  const s = await serveDist(dir, { base });
  s.origin = new URL(s.url).origin;
  servers.push(s);
  return s;
}
const main = args.url ? { url: String(args.url), log: null, origin: new URL(String(args.url)).origin } : await serve(args.dist, args.base);

class Skip extends Error {}
const results = [];
const CASES = [];
const test = (id, title, fn) => CASES.push({ id, title, fn });

const f1 = (n) => (typeof n === 'number' ? n.toFixed(1) : String(n));
const f2 = (n) => (typeof n === 'number' ? n.toFixed(2) : String(n));

function classify(errors) {
  const out = { page: [], console: [], resource: [], fallbacks: [], warnings: [] };
  for (const e of errors) {
    if (e.startsWith('pageerror:')) out.page.push(e);
    else if (/^console\.error: Failed to load resource/.test(e)) out.resource.push(e);
    else if (e.startsWith('console.error:')) out.console.push(e);
    else if (/\[assets\] FALLBACK/.test(e)) out.fallbacks.push(e.replace(/^console\.warn: \[assets\] FALLBACK:\s*/, ''));
    else out.warnings.push(e);
  }
  return out;
}

/** Open the game in a fresh context. `storage` seeds localStorage before the game's first load. */
async function open(T, { vp = 'desktop', debug = true, server = main, storage = null, dateNow = null, clock = true, init = null } = {}) {
  const ctx = await browser.newContext(VIEWPORTS[vp]);
  T.ctxs.push(ctx);
  await deterministic(ctx);
  if (dateNow) await ctx.addInitScript((t) => (Date.now = () => t), dateNow);
  if (init) await ctx.addInitScript(init);
  const errors = [];
  T.errorLists.push(errors);
  const net = { failed: [], external: [], urls: [] };
  ctx.on('request', (r) => {
    const u = r.url();
    if (/^(data|blob|about):/.test(u)) return;
    net.urls.push(u);
    if (!u.startsWith(server.origin + '/')) net.external.push(u);
  });
  ctx.on('response', (r) => {
    if (r.status() >= 400 && !/favicon\.ico|__qa_blank__/.test(r.url())) net.failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  ctx.on('requestfailed', (r) => {
    if (!/favicon\.ico/.test(r.url())) net.failed.push(`failed ${r.url()} (${r.failure()?.errorText ?? '?'})`);
  });
  if (storage) {
    // A same-origin page that is not the game (the server answers 404 with a text body).
    const p0 = await ctx.newPage();
    await p0.goto(server.url + '__qa_blank__');
    await p0.evaluate((kv) => {
      for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v);
    }, storage);
    await p0.close();
  }
  const logStart = server.log ? server.log.length : 0;
  let page;
  if (debug) {
    page = await openGame(ctx, withDebug(server.url), { errors });
    await installPilot(page);
    if (clock) await page.evaluate(() => window.__drv.takeClock());
  } else {
    page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
      else if (m.type() === 'warning' && /\[assets\]|fallback/i.test(m.text())) errors.push(`console.warn: ${m.text()}`);
    });
    await page.goto(server.url);
    await page.waitForSelector('#boot.done', { state: 'attached', timeout: 30000 });
  }
  const serverLog = () => (server.log ? server.log.slice(logStart).filter((l) => !/__qa_blank__/.test(l.path)) : null);
  return { ctx, page, errors, net, server, serverLog, vp };
}

/** Trusted key press (keydown + keyup) through the browser's input pipeline. */
async function press(page, code) {
  await page.keyboard.down(code);
  await page.keyboard.up(code);
}

/** Real touch points. Finger 1 is the "main" finger; a second one is used when the first is resting on the glass. */
async function touchKit(o) {
  const cdp = await o.ctx.newCDPSession(o.page);
  const pts = new Map();
  const send = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...pts.entries()].map(([id, p]) => ({ id, x: p.x, y: p.y })) });
  const kit = {
    async start(x, y, id = 1) {
      pts.set(id, { x, y });
      await send('touchStart');
    },
    async move(x, y, id = 1) {
      pts.set(id, { x, y });
      await send('touchMove');
    },
    async end(id = 1) {
      if (!pts.has(id)) return;
      pts.delete(id);
      await send('touchEnd');
    },
    async tap(x, y, id = 1) {
      await kit.start(x, y, id);
      await kit.end(id);
    },
    /** A swipe of (dx, dy) px in two moves; `hold` leaves the finger down afterwards. */
    async swipe(dx, dy, { hold = false, from = null, id = 1 } = {}) {
      const [x, y] = from ?? (id === 1 ? [195, 520] : [110, 620]);
      await kit.start(x, y, id);
      await kit.move(x + dx / 2, y + dy / 2, id);
      await kit.move(x + dx, y + dy, id);
      if (!hold) await kit.end(id);
    },
    down: (id = 1) => pts.has(id),
    async centre(sel) {
      return o.page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      }, sel);
    },
    async tapOn(sel) {
      const c = await kit.centre(sel);
      if (!c) throw new Error(`no element ${sel} to tap`);
      await kit.tap(c[0], c[1]);
    },
  };
  return kit;
}

/** Perform the pilot's queued decisions as touch gestures. */
async function touchActs(touch, acts) {
  for (const a of acts) {
    if ('hold' in a) {
      if (a.hold) {
        if (touch.down(1)) await touch.end(1);
        await touch.swipe(0, -70, { hold: true });
      } else await touch.end(1);
      continue;
    }
    const id = touch.down(1) ? 2 : 1;
    if (a.tap === 'ArrowLeft') await touch.swipe(-70, 0, { id });
    else if (a.tap === 'ArrowRight') await touch.swipe(70, 0, { id });
    else if (a.tap === 'ArrowUp') await touch.swipe(0, -70, { id });
    else if (a.tap === 'ArrowDown') await touch.swipe(0, 70, { id });
    else if (a.tap === 'KeyE') {
      await touch.tap(300, 600, id);
      await touch.tap(300, 600, id);
    }
  }
}

/** The pilot, playing through the touch screen: one frame per round trip. */
async function touchFly(o, touch, until, policy = {}, maxFrames = 6000) {
  let st = null;
  for (let i = 0; i < maxFrames; i++) {
    const r = await o.page.evaluate((policy) => {
      const P = window.__pilot;
      P.out = [];
      P.think(policy);
      const acts = P.out;
      return { acts, st: P.state() };
    }, policy);
    st = r.st;
    if (st.phase !== 'running' || st.d >= until) break;
    await touchActs(touch, r.acts);
    await o.page.evaluate(() => {
      window.__drv.step(1);
      window.__drv.note();
    });
  }
  await o.page.evaluate(() => (window.__pilot.out = null));
  return st;
}

const evs = (list, type) => list.filter((e) => e.e === type);
const firstEv = (list, type, from = -1e9, to = 1e9) => list.find((e) => e.e === type && e.d >= from && e.d <= to);

// Speed curve end points, read back from the running game (see pilot.forceSpeed).
let calCache = null;
async function calibrate(T) {
  if (calCache) return calCache;
  const o = await open(T);
  const r = await o.page.evaluate(() => {
    const P = window.__pilot;
    P.begin();
    window.__drv.step(2);
    const a = P.sampleSpeed();
    P.fly(50, { lane: 0 });
    const b = P.sampleSpeed();
    return { a, b };
  });
  const span = (r.b.speed - r.a.speed) / (r.b.norm - r.a.norm);
  const start = r.a.speed - span * r.a.norm;
  if (!(r.a.mul === 1 && r.b.mul === 1) || !Number.isFinite(span) || span <= 0) throw new Error(`could not calibrate the speed curve (${JSON.stringify(r)})`);
  calCache = { start: +start.toFixed(4), max: +(start + span).toFixed(4) };
  await o.ctx.close();
  return calCache;
}

// ---------------------------------------------------------------------------------------------------
// Boot

async function bootChecks(T, o, { prefix = null } = {}) {
  const info = await o.page.evaluate(() => {
    const g = window.__vs;
    const drv = window.__drv;
    drv.step(30);
    const gl = g.rc.renderer.getContext();
    // The frame just drawn is still in the back buffer inside this task: sample it.
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const colours = new Set();
    const px = new Uint8Array(4);
    for (let iy = 1; iy < 8; iy++)
      for (let ix = 1; ix < 8; ix++) {
        gl.readPixels(Math.floor((w * ix) / 8), Math.floor((h * iy) / 8), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        colours.add((px[0] >> 3) + ',' + (px[1] >> 3) + ',' + (px[2] >> 3));
      }
    return {
      webgl2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext,
      lost: gl.isContextLost(),
      gpu: drv.stats().gpu,
      phase: g.run.phase,
      colours: colours.size,
      homeShown: !document.getElementById('home').classList.contains('off'),
      banner: document.getElementById('asset-warning')?.textContent ?? null,
      calls: g.rc.calls,
      tris: g.rc.triangles,
    };
  });
  const c = classify(o.errors);
  const log = o.serverLog();
  const failed = log ? log.filter((l) => l.status !== 200 && !/favicon\.ico$/.test(l.path)).map((l) => `${l.status} ${l.path}`) : o.net.failed;
  T.details.gpu = info.gpu;
  T.details.requests = log ? log.map((l) => `${l.status} ${l.path} ${l.bytes}`) : o.net.urls;
  T.details.fallbacks = c.fallbacks;
  T.details.failedRequests = failed;
  T.check(c.page.length === 0, `page errors: ${c.page.join(' | ')}`);
  T.check(c.console.length === 0, `console errors: ${c.console.join(' | ')}`);
  T.check(info.webgl2 && !info.lost, 'no live WebGL2 context');
  T.check(info.phase === 'ready' && info.homeShown, `home page not showing after boot (phase ${info.phase})`);
  T.check(info.colours >= 4, `the canvas looks blank (${info.colours} distinct colours in a 7×7 sample)`);
  T.check(o.net.external.length === 0, `requests left the origin: ${o.net.external.slice(0, 3).join(', ')}`);
  if (prefix && log) {
    const outside = log.filter((l) => !l.path.startsWith(prefix) && !/favicon\.ico$/.test(l.path)).map((l) => l.path);
    T.check(outside.length === 0, `requests outside ${prefix}: ${outside.join(', ')}`);
    T.check(o.net.urls.every((u) => new URL(u).pathname.startsWith(prefix) || /favicon\.ico$/.test(u)), `browser asked for URLs outside ${prefix}`);
  }
  // Missing files and the fallbacks they cause: a failure, unless --allow-fallback.
  const fallbackFiles = new Set(c.fallbacks.map((f) => (f.match(/^(?:texture )?([\w.-]+\.(?:glb|png|jpg|ktx2))/) ?? [])[1]).filter(Boolean));
  const excused = failed.filter((f) => [...fallbackFiles].some((file) => f.endsWith('/' + file)));
  const other = failed.filter((f) => !excused.includes(f));
  T.check(other.length === 0, `failed requests: ${other.join(', ')}`);
  if (c.fallbacks.length || excused.length) {
    const msg = `${c.fallbacks.length} asset fallback(s)${excused.length ? `, missing: ${excused.map((f) => f.split('/').pop()).join(', ')}` : ''}`;
    if (allowFallback) T.warn(msg);
    else T.check(false, msg);
  }
  return `WebGL2 on ${info.gpu.replace(/^ANGLE \((.*)\)$/, '$1').slice(0, 60)}; ${log ? log.filter((l) => l.status === 200).length : o.net.urls.length} requests ok; ${info.calls} calls / ${Math.round(info.tris / 1000)}k tris on the home page`;
}

test('boot', 'boots clean: no errors, no failed requests, WebGL2, no asset fallback', async (T) => {
  const server = args.url ? main : await serve(args.dist, args.base);
  const o = await open(T, { server });
  return bootChecks(T, o);
});

test('boot-base-path', `same boot served under ${PAGES_BASE} (GitHub Pages): nothing leaves the prefix`, async (T) => {
  if (args.url) throw new Skip('needs --dist: the tool has to serve the build under a sub-path itself');
  const server = await serve(args.dist, PAGES_BASE);
  const o = await open(T, { server });
  return bootChecks(T, o, { prefix: PAGES_BASE });
});

test('no-debug', 'without ?debug=1: no window.__vs, no debug overlay, no asset banner', async (T) => {
  const o = await open(T, { debug: false });
  await o.page.waitForTimeout(600);
  const a = await o.page.evaluate(() => ({
    vs: typeof window.__vs,
    drv: typeof window.__drv,
    fpsShown: !!document.querySelector('.hud-fps.show'),
    fpsText: document.querySelector('.hud-fps')?.textContent ?? '',
    banner: !!document.getElementById('asset-warning'),
    dbgEls: document.querySelectorAll('.dbg, #debug').length,
    keys: Object.keys(localStorage),
  }));
  T.check(a.vs === 'undefined', `window.__vs is exposed (${a.vs}) without ?debug`);
  T.check(!a.fpsShown && a.fpsText === '', `debug / fps overlay visible: "${a.fpsText}"`);
  T.check(!a.banner && a.dbgEls === 0, 'debug elements present in the page');
  T.check(classify(o.errors).page.length === 0, `page errors: ${classify(o.errors).page.join(' | ')}`);
  return 'window.__vs undefined; overlay hidden; no asset banner';
});

test('no-debug-keys', 'without ?debug=1 the debug hot-keys (F3 overlay) do nothing', async (T) => {
  const o = await open(T, { debug: false });
  await o.page.waitForTimeout(300);
  await press(o.page, 'F3');
  await o.page.waitForTimeout(800);
  const a = await o.page.evaluate(() => ({ shown: !!document.querySelector('.hud-fps.show'), text: document.querySelector('.hud-fps')?.textContent ?? '' }));
  T.details.overlayText = a.text;
  T.check(!(a.shown && /calls|tris/.test(a.text)), `F3 turns the debug overlay on for a normal player: "${a.text}"`);
  return 'F3 shows nothing';
});

// ---------------------------------------------------------------------------------------------------
// Launch and basic moves

test('launch-space', 'Space on the home page starts a run (keyboard)', async (T) => {
  const o = await open(T);
  const before = await o.page.evaluate(() => {
    window.__drv.step(30);
    return { phase: window.__vs.run.phase, home: !document.getElementById('home').classList.contains('off'), label: document.querySelector('[data-hm="run"] b')?.textContent };
  });
  T.check(before.phase === 'ready' && before.home, `not on the home page (phase ${before.phase})`);
  await press(o.page, 'Space');
  const r = await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    const launching = g.isLaunching;
    const frames = P.stepUntil(() => g.run.phase === 'running', 120);
    window.__drv.step(60);
    return { launching, frames, st: P.state(), ev: P.events.map((e) => e.e), homeOff: document.getElementById('home').classList.contains('off'), hudOn: !document.querySelector('.run-hud').classList.contains('off') };
  });
  T.check(r.launching, 'Space did not start the launch');
  T.check(r.frames >= 0 && r.frames <= 30, `control not handed over within 0.5 s (frames ${r.frames})`);
  T.check(r.ev.includes('launch') && r.ev.includes('runStart'), `launch / runStart events missing (${r.ev.join(',')})`);
  T.check(!r.ev.includes('dash'), 'the launching Space also fired a dash');
  T.check(r.st.phase === 'running' && r.st.d > 5, `run did not advance (d ${f1(r.st.d)})`);
  T.check(r.homeOff && r.hudOn, 'home page still up / HUD not shown during the run');
  return `"${before.label}" → running after ${r.frames} frames; ${f1(r.st.d)} m one second later`;
});

test('launch-touch', 'tapping the RUN button starts a run (touch, 390×844)', async (T) => {
  const o = await open(T, { vp: 'portrait' });
  const touch = await touchKit(o);
  const before = await o.page.evaluate(() => {
    window.__drv.step(30);
    return { phase: window.__vs.run.phase, isTouch: window.__vs.rc.isTouch, hint: document.querySelector('.hm-hint')?.textContent ?? '' };
  });
  T.check(before.isTouch, 'the game does not see a touch device');
  await touch.tapOn('[data-hm="run"]');
  const r = await o.page.evaluate(() => {
    const g = window.__vs;
    const launching = g.isLaunching;
    const frames = window.__pilot.stepUntil(() => g.run.phase === 'running', 120);
    window.__drv.step(30);
    return { launching, frames, d: g.run.distance, phase: g.run.phase };
  });
  T.check(r.launching, 'the tap did not start the launch');
  T.check(r.phase === 'running' && r.d > 2, `run did not start (phase ${r.phase})`);
  return `tap on RUN → running after ${r.frames} frames`;
});

test('lanes-keyboard', 'lane changes with ← → / A D; cannot leave the three lanes', async (T) => {
  const o = await open(T);
  await o.page.evaluate(() => {
    window.__pilot.begin();
    window.__pilot.stepUntil(() => window.__vs.run.distance >= 6);
  });
  let maxAbsX = 0;
  const doKey = async (codes) => {
    for (const c of codes) await press(o.page, c);
    const r = await o.page.evaluate(() => {
      const g = window.__vs;
      let m = 0;
      for (let i = 0; i < 14; i++) {
        window.__drv.step(1);
        m = Math.max(m, Math.abs(g.player.x));
      }
      return { lane: g.player.lane, x: g.player.x, m, blocked: window.__pilot.events.filter((e) => e.e === 'laneBlocked').length, d: g.run.distance, phase: g.run.phase };
    });
    maxAbsX = Math.max(maxAbsX, r.m);
    return r;
  };
  const steps = [
    [['ArrowLeft'], -1, 0],
    [['ArrowLeft'], -1, 1],
    [['ArrowRight'], 0, 1],
    [['ArrowRight'], 1, 1],
    [['ArrowRight'], 1, 2],
    [['KeyA'], 0, 2],
    [['KeyD'], 1, 2],
    [['KeyA', 'KeyA'], -1, 2],
  ];
  const seen = [];
  for (const [codes, lane, blocked] of steps) {
    const r = await doKey(codes);
    seen.push(r.lane);
    T.check(r.lane === lane, `${codes.join('+')} → lane ${r.lane}, expected ${lane}`);
    T.check(Math.abs(r.x - lane * 2) < 0.06, `${codes.join('+')}: x ${f2(r.x)} has not settled on lane ${lane}`);
    T.check(r.blocked === blocked, `${codes.join('+')}: ${r.blocked} laneBlocked events, expected ${blocked}`);
    T.check(r.phase === 'running', `run ended during lane changes at ${f1(r.d)} m`);
  }
  T.check(maxAbsX <= 2.001, `runner left the lanes: |x| reached ${f2(maxAbsX)}`);
  return `lanes ${seen.join(' → ')}; 2 edge presses refused; max |x| ${f2(maxAbsX)} m`;
});

test('lanes-swipe', 'lane changes with swipes; cannot leave the three lanes (touch)', async (T) => {
  const o = await open(T, { vp: 'portrait' });
  const touch = await touchKit(o);
  const pre = await o.page.evaluate(() => {
    window.__pilot.begin();
    window.__pilot.stepUntil(() => window.__vs.run.distance >= 6);
    return { under: document.elementFromPoint(195, 520)?.id, dz: window.__vs.input.deadzonePx };
  });
  T.check(pre.under === 'game', `the play field is covered at the swipe point by #${pre.under}`);
  let maxAbsX = 0;
  const after = async () => {
    const r = await o.page.evaluate(() => {
      const g = window.__vs;
      let m = 0;
      for (let i = 0; i < 14; i++) {
        window.__drv.step(1);
        m = Math.max(m, Math.abs(g.player.x));
      }
      return { lane: g.player.lane, x: g.player.x, m, blocked: window.__pilot.events.filter((e) => e.e === 'laneBlocked').length };
    });
    maxAbsX = Math.max(maxAbsX, r.m);
    return r;
  };
  // Shorter than the dead zone: nothing.
  await touch.swipe(-Math.floor(pre.dz * 0.5), 0);
  let r = await after();
  T.check(r.lane === 0, `a ${Math.floor(pre.dz * 0.5)} px drag (dead zone ${pre.dz} px) changed lane`);
  const seq = [
    [-70, -1, 0],
    [-70, -1, 1],
    [70, 0, 1],
    [70, 1, 1],
    [70, 1, 2],
  ];
  const seen = [];
  for (const [dx, lane, blocked] of seq) {
    await touch.swipe(dx, 0);
    r = await after();
    seen.push(r.lane);
    T.check(r.lane === lane && Math.abs(r.x - lane * 2) < 0.06, `swipe ${dx > 0 ? 'right' : 'left'} → lane ${r.lane} (x ${f2(r.x)}), expected ${lane}`);
    T.check(r.blocked === blocked, `swipe ${dx}: ${r.blocked} laneBlocked events, expected ${blocked}`);
  }
  T.check(maxAbsX <= 2.001, `runner left the lanes: |x| reached ${f2(maxAbsX)}`);
  return `swipes: lanes ${seen.join(' → ')}; edges refused; short drag ignored (dead zone ${pre.dz} px)`;
});

test('jump-hurdle', 'jump (↑) clears the 60 m hurdle and lands at y = 0', async (T) => {
  const o = await open(T);
  await o.page.evaluate(() => {
    const g = window.__vs;
    window.__pilot.begin();
    window.__pilot.stepUntil(() => g.run.distance >= 60 - g.run.speed * 0.27, 900);
  });
  await press(o.page, 'ArrowUp');
  const r = await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    const hurdle = P.ob(0, 60, 0);
    let maxY = 0;
    let yOver = null;
    for (let i = 0; i < 90 && g.run.phase === 'running'; i++) {
      window.__drv.step(1);
      maxY = Math.max(maxY, g.player.y);
      if (yOver === null && g.run.distance >= 60) yOver = g.player.y;
      if (g.player.grounded && g.run.distance > 61) break;
    }
    return { st: P.state(), maxY, yOver, hit: hurdle?.hit, gap: hurdle?.gap, ev: P.events };
  });
  const jump = firstEv(r.ev, 'jump');
  const land = firstEv(r.ev, 'land', 60);
  T.check(!!jump, 'no jump event after ↑');
  T.check(r.st.alive && r.st.phase === 'running', `died at ${f1(r.st.d)} m (${r.st.cause})`);
  T.check(r.yOver !== null && r.yOver > 0.85, `only ${f2(r.yOver)} m high over the hurdle (it is 0.85 m tall)`);
  T.check(!!land && r.st.grounded && r.st.y === 0, `landing not detected at y = 0 (y ${f2(r.st.y)}, grounded ${r.st.grounded})`);
  T.check(evs(r.ev, 'stumble').length === 0 && evs(r.ev, 'hop').length === 0 && r.hit === false, 'touched the hurdle');
  return `took off ${f1(jump?.d)} m, ${f2(r.yOver)} m high over the hurdle (apex ${f2(r.maxY)}), landed ${f1(land?.d)} m at y 0`;
});

test('roll-arch', 'roll (↓) passes under the 182 m arch; not rolling there is a crash', async (T) => {
  const run = async (roll) => {
    const o = await open(T);
    await o.page.evaluate(() => {
      const g = window.__vs;
      const P = window.__pilot;
      P.begin();
      P.fly(168, { lane: 0 });
      P.release();
      P.stepUntil(() => g.run.distance >= 182 - g.run.speed * 0.24, 300);
    });
    if (roll) await press(o.page, 'ArrowDown');
    return o.page.evaluate(() => {
      const g = window.__vs;
      const P = window.__pilot;
      let rollingUnder = null;
      for (let i = 0; i < 80 && g.run.phase === 'running' && g.run.distance < 188; i++) {
        window.__drv.step(1);
        if (rollingUnder === null && g.run.distance >= 182) rollingUnder = g.player.rollT > 0;
      }
      return { st: P.state(), rollingUnder, ev: P.events.filter((e) => e.d > 170) };
    });
  };
  const a = await run(true);
  T.check(!!firstEv(a.ev, 'roll'), 'no roll event after ↓');
  T.check(a.st.alive && a.st.d >= 188, `rolling runner died at ${f1(a.st.d)} m (${a.st.cause})`);
  T.check(a.rollingUnder === true, 'the roll had already ended under the arch');
  T.check(evs(a.ev, 'stumble').length === 0, 'stumbled under the arch while rolling');
  const b = await run(false);
  const death = firstEv(b.ev, 'death');
  T.check(!b.st.alive && b.st.cause === 'crash', `upright runner was not stopped by the arch (alive ${b.st.alive}, cause ${b.st.cause})`);
  T.check(!!death && death.d > 180.5 && death.d < 182.5, `crash at ${f1(death?.d)} m, expected at the arch's face (≈181.3 m)`);
  return `rolled under at ${f1(firstEv(a.ev, 'roll')?.d)} m and ran on; upright → crash at ${f1(death?.d)} m`;
});

test('slam', '↓ in the air is a fast-fall slam that lands (and shortens the jump)', async (T) => {
  const o = await open(T);
  // Control: a plain jump.
  const plain = await (async () => {
    await o.page.evaluate(() => {
      window.__pilot.begin();
      window.__pilot.stepUntil(() => window.__vs.run.distance >= 12);
    });
    await press(o.page, 'ArrowUp');
    return o.page.evaluate(() => {
      const g = window.__vs;
      window.__drv.step(2);
      let n = 2;
      while (!g.player.grounded && n < 200) {
        window.__drv.step(1);
        n++;
      }
      return n;
    });
  })();
  await o.page.evaluate(() => window.__drv.step(20));
  await press(o.page, 'ArrowUp');
  const up = await o.page.evaluate(() => {
    const g = window.__vs;
    window.__drv.step(1);
    let n = 1;
    while (g.player.vy > 1 && n < 60) {
      window.__drv.step(1);
      n++;
    }
    return { n, y: g.player.y, vy: g.player.vy, grounded: g.player.grounded };
  });
  T.check(!up.grounded && up.y > 1.5, `not near the top of a jump (y ${f2(up.y)})`);
  await press(o.page, 'ArrowDown');
  const r = await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    window.__drv.step(1);
    const slamming = g.player.slamming;
    const vy = g.player.vy;
    let n = 1;
    while (!g.player.grounded && n < 60) {
      window.__drv.step(1);
      n++;
    }
    return { slamming, vy, n, st: P.state(), ev: P.events };
  });
  const total = up.n + r.n;
  T.check(r.slamming && r.vy <= -30, `no slam: slamming ${r.slamming}, vy ${f1(r.vy)} one frame after ↓`);
  T.check(!!firstEv(r.ev, 'slamStart') && !!firstEv(r.ev, 'slam'), 'slamStart / slam events missing');
  T.check(r.st.grounded && r.st.y === 0 && r.st.alive, `did not land (y ${f2(r.st.y)})`);
  T.check(r.n <= 8, `took ${r.n} frames to come down from ${f2(up.y)} m`);
  T.check(total < plain - 6, `slam jump lasted ${total} frames, plain jump ${plain}`);
  T.check(r.st.rollT > 0, 'a slam should land in a short roll');
  return `from ${f2(up.y)} m: vy ${f1(r.vy)} m/s, down in ${r.n} frames (jump ${total} vs ${plain} frames), lands rolling`;
});

test('dash', 'ability (E / Space): 0.3 s dash at ×1.4 speed, 0.7 s cooldown, holds height in the air', async (T) => {
  const o = await open(T);
  await o.page.evaluate(() => {
    window.__pilot.begin();
    window.__pilot.stepUntil(() => window.__vs.run.distance >= 4);
  });
  await press(o.page, 'ArrowLeft'); // the left lane is clear until 80 m
  const cruise = await o.page.evaluate(() => {
    window.__drv.step(20);
    return window.__vs.run.speed;
  });
  await press(o.page, 'KeyE');
  const a = await o.page.evaluate(() => {
    const g = window.__vs;
    window.__drv.step(2);
    const speed = g.run.speed;
    const dashT = g.player.dashT;
    const cd = g.player.dashCd;
    const hudReady = document.querySelector('.hud-dash').classList.contains('ready');
    let frames = 2;
    while (g.player.dashT > 0 && frames < 60) {
      window.__drv.step(1);
      frames++;
    }
    return { speed, dashT, cd, frames, hudReady };
  });
  T.check(a.dashT > 0.2, `no dash after E (dashT ${f2(a.dashT)})`);
  T.check(Math.abs(a.speed / cruise - 1.4) < 0.03, `dash speed ×${f2(a.speed / cruise)}, expected ×1.4`);
  T.check(a.frames >= 16 && a.frames <= 20, `dash lasted ${a.frames} frames, expected ≈18 (0.3 s)`);
  T.check(!a.hudReady, 'HUD dash indicator still shows "ready" during the cooldown');
  // Inside the cooldown: refused.
  await press(o.page, 'KeyE');
  const b = await o.page.evaluate(() => {
    window.__drv.step(14);
    return { n: window.__pilot.events.filter((e) => e.e === 'dash').length, cd: window.__vs.player.dashCd };
  });
  T.check(b.n === 1, `a second E ${f2(0.7 - b.cd)} s into the 0.7 s cooldown dashed again`);
  // After the cooldown: Space is the same ability.
  const c0 = await o.page.evaluate(() => {
    const g = window.__vs;
    const n = window.__pilot.stepUntil(() => g.player.dashCd <= 0, 80);
    window.__drv.step(2);
    return { n, hudReady: document.querySelector('.hud-dash').classList.contains('ready') };
  });
  T.check(c0.hudReady, 'HUD dash indicator not back to "ready" after the cooldown');
  await press(o.page, 'Space');
  const c = await o.page.evaluate(() => {
    window.__drv.step(2);
    return { n: window.__pilot.events.filter((e) => e.e === 'dash').length };
  });
  T.check(c.n === 2, 'Space did not dash after the cooldown');
  // Air-dash holds height.
  await o.page.evaluate(() => window.__pilot.stepUntil(() => window.__vs.player.dashCd <= 0, 80));
  await press(o.page, 'ArrowUp');
  await o.page.evaluate(() => {
    const g = window.__vs;
    window.__drv.step(1);
    window.__pilot.stepUntil(() => g.player.vy < -0.5, 60);
  });
  await press(o.page, 'KeyE');
  const d = await o.page.evaluate(() => {
    const g = window.__vs;
    window.__drv.step(2);
    const y0 = g.player.y;
    window.__drv.step(12);
    return { y0, y1: g.player.y, st: window.__pilot.state(), n: window.__pilot.events.filter((e) => e.e === 'dash').length };
  });
  T.check(d.n === 3 && Math.abs(d.y1 - d.y0) < 0.02 && d.y0 > 1, `air-dash did not hold height (y ${f2(d.y0)} → ${f2(d.y1)})`);
  T.check(d.st.alive, `died during the dash test at ${f1(d.st.d)} m`);
  T.details.note = 'Dash-Shatter through cracked stone is exercised in endless-run (no cracked barrier exists on the authored route).';
  return `×${f2(a.speed / cruise)} for ${a.frames} frames; refused during cooldown; Space dashes too; air-dash held y ${f2(d.y0)} m`;
});

// ---------------------------------------------------------------------------------------------------
// The gap, collisions, the relic

async function gapFlight(T, lane, mode) {
  const o = await open(T);
  await o.page.evaluate((lane) => {
    const P = window.__pilot;
    P.begin();
    P.fly(316, { lane });
    P.release();
  }, lane);
  if (mode === 'jump-over') {
    // Jump early enough to pass over the mushroom's cap.
    await o.page.evaluate(() => window.__pilot.stepUntil(() => window.__vs.run.distance >= 323.6, 120));
    await press(o.page, 'ArrowUp');
  } else {
    await o.page.evaluate(() => window.__pilot.stepUntil(() => window.__pilot.events.some((e) => e.e === 'bounce'), 120));
    if (mode === 'glide') await o.page.keyboard.down('ArrowUp');
  }
  const r = await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    let maxY = 0;
    let n = 0;
    let glideFrames = 0;
    window.__drv.step(1);
    while (n < 400 && g.run.phase === 'running' && !(g.player.grounded && g.run.distance > 331)) {
      window.__drv.step(1);
      n++;
      maxY = Math.max(maxY, g.player.y);
      if (g.player.gliding) glideFrames++;
    }
    const landedAt = g.player.grounded ? g.run.distance : null;
    window.__drv.step(20);
    return { st: P.state(), maxY, airFrames: n, glideFrames, landedAt, ev: P.events.filter((e) => e.d > 316) };
  });
  if (mode === 'glide') await o.page.keyboard.up('ArrowUp');
  await o.ctx.close();
  return r;
}

test('glide-gap', 'mushroom at 328.4 m + hold ↑ carries every lane across the 330–342 m gap; the gap is real', async (T) => {
  const landings = [];
  let centre = null;
  for (const lane of [-1, 0, 1]) {
    const r = await gapFlight(T, lane, 'glide');
    if (lane === 0) centre = r;
    const bounce = firstEv(r.ev, 'bounce');
    T.check(!!bounce && bounce.d > 326.5 && bounce.d < 328.6, `lane ${lane}: no bounce on the lip (${f1(bounce?.d)} m)`);
    T.check(r.glideFrames > 5 && evs(r.ev, 'glide').some((e) => e.on), `lane ${lane}: holding ↑ did not open the glider`);
    T.check(r.st.alive && r.landedAt !== null && r.landedAt > 342 && r.st.y === 0, `lane ${lane}: did not land on the terrace (${r.st.alive ? `landed ${f1(r.landedAt)} m` : `died at ${f1(r.st.d)} m, ${r.st.cause}`})`);
    T.check(r.st.lane === lane, `lane ${lane}: ended in lane ${r.st.lane}`);
    landings.push(`${lane}: ${f1(r.landedAt)} m`);
  }
  const free = await gapFlight(T, 0, 'no-hold');
  T.details.noHold = { landedAt: free.landedAt, airFrames: free.airFrames, alive: free.st.alive, cause: free.st.cause };
  T.check(centre.airFrames > free.airFrames || !free.st.alive, `holding ↑ did not extend the flight (${centre.airFrames} vs ${free.airFrames} frames)`);
  T.check(free.landedAt === null || centre.landedAt > free.landedAt, `gliding landed no farther (${f1(centre.landedAt)} vs ${f1(free.landedAt)} m)`);
  const over = await gapFlight(T, 0, 'jump-over');
  T.details.jumpOver = { bounced: evs(over.ev, 'bounce').length, alive: over.st.alive, cause: over.st.cause, d: over.st.d };
  if (evs(over.ev, 'bounce').length > 0) T.check(false, 'could not get past the mushroom without bouncing: the "gap is real" control did not run');
  else T.check(!over.st.alive && over.st.cause === 'fall', `a runner who jumps the mushroom and does not glide should fall into the gap (alive ${over.st.alive}, cause ${over.st.cause}, d ${f1(over.st.d)})`);
  const noHold = free.st.alive ? `without hold lands ${f1(free.landedAt)} m (${free.airFrames} vs ${centre.airFrames} frames in the air)` : `without hold: ${free.st.cause} at ${f1(free.st.d)} m`;
  return `glide landings ${landings.join(', ')} (apex ${f1(centre.maxY)} m); ${noHold}; jumping over the mushroom → ${over.st.cause} at ${f1(over.st.d)} m`;
});

test('collision-edges', 'dead-on hurdle = crash; hurdles in the next lane do not touch; a late swerve = stumble', async (T) => {
  // (a) dead-on, no input.
  let o = await open(T);
  const a = await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    P.begin();
    P.stepUntil(() => g.run.phase !== 'running', 900);
    return { st: P.state(), ev: P.events };
  });
  const death = firstEv(a.ev, 'death');
  T.check(a.st.phase === 'dead' && a.st.cause === 'crash', `running into the 60 m hurdle: phase ${a.st.phase}, cause ${a.st.cause}`);
  T.check(!!death && Math.abs(death.d - 59.25) < 0.35, `crash at ${f2(death?.d)} m, expected at the hurdle's face 59.25 m`);
  await o.ctx.close();
  // (b) centre lane past the 80 m hurdles in both side lanes.
  o = await open(T);
  const b = await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    P.begin();
    P.fly(74, { lane: 0 });
    P.release();
    const hs = [P.ob(0, 80, -1), P.ob(0, 80, 1)];
    P.stepUntil(() => g.run.distance >= 90, 200);
    return { st: P.state(), hit: hs.map((h) => h.hit), gap: hs.map((h) => h.gap), d: hs.map((h) => h.d), ev: P.events.filter((e) => e.d > 70) };
  });
  T.check(b.st.alive && b.st.speedMul === 1 && evs(b.ev, 'stumble').length === 0, 'the side-lane hurdles at 80 m affected a centre-lane runner');
  T.check(b.hit.every((h) => h === false) && b.gap.every((g) => g > 0.5), `hurdles registered contact (hit ${b.hit}, clearance ${b.gap.map(f2)})`);
  await o.ctx.close();
  // (c) swerve into the flank of the left hurdle at 80 m.
  o = await open(T);
  await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    P.begin();
    P.fly(74, { lane: 0 });
    P.release();
    P.stepUntil(() => g.run.distance >= 79.4, 200);
  });
  await press(o.page, 'ArrowLeft');
  const c = await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    window.__drv.step(12);
    const mid = P.state();
    P.stepUntil(() => g.run.distance >= 112 || g.run.phase !== 'running', 600);
    return { mid, st: P.state(), ev: P.events.filter((e) => e.d > 78), warn: document.querySelector('.hud-warn')?.classList.contains('show') };
  });
  const st = firstEv(c.ev, 'stumble');
  T.details.swerve = { stumble: st, after: { lane: c.mid.lane, speedMul: c.mid.speedMul, threat: c.mid.threat } };
  T.check(!!st, `swerving into the hurdle's flank gave no stumble (alive ${c.mid.alive}, cause ${c.mid.cause})`);
  T.check(c.mid.alive && c.mid.speedMul < 0.9, `after the stumble: alive ${c.mid.alive}, speed ×${f2(c.mid.speedMul)} (expected the 0.62 slow-down)`);
  T.check(c.st.alive && c.st.speedMul === 1, `did not recover after the stumble (alive ${c.st.alive}, ×${f2(c.st.speedMul)} at ${f1(c.st.d)} m)`);
  return `dead-on: crash at ${f2(death?.d)} m; adjacent hurdles: clearance ${f2(b.gap[0])} m, untouched; late swerve: "${st?.kind}" stumble, back to lane ${c.mid.lane}, recovered by ${f1(c.st.d)} m`;
});

test('relic-358', 'the relic on the landing (358 m, centre) is collected and starts the pipe pulse', async (T) => {
  const o = await open(T);
  const r = await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    P.begin();
    P.fly(350, { lane: 0 });
    const before = { relics: g.run.relics, pulse: P.pulse(), flow: g.run.chain };
    P.fly(372, { lane: 0 });
    return { before, st: P.state(), pulse: P.pulse(), ev: P.events.filter((e) => e.d > 350), hud: document.querySelector('.hud-relics b')?.textContent, toast: document.querySelector('.hud-toast')?.textContent };
  });
  const relic = firstEv(r.ev, 'relic');
  T.check(r.before.relics === 0, `relics already ${r.before.relics} before the landing`);
  T.check(!!relic && Math.abs(relic.d - 358) < 1.2 && relic.total === 1, `no relic event at 358 m (${JSON.stringify(relic)})`);
  T.check(r.st.relics === 1, `run.relics is ${r.st.relics}`);
  T.check(r.hud === '1', `HUD relic counter shows "${r.hud}"`);
  let pulse;
  if (r.pulse === undefined) pulse = 'pulse: not reachable through window.__vs in this build (not asserted)';
  else {
    T.check(r.before.pulse < 0 && r.pulse >= 358, `pulse did not start (before ${r.before.pulse}, after ${f1(r.pulse)})`);
    pulse = `pulse front ${f1(r.before.pulse)} → ${f1(r.pulse)} m`;
  }
  return `relic at ${f1(relic?.d)} m, run.relics 1, HUD "1"; ${pulse}`;
});

// ---------------------------------------------------------------------------------------------------
// The authored route, both ways, at cruise / minimum / maximum speed

async function flyRoute(T, { route, lane, until = 800, speed = null, dateNow = null }) {
  const cal = speed === null ? null : await calibrate(T);
  const o = await open(T, { dateNow });
  const r = await o.page.evaluate(
    ({ route, lane, until, speed, cal }) => {
      const P = window.__pilot;
      P.begin();
      if (speed !== null) P.forceSpeed(speed, cal);
      const st = P.fly(until, { route, lane });
      return { st, ev: P.events, coins: P.coins, trace: P.trace, dropped: window.__vs.course.dropped };
    },
    { route, lane, until, speed, cal },
  );
  await o.ctx.close();
  return r;
}

function routeChecks(T, r, { route, lane, until, speed = null }) {
  const tag = `${route}${lane === undefined ? '' : ` lane ${lane}`}${speed === null ? '' : ` @ ${speed} m/s`}`;
  const tr = r.trace;
  const where = r.st.alive ? '' : `DIED at ${f1(r.st.d)} m (${r.st.cause}), lane ${r.st.lane}`;
  T.check(r.st.alive && r.st.d >= until, `${tag}: ${where || `stopped at ${f1(r.st.d)} m (${r.st.phase})`}`);
  T.check(evs(r.ev, 'stumble').length === 0, `${tag}: stumbled at ${evs(r.ev, 'stumble').map((e) => f1(e.d)).join(', ')} m`);
  const gapBounce = firstEv(r.ev, 'bounce', 326, 329);
  const gapLand = firstEv(r.ev, 'land', 330, 400);
  T.check(!!gapBounce, `${tag}: no bounce on the lip at 328.4 m`);
  T.check(!!gapLand && gapLand.d > 342, `${tag}: gap landing at ${f1(gapLand?.d)} m (terrace starts at 342 m)`);
  const out = { gapLand: gapLand?.d };
  if (speed !== null) {
    // Cruise outside dashes / the boost ring should be the forced value.
    const s = tr.filter((f) => f[0] > 100 && f[0] < 300).map((f) => f[6]);
    const med = s.sort((a, b) => a - b)[s.length >> 1];
    T.check(Math.abs(med - speed) < 0.15, `${tag}: speed override not in effect (median ${f2(med)} m/s)`);
  }
  if (route === 'low') {
    const inCentre = tr.filter((f) => f[0] >= 590 && f[0] <= 600 && (f[3] === 0 || Math.abs(f[1]) < 1.0));
    T.check(inCentre.length === 0, `${tag}: in the centre lane between 590 and 600 m`);
    T.check(!firstEv(r.ev, 'bounce', 590, 610), `${tag}: took the 598 m mushroom`);
    const high = tr.filter((f) => f[0] > 600 && f[0] < until && f[2] > 3);
    T.check(high.length === 0, `${tag}: left the ground after 600 m (y ${f1(high[0]?.[2])} at ${f1(high[0]?.[0])} m)`);
    if (lane !== undefined && lane !== 0) T.check(tr.every((f) => f[3] === lane || f[0] < 30), `${tag}: left its lane`);
  } else {
    const up = firstEv(r.ev, 'bounce', 595, 600);
    const on = r.ev.find((e) => e.e === 'land' && e.high && e.d > 600 && e.d < 676);
    const walk = tr.filter((f) => f[0] >= (on?.d ?? 612) + 1 && f[0] <= 673);
    const relic = firstEv(r.ev, 'relic', 636, 644);
    const jump = firstEv(r.ev, 'jump', 668, 678);
    const ring = firstEv(r.ev, 'ring', 676, 686);
    const glide = r.ev.find((e) => e.e === 'glide' && e.on && e.d > 676);
    const down = r.ev.find((e) => e.e === 'land' && !e.high && e.d > 676);
    T.check(!!up, `${tag}: no bounce on the 598 m mushroom`);
    T.check(!!on, `${tag}: did not land on the walkway (601–676 m)`);
    T.check(walk.length > 0 && walk.every((f) => f[4] === 1 && Math.abs(f[2] - 4.6) < 0.01 && f[3] === 0), `${tag}: did not stay on the walkway`);
    T.check(!!relic, `${tag}: missed the relic at 640 m`);
    T.check(!!jump && !!ring, `${tag}: ${jump ? 'missed the boost ring' : 'did not jump off the walkway end'}`);
    T.check(!!glide, `${tag}: no glide over the cistern`);
    T.check(!!down && down.d > 680, `${tag}: no landing beyond the cistern lip`);
    Object.assign(out, { up: up?.d, on: on?.d, relic: relic?.d, jump: jump?.d, ring: ring?.d, down: down?.d });
  }
  T.check(r.dropped === 0, `${tag}: course.dropped = ${r.dropped}`);
  return out;
}

const LANE_NAME = { '-1': 'left', 0: 'centre', 1: 'right' };
test('route-low', 'LOW route 0 → 800 m on the ground, from each of the three lanes (never the 598 m mushroom)', async (T) => {
  const bits = [];
  for (const lane of [-1, 0, 1]) {
    const r = await flyRoute(T, { route: 'low', lane });
    const k = routeChecks(T, r, { route: 'low', lane, until: 800 });
    T.details[`lane${lane}`] = { end: r.st, coins: r.coins, events: r.ev.filter((e) => !['flowLost', 'goal', 'laneChange', 'glide'].includes(e.e)) };
    bits.push(`${LANE_NAME[lane]}: ${r.st.alive ? `${Math.floor(r.st.d)} m` : `died ${f1(r.st.d)} m`}, ${evs(r.ev, 'jump').length} jumps ${evs(r.ev, 'roll').length} rolls ${r.coins} coins, gap landing ${f1(k.gapLand)}`);
  }
  return bits.join('; ');
});

test('route-high', 'HIGH route: 598 m mushroom → walkway → relic at 640 → ring → glide over the cistern → 800 m', async (T) => {
  const r = await flyRoute(T, { route: 'high', lane: 0 });
  const k = routeChecks(T, r, { route: 'high', lane: 0, until: 800 });
  T.details.end = r.st;
  T.details.events = r.ev.filter((e) => !['flowLost', 'goal', 'laneChange'].includes(e.e));
  T.check(r.st.relics === 2, `relics ${r.st.relics}, expected 2 (358 m and 640 m)`);
  return `bounce ${f1(k.up)} → on the walkway ${f1(k.on)} → relic ${f1(k.relic)} → jump ${f1(k.jump)} → ring ${f1(k.ring)} → landed ${f1(k.down)} m; alive at ${Math.floor(r.st.d)} m, ${r.coins} coins, ${r.st.relics} relics`;
});

for (const which of ['min', 'max'])
  test(`speed-${which}`, `LOW and HIGH routes with the cruise speed pinned to the ${which}imum (gap jump and 598 m bounce must still work)`, async (T) => {
    const cal = await calibrate(T);
    const speed = which === 'min' ? cal.start : cal.max;
    T.details.calibration = cal;
    T.details.patch = 'Rules.fixedUpdate wrapped: run.speedMul = target / cruise(distance) before every 1/120 s step (see tools/lib/pilot.mjs forceSpeed)';
    const bits = [];
    for (const route of ['low', 'high']) {
      const r = await flyRoute(T, { route, lane: 0, until: 790, speed });
      const k = routeChecks(T, r, { route, lane: 0, until: 790, speed });
      T.details[route] = { end: r.st, marks: k };
      bits.push(route === 'low' ? `low: ${r.st.alive ? 'ok' : `died ${f1(r.st.d)} m`}, gap landing ${f1(k.gapLand)} m` : `high: ${r.st.alive ? 'ok' : `died ${f1(r.st.d)} m`}, on walkway ${f1(k.on)} m, ring ${f1(k.ring)}, down ${f1(k.down)} m`);
    }
    return `${f2(speed)} m/s (curve read back from the game: ${f2(cal.start)}–${f2(cal.max)}) — ${bits.join('; ')}`;
  });

// ---------------------------------------------------------------------------------------------------
// Endless hand-over

/** Independent look at the generated course between `from` and `to`: floors, gaps, a path on foot. */
function analyseCourse(course, from, to, speedAt) {
  const step = 0.25;
  const n = Math.round((to - from) / step) + 1;
  const lanes = [-1, 0, 1];
  const ground = course.spans.filter((s) => Math.abs(s.y) < 0.6);
  const floor = lanes.map((L) => {
    const a = new Uint8Array(n);
    for (const s of ground) {
      if (L * 2 < s.x0 || L * 2 > s.x1) continue;
      const i0 = Math.max(0, Math.ceil((s.d0 - from) / step - 1e-9));
      const i1 = Math.min(n - 1, Math.floor((s.d1 - from) / step + 1e-9));
      for (let i = i0; i <= i1; i++) a[i] = 1;
    }
    return a;
  });
  const hasFloor = (L, d0, d1) => {
    const a = floor[L + 1];
    for (let i = Math.max(0, Math.ceil((d0 - from) / step)); i <= Math.min(n - 1, Math.floor((d1 - from) / step)); i++) if (!a[i]) return false;
    return true;
  };
  const voids = [];
  lanes.forEach((L, li) => {
    let s = -1;
    for (let i = 0; i <= n; i++) {
      const isVoid = i < n && !floor[li][i];
      if (isVoid && s < 0) s = i;
      else if (!isVoid && s >= 0) {
        const d0 = from + s * step;
        const d1 = from + i * step;
        const v = speedAt(d0);
        const len = d1 - d0;
        const run = { lane: L, d0, d1, len, kind: 'no-way', i0: s, i1: i - 1 };
        const mush = course.obs.find((o) => o.kind === 7 && o.x === L * 2 && o.y < 1 && o.d > d0 - 3.5 && o.d < d0 + 0.5);
        if (i === n || s === 0) run.kind = 'edge-of-scan';
        else if (mush) {
          // Ballistic flight from the cap, no glider: 2·v0/g seconds.
          const air = mush.chain ? 0.65 : 0.99;
          const ring = course.obs.find((o) => o.kind === 8 && o.x === L * 2 && o.d > mush.d && o.d < d1);
          if (d1 <= mush.d - 1 + v * air + 0.5) run.kind = 'bounce';
          else if (ring && d1 <= mush.d - 1 + v * 1.45) run.kind = 'bounce+ring';
          else if ([L - 1, L + 1].some((A) => A >= -1 && A <= 1 && hasFloor(A, d0, Math.min(to, d0 + v)))) run.kind = 'bounce+steer';
        } else if (len <= v * 0.5) run.kind = 'jump';
        voids.push(run);
        s = -1;
      }
    }
  });
  // Cells: 0 floor, 1 crossable in-lane, 2 impassable, 3 "thrown up, steer sideways".
  const cell = lanes.map((_, li) => Uint8Array.from(floor[li], (f) => (f ? 0 : 2)));
  for (const r of voids) {
    const k = r.kind === 'no-way' ? 2 : r.kind === 'bounce+steer' ? 3 : 1;
    for (let i = r.i0; i <= r.i1; i++) cell[r.lane + 1][i] = k;
  }
  for (const o of course.obs) {
    if (o.kind !== 2 || o.y > 1) continue;
    const li = Math.round(o.x / 2) + 1;
    for (let i = Math.max(0, Math.ceil((o.d - 0.9 - from) / step)); i <= Math.min(n - 1, Math.floor((o.d + 0.9 - from) / step)); i++) cell[li][i] = 2;
  }
  let alive = [0, 1, 2].map((li) => cell[li][0] !== 2);
  let deadAt = null;
  for (let i = 1; i < n && deadAt === null; i++) {
    const next = [0, 1, 2].map((li) => alive[li] && cell[li][i] !== 2 && cell[li][i] !== 3);
    for (let pass = 0; pass < 2; pass++)
      for (let li = 0; li < 3; li++) {
        if (next[li] || cell[li][i] !== 0) continue;
        for (const a of [li - 1, li + 1]) {
          if (a < 0 || a > 2) continue;
          // Step across from open floor, or steer across out of a throw.
          if ((next[a] && cell[a][i] === 0) || (alive[a] && cell[a][i] === 3)) next[li] = true;
        }
      }
    alive = next;
    if (!alive.some(Boolean)) deadAt = from + i * step;
  }
  const picks = course.picks.filter((p) => p.d >= from && p.d <= to);
  const kinds = {};
  for (const r of voids) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
  return { voids, kinds, deadAt, picks: picks.length, relics: picks.filter((p) => p.relic).length, noWay: voids.filter((r) => r.kind === 'no-way') };
}

const OB_NAMES = ['hurdle', 'arch', 'bramble', 'cracked', 'drone', 'roller', 'pool', 'mushroom', 'ring'];
async function endlessSeed(T, dateNow, to) {
  const cal = await calibrate(T);
  const o = await open(T, { dateNow });
  const merged = { spans: new Map(), obs: new Map(), picks: new Map() };
  const speeds = [];
  let dropped = 0;
  let peak = { spans: 0, obs: 0, picks: 0 };
  let gen = null;
  const absorb = (c) => {
    for (const s of c.spans) merged.spans.set(s.id, s);
    for (const ob of c.obs) merged.obs.set(`${ob.kind}|${ob.vz ? 'r' + Math.round(ob.x) + '|' + merged.obs.size : ob.d}|${ob.x}|${ob.y}`, ob);
    for (const p of c.picks) merged.picks.set(`${p.d}|${p.x}|${p.y}`, p);
    dropped = Math.max(dropped, c.dropped);
    peak = { spans: Math.max(peak.spans, c.spans.length), obs: Math.max(peak.obs, c.obs.length), picks: Math.max(peak.picks, c.picks.length) };
    gen = c.gen;
  };
  await o.page.evaluate(() => {
    window.__pilot.begin();
    window.__pilot.fly(740, { route: 'low', lane: 0 });
  });
  let st = null;
  for (let d = 760; d <= to + 20; d += 20) {
    const r = await o.page.evaluate((d) => {
      const P = window.__pilot;
      const st = P.fly(d, { route: 'low', lane: 0 });
      return { st, c: P.course(), norm: window.__vs.run.speedNorm };
    }, d);
    st = r.st;
    absorb(r.c);
    if (st.phase === 'running') speeds.push([st.d, cal.start + (cal.max - cal.start) * r.norm]);
    if (st.phase !== 'running') break;
  }
  const died = st.alive ? null : { d: st.d, cause: st.cause, lane: st.lane };
  if (died) {
    // The pilot is out: read the rest of the course without a runner (the harness's freeze-and-place).
    for (let d = Math.ceil(st.d / 20) * 20 + 20; d <= to + 20; d += 20) {
      const c = await o.page.evaluate((d) => {
        window.__drv.freezeAt(d);
        window.__drv.step(1);
        return window.__pilot.course();
      }, d);
      absorb(c);
    }
  }
  const fin = await o.page.evaluate(() => ({ st: window.__pilot.state(), ev: window.__pilot.events, coins: window.__pilot.coins }));
  await o.ctx.close();
  const course = { spans: [...merged.spans.values()], obs: [...merged.obs.values()], picks: [...merged.picks.values()] };
  // Cruise speed at d: the last value the game reported at or before it (never an over-estimate).
  const speedAt = (d) => {
    let best = cal.start;
    for (const [sd, sv] of speeds) if (sd <= d) best = sv;
    return best;
  };
  return { course, speedAt, dropped, peak, gen, died, st: fin.st, ev: fin.ev, coins: fin.coins };
}

const SEEDS = [null, 1700000111111, 1700000222222, 1700000333333, 1700000444444, 1700000555555, 1700000666666, 1700000777777].slice(0, seedCount);
let endlessCache = null;
async function endlessAll(T) {
  if (!endlessCache) {
    endlessCache = [];
    for (const s of SEEDS) endlessCache.push({ seed: s ?? 'default', ...(await endlessSeed(T, s, 1520)) });
  }
  return endlessCache;
}

test('endless-course', 'hand-over at 780 m: floor in every lane or a marked crossing, a path on foot, pickups, course.dropped = 0 (to 1520 m)', async (T) => {
  const runs = await endlessAll(T);
  const bits = [];
  for (const r of runs) {
    const a = analyseCourse(r.course, 760, 1520, r.speedAt);
    const seam = analyseCourse(r.course, 770, 800, r.speedAt);
    const tag = `seed ${r.seed}`;
    const kinds = {};
    for (const o of r.course.obs) if (o.d >= 780) kinds[OB_NAMES[o.kind]] = (kinds[OB_NAMES[o.kind]] ?? 0) + 1;
    T.details[tag] = { voids: a.kinds, noWay: a.noWay, deadAt: a.deadAt, picks: a.picks, relics: a.relics, obstacles: kinds, poolPeak: r.peak, generator: r.gen, dropped: r.dropped };
    T.check(seam.voids.length === 0, `${tag}: a hole in the paving across the hand-over (770–800 m): ${seam.voids.map((v) => `lane ${v.lane} ${f1(v.d0)}–${f1(v.d1)}`).join(', ')}`);
    T.check(a.noWay.length === 0, `${tag}: ${a.noWay.length} hole(s) with no way across: ${a.noWay.slice(0, 3).map((v) => `lane ${v.lane} ${f1(v.d0)}–${f1(v.d1)} m`).join(', ')}`);
    T.check(a.deadAt === null, `${tag}: no path on foot past ${f1(a.deadAt)} m`);
    T.check(r.dropped === 0, `${tag}: course.dropped = ${r.dropped}`);
    T.check(r.gen && r.gen.cursor >= 1520, `${tag}: generator stopped at ${f1(r.gen?.cursor)} m`);
    let empty = null;
    for (let d = 780; d < 1500 && empty === null; d += 60) if (!r.course.picks.some((p) => p.d >= d && p.d < d + 120)) empty = d;
    T.check(a.picks > 50 && empty === null, `${tag}: pickups missing (${a.picks} in 760–1520 m${empty === null ? '' : `, none in ${empty}–${empty + 120} m`})`);
    if (r.gen?.repaired) T.note(`${tag}: generator repaired ${r.gen.repaired} chunk(s)`);
    bits.push(`${tag}: ${a.voids.length} gaps (${Object.entries(a.kinds).map(([k, v]) => `${v} ${k}`).join(', ')}), ${a.picks} pickups (${a.relics} relics), ${r.gen?.chunks} chunks, pools peak ${r.peak.spans}/260 spans ${r.peak.obs}/160 obstacles ${r.peak.picks}/640 pickups`);
  }
  return bits.join(' · ');
});

test('endless-run', 'the pilot plays on from 780 m to 1500 m; zones change; cracked barriers shatter', async (T) => {
  const runs = await endlessAll(T);
  const bits = [];
  for (const r of runs) {
    const tag = `seed ${r.seed}`;
    const zones = evs(r.ev, 'zone');
    T.details[tag] = { end: r.st, died: r.died, zones, coins: r.coins, shatters: r.st.shatters, splits: evs(r.ev, 'split').map((e) => e.route), stumbles: evs(r.ev, 'stumble') };
    T.check(!r.died, `${tag}: pilot died at ${f1(r.died?.d)} m (${r.died?.cause}, lane ${r.died?.lane}) — look at the course there before blaming the game`);
    if (!r.died) {
      T.check(r.st.d >= 1500, `${tag}: stopped at ${f1(r.st.d)} m`);
      T.check(zones.length >= 2 && r.st.zoneIndex >= 2, `${tag}: zones did not advance (index ${r.st.zoneIndex}, changes at ${zones.map((z) => f1(z.d)).join(', ')} m)`);
      T.check(zones[0]?.mist === true, `${tag}: first zone change is not into the mist`);
    }
    bits.push(`${tag}: ${r.died ? `died ${f1(r.died.d)} m (${r.died.cause})` : `alive at ${Math.floor(r.st.d)} m`}, zones at ${zones.map((z) => Math.round(z.d)).join('/')} m, ${r.coins} coins, ${r.st.shatters} shattered, ${r.st.bounces} bounces, ${evs(r.ev, 'stumble').length} stumbles`);
  }
  return bits.join(' · ');
});

// ---------------------------------------------------------------------------------------------------
// Pause, death, restart

test('pause-key', 'Esc / P pause, any key resumes; nothing advances while paused', async (T) => {
  const o = await open(T);
  await o.page.evaluate(() => {
    window.__pilot.begin();
    window.__pilot.stepUntil(() => window.__vs.run.distance >= 10);
  });
  const snap = () =>
    o.page.evaluate(() => {
      const g = window.__vs;
      return { phase: g.run.phase, d: g.run.distance, t: g.run.simTime, x: g.player.x, y: g.player.y, lane: g.player.lane, score: g.run.score, card: !document.getElementById('pause').classList.contains('hidden') };
    });
  const stepN = (n) => o.page.evaluate((n) => window.__drv.step(n), n);
  await press(o.page, 'Escape');
  const p0 = await snap();
  await stepN(120);
  const p1 = await snap();
  T.check(p0.phase === 'paused' && p0.card, `Esc did not pause (phase ${p0.phase}, card ${p0.card})`);
  T.check(p1.d === p0.d && p1.t === p0.t && p1.x === p0.x && p1.y === p0.y && p1.score === p0.score, `the run moved while paused: ${f2(p0.d)} → ${f2(p1.d)} m over 2 s`);
  await press(o.page, 'Escape');
  const r0 = await snap();
  await stepN(30);
  const r1 = await snap();
  T.check(r0.phase === 'running' && !r0.card, `Esc did not resume (phase ${r0.phase})`);
  const moved = r1.d - r0.d;
  T.check(moved > 5 && moved < 9, `after resuming, 0.5 s covered ${f2(moved)} m (a jump in time?)`);
  await press(o.page, 'KeyP');
  const q0 = await snap();
  await stepN(60);
  const q1 = await snap();
  T.check(q0.phase === 'paused' && q1.d === q0.d, `P did not pause cleanly (phase ${q0.phase})`);
  await press(o.page, 'ArrowLeft');
  const q2 = await snap();
  await stepN(20);
  const q3 = await snap();
  T.check(q2.phase === 'running', `a key press did not resume (phase ${q2.phase})`);
  T.details.resumeKeyAlsoActs = q3.lane !== q0.lane;
  if (q3.lane !== q0.lane) T.note(`the key that resumes is also played: ← resumed and moved the runner to lane ${q3.lane}`);
  // Losing focus pauses.
  await o.page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const b0 = await snap();
  await stepN(30);
  const b1 = await snap();
  T.check(b0.phase === 'paused' && b1.d === b0.d, `window blur did not pause (phase ${b0.phase})`);
  return `Esc: frozen at ${f2(p0.d)} m for 120 frames, resumed at the same speed (${f2(moved)} m in 0.5 s); P pauses; a key resumes; blur pauses`;
});

test('pause-touch', 'the HUD pause button pauses, RESUME resumes (touch)', async (T) => {
  const o = await open(T, { vp: 'portrait' });
  const touch = await touchKit(o);
  await o.page.evaluate(() => {
    window.__pilot.begin();
    window.__pilot.stepUntil(() => window.__vs.run.distance >= 10);
  });
  const size = await o.page.evaluate(() => {
    const r = document.querySelector('.hud-pause').getBoundingClientRect();
    return [Math.round(r.width), Math.round(r.height)];
  });
  await touch.tapOn('.hud-pause');
  const p = await o.page.evaluate(() => {
    const g = window.__vs;
    const d0 = g.run.distance;
    const t0 = g.run.simTime;
    const phase = g.run.phase;
    window.__drv.step(90);
    return { phase, same: g.run.distance === d0 && g.run.simTime === t0, card: !document.getElementById('pause').classList.contains('hidden'), d: d0 };
  });
  T.check(p.phase === 'paused' && p.card, `the pause button did not pause (phase ${p.phase})`);
  T.check(p.same, 'the run moved while paused');
  await touch.tapOn('[data-pz="resume"]');
  const r = await o.page.evaluate(() => {
    const g = window.__vs;
    const phase = g.run.phase;
    const d0 = g.run.distance;
    window.__drv.step(30);
    return { phase, moved: g.run.distance - d0 };
  });
  T.check(r.phase === 'running' && r.moved > 5, `RESUME did not resume (phase ${r.phase})`);
  return `pause button (${size[0]}×${size[1]} px) froze the run at ${f1(p.d)} m; RESUME continued it`;
});

test('pause-tap-anywhere', 'the pause card says "any key or tap resumes": a tap beside the card resumes (touch)', async (T) => {
  const o = await open(T, { vp: 'portrait' });
  const touch = await touchKit(o);
  await o.page.evaluate(() => {
    window.__pilot.begin();
    window.__pilot.stepUntil(() => window.__vs.run.distance >= 10);
  });
  await touch.tapOn('.hud-pause');
  const text = await o.page.evaluate(() => ({ phase: window.__vs.run.phase, text: document.querySelector('#pause p')?.textContent ?? '', under: document.elementFromPoint(40, 130)?.id || document.elementFromPoint(40, 130)?.className }));
  if (text.phase !== 'paused') throw new Skip('could not pause with the HUD button (see pause-touch)');
  if (!/tap/i.test(text.text)) throw new Skip(`the pause card no longer promises a tap resumes ("${text.text}")`);
  await touch.tap(40, 130);
  const r = await o.page.evaluate(() => {
    window.__drv.step(5);
    return window.__vs.run.phase;
  });
  T.check(r === 'running', `card says "${text.text}" but a tap on the dimmed screen (element under the finger: ${text.under}) leaves the game ${r}`);
  return 'a tap outside the card resumed the run';
});

test('death-restart', 'death → results card → RUN AGAIN: everything reset, the next run plays; HOME returns to the home page', async (T) => {
  const o = await open(T);
  const first = await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    P.begin();
    window.__drv.step(1);
    const fresh = P.course();
    P.fly(380, { lane: 0 });
    P.release();
    const pulse = P.pulse();
    P.stepUntil(() => g.run.phase !== 'running', 300);
    const dead = P.state();
    const frames = P.stepUntil(() => g.run.phase === 'over', 240);
    const over = document.querySelector('.gameover');
    return {
      fresh,
      pulse,
      dead,
      frames,
      phase: g.run.phase,
      card: !over.classList.contains('hidden'),
      cause: over.querySelector('.go-cause')?.textContent,
      stats: [...over.querySelectorAll('.go-stats b')].map((b) => b.textContent),
      again: !!over.querySelector('[data-go="again"]'),
      go: P.events.find((e) => e.e === 'gameOver'),
      coins: g.run.coins,
      relics: g.run.relics,
    };
  });
  T.check(first.dead.phase === 'dead' && first.dead.cause === 'crash' && Math.abs(first.dead.d - 391.3) < 1.5, `expected a crash on the 392 m hurdle, got ${first.dead.cause} at ${f1(first.dead.d)} m`);
  T.check(first.phase === 'over' && first.frames > 30 && first.frames < 120, `results did not follow the death beat (${first.frames} frames, phase ${first.phase})`);
  T.check(first.card && first.again && /CRASHED/.test(first.cause ?? ''), `results card not shown properly (cause "${first.cause}")`);
  T.check(!!first.go && first.go.distance >= Math.floor(first.dead.d) && first.go.distance <= first.dead.d + 4 && first.go.coins === first.coins && first.go.relics === 1, `gameOver payload off: ${JSON.stringify(first.go)}`);
  T.check((first.stats[0] ?? '').startsWith(String(first.go?.distance)), `results card distance "${first.stats[0]}" ≠ ${first.go?.distance} m`);
  // Inside the 180 ms guard a key must not skip the results.
  await press(o.page, 'Space');
  const guarded = await o.page.evaluate(() => window.__vs.run.phase);
  T.check(guarded === 'over', 'Space skipped the results inside the 180 ms guard');
  await o.page.evaluate(() => window.__drv.step(15));
  // R restarts without being a gameplay key (Space is the dash as well: see restart-space).
  await press(o.page, 'KeyR');
  const again = await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    const st = P.state();
    const now = P.course();
    const pulse = P.pulse();
    window.__drv.step(8);
    return { st, now, pulse, cardHidden: document.querySelector('.gameover').classList.contains('hidden'), hudDist: document.querySelector('.hud-dist b')?.textContent, simTime: st.simTime, flow: g.run.flow, threat: g.run.threat, player: { lane: g.player.lane, x: g.player.x, y: g.player.y, vy: g.player.vy, grounded: g.player.grounded, alive: g.player.alive, dashCd: g.player.dashCd, rollT: g.player.rollT } };
  });
  const authored = (c) => ({
    obs: c.obs.filter((x) => x.d < 780).map((x) => `${x.kind}@${x.d}/${x.x}/${x.y}`).sort().join(' '),
    hit: c.obs.filter((x) => x.hit).length,
    picks: c.picks.filter((x) => x.d < 780).length,
    relics: c.picks.filter((x) => x.relic && x.d < 780).map((x) => x.d).sort().join(','),
    spans: c.spans.filter((x) => x.d1 <= 780).map((x) => `${x.d0}-${x.d1}/${x.x0}/${x.y}`).sort().join(' '),
  });
  const A = authored(first.fresh);
  const B = authored(again.now);
  T.check(again.st.phase === 'running' && again.st.d < 0.5 && again.simTime < 0.05, `restart did not start a fresh run (phase ${again.st.phase}, d ${f2(again.st.d)})`);
  T.check(again.st.coins === 0 && again.st.relics === 0 && again.st.score === 0 && again.flow === 1 && again.threat === 0, `run counters not reset (${again.st.coins} coins, ${again.st.relics} relics, score ${again.st.score})`);
  const pl = again.player;
  T.check(pl.lane === 0 && pl.x === 0 && pl.y === 0 && pl.vy === 0 && pl.grounded && pl.alive && pl.dashCd === 0 && pl.rollT === 0, `player not reset: ${JSON.stringify(pl)}`);
  T.check(A.obs === B.obs && B.hit === 0, `obstacles differ after restart (${B.hit} still marked hit)`);
  T.check(A.picks === B.picks && A.relics === B.relics, `pickups differ after restart (${B.picks} vs ${A.picks}; relics at ${B.relics})`);
  T.check(A.spans === B.spans, 'floor spans differ after restart');
  if (first.pulse !== undefined) T.check(first.pulse >= 358 && again.pulse < 0, `world pulse not reset (was ${f1(first.pulse)}, now ${f1(again.pulse)})`);
  T.check(again.cardHidden && Number(again.hudDist) < 4, `results still showing / HUD distance "${again.hudDist}" after restart`);
  // The second run plays.
  const second = await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    const n0 = P.events.length;
    P.fly(170, { lane: 0 });
    P.release();
    const mid = P.state();
    P.stepUntil(() => g.run.phase === 'over', 600);
    window.__drv.step(15);
    return { mid, jumps: P.events.slice(n0).filter((e) => e.e === 'jump').length, phase: g.run.phase, cause: g.run.deathCause };
  });
  T.check(second.mid.alive && second.mid.d >= 170 && second.jumps >= 2, `the second run did not play (alive ${second.mid.alive}, ${f1(second.mid.d)} m, ${second.jumps} jumps)`);
  T.check(second.phase === 'over', `second run did not end on the 182 m arch (phase ${second.phase})`);
  await press(o.page, 'KeyH');
  const home = await o.page.evaluate(() => {
    const g = window.__vs;
    window.__drv.step(70);
    return { phase: g.run.phase, d: g.run.distance, home: !document.getElementById('home').classList.contains('off'), label: document.querySelector('[data-hm="run"] b')?.textContent, pills: document.querySelectorAll('.hm-pill').length, hud: document.querySelector('.run-hud').classList.contains('off') };
  });
  T.check(home.phase === 'ready' && home.home && home.d === 0 && home.hud, `H did not return to the home page (phase ${home.phase})`);
  T.check(home.label === 'RUN' && home.pills >= 3, `home page after a run should be the full one (button "${home.label}", ${home.pills} counters)`);
  await press(o.page, 'Space');
  const third = await o.page.evaluate(() => {
    window.__pilot.stepUntil(() => window.__vs.run.phase === 'running', 120);
    window.__drv.step(30);
    return window.__pilot.state();
  });
  T.check(third.phase === 'running' && third.d > 3, 'could not launch again from the home page');
  return `crash ${f1(first.dead.d)} m → results after ${first.frames} frames ("${first.cause}", ${first.stats[0]}) → R: fresh run (course, player, counters${first.pulse !== undefined ? ', pulse' : ''} reset) → 170 m → H: home → Space: running`;
});

test('restart-space', 'Space on the results card ("RUN AGAIN  Space") restarts — and is not also played as a dash in the new run', async (T) => {
  const o = await open(T);
  const over = await dieAtFirstHurdle(o.page);
  T.check(over.phase === 'over', 'the run did not end on the first hurdle');
  const label = await o.page.evaluate(() => {
    window.__drv.step(15);
    return document.querySelector('[data-go="again"] b')?.textContent ?? 'RUN AGAIN';
  });
  await press(o.page, 'Space');
  const r = await o.page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    const phase = g.run.phase;
    const d = g.run.distance;
    const n0 = P.events.length;
    window.__drv.step(6);
    return { phase, d, dash: P.events.slice(n0).filter((e) => e.e === 'dash'), dashCd: g.player.dashCd, speed: g.run.speed };
  });
  T.check(r.phase === 'running' && r.d < 0.5, `Space did not restart (phase ${r.phase}, d ${f1(r.d)})`);
  T.check(r.dash.length === 0, `the Space that pressed "${label.trim()}" was also played as a dash at ${f1(r.dash[0]?.d)} m of the new run (speed ${f1(r.speed)} m/s, cooldown running)`);
  return 'Space restarted the run and nothing else';
});

// ---------------------------------------------------------------------------------------------------
// Saves

const readSave = (page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      /* reported by the caller */
    }
    return { keys: Object.keys(localStorage).sort(), raw, parsed, mem: JSON.parse(JSON.stringify(window.__vs.save.data)) };
  }, SAVE_KEY);

/** Launch, run into the first hurdle, wait for the results. */
const dieAtFirstHurdle = (page) =>
  page.evaluate(() => {
    const g = window.__vs;
    const P = window.__pilot;
    P.begin();
    P.stepUntil(() => g.run.phase === 'over', 1200);
    return { phase: g.run.phase, d: Math.floor(g.run.distance), coins: g.run.coins, score: g.run.score, go: P.events.find((e) => e.e === 'gameOver') };
  });

test('save-fresh', `a fresh profile creates ${SAVE_KEY} (and nothing else)`, async (T) => {
  const o = await open(T);
  const boot = await readSave(o.page);
  const run = await dieAtFirstHurdle(o.page);
  const s = await readSave(o.page);
  T.details.createdAt = boot.keys.includes(SAVE_KEY) ? 'boot' : 'end of the first run';
  T.check(run.phase === 'over', 'the first run did not finish');
  T.check(s.keys.length === 1 && s.keys[0] === SAVE_KEY, `localStorage keys after a run: [${s.keys.join(', ')}]`);
  T.check(!!s.parsed && s.parsed.v === 1, `save is not v1 JSON: ${String(s.raw).slice(0, 80)}`);
  T.check(s.parsed?.runsCompleted === 1 && s.parsed?.bestDistance === run.go?.distance && s.parsed?.coins === run.coins && s.parsed?.best === run.score, `save does not match the run: ${JSON.stringify({ runs: s.parsed?.runsCompleted, bestDistance: s.parsed?.bestDistance, coins: s.parsed?.coins, best: s.parsed?.best })} vs ${JSON.stringify(run.go)}`);
  T.check(!!s.parsed?.settings && typeof s.parsed.settings.master === 'number', 'settings missing from the save');
  return `no key at boot (${boot.keys.length} keys); after one run: ${SAVE_KEY} = v1, ${s.parsed?.bestDistance} m, ${s.parsed?.coins} coins, runsCompleted 1`;
});

test('save-reload', "a run's results and a changed setting survive a page reload", async (T) => {
  const o = await open(T);
  const run = await dieAtFirstHurdle(o.page);
  await o.page.evaluate(() => window.__drv.step(15));
  await press(o.page, 'KeyM'); // mute: a real settings change through a real key
  const before = await readSave(o.page);
  T.check(before.parsed?.settings?.muted === true, 'M did not store the mute setting');
  await o.page.reload();
  await o.page.waitForFunction(() => !!window.__vs && window.__vs.assetsSettled !== false, null, { timeout: 60000 });
  await installPilot(o.page);
  const after = await o.page.evaluate((key) => {
    window.__drv.takeClock();
    window.__drv.step(20);
    return {
      raw: localStorage.getItem(key),
      mem: JSON.parse(JSON.stringify(window.__vs.save.data)),
      stage: document.getElementById('home').dataset.stage,
      label: document.querySelector('[data-hm="run"] b')?.textContent,
      best: document.querySelector('.hm-pill.best b')?.textContent,
      coins: document.querySelector('.hm-pill.coins b')?.textContent,
      muted: !!document.querySelector('.hm-ico.muted'),
    };
  }, SAVE_KEY);
  T.check(after.raw === before.raw, 'the stored save changed across a reload');
  T.check(JSON.stringify(after.mem) === JSON.stringify(before.parsed), 'the save read after reload differs from what was written');
  T.check(after.mem.runsCompleted === 1 && after.mem.bestDistance === run.go?.distance && after.mem.coins === run.coins && after.mem.best === run.score, `values lost: ${JSON.stringify({ runs: after.mem.runsCompleted, bestDistance: after.mem.bestDistance, coins: after.mem.coins })}`);
  T.check(after.mem.settings.muted === true && after.muted, 'mute setting lost across the reload');
  T.check(after.stage === '1' && after.label === 'RUN', `home page does not show a returning player (stage ${after.stage}, "${after.label}")`);
  T.check(after.best === String(run.score) || after.best === run.score.toLocaleString('en-US'), `home BEST pill "${after.best}" ≠ ${run.score}`);
  return `after reload: best ${after.mem.best} (${after.mem.bestDistance} m), ${after.mem.coins} coins, 1 run, muted — home shows BEST ${after.best}`;
});

test('save-old', 'a save written by the original build loads untouched: same key, same values, and a run adds to it', async (T) => {
  if (!existsSync(FIXTURE)) throw new Skip(`fixture ${FIXTURE} is missing: create it with --write-fixture <baseline dist>`);
  const raw = readFileSync(FIXTURE, 'utf8').trim();
  const old = JSON.parse(raw);
  const subway = '{"legacy":"left alone"}';
  const o = await open(T, { storage: { [SAVE_KEY]: raw, [OLD_SUBWAY_KEY]: subway } });
  const boot = await o.page.evaluate(
    ({ key, subwayKey }) => {
      window.__drv.step(20);
      return {
        keys: Object.keys(localStorage).sort(),
        raw: localStorage.getItem(key),
        subway: localStorage.getItem(subwayKey),
        mem: JSON.parse(JSON.stringify(window.__vs.save.data)),
        stage: document.getElementById('home').dataset.stage,
        best: document.querySelector('.hm-pill.best b')?.textContent,
        rank: document.querySelector('.hm-pill.rank b')?.textContent,
        muted: !!document.querySelector('.hm-ico.muted'),
      };
    },
    { key: SAVE_KEY, subwayKey: OLD_SUBWAY_KEY },
  );
  const FIELDS = ['v', 'best', 'bestDistance', 'coins', 'relics', 'shards', 'rank', 'goalCursor', 'cloak', 'glider', 'runsCompleted', 'onboardingStage'];
  const diff = [];
  for (const k of FIELDS) if (JSON.stringify(boot.mem[k]) !== JSON.stringify(old[k])) diff.push(`${k}: ${JSON.stringify(old[k])} → ${JSON.stringify(boot.mem[k])}`);
  for (const k of Object.keys(old.settings)) if (boot.mem.settings?.[k] !== old.settings[k]) diff.push(`settings.${k}: ${old.settings[k]} → ${boot.mem.settings?.[k]}`);
  for (const k of ['owned', 'tiers', 'seen']) if (JSON.stringify(boot.mem[k]) !== JSON.stringify(old[k])) diff.push(`${k}: ${JSON.stringify(old[k])} → ${JSON.stringify(boot.mem[k])}`);
  if (JSON.stringify((boot.mem.goals ?? []).map((g) => [g.kind, g.tier, g.progress])) !== JSON.stringify((old.goals ?? []).map((g) => [g.kind, g.tier, g.progress]))) diff.push(`goals: ${JSON.stringify(old.goals)} → ${JSON.stringify(boot.mem.goals)}`);
  T.details.fixture = { best: old.best, bestDistance: old.bestDistance, coins: old.coins, relics: old.relics, runsCompleted: old.runsCompleted, settings: old.settings };
  T.details.diffAtBoot = diff;
  T.check(boot.raw !== null && boot.keys.includes(SAVE_KEY), `the old save was removed at boot (keys: ${boot.keys.join(', ')})`);
  T.check(boot.keys.length === 2, `unexpected localStorage keys: ${boot.keys.join(', ')}`);
  T.check(boot.raw === raw || JSON.stringify(JSON.parse(boot.raw)) === JSON.stringify(old), 'the stored save was rewritten with different content at boot');
  T.check(diff.length === 0, `values changed on load: ${diff.join('; ')}`);
  T.check(boot.subway === subway, `the retired ${OLD_SUBWAY_KEY} entry was touched`);
  T.check(boot.stage === '1' && boot.muted === !!old.settings.muted, `home page does not reflect the old save (stage ${boot.stage}, muted ${boot.muted})`);
  const run = await dieAtFirstHurdle(o.page);
  const s = await readSave(o.page);
  const p = s.parsed ?? {};
  T.check(s.keys.includes(SAVE_KEY) && s.keys.length === 2, `keys after a run: ${s.keys.join(', ')}`);
  T.check(p.runsCompleted === old.runsCompleted + 1, `runsCompleted ${old.runsCompleted} → ${p.runsCompleted}`);
  T.check(p.coins === old.coins + run.coins, `coins ${old.coins} + ${run.coins} → ${p.coins}`);
  T.check(p.bestDistance === Math.max(old.bestDistance, run.go?.distance ?? 0) && p.best === Math.max(old.best, run.score), `best not kept: ${old.best}/${old.bestDistance} m → ${p.best}/${p.bestDistance} m`);
  T.check(p.relics === old.relics && p.shards === old.shards && p.rank >= old.rank, `relics / shards / rank changed: ${old.relics}/${old.shards}/×${old.rank} → ${p.relics}/${p.shards}/×${p.rank}`);
  T.check(JSON.stringify(p.settings) === JSON.stringify({ ...p.settings, ...old.settings }), `settings changed after a run: ${JSON.stringify(p.settings)}`);
  T.check(p.cloak === old.cloak && p.glider === old.glider && old.owned.every((id) => p.owned.includes(id)), 'styles lost after a run');
  T.check((await o.page.evaluate((k) => localStorage.getItem(k), OLD_SUBWAY_KEY)) === subway, `the retired ${OLD_SUBWAY_KEY} entry was touched by a run`);
  return `baseline save (best ${old.best}, ${old.bestDistance} m, ${old.coins} coins, ${old.relics} relics, ${old.runsCompleted} runs, custom settings) read intact; after a run: runs ${p.runsCompleted}, coins ${p.coins}, best kept; key unchanged`;
});

test('save-corrupt', 'a corrupted or unusable save does not stop the game booting or saving', async (T) => {
  const variants = [
    ['truncated JSON', '{"v":1,"best":12,"sett'],
    ['null', 'null'],
    ['an array', '[1,2,3]'],
    ['wrong types', JSON.stringify({ v: 1, best: 'NaN', bestDistance: -5, coins: 1e99, rank: 999, goals: 'x', tiers: { a: 1 }, owned: [1, null, 'nope'], cloak: 42, settings: { quality: 7, master: 'loud', muted: 'yes' }, seen: 3 })],
    ['binary noise', '\u0000￿\ud800 not json at all '.repeat(50)],
  ];
  const ok = [];
  for (const [name, value] of variants) {
    const o = await open(T, { storage: { [SAVE_KEY]: value } });
    const boot = await o.page.evaluate(() => {
      window.__drv.step(10);
      const d = window.__vs.save.data;
      return { phase: window.__vs.run.phase, best: d.best, rank: d.rank, coins: d.coins, quality: d.settings.quality, master: d.settings.master };
    });
    const c = classify(o.errors);
    T.check(c.page.length === 0, `${name}: page error at boot: ${c.page[0]}`);
    T.check(boot.phase === 'ready' && Number.isFinite(boot.best) && boot.rank >= 1 && boot.rank <= 30 && Number.isFinite(boot.coins) && ['auto', 'high', 'performance'].includes(boot.quality) && boot.master >= 0 && boot.master <= 1, `${name}: unsafe values after load: ${JSON.stringify(boot)}`);
    const run = await dieAtFirstHurdle(o.page);
    const s = await readSave(o.page);
    T.check(run.phase === 'over' && !!s.parsed && s.parsed.v === 1 && s.parsed.runsCompleted >= 1, `${name}: the game could not play and save afterwards`);
    ok.push(name);
    await o.ctx.close();
  }
  // Storage that throws (private mode / quota).
  const o = await open(T, {
    init: () => {
      Storage.prototype.getItem = () => {
        throw new DOMException('denied', 'SecurityError');
      };
      Storage.prototype.setItem = () => {
        throw new DOMException('full', 'QuotaExceededError');
      };
    },
  });
  const run = await dieAtFirstHurdle(o.page);
  T.check(classify(o.errors).page.length === 0 && run.phase === 'over', `storage that throws: ${classify(o.errors).page[0] ?? `phase ${run.phase}`}`);
  ok.push('storage that throws');
  return `booted, played and saved with: ${ok.join(', ')}`;
});

// ---------------------------------------------------------------------------------------------------
// Portrait phone, touch only

test('portrait-touch', '390×844 touch only: boot, tap RUN, swipe lanes, swipe-up jump, rolls, glide over the gap, double-tap dash, RUN AGAIN', async (T) => {
  const server = args.url ? main : await serve(args.dist, args.base);
  const o = await open(T, { vp: 'portrait', server });
  const touch = await touchKit(o);
  const boot = await o.page.evaluate(() => ({ isTouch: window.__vs.rc.isTouch, w: innerWidth, h: innerHeight, dpr: devicePixelRatio, ratio: window.__vs.rc.pixelRatio }));
  const c = classify(o.errors);
  T.check(c.page.length === 0 && c.console.length === 0, `errors at boot: ${[...c.page, ...c.console].join(' | ')}`);
  T.check(boot.isTouch && boot.w === 390 && boot.h === 844, `not the portrait touch viewport: ${JSON.stringify(boot)}`);
  await o.page.evaluate(() => window.__drv.step(30));
  await touch.tapOn('[data-hm="run"]');
  const started = await o.page.evaluate(() => {
    const n = window.__pilot.stepUntil(() => window.__vs.run.phase === 'running', 120);
    window.__pilot.stepUntil(() => window.__vs.run.distance >= 8);
    return n;
  });
  T.check(started >= 0, 'tap on RUN did not start the run');
  // One lane change each way, by swipe.
  await touch.swipe(-70, 0);
  const l1 = await o.page.evaluate(() => {
    window.__drv.step(14);
    return window.__vs.player.lane;
  });
  await touch.swipe(70, 0);
  const l2 = await o.page.evaluate(() => {
    window.__drv.step(14);
    return window.__vs.player.lane;
  });
  T.check(l1 === -1 && l2 === 0, `swipes: lane ${l1} then ${l2}, expected −1 then 0`);
  // The pilot's decisions, performed as swipes: jump 60 m, 122 m, roll 182 m, 234 m, jump 290 m, glide the gap.
  const st = await touchFly(o, touch, 352, { lane: 0 });
  const ev = await o.page.evaluate(() => window.__pilot.events);
  const jumps = evs(ev, 'jump');
  const rolls = evs(ev, 'roll');
  const bounce = firstEv(ev, 'bounce', 326, 329);
  const glide = ev.find((e) => e.e === 'glide' && e.on && e.d > 328);
  const land = firstEv(ev, 'land', 331, 360);
  T.check(st.alive && st.d >= 352, `touch run ended at ${f1(st.d)} m (${st.cause ?? st.phase})`);
  T.check(jumps.length >= 3 && !!firstEv(ev, 'jump', 54, 60) && !!firstEv(ev, 'land', 60, 70), `swipe-up jump over the 60 m hurdle missing (${jumps.length} jumps)`);
  T.check(rolls.length >= 2, `swipe-down rolls under the arches missing (${rolls.length})`);
  T.check(!!bounce && !!glide, `no ${bounce ? 'glide (finger resting after the up-swipe)' : 'bounce on the lip'}`);
  T.check(!!land && land.d > 342, `did not land on the terrace by touch (${f1(land?.d)} m)`);
  await touch.end(1);
  await touch.end(2);
  // Double-tap = dash.
  await o.page.evaluate(() => window.__drv.step(6));
  await touch.tap(300, 600);
  await o.page.evaluate(() => window.__drv.step(3));
  await touch.tap(300, 600);
  const dash = await o.page.evaluate(() => {
    window.__drv.step(3);
    return { n: window.__pilot.events.filter((e) => e.e === 'dash').length, dashT: window.__vs.player.dashT };
  });
  T.check(dash.n === 1 && dash.dashT > 0, `double-tap did not dash (${dash.n} dash events)`);
  // Leave the runner alone: it meets the 392 m hurdle. RUN AGAIN by touch.
  const over = await o.page.evaluate(() => {
    const g = window.__vs;
    const n = window.__pilot.stepUntil(() => g.run.phase === 'over', 900);
    window.__drv.step(15);
    const card = document.querySelector('.go-card')?.getBoundingClientRect();
    return { n, phase: g.run.phase, d: g.run.distance, cardFits: !!card && card.left >= 0 && card.right <= innerWidth + 0.5 && card.top >= 0 && card.bottom <= innerHeight + 0.5 };
  });
  T.check(over.phase === 'over', `no results card after the crash (phase ${over.phase})`);
  T.check(over.cardFits, 'the results card does not fit the 390×844 screen');
  await touch.tapOn('[data-go="again"]');
  const again = await o.page.evaluate(() => {
    const g = window.__vs;
    const phase = g.run.phase;
    const d = g.run.distance;
    window.__drv.step(30);
    return { phase, d, d2: g.run.distance };
  });
  T.check(again.phase === 'running' && again.d < 0.5 && again.d2 > 3, `RUN AGAIN did not restart (phase ${again.phase}, d ${f1(again.d)})`);
  const failed = o.serverLog()?.filter((l) => l.status !== 200 && !/favicon/.test(l.path)) ?? [];
  if (failed.length && !allowFallback) T.check(false, `failed requests: ${failed.map((l) => l.path).join(', ')}`);
  return `tap RUN → swipes ${l1}/${l2} → ${jumps.length} swipe-jumps, ${rolls.length} swipe-rolls → bounce ${f1(bounce?.d)} → glide → landed ${f1(land?.d)} m → double-tap dash → crash ${f1(over.d)} m → RUN AGAIN`;
});

// ---------------------------------------------------------------------------------------------------
// Fixture writer

async function writeFixture(dir) {
  const s = await serve(dir, '/');
  const ctx = await browser.newContext(VIEWPORTS.desktop);
  await deterministic(ctx);
  const page = await openGame(ctx, withDebug(s.url), { errors: [] });
  await installPilot(page);
  const raw = await page.evaluate((key) => {
    const g = window.__vs;
    const P = window.__pilot;
    window.__drv.takeClock();
    // The build's own settings writer, with every value moved off its default.
    g.updateSettings({ master: 0.55, music: 0.3, sfx: 0.65, muted: true, quality: 'performance', shadows: false, shake: 0.4, fps: true, swipe: 0.8, haptics: false });
    // Run 1: through the gap and the relic, then into the 446 m hurdles.
    P.begin();
    P.fly(430, { lane: 0, authoredEnd: 480 });
    P.release();
    P.stepUntil(() => g.run.phase === 'over', 900);
    window.__drv.step(15);
    // Run 2: straight into the first hurdle.
    g.restart();
    P.stepUntil(() => g.run.phase === 'over', 1200);
    window.__drv.step(15);
    return localStorage.getItem(key);
  }, SAVE_KEY);
  await ctx.close();
  if (!raw) throw new Error(`the build in ${dir} wrote nothing under ${SAVE_KEY}`);
  JSON.parse(raw);
  mkdirSync(dirname(FIXTURE), { recursive: true });
  writeFileSync(FIXTURE, raw + '\n');
  console.log(`wrote ${FIXTURE}\n${raw}`);
}

// ---------------------------------------------------------------------------------------------------
// Run

async function runCase(c) {
  const rec = { id: c.id, title: c.title, status: 'PASS', reason: '', failures: [], warnings: [], notes: [], details: {}, ms: 0 };
  const T = {
    ctxs: [],
    errorLists: [],
    details: rec.details,
    check(cond, msg) {
      if (!cond) rec.failures.push(msg);
      return !!cond;
    },
    warn: (msg) => rec.warnings.push(msg),
    note: (msg) => rec.notes.push(msg),
  };
  const t0 = Date.now();
  try {
    const summary = await Promise.race([c.fn(T), new Promise((_, no) => setTimeout(() => no(new Error('case timed out after 240 s')), 240000))]);
    rec.reason = summary ?? '';
  } catch (e) {
    if (e instanceof Skip) {
      rec.status = 'SKIP';
      rec.reason = e.message;
    } else rec.failures.push(`exception: ${String(e.message ?? e).split('\n')[0]}`);
  }
  // A page error anywhere in a case is a failure of that case.
  const pageErrors = T.errorLists.flatMap((l) => classify(l).page);
  if (rec.status !== 'SKIP' && pageErrors.length && !rec.failures.some((f) => f.includes('page error'))) rec.failures.push(`page errors during the case: ${[...new Set(pageErrors)].slice(0, 2).join(' | ')}`);
  for (const ctx of T.ctxs) await ctx.close().catch(() => {});
  if (rec.status !== 'SKIP') {
    if (rec.failures.length) {
      rec.status = 'FAIL';
      rec.reason = rec.failures[0] + (rec.failures.length > 1 ? ` (+${rec.failures.length - 1} more)` : '');
    } else if (rec.warnings.length) {
      rec.status = 'WARN';
      rec.reason = `${rec.warnings.join('; ')} — ${rec.reason}`;
    }
    if (rec.notes.length && rec.status !== 'FAIL') rec.reason += ` [note: ${rec.notes.join('; ')}]`;
  }
  rec.ms = Date.now() - t0;
  results.push(rec);
  console.log(`${rec.status.padEnd(4)}  ${rec.id.padEnd(20)} ${(rec.ms / 1000).toFixed(1).padStart(5)}s  ${rec.reason}`);
  if (rec.status === 'FAIL') for (const f of rec.failures.slice(1)) console.log(`${' '.repeat(34)}· ${f}`);
}

let exit = 0;
try {
  if (args['write-fixture']) await writeFixture(String(args['write-fixture']));
  else if (args.list) for (const c of CASES) console.log(`${c.id.padEnd(20)} ${c.title}`);
  else {
    const picked = CASES.filter((c) => !only || only.some((o) => c.id.includes(o)));
    console.log(`playtest: ${args.url ?? args.dist} (base ${args.base}) — ${picked.length} cases, stepped clock 1/60 s, headless Chromium${allowFallback ? ', --allow-fallback' : ''}\n`);
    for (const c of picked) await runCase(c);
    const count = (s) => results.filter((r) => r.status === s).length;
    const W = Math.max(60, (process.stdout.columns ?? 150) - 30);
    console.log(`\n${'─'.repeat(28 + W)}`);
    console.log(`${'RESULT'.padEnd(6)} ${'CASE'.padEnd(20)} REASON`);
    for (const r of results) console.log(`${r.status.padEnd(6)} ${r.id.padEnd(20)} ${r.reason.length > W ? r.reason.slice(0, W - 1) + '…' : r.reason}`);
    console.log('─'.repeat(28 + W));
    console.log(`${count('PASS')} passed, ${count('FAIL')} failed, ${count('WARN')} warned, ${count('SKIP')} skipped`);
    const fallbacks = results.find((r) => r.id === 'boot')?.details.fallbacks ?? [];
    if (fallbacks.length) {
      console.log(`\nAsset fallbacks reported by the game (${fallbacks.length})${allowFallback ? ' — tolerated by --allow-fallback' : ''}:`);
      for (const f of fallbacks.slice(0, 12)) console.log(`  · ${f}`);
      if (fallbacks.length > 12) console.log(`  · … ${fallbacks.length - 12} more (see the JSON report)`);
    }
    if (args.out) {
      mkdirSync(String(args.out), { recursive: true });
      const file = join(String(args.out), 'playtest.json');
      writeFileSync(file, JSON.stringify({ target: args.url ?? args.dist, base: args.base, allowFallback, when: new Date().toISOString(), summary: { pass: count('PASS'), fail: count('FAIL'), warn: count('WARN'), skip: count('SKIP') }, cases: results }, null, 2));
      console.log(`\nreport: ${file}`);
    }
    if (count('FAIL')) exit = 1;
  }
} finally {
  await browser.close();
  for (const s of servers) await s.close();
}
process.exit(exit);
