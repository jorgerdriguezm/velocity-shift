// Real-time performance comparison of one or more builds.
//
//   node tools/perf.mjs --dist baseline=/path/to/old-dist,final=dist [--dist more=…]
//                       [--mode 60|uncapped|software[,…]] [--seconds 0] [--route high|low]
//                       [--vp desktop|portrait] [--base /] [--out perf.json] [--raw]
//
// For each build, in a fresh browser (cold shader and HTTP caches): load, launch, and let the pilot
// play the authored route in REAL TIME — the game's own requestAnimationFrame loop, nothing stepped —
// until it passes the end of that build's authored route (read from the game: the generator's cursor
// at the start of a run), dies, or --seconds elapse. One sample per animation frame.
//
// What the numbers are, and are not:
//   · frame time   = the interval between requestAnimationFrame callbacks in headless Chromium. It is
//                    what the page experienced; it is not a measurement of a real display, and the
//                    headless compositor's cadence (printed in the header) is whatever this machine gives.
//   · tick         = wall time spent inside the game's own frame function (simulation + scene update +
//                    WebGL submission). It excludes GPU execution, compositing and the pilot.
//   · mode 60      = default launch: frames are paced by the headless compositor's vsync.
//   · mode uncapped= --disable-gpu-vsync --disable-frame-rate-limit: frames run back to back, so the
//                    interval is the raw cost of a frame. This is the stand-in for a 120 Hz display
//                    (share of frames over 8.33 ms). A headless browser cannot present at 120 Hz:
//                    this is frame cost, NOT a 120 Hz display test.
//   · mode software= SwiftShader (CPU rasteriser). Reported separately; says nothing about a GPU.
//   · transfer     = bytes served for everything the page fetched (uncompressed, as the test server
//                    sends them; a real host would gzip/brotli the text).
//   · heap         = JS heap only (see the labels); GPU memory is not visible from here.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { VIEWPORTS, deterministic, launch, openGame, parseArgs, serveDist, withDebug } from './lib/harness.mjs';
import { installPilot, hideDebugChrome, transferSummary } from './lib/pilot.mjs';

const argv = process.argv.slice(2);
const args = parseArgs(argv, { mode: '60', base: '/', route: 'high', vp: 'desktop', seconds: '0' });
// --dist is repeatable and comma-separable, each entry `label=dir` or just `dir`.
const builds = [];
for (let i = 0; i < argv.length; i++)
  if (argv[i] === '--dist' && argv[i + 1])
    for (const part of argv[i + 1].split(',')) {
      const eq = part.indexOf('=');
      const dir = eq > 0 ? part.slice(eq + 1) : part;
      builds.push({ label: eq > 0 ? part.slice(0, eq) : dir.replace(/\/+$/, '').split('/').slice(-2).join('/'), dir });
    }
if (!builds.length) builds.push({ label: 'dist', dir: 'dist' });
const modes = String(args.mode).split(',');
const maxSeconds = Number(args.seconds) || 0;
const SOFTWARE_FLAGS = '--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist';
const KEEP_AWAKE = ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--enable-precise-memory-info'];
const B60 = 1000 / 60;
const B120 = 1000 / 120;
/**
 * When is a frame "over" a budget? Unpaced (uncapped) frames: more than 10 % past it. Vsync-paced
 * frames come in whole compositor periods that jitter by a millisecond either side, so there a frame
 * is over when it took at least one period more than the budget allows (budget + half a period).
 * A budget shorter than the compositor's own period cannot be met at all and is reported as n/a.
 */
function overThreshold(mode, budget, cadence) {
  if (mode !== '60') return budget * 1.1; // unpaced, or (software) bound by rendering
  if (cadence > budget * 1.25) return null;
  return budget + cadence / 2;
}

const pct = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : NaN);
const stats = (values) => {
  const s = values.slice().sort((a, b) => a - b);
  return { n: s.length, min: s[0], median: pct(s, 0.5), p95: pct(s, 0.95), p99: pct(s, 0.99), max: s[s.length - 1], mean: s.reduce((a, b) => a + b, 0) / (s.length || 1) };
};

async function measure(build, mode) {
  const saved = process.env.VS_GPU_FLAGS;
  if (mode === 'software') process.env.VS_GPU_FLAGS = SOFTWARE_FLAGS;
  const extra = [...KEEP_AWAKE, ...(mode === 'uncapped' ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : [])];
  const browser = await launch({ extra });
  if (saved === undefined) delete process.env.VS_GPU_FLAGS;
  else process.env.VS_GPU_FLAGS = saved;
  const server = await serveDist(build.dir, { base: args.base });
  const out = { label: build.label, dir: build.dir, mode };
  try {
    const vp = VIEWPORTS[args.vp];
    const ctx = await browser.newContext(vp);
    await deterministic(ctx);
    const errors = [];
    const t0 = Date.now();
    const page = await openGame(ctx, withDebug(server.url), { errors });
    out.bootMs = Date.now() - t0;
    await installPilot(page);
    await hideDebugChrome(page);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Performance.enable');
    const heapOf = async () => {
      const m = (await cdp.send('Performance.getMetrics')).metrics;
      return m.find((x) => x.name === 'JSHeapUsedSize')?.value ?? 0;
    };
    // One second on the home page, so the run does not start inside the boot's own work.
    await page.waitForTimeout(1000);
    out.env = await page.evaluate(() => ({ ...window.__drv.stats(), dpr: devicePixelRatio, w: innerWidth, h: innerHeight, ua: navigator.userAgent.replace(/^.*(HeadlessChrome\/[\d.]+).*$/, '$1'), authoredEnd: window.__vs.gen.cursor }));
    out.home = await page.evaluate(() => ({ calls: window.__vs.rc.calls, tris: window.__vs.rc.triangles }));
    out.authoredEnd = out.env.authoredEnd;

    await page.evaluate(
      ({ route, until, marks }) => {
        const g = window.__vs;
        const P = window.__pilot;
        const drv = window.__drv;
        const S = (window.__perf = { frames: [], breakdown: {}, heap: [], done: null, t0: 0, tickMs: 0 });
        // Time spent inside the game's frame function.
        const tick = g.tick.bind(g);
        g.tick = (now) => {
          const a = performance.now();
          tick(now);
          S.tickMs = performance.now() - a;
        };
        const policy = { route, lane: 0, authoredEnd: until };
        const pending = marks.slice();
        let last = 0;
        let lastHeap = 0;
        const loop = (t) => {
          if (S.done) return;
          requestAnimationFrame(loop);
          const r = g.run;
          if (r.phase === 'running' || r.phase === 'dead' || g.isLaunching) {
            if (!S.t0) S.t0 = t;
            let flag = 0;
            if (pending.length && r.distance >= pending[0]) {
              const d = pending.shift();
              S.breakdown[d] = { at: r.distance, stats: drv.stats(), rows: drv.breakdown() };
              flag = 1; // this frame and the next carry the cost of the inspection: excluded from timing
            }
            S.frames.push([t - S.t0, last ? t - last : 0, r.distance, g.rc.calls, g.rc.triangles, S.tickMs, g.rc.pixelRatio, flag]);
            if (performance.memory && t - lastHeap > 500) {
              lastHeap = t;
              S.heap.push(performance.memory.usedJSHeapSize);
            }
            if (r.phase === 'running') P.think(policy);
            if (r.distance >= until && r.phase === 'running') S.done = { why: 'end of the authored route', d: r.distance };
          } else if (r.phase === 'over') S.done = { why: `died (${r.deathCause})`, d: r.distance };
          else if (r.phase === 'paused') S.done = { why: 'paused (window lost focus?)', d: r.distance };
          last = t;
        };
        requestAnimationFrame(loop);
        // Launch with the key a player presses.
        drv.key('keydown', 'Space');
        drv.key('keyup', 'Space');
      },
      { route: String(args.route), until: out.authoredEnd, marks: [150, 262] },
    );
    const started = Date.now();
    const cdpHeap = [];
    const limit = (maxSeconds || out.authoredEnd / 12 + 30) * 1000;
    let done = null;
    while (!done) {
      await page.waitForTimeout(500);
      cdpHeap.push(await heapOf());
      done = await page.evaluate(() => window.__perf.done);
      if (!done && Date.now() - started > limit) {
        done = await page.evaluate((why) => (window.__perf.done = { why, d: window.__vs.run.distance }), maxSeconds ? `--seconds ${maxSeconds} elapsed` : 'timed out');
      }
    }
    const raw = await page.evaluate(() => ({ frames: window.__perf.frames, breakdown: window.__perf.breakdown, heap: window.__perf.heap, state: window.__pilot.state(), events: window.__pilot.events.filter((e) => ['death', 'stumble', 'bounce', 'ring', 'relic'].includes(e.e)) }));
    await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
    const afterGc = await heapOf();
    out.ended = done;
    out.finalState = { phase: raw.state.phase, d: raw.state.d, cause: raw.state.cause };
    out.events = raw.events;
    out.errors = errors.filter((e) => !/Failed to load resource/.test(e));
    out.fallbacks = errors.filter((e) => /FALLBACK/.test(e)).length;
    out.transfer = transferSummary(server.log);
    out.heap = {
      'peak, performance.memory': raw.heap.length ? Math.max(...raw.heap) : null,
      'peak, CDP JSHeapUsedSize': Math.max(...cdpHeap),
      'after forced GC, CDP': afterGc,
    };
    out.frames = raw.frames;
    out.breakdown = {};
    for (const [d, b] of Object.entries(raw.breakdown)) {
      const sum = (k) => Math.round(b.rows.reduce((a, x) => a + x[k], 0));
      out.breakdown[d] = { at: b.at, renderer: { calls: b.stats.calls, triangles: b.stats.tris }, colour: sum('colour'), shadow: sum('shadow'), top: b.rows.slice(0, 8).map((r) => ({ name: r.name, copies: r.copies, colour: Math.round(r.colour), shadow: Math.round(r.shadow) })) };
    }
    await ctx.close();
  } finally {
    await browser.close();
    await server.close();
  }
  return out;
}

/** Everything derived from the frame samples, optionally only up to `untilD` metres. */
function summarise(m, untilD = Infinity) {
  const mode = m.mode;
  // Drop the first sample (no interval) and the frames that carried a scene inspection (and the one after).
  const fr = [];
  for (let i = 1; i < m.frames.length; i++) {
    const f = m.frames[i];
    if (f[2] > untilD) break;
    if (f[7] || m.frames[i - 1][7]) continue;
    fr.push(f);
  }
  const dt = fr.map((f) => f[1]);
  const s = stats(dt);
  const over = (b) => {
    const th = overThreshold(mode, b, s.median);
    if (th === null) return { n: null, share: null, threshold: null };
    const n = dt.filter((x) => x > th).length;
    return { n, share: n / (s.n || 1), threshold: th };
  };
  const stalls = fr.filter((f) => f[1] > 50).map((f) => ({ ms: +f[1].toFixed(1), d: +f[2].toFixed(1), t: +(f[0] / 1000).toFixed(2), tickMs: +f[5].toFixed(1) }));
  const worst = fr
    .slice()
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map((f) => ({ ms: +f[1].toFixed(1), d: +f[2].toFixed(1), t: +(f[0] / 1000).toFixed(2), tickMs: +f[5].toFixed(1) }));
  // Per 20 m of track: where the time goes.
  const sections = [];
  for (let d0 = 0; d0 < Math.min(untilD, m.authoredEnd ?? 1e9); d0 += 20) {
    const part = fr.filter((f) => f[2] >= d0 && f[2] < d0 + 20);
    if (!part.length) continue;
    const st = stats(part.map((f) => f[1]));
    sections.push({ d0, frames: part.length, median: +st.median.toFixed(2), max: +st.max.toFixed(1), tickMedian: +stats(part.map((f) => f[5])).median.toFixed(2), calls: Math.max(...part.map((f) => f[3])), tris: Math.max(...part.map((f) => f[4])) });
  }
  const ratios = fr.map((f) => f[6]);
  return {
    frames: s.n,
    seconds: fr.length ? (fr[fr.length - 1][0] - fr[0][0]) / 1000 : 0,
    distance: fr.length ? fr[fr.length - 1][2] : 0,
    frameMs: { median: s.median, p95: s.p95, p99: s.p99, max: s.max, mean: s.mean },
    fpsMean: 1000 / s.mean,
    over60: over(B60),
    over120: over(B120),
    stalls,
    startupStalls: stalls.filter((x) => x.t < 3).length,
    worst,
    tickMs: stats(fr.map((f) => f[5])),
    calls: stats(fr.map((f) => f[3])),
    triangles: stats(fr.map((f) => f[4])),
    pixelRatio: { min: Math.min(...ratios), max: Math.max(...ratios), end: ratios[ratios.length - 1] },
    sections,
  };
}

const ms = (x) => (Number.isFinite(x) ? x.toFixed(2) : '—');
const kb = (b) => (b === null || b === undefined ? '—' : b >= 1048576 ? `${(b / 1048576).toFixed(2)} MB` : `${Math.round(b / 1024)} kB`);
const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)));
const share = (o) => (o.n === null ? 'n/a at this cadence' : `${o.n} (${(o.share * 100).toFixed(2)} %)`);

function table(rows, labels) {
  const w0 = Math.max(...rows.map((r) => r[0].length));
  const w = labels.map((l, i) => Math.max(l.length, ...rows.map((r) => String(r[i + 1] ?? '').length)));
  const line = (cells) => `  ${cells[0].padEnd(w0)}  ${cells.slice(1).map((c, i) => String(c ?? '').padStart(w[i])).join('   ')}`;
  console.log(line(['', ...labels]));
  console.log(`  ${'-'.repeat(w0)}  ${w.map((x) => '-'.repeat(x)).join('   ')}`);
  for (const r of rows) console.log(r.length === 1 ? `\n  ${r[0]}` : line(r));
}

const report = { when: new Date().toISOString(), args: { route: args.route, vp: args.vp, seconds: maxSeconds, base: args.base }, runs: [] };
for (const mode of modes) {
  if (!['60', 'uncapped', 'software'].includes(mode)) {
    console.error(`unknown --mode ${mode} (60 | uncapped | software)`);
    process.exit(2);
  }
  const measured = [];
  for (const b of builds) {
    process.stderr.write(`[perf] ${mode}: ${b.label} …\n`);
    measured.push(await measure(b, mode));
  }
  const common = Math.min(...measured.map((m) => m.authoredEnd));
  const sameEnd = measured.every((m) => m.authoredEnd === common);
  const env = measured[0].env;
  const cadence = summarise(measured[0]).frameMs.median;
  console.log(`\n${'='.repeat(100)}`);
  console.log(`PERFORMANCE — mode "${mode}"  ·  ${env.ua}, headless  ·  viewport ${env.w}×${env.h} @ devicePixelRatio ${env.dpr}  ·  pilot on the ${args.route} route, centre lane`);
  console.log(`renderer: ${env.gpu}`);
  if (mode === '60') console.log(`Frames are paced by the headless compositor (median interval here: ${ms(cadence)} ms ≈ ${Math.round(1000 / cadence)} Hz on this machine). These are page-side intervals, not a measurement of a display.`);
  if (mode === 'uncapped')
    console.log('vsync and the frame-rate limit are OFF: frames run back to back, so the interval is the raw cost of a frame.\nA headless browser cannot present at 120 Hz — the "over 8.33 ms" line is FRAME COST against a 120 Hz budget, not a 120 Hz display test.');
  if (mode === 'software') console.log('SOFTWARE RENDERING (SwiftShader, CPU rasteriser): a floor for machines without a usable GPU. Says nothing about GPU performance.');
  const th = [B60, B120].map((b) => overThreshold(mode, b, cadence));
  console.log(`A frame counts as over 16.67 ms when its interval exceeds ${th[0] === null ? 'n/a' : ms(th[0]) + ' ms'}, over 8.33 ms when it exceeds ${th[1] === null ? 'n/a' : ms(th[1]) + ' ms'} (${mode !== '60' ? 'budget + 10 %' : 'budget + half a compositor period: paced frames jitter around whole periods'}).`);
  console.log('Stall = a frame over 50 ms. The launch swoop from the home page is included (distance 0). Frames that carried the 150 m / 262 m scene inspection are excluded.');
  console.log('='.repeat(100));

  const labels = measured.map((m) => m.label);
  const full = measured.map((m) => summarise(m));
  const cut = measured.map((m) => summarise(m, common));
  const rowsFor = (S) => [
    ['frames sampled', ...S.map((s) => s.frames)],
    ['distance covered (m)', ...S.map((s) => s.distance.toFixed(0))],
    ['seconds', ...S.map((s) => s.seconds.toFixed(1))],
    ['frame ms  median', ...S.map((s) => ms(s.frameMs.median))],
    ['frame ms  p95', ...S.map((s) => ms(s.frameMs.p95))],
    ['frame ms  p99', ...S.map((s) => ms(s.frameMs.p99))],
    ['frame ms  max', ...S.map((s) => ms(s.frameMs.max))],
    ['mean fps', ...S.map((s) => s.fpsMean.toFixed(1))],
    ['frames over 16.67 ms', ...S.map((s) => share(s.over60))],
    ['frames over 8.33 ms', ...S.map((s) => share(s.over120))],
    ['stalls > 50 ms', ...S.map((s) => `${s.stalls.length} (${s.startupStalls} in first 3 s)`)],
    ['game tick ms  median / p99', ...S.map((s) => `${ms(s.tickMs.median)} / ${ms(s.tickMs.p99)}`)],
    ['draw calls  min / median / max', ...S.map((s) => `${s.calls.min} / ${s.calls.median} / ${s.calls.max}`)],
    ['triangles  min / median / max', ...S.map((s) => `${k(s.triangles.min)} / ${k(s.triangles.median)} / ${k(s.triangles.max)}`)],
    ['pixel ratio  min / end', ...S.map((s) => `${s.pixelRatio.min.toFixed(2)} / ${s.pixelRatio.end.toFixed(2)}`)],
  ];
  const rows = [[sameEnd ? `THE RUN (0 → ${common} m, the authored route)` : 'EACH BUILD\'S WHOLE AUTHORED ROUTE'], ['authored route ends (m)', ...measured.map((m) => m.authoredEnd)], ['run ended', ...measured.map((m) => `${m.ended.why} @ ${Math.round(m.ended.d)} m`)], ...rowsFor(full)];
  if (!sameEnd) rows.push([`THE SAME STRETCH IN EVERY BUILD (0 → ${common} m)`], ...rowsFor(cut));
  for (const d of ['150', '262']) {
    rows.push([`GEOMETRY AT ${d} m`]);
    rows.push(['drawn that frame: calls / triangles', ...measured.map((m) => (m.breakdown[d] ? `${m.breakdown[d].renderer.calls} / ${k(m.breakdown[d].renderer.triangles)}` : '—'))]);
    rows.push(['in scene, colour pass (before culling)', ...measured.map((m) => (m.breakdown[d] ? k(m.breakdown[d].colour) : '—'))]);
    rows.push(['in scene, shadow casters (before culling)', ...measured.map((m) => (m.breakdown[d] ? k(m.breakdown[d].shadow) : '—'))]);
  }
  rows.push(['LOADING']);
  rows.push(['home page: calls / triangles', ...measured.map((m) => `${m.home.calls} / ${k(m.home.tris)}`)]);
  rows.push(['boot: navigation → game ready (ms)', ...measured.map((m) => m.bootMs)]);
  rows.push(['transfer total', ...measured.map((m) => `${kb(m.transfer.total)} in ${m.transfer.requests} requests`)]);
  rows.push(['  js', ...measured.map((m) => kb(m.transfer.js))]);
  rows.push(['  models', ...measured.map((m) => kb(m.transfer.models))]);
  rows.push(['  textures', ...measured.map((m) => kb(m.transfer.textures))]);
  rows.push(['  other (html, css, …)', ...measured.map((m) => kb(m.transfer.css + m.transfer.html + m.transfer.other))]);
  rows.push(['  requests that failed', ...measured.map((m) => (m.transfer.failed.length ? m.transfer.failed.map((f) => f.split('/').pop()).join(' ') : 'none'))]);
  rows.push(['  asset fallbacks logged', ...measured.map((m) => m.fallbacks)]);
  rows.push(['JS HEAP (not GPU memory)']);
  for (const key of Object.keys(measured[0].heap)) rows.push([key, ...measured.map((m) => kb(m.heap[key]))]);
  table(rows, labels);
  console.log('\n  geometry rows: "drawn that frame" is the renderer\'s own count (all passes, after culling); "in scene" is every visible mesh × its copies, split into what the');
  console.log('  colour pass could draw and what casts into the sun\'s shadow map — an upper bound, the same figures tools/budget.mjs prints per batch.');
  console.log('  game tick = time inside the game\'s frame function; with vsync off it includes time the GL driver blocks the page, so compare it within a mode only.');
  console.log('  heap rows: "performance.memory" = usedJSHeapSize read in the page every 0.5 s (with --enable-precise-memory-info); "CDP JSHeapUsedSize" = Performance.getMetrics polled');
  console.log('  from outside every 0.5 s; "after forced GC" = JSHeapUsedSize after HeapProfiler.collectGarbage once the run has ended (what the run retains, not what it churns).');

  for (let i = 0; i < measured.length; i++) {
    const m = measured[i];
    const s = full[i];
    console.log(`\n  ${m.label}: longest frames (ms @ distance, seconds into the run; tick = time inside the game's frame function)`);
    console.log('    ' + s.worst.map((w) => `${w.ms} @ ${w.d} m, ${w.t} s (tick ${w.tickMs})`).join('  ·  '));
    if (s.stalls.length) console.log(`    stalls > 50 ms: ${s.stalls.map((w) => `${w.ms} ms @ ${w.d} m (${w.t} s)`).join(', ')}`);
    else console.log('    no stall over 50 ms');
    const slow = s.sections.slice().sort((a, b) => b.median - a.median).slice(0, 4);
    console.log(`    slowest 20 m sections by median frame: ${slow.map((x) => `${x.d0}–${x.d0 + 20} m: ${x.median} ms (tick ${x.tickMedian}, ${x.calls} calls, ${k(x.tris)} tris)`).join('  ·  ')}`);
    if (m.errors.length) console.log(`    page errors / warnings: ${m.errors.length} (first: ${m.errors[0].slice(0, 140)})`);
  }
  for (let i = 0; i < measured.length; i++) {
    const m = measured[i];
    report.runs.push({ mode, label: m.label, dir: m.dir, env: m.env, authoredEnd: m.authoredEnd, ended: m.ended, bootMs: m.bootMs, home: m.home, transfer: m.transfer, heap: m.heap, breakdown: m.breakdown, fallbacks: m.fallbacks, errors: m.errors, events: m.events, whole: full[i], common: { until: common, ...cut[i] }, ...(args.raw ? { frames: m.frames } : {}) });
  }
}
if (args.out) {
  mkdirSync(dirname(String(args.out)) || '.', { recursive: true });
  writeFileSync(String(args.out), JSON.stringify(report, null, 2));
  console.log(`\nreport: ${args.out}`);
}
