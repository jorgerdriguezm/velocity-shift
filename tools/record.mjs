// An uncut gameplay video, HUD visible, from a built copy of the game.
//
//   node tools/record.mjs [--dist dist | --url http://…] [--out shots/sunwater/video/gameplay.mp4]
//                         [--route high|low] [--until 800] [--from 0] [--vp desktop|portrait]
//                         [--fps 60|30] [--hud 1|0] [--lane 0] [--crf 18] [--base /]
//
// This is a STEPPED capture, not a screen recording: the tool takes the game's clock, advances it one
// 1/60 s frame at a time, photographs every frame (every 2nd for --fps 30) and pipes the pictures to
// ffmpeg. The video therefore plays at exactly the game's speed and is perfectly even on any machine,
// however long each frame took to render and grab. It says nothing about real-time performance
// (tools/perf.mjs measures that).
//
//   · The player is the pilot (tools/lib/pilot.mjs): it reads the course and presses keyboard keys.
//   · The real HUD is in the picture; the debug overlay and the development asset-fallback banner are
//     hidden (they are not part of what a player sees). --hud 0 hides the HUD too (a clean pass).
//   · HUD transitions and CSS animations are advanced by the same stepped clock.
//   · Nothing is burned into the picture.
//   · --from N starts the picture at N metres (the run before it is played, not filmed).
//
// H.264, yuv420p, crf 18 by default. Requires ffmpeg on PATH.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { VIEWPORTS, deterministic, launch, openGame, parseArgs, serveDist, setHud, withDebug } from './lib/harness.mjs';
import { hideDebugChrome, installPilot } from './lib/pilot.mjs';

const args = parseArgs(process.argv.slice(2), { dist: 'dist', base: '/', out: 'shots/sunwater/video/gameplay.mp4', route: 'high', until: '800', vp: 'desktop', fps: '60', hud: '1', from: '0', lane: '0', crf: '18', quality: '92' });
const fps = Number(args.fps) === 30 ? 30 : 60;
const stride = 60 / fps;
const until = Number(args.until);
const from = Number(args.from);
const hud = String(args.hud) !== '0';
const vp = VIEWPORTS[args.vp];
if (!vp) {
  console.error(`unknown --vp ${args.vp} (desktop | portrait)`);
  process.exit(2);
}

const server = args.url ? null : await serveDist(args.dist, { base: args.base });
const browser = await launch();
const ctx = await browser.newContext(vp);
await deterministic(ctx);
const errors = [];
const page = await openGame(ctx, withDebug(args.url ?? server.url, args.query ?? ''), { errors });
await installPilot(page);
if (!hud) await setHud(page, false);
await hideDebugChrome(page);
const cdp = await ctx.newCDPSession(page);
const policy = { route: String(args.route), lane: Number(args.lane) };

// Page side: the stepped clock also drives every CSS transition / animation.
await page.evaluate(() => {
  const seen = new WeakSet();
  window.__rec = {
    anim(dtMs) {
      for (const a of document.getAnimations()) {
        try {
          if (!seen.has(a)) {
            seen.add(a);
            a.pause();
            continue;
          }
          const t = (Number(a.currentTime) || 0) + dtMs * (a.playbackRate || 1);
          const end = a.effect ? a.effect.getComputedTiming().endTime : Infinity;
          if (Number.isFinite(Number(end)) && t >= Number(end)) a.finish();
          else a.currentTime = t;
        } catch {
          /* an animation that cannot be driven is left alone */
        }
      }
    },
    /** One video frame: `n` simulation frames with the pilot deciding before each. */
    frame(n, policy, play) {
      for (let i = 0; i < n; i++) {
        if (play) window.__pilot.think(policy);
        window.__drv.step(1);
        window.__rec.anim(1000 / 60);
      }
      const g = window.__vs;
      return { phase: g.run.phase, d: g.run.distance, alive: g.player.alive, cause: g.run.deathCause };
    },
  };
  window.__drv.takeClock();
  window.__drv.step(2);
});

mkdirSync(dirname(String(args.out)) || '.', { recursive: true });
const ff = spawn(
  'ffmpeg',
  ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', String(args.crf), '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', '-r', String(fps), String(args.out)],
  { stdio: ['pipe', 'inherit', 'inherit'] },
);
let ffError = null;
ff.on('error', (e) => (ffError = e));
ff.stdin.on('error', (e) => (ffError ??= e));
const ffDone = new Promise((ok) => ff.on('close', ok));

let frames = 0;
const clip = { x: 0, y: 0, width: vp.viewport.width, height: vp.viewport.height, scale: vp.deviceScaleFactor ?? 1 };
const grab = async () => {
  // The clip's scale makes the picture device pixels (780×1688 for the portrait phone), not CSS pixels.
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: Number(args.quality), optimizeForSpeed: true, captureBeyondViewport: false, clip });
  const buf = Buffer.from(data, 'base64');
  if (!ff.stdin.write(buf)) await new Promise((ok) => ff.stdin.once('drain', ok));
  frames++;
};
const step = (n, play) => page.evaluate(({ n, policy, play }) => window.__rec.frame(n, policy, play), { n, policy, play });

const t0 = Date.now();
let st = null;
let outcome = 'reached --until';
try {
  if (from <= 0) {
    // Three quarters of a second of the home page, then the key a player presses.
    for (let i = 0; i < Math.round(0.75 * fps); i++) {
      st = await step(stride, false);
      await grab();
    }
    await page.evaluate(() => {
      window.__drv.key('keydown', 'Space');
      window.__drv.key('keyup', 'Space');
    });
  } else {
    // Play up to the starting point without filming it.
    st = await page.evaluate(
      ({ from, policy }) => {
        window.__drv.key('keydown', 'Space');
        window.__drv.key('keyup', 'Space');
        window.__pilot.stepUntil(() => window.__vs.run.phase === 'running', 120);
        const s = window.__pilot.fly(from, policy);
        window.__rec.anim(100000); // settle every HUD transition that started on the way
        return s;
      },
      { from, policy },
    );
    if (st.phase !== 'running') throw new Error(`the run ended at ${st.d.toFixed(1)} m (${st.cause}) before --from ${from}`);
  }
  let tail = -1;
  for (let i = 0; i < 60 * 600; i++) {
    st = await step(stride, true);
    await grab();
    if (ffError) throw ffError;
    if (tail < 0 && st.phase === 'running' && st.d >= until) break;
    if (tail < 0 && (st.phase === 'dead' || st.phase === 'over')) {
      // Uncut: keep filming through the death beat and two seconds of the results card.
      outcome = `the run ENDED at ${st.d.toFixed(1)} m (${st.cause}) before --until ${until}`;
      tail = Math.round(3.4 * fps);
    }
    if (tail >= 0 && --tail <= 0) break;
    if (frames % (fps * 5) === 0) process.stderr.write(`\r[record] ${(frames / fps).toFixed(0)} s of video, ${st.d.toFixed(0)} m  `);
  }
} finally {
  ff.stdin.end();
  await ffDone;
  await browser.close();
  if (server) await server.close();
}
process.stderr.write('\r');
const fallbacks = errors.filter((e) => /FALLBACK/.test(e)).length;
const real = (Date.now() - t0) / 1000;
console.log(`${args.out}`);
console.log(`  ${frames} frames at ${fps} fps = ${(frames / fps).toFixed(2)} s of video, ${vp.viewport.width * (vp.deviceScaleFactor ?? 1)}×${vp.viewport.height * (vp.deviceScaleFactor ?? 1)} px, H.264 yuv420p crf ${args.crf}`);
console.log(`  ${args.route} route, ${from > 0 ? `${from} m` : 'home page'} → ${st.d.toFixed(0)} m, HUD ${hud ? 'visible' : 'hidden'}; ${outcome}`);
console.log(`  STEPPED capture (fixed 1/60 s game clock, one picture per ${stride === 1 ? 'frame' : '2 frames'}), not a real-time recording: it took ${real.toFixed(0)} s to make and shows nothing about frame rate.`);
if (fallbacks) console.log(`  WARNING: the game logged ${fallbacks} asset fallback(s) — this video shows fallback art (the warning banner itself is hidden).`);
const bad = errors.filter((e) => e.startsWith('pageerror'));
if (bad.length) console.log(`  page errors: ${bad.slice(0, 3).join(' | ')}`);
process.exit(outcome === 'reached --until' && !bad.length ? 0 : 1);
