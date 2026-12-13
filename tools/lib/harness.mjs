// Shared test harness: a static server for a built `dist/`, a Chromium launcher, and page-side helpers
// (deterministic clock, scripted bot) used by capture / playtest / perf / record.
//
// Playwright is a declared devDependency (`npm ci` installs it). The browser binary comes from
// `npx playwright install chromium` (or an existing Playwright cache).
//
// GPU: by default the tools ask ANGLE for the platform's hardware backend (Metal on macOS, the
// default elsewhere). Override with VS_GPU_FLAGS, e.g.
//   VS_GPU_FLAGS="--use-angle=swiftshader --enable-unsafe-swiftshader"   software rendering
//   VS_GPU_FLAGS=""                                                      Chromium defaults
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from 'playwright';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
};

/**
 * Serve `dir` under `base` (e.g. "/" or "/velocity-shift/"). Requests outside the base are 404, so a
 * build that reaches for an absolute "/models/…" path fails here exactly as it would on GitHub Pages.
 * Returns { url, close, log } — `log` lists every request with its status and byte size.
 */
export async function serveDist(dir, { base = '/', port = 0 } = {}) {
  const root = resolve(dir);
  const b = base.endsWith('/') ? base : base + '/';
  const log = [];
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    let p = decodeURIComponent(u.pathname);
    const send = (code, body, type) => {
      log.push({ path: p, status: code, bytes: body ? body.length : 0 });
      res.writeHead(code, { 'content-type': type ?? 'text/plain', 'cache-control': 'no-store' });
      res.end(body);
    };
    if (!p.startsWith(b)) return send(404, Buffer.from('outside base'));
    let rel = p.slice(b.length);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(root, rel));
    if (!file.startsWith(root)) return send(403, Buffer.from('forbidden'));
    try {
      const s = await stat(file);
      if (!s.isFile()) throw new Error('not a file');
      send(200, await readFile(file), MIME[extname(file)] ?? 'application/octet-stream');
    } catch {
      send(404, Buffer.from('not found'));
    }
  });
  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}${b}`;
  return { url, log, close: () => new Promise((ok) => server.close(ok)) };
}

export function gpuFlags() {
  if (process.env.VS_GPU_FLAGS !== undefined) return process.env.VS_GPU_FLAGS.split(/\s+/).filter(Boolean);
  const f = ['--enable-gpu', '--ignore-gpu-blocklist'];
  if (process.platform === 'darwin') f.push('--use-angle=metal');
  return f;
}

export async function launch({ headed = false, extra = [] } = {}) {
  return chromium.launch({ headless: !headed, args: [...gpuFlags(), ...extra] });
}

export const VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
  portrait: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

/** Query string that exposes `window.__vs` on a production build. */
export const withDebug = (url, extra = '') => `${url}${url.includes('?') ? '&' : '?'}debug=1${extra ? '&' + extra : ''}`;

/** Fixed wall clock and seeded Math.random, so a run and its generated course repeat exactly. */
export async function deterministic(ctx, seed = 12345) {
  await ctx.addInitScript((seed0) => {
    const t0 = 1700000000000;
    Date.now = () => t0;
    let seed = seed0;
    Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  }, seed);
}

export async function openGame(ctx, url, { errors } = {}) {
  const page = await ctx.newPage();
  if (errors) {
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
      else if (m.type() === 'warning' && /\[assets\]|fallback/i.test(m.text())) errors.push(`console.warn: ${m.text()}`);
    });
  }
  await page.goto(url);
  // The glasshouse models stream in after the first frame; a build from before that has no such flag.
  await page.waitForFunction(() => !!window.__vs && window.__vs.assetsSettled !== false, null, { timeout: 60000 });
  await page.evaluate(() => {
    const b = document.getElementById('boot');
    if (b) b.style.display = 'none';
  });
  return page;
}

/**
 * Install the page-side driver: `window.__drv`.
 *   takeClock()        stop the rAF loop and drive `game.tick` from a fake clock (also performance.now)
 *   step(n)            advance n frames of 1/60 s
 *   bot(policy)        scripted player: reads the course ahead and injects actions
 *   runTo(d, opts)     step with the bot until run.distance ≥ d (or the run ends)
 *   freezeAt(d, y?)    teleport the frozen simulation to distance d (matched art-review frames)
 */
export async function installDriver(page) {
  await page.evaluate(() => {
    const g = window.__vs;
    const realNow = performance.now.bind(performance);
    const drv = (window.__drv = {
      now: 0,
      stepped: false,
      jumpHeld: false,
      log: [],
      lanePlan: [],
      prev: null,
      takeClock() {
        if (drv.stepped) return;
        g.stop();
        drv.now = realNow();
        performance.now = () => drv.now;
        drv.stepped = true;
        g.last = drv.now;
      },
      key(type, code) {
        window.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true }));
      },
      hold(on) {
        if (on === drv.jumpHeld) return;
        drv.jumpHeld = on;
        drv.key(on ? 'keydown' : 'keyup', 'ArrowUp');
      },
      step(n = 1) {
        for (let i = 0; i < n; i++) {
          drv.now += 1000 / 60;
          g.tick(drv.now);
        }
      },
      state() {
        const p = g.player;
        const r = g.run;
        return { phase: r.phase, d: r.distance, speed: r.speed, lane: p.lane, x: p.x, y: p.y, vy: p.vy, grounded: p.grounded, rolling: p.rollT > 0, gliding: p.gliding, alive: p.alive, cause: r.deathCause, coins: r.coins, relics: r.relics, score: r.score };
      },
      /** One decision of the scripted player. `policy.route`: 'low' | 'high' (Pass 2 gallery). */
      think(policy = {}) {
        const p = g.player;
        const r = g.run;
        if (r.phase !== 'running') return;
        const D = r.distance;
        const v = Math.max(8, r.speed);
        const O = g.course.obs.items;
        const lethal = (k) => k <= 6;
        const inLane = (o, lane) => Math.abs(o.x - lane * 2) < 1.05;
        let near = null;
        for (let i = 0; i < g.course.obs.n; i++) {
          const o = O[i];
          const rel = o.d - D;
          if (rel < 0.3 || rel > v * 0.5 || !lethal(o.kind) || !inLane(o, p.lane) || o.hit) continue;
          if (Math.abs(o.y - p.supportY) > 1.2) continue;
          if (!near || rel < near.rel) near = { o, rel };
        }
        const press = (code) => {
          drv.key('keydown', code);
          if (code !== 'ArrowUp') drv.key('keyup', code);
          else if (!drv.jumpHeld) drv.key('keyup', code);
        };
        // Glide across open air (hold jump while falling over a void), release once floor is back.
        const ahead = g.course.floorAt(p.x, D + v * 0.25, p.y + 0.5);
        const under = g.course.floorAt(p.x, D, p.y + 0.5);
        const wantGlide = !p.grounded && p.vy < 0 && (under === -Infinity || ahead === -Infinity || policy.glideAlways);
        drv.hold(wantGlide && policy.glide !== false);
        if (near) {
          const k = near.o.kind;
          const jumpable = k === 0 || k === 5 || k === 6;
          const rollable = k === 1 || k === 4;
          if (jumpable && p.grounded && near.rel < v * 0.27) press('ArrowUp');
          else if (rollable && p.grounded && p.rollT <= 0 && near.rel < v * 0.24) press('ArrowDown');
          else if (!jumpable && !rollable && p.laneT > 0.15) {
            const free = [-1, 0, 1].filter((l) => l !== p.lane && !Array.prototype.some.call(O.slice(0, g.course.obs.n), (o) => o.d - D > -0.5 && o.d - D < 14 && inLane(o, l) && lethal(o.kind)) && g.course.floorAt(l * 2, D + 2, p.y + 0.5) > -Infinity);
            free.sort((a, b) => Math.abs(a - p.lane) - Math.abs(b - p.lane));
            if (free.length) press(free[0] < p.lane ? 'ArrowLeft' : 'ArrowRight');
          }
        }
        const plan = drv.lanePlan;
        if (plan.length && D > plan[0][0] && p.grounded) {
          const [, code] = plan.shift();
          press(code);
        }
      },
      note() {
        const st = drv.state();
        const pv = drv.prev;
        const ev = (s) => drv.log.push(`${st.d.toFixed(1)}m  ${s}`);
        if (pv) {
          if (st.lane !== pv.lane) ev(`lane ${pv.lane} → ${st.lane}`);
          if (pv.grounded && !st.grounded) ev(`take-off (y ${st.y.toFixed(2)})`);
          if (!pv.grounded && st.grounded) ev(`landed at y ${st.y.toFixed(2)}, x ${st.x.toFixed(2)}`);
          if (!pv.rolling && st.rolling) ev('roll');
          if (!pv.gliding && st.gliding) ev('glide');
          if (st.relics !== pv.relics) ev(`relic (${st.relics})`);
          if (pv.alive && !st.alive) ev(`DIED (${st.cause})`);
          if (pv.phase !== st.phase) ev(`phase ${pv.phase} → ${st.phase}`);
        }
        drv.prev = st;
      },
      /** Step with the bot until distance ≥ d, the phase leaves 'running', or `maxFrames` pass. */
      runTo(d, policy = {}, maxFrames = 60 * 120) {
        for (let i = 0; i < maxFrames; i++) {
          const r = g.run;
          if (r.distance >= d || (r.phase !== 'running' && r.phase !== 'ready')) break;
          drv.think(policy);
          drv.step(1);
          drv.note();
        }
        return drv.state();
      },
      /** Matched art-review frame: simulation frozen, runner placed at distance d (optionally airborne at y). */
      freezeAt(d, y) {
        g.fixed.splice(0);
        const run = g.run;
        run.distance = d;
        g.gen.fill(g.course, d);
        g.course.cull(d);
        const p = g.player;
        p.x = 0;
        const f = g.course.floorAt(0, d, 50);
        p.y = p.supportY = f > -1e9 ? f : 0;
        p.grounded = true;
        if (y !== undefined && y !== null) {
          p.supportY = 0;
          p.y = y;
          p.grounded = false;
          p.vy = 2;
        }
      },
      /**
       * Triangles submitted this frame, per mesh: instances × triangles, once for the colour pass and
       * once more for the sun's shadow pass when the mesh casts. Grouped by mesh name where the game
       * names its batches, otherwise by triangles-per-copy (enough to recognise a tile on an old build).
       */
      breakdown() {
        const rows = new Map();
        g.rc.scene.traverseVisible((o) => {
          if (!o.isMesh || !o.geometry) return;
          const geo = o.geometry;
          const per = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
          const n = o.isInstancedMesh ? o.count : 1;
          if (!n) return;
          const key = o.name || `${Math.round(per)} tris/copy${o.castShadow ? ' (casts)' : ''}`;
          const r = rows.get(key) ?? { name: key, copies: 0, colour: 0, shadow: 0 };
          r.copies += n;
          r.colour += per * n;
          if (o.castShadow) r.shadow += per * n;
          rows.set(key, r);
        });
        return [...rows.values()].map((r) => ({ ...r, total: r.colour + r.shadow })).sort((a, b) => b.total - a.total);
      },
      stats() {
        const gl = g.rc.renderer.getContext();
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return { gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '?', calls: g.rc.calls, tris: g.rc.triangles, ratio: g.rc.pixelRatio };
      },
    });
  });
}

/** Hide (or restore) the HTML HUD and debug overlay for clean gameplay frames. */
export async function setHud(page, visible) {
  await page.evaluate((v) => {
    window.__vs.ctx.debug.overlay = false;
    let s = document.getElementById('__cap_style');
    if (!s) {
      s = document.createElement('style');
      s.id = '__cap_style';
      document.head.appendChild(s);
    }
    s.textContent = v ? '.dbg, #debug { display: none !important; }' : '#hud, #home, #pause, #settings, .dbg, #debug { display: none !important; }';
  }, visible);
}

export function parseArgs(argv, defaults = {}) {
  const out = { ...defaults, _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[k] = true;
      else {
        out[k] = next;
        i++;
      }
    } else out._.push(a);
  }
  return out;
}
