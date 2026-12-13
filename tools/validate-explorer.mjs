// Validate the hero model where it matters: loaded by the game's own loader, through Three.js, and
// driven by the real simulation with real key presses.
//
//   node tools/validate-explorer.mjs [--url http://localhost:5181/ | --dist dist] [--base /]
//                                    [--shots shots/sunwater/hero] [--json report.json] [--vp desktop|portrait]
//
// Part 1 (static): what `ExplorerLoader` and `ExplorerRig.useModel` made of public/models/explorer.glb —
//   height after normalisation (1.5 m ± 1 %), lowest point (0), facing (−Z), bones, skin weights,
//   clips and durations, triangles per LOD, material names and what they were remapped to, scarf
//   ownership, failed requests, and agreement with public/models/manifest.d/explorer.json.
//   Only the explorer is judged: warnings and failed loads of other models are counted, not failed.
// Part 2 (real inputs): a deterministic run is stepped at 1/60 s. The scripted player keeps her alive
//   between tests; each test waits for a clear stretch, presses the real keys and measures the skinned
//   mesh every frame — planted-foot slip against ground speed, floor penetration, the roll's single
//   somersault and its height, the glide, the lane-change bank, the wardrobe.
// Part 3: the loud fallback — the same page with explorer.glb answered 404.
// With --shots, frames of every state are written at 1280×720 and 390×844@2x (plus enlarged crops).
//
// Exit code 1 if any check fails.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { VIEWPORTS, deterministic, installDriver, launch, openGame, parseArgs, serveDist, setHud, withDebug } from './lib/harness.mjs';

const args = parseArgs(process.argv.slice(2), { base: '/' });
let server = null;
let url = args.url;
if (!url && args.dist) {
  server = await serveDist(args.dist, { base: args.base });
  url = server.url;
}
if (!url) url = 'http://localhost:5181/';
const gameUrl = withDebug(url);
const shots = args.shots === true ? 'shots/sunwater/hero' : args.shots;
if (shots) mkdirSync(shots, { recursive: true });

const checks = [];
const check = (name, ok, detail) => {
  checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  —  ${detail}` : ''}`);
};
const f = (v, n = 3) => (typeof v === 'number' ? v.toFixed(n) : String(v));
/** Console errors, page errors and anything about the explorer fail a check; other asset warnings (the environment kit) are only counted. */
const mine = (errors) => errors.filter((e) => /explorer/i.test(e) || !(/^console\.warn/.test(e) || /Failed to load resource/.test(e)));
const others = (errors) => {
  const n = errors.length - mine(errors).length;
  return n ? ` (${n} unrelated asset warning(s) / failed loads from other models ignored)` : '';
};

const browser = await launch();
const report = { url: gameUrl, when: new Date().toISOString(), static: null, live: {}, fallback: null, frames: [], checks };

/** Page-side helpers on top of the harness driver. */
async function installProbe(page) {
  await installDriver(page);
  await page.evaluate(() => {
    const g = window.__vs;
    const drv = window.__drv;
    const probe = (window.__probe = {
      /** No lethal obstacle and unbroken floor for `metres` ahead, on this lane and its neighbours. */
      clear(metres, lanes = [0]) {
        const p = g.player;
        const D = g.run.distance;
        if (!p.grounded || p.rollT > 0 || !p.alive) return false;
        for (const dl of lanes) {
          const lane = p.lane + dl;
          if (lane < -1 || lane > 1) return false;
          for (let k = 0; k <= metres; k += 1) if (!(g.course.floorAt(lane * 2, D + k, p.y + 0.5) > p.y - 0.3)) return false;
          const O = g.course.obs.items;
          for (let i = 0; i < g.course.obs.n; i++) {
            const o = O[i];
            const rel = o.d - D;
            if (rel > -1 && rel < metres && Math.abs(o.x - lane * 2) < 1.6) return false;
          }
        }
        return Math.abs(p.x - p.lane * 2) < 0.02;
      },
      /** Run with the scripted player until a clear stretch (or give up). */
      seek(metres, lanes, maxFrames = 60 * 90) {
        for (let i = 0; i < maxFrames; i++) {
          if (g.run.phase !== 'running') return false;
          if (probe.clear(metres, lanes)) return true;
          drv.think({ glide: false });
          drv.step(1);
        }
        return false;
      },
      sample() {
        const p = g.player;
        return { ...g.rig.measure(), d: g.run.distance, speed: g.run.speed, y: p.y, vy: p.vy, grounded: p.grounded, rollT: p.rollT, gliding: p.gliding, alive: p.alive, lane: p.lane, x: p.x, phase: g.run.phase };
      },
      /** Step n frames, sampling each. */
      record(n) {
        const out = [];
        for (let i = 0; i < n; i++) {
          drv.step(1);
          out.push(probe.sample());
        }
        return out;
      },
      /** Where she is on screen (CSS px): feet and top of the hat. */
      screen() {
        const cam = g.rc.camera;
        const p = g.player;
        const w = g.rc.renderer.domElement.clientWidth;
        const h = g.rc.renderer.domElement.clientHeight;
        const pt = (y) => {
          const v = cam.position.clone().set(p.x, p.y + y, 0).project(cam);
          return [(v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h];
        };
        return { feet: pt(0), top: pt(1.5), w, h };
      },
    });
  });
}

async function shoot(page, vpName, name, { crop = true } = {}) {
  if (!shots) return;
  const file = `${shots}/ingame-${vpName}-${name}.png`;
  await page.screenshot({ path: file });
  const s = await page.evaluate(() => window.__probe.screen());
  const px = Math.round(Math.abs(s.feet[1] - s.top[1]));
  report.frames.push({ vp: vpName, state: name, file, heightPx: px });
  if (crop) {
    // An enlarged look at the same pixels, for review (not a different render).
    const side = Math.max(140, px * 2.4);
    const cx = (s.feet[0] + s.top[0]) / 2;
    const cy = (s.feet[1] + s.top[1]) / 2;
    const clip = { x: Math.max(0, Math.min(s.w - side, cx - side / 2)), y: Math.max(0, Math.min(s.h - side, cy - side * 0.55)), width: Math.min(side, s.w), height: Math.min(side, s.h) };
    await page.screenshot({ path: `${shots}/crop-${vpName}-${name}.png`, clip });
  }
  console.log(`  frame ${file}  (${px} px tall)`);
}

async function open(vp, errors, failed) {
  const ctx = await browser.newContext(vp);
  await deterministic(ctx);
  ctx.on('requestfailed', (r) => failed.push(`${r.url()} (${r.failure()?.errorText})`));
  ctx.on('response', (r) => {
    if (r.status() >= 400) failed.push(`${r.url()} (HTTP ${r.status()})`);
  });
  const page = await openGame(ctx, gameUrl, { errors });
  await installProbe(page);
  await page.evaluate(() => window.__drv.takeClock());
  return { ctx, page };
}

// ---- Part 1: static -----------------------------------------------------------------------------------
{
  const errors = [];
  const failed = [];
  const { ctx, page } = await open(VIEWPORTS.desktop, errors, failed);
  await page.evaluate(() => window.__drv.step(30));
  const s = await page.evaluate(() => window.__vs.rig.inspect());
  report.static = { ...s, boneNames: undefined, errors, failed };
  console.log('\n== Static: explorer.glb as loaded by the game ==');
  check('the authored model is on screen (not the procedural fallback)', s.source === 'glb', s.source);
  if (s.source === 'glb') {
    check('height after normalisation is 1.5 m ± 1 %', Math.abs(s.height - 1.5) <= 0.015, `${f(s.height, 4)} m (scale ${f(s.scale, 4)})`);
    check('feet at y = 0', Math.abs(s.minY) <= 0.003, `lowest point ${f(s.minY, 4)} m`);
    check('faces −Z', s.facing === '-Z', s.facing);
    check('humanoid skeleton', s.bones >= 20 && ['Hips', 'Spine', 'Chest', 'Head', 'UpperArm_L', 'LowerLeg_R', 'Foot_L'].every((b) => s.boneNames.includes(b)), `${s.bones} bones`);
    check('every vertex is weighted and normalised', s.skin.unweighted === 0 && s.skin.unnormalised === 0, `${s.skin.vertices} vertices, ${s.skin.unweighted} unweighted, ${s.skin.unnormalised} not summing to 1, max ${s.skin.maxInfluences} influences`);
    const clips = s.clips.map((c) => `${c.clip} ${f(c.duration, 2)}s`).join(', ');
    check('clips Idle, Run, Jump, Fall, Roll, Glide present', s.missingClips.length === 0 && s.clips.every((c) => c.clip && c.playedBy === c.state), clips);
    check('clip names are exact', ['Idle', 'Run', 'Jump', 'Fall', 'Roll', 'Glide'].every((n) => s.clips.some((c) => c.clip === n)), s.clips.map((c) => c.clip).join(', '));
    const t0 = s.triangles.Explorer_LOD0;
    const t1 = s.triangles.Explorer_LOD1;
    check('LOD0 triangle budget (12–18k)', t0 >= 12000 && t0 <= 18000, `${t0}`);
    check('LOD1 present on the same skeleton (4–6k)', t1 >= 4000 && t1 <= 6000, `${t1}`);
    const names = s.materials.join(', ');
    check('separate cloth, leather, brass, skin and hat materials', ['cloth', 'leather', 'brass', 'skin', 'hat'].every((k) => s.materials.some((m) => m.toLowerCase().includes(k))), names);
    const sf = s.surfaces;
    const rough = (k) => Object.entries(sf).find(([n]) => n.toLowerCase().includes(k))?.[1];
    check(
      'remapped to game materials: cloth matte, leather tighter, brass metallic',
      rough('cloth') && rough('leather') && rough('brass') && rough('cloth').roughness > rough('leather').roughness + 0.2 && rough('brass').metalness > 0.7 && rough('cloth').metalness === 0,
      Object.entries(sf).map(([n, v]) => `${n}: rough ${v.roughness} metal ${v.metalness}`).join('; '),
    );
    check('skinned meshes cast shadows', s.castShadow === true);
    check('one scarf: the model\'s bones are driven, the procedural ribbon is off', s.scarf === 'bones' && s.ribbonVisible === false && s.scarfBones >= 2, `${s.scarf}, ${s.scarfBones} bones, ribbon visible: ${s.ribbonVisible}`);
    check('one body: the procedural explorer is hidden', s.bodyVisible === false);
    check('stride data present (planted feet)', s.run.stance > 0 && s.run.stride > 0, `stance ${f(s.run.stance)} of the cycle, ${f(s.run.stride)} m`);
    check('roll pivot and support table present', !!s.roll.support && s.roll.support.length >= 12, `pivot ${f(s.roll.pivotY)} m, ${s.roll.support?.length} samples`);
    check('wardrobe can recolour the cloth', s.styledClothVertices > 100, `${s.styledClothVertices} styled vertices`);
    const mf = 'public/models/manifest.d/explorer.json';
    if (existsSync(mf)) {
      const m = JSON.parse(readFileSync(mf, 'utf8'));
      const tm = m.triangles ?? {};
      const cm = Object.fromEntries((m.clips ?? []).map((c) => [c.name, c.duration ?? c.seconds]));
      const same =
        (tm.Explorer_LOD0 ?? tm.LOD0) === t0 &&
        (tm.Explorer_LOD1 ?? tm.LOD1) === t1 &&
        (m.bones?.count ?? m.bones) === s.bones &&
        s.clips.every((c) => Math.abs((cm[c.clip] ?? -1) - c.duration) < 0.02);
      check('manifest fragment agrees with what loaded', same, `manifest: ${JSON.stringify(tm)}, bones ${JSON.stringify(m.bones?.count ?? m.bones)}, clips ${JSON.stringify(cm)}`);
    } else check('manifest fragment exists', false, mf);
  }
  const failedMine = failed.filter((u) => /explorer/i.test(u));
  check('explorer.glb and its manifest load without a failed request', failedMine.length === 0, (failedMine.join('; ') || 'none') + (failed.length > failedMine.length ? ` (${failed.length - failedMine.length} failed request(s) for other models ignored: ${failed.filter((u) => !/explorer/i.test(u)).map((u) => u.split('/').pop()).join(', ')})` : ''));
  check('no explorer fallback / asset warnings, console errors or page errors', mine(errors).length === 0, (mine(errors).join('; ') || 'none') + others(errors));
  await ctx.close();
}

// ---- Part 2: real inputs --------------------------------------------------------------------------------
for (const [vpName, vp] of Object.entries(VIEWPORTS)) {
  if (args.vp && args.vp !== vpName) continue;
  const measureThis = vpName === 'desktop' || args.vp === vpName;
  if (!measureThis && !shots) continue;
  console.log(`\n== Real inputs (${vpName}) ==`);
  const errors = [];
  const { ctx, page } = await open(vp, errors, []);
  const ev = (fn, a) => page.evaluate(fn, a);
  const live = (report.live[vpName] = {});

  // Idle on the home screen.
  await ev(() => window.__drv.step(150));
  await setHud(page, true);
  await ev(() => window.__drv.step(1));
  const idle = await ev(() => window.__probe.sample());
  live.idle = idle;
  if (measureThis) {
    check(`[${vpName}] idle: Idle clip, feet on the floor`, idle.weights?.idle > 0.98 && Math.abs(idle.minY) < 0.02, `idle weight ${f(idle.weights?.idle, 2)}, lowest point ${f(idle.minY)} m`);
  }
  await shoot(page, vpName, 'idle-home');
  // Style drawer close-up.
  await ev(() => {
    window.__vs.cam.setShowcase('style');
    window.__drv.step(150);
  });
  await shoot(page, vpName, 'style-closeup', { crop: false });
  if (measureThis) {
    // Wardrobe: every cloak style reaches the model's cloth.
    const w = await ev(() => {
      const g = window.__vs;
      const m = g.rig.model;
      const read = () => m.cloth.map((c) => [c.color.getX(0), c.color.getY(0), c.color.getZ(0)]).flat();
      const before = read();
      const save = g.save.data;
      g.rig.setStyle('lagoon', save.glider);
      const lagoon = read();
      g.rig.setStyle(save.cloak, save.glider);
      const after = read();
      const d = (a, b) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
      return { changed: d(before, lagoon), restored: d(before, after) };
    });
    live.wardrobe = w;
    check(`[${vpName}] wardrobe: setStyle recolours mantle + scarf and restores exactly`, w.changed > 0.05 && w.restored < 1e-6, `colour moved ${f(w.changed)}, restored within ${w.restored.toExponential(1)}`);
  }
  if (shots) {
    await ev(() => {
      const g = window.__vs;
      g.rig.setStyle('lagoon', g.save.data.glider);
      window.__drv.step(2);
    });
    await shoot(page, vpName, 'style-closeup-lagoon', { crop: false });
    await ev(() => {
      const g = window.__vs;
      g.rig.setStyle(g.save.data.cloak, g.save.data.glider);
    });
  }
  await ev(() => {
    window.__vs.cam.setShowcase('none');
  }).catch(() => {});

  // Start the run.
  await ev(() => {
    window.__vs.launch();
    window.__drv.step(40);
  });
  await setHud(page, false);

  // ---- Run: planted feet --------------------------------------------------------------------------
  let ok = await ev(() => window.__probe.seek(40));
  if (!ok) check(`[${vpName}] run: found a clear stretch`, false);
  else {
    await ev(() => window.__drv.step(20));
    const rec = await ev(() => window.__probe.record(150));
    // Planted = the ball of a foot at its rest height above the floor.
    const BALL = 0.045;
    let slipMax = 0;
    let slipSum = 0;
    let n = 0;
    let lowest = 1;
    let strikes = 0;
    for (let i = 1; i < rec.length; i++) {
      const a = rec[i - 1];
      const b = rec[i];
      lowest = Math.min(lowest, b.minY);
      if (Math.floor(a.runPhase * 2) !== Math.floor(b.runPhase * 2)) strikes++;
      for (const k of ['ballL', 'ballR']) {
        if (a[k][1] - a.rootY > BALL || b[k][1] - b.rootY > BALL) continue;
        // The course slides toward +Z at run.speed; a planted foot must go with it.
        const footV = (b[k][2] - a[k][2]) * 60;
        const slip = footV - b.speed;
        slipMax = Math.max(slipMax, Math.abs(slip));
        slipSum += Math.abs(slip);
        n++;
      }
    }
    const speed = rec[rec.length - 1].speed;
    const cadence = strikes / 2 / (rec.length / 60);
    live.run = { speed, plantedSamples: n, slipMean: n ? slipSum / n : null, slipMax, lowest, cadence };
    if (measureThis) {
      check(`[${vpName}] run: Run clip at full weight`, rec[rec.length - 1].weights.run > 0.98, f(rec[rec.length - 1].weights.run, 2));
      check(`[${vpName}] run: planted feet travel with the ground`, n >= 8 && slipSum / n < 0.08 * speed, `${n} planted samples at ${f(speed, 1)} m/s: mean slip ${f(slipSum / Math.max(1, n), 2)} m/s (${f((100 * slipSum) / Math.max(1, n) / speed, 1)} % of ground speed), worst ${f(slipMax, 2)} m/s; cadence ${f(cadence, 2)} cycles/s`);
      check(`[${vpName}] run: nothing below the floor`, lowest > -0.02, `lowest point ${f(lowest)} m`);
    }
    // Two phases of the stride: a foot planted, and mid-flight.
    for (const [name, lo, hi] of [
      ['run-contact', 0.02, 0.16],
      ['run-flight', 0.27, 0.4],
    ]) {
      await ev(([lo, hi]) => {
        for (let i = 0; i < 200; i++) {
          const ph = window.__vs.rig.measure().runPhase % 0.5;
          if (ph >= lo && ph <= hi) break;
          window.__drv.think({ glide: false });
          window.__drv.step(1);
        }
      }, [lo, hi]);
      await shoot(page, vpName, name);
    }
  }

  // ---- Lane change: bank ----------------------------------------------------------------------------
  ok = await ev(() => {
    const p = window.__vs.player;
    const side = p.lane <= 0 ? 1 : -1;
    window.__side = side;
    return window.__probe.seek(40, [0, side]);
  });
  if (ok) {
    await ev(() => window.__drv.key('keydown', window.__side > 0 ? 'ArrowRight' : 'ArrowLeft'));
    await ev(() => window.__drv.key('keyup', window.__side > 0 ? 'ArrowRight' : 'ArrowLeft'));
    const rec = await ev(() => window.__probe.record(7));
    await shoot(page, vpName, 'lane-bank');
    const rest = await ev(() => window.__probe.record(50));
    const bank = Math.max(...[...rec, ...rest].map((r) => Math.abs(r.bank)));
    live.bank = { peak: bank, settled: rest[rest.length - 1].bank };
    if (measureThis) check(`[${vpName}] lane change: steering bank works and settles`, bank > 0.08 && Math.abs(rest[rest.length - 1].bank) < 0.02, `peak ${f(bank, 2)} rad, ${f(rest[rest.length - 1].bank, 3)} rad after 0.95 s`);
  } else if (measureThis) check(`[${vpName}] lane change: found a clear stretch`, false);

  // ---- Jump and fall --------------------------------------------------------------------------------
  ok = await ev(() => window.__probe.seek(45));
  if (ok) {
    await ev(() => {
      window.__drv.key('keydown', 'ArrowUp');
      window.__drv.key('keyup', 'ArrowUp');
    });
    const rise = await ev(() => window.__probe.record(9));
    await shoot(page, vpName, 'jump');
    const more = await ev(() => {
      const out = [];
      for (let i = 0; i < 90; i++) {
        window.__drv.step(1);
        const s = window.__probe.sample();
        out.push(s);
        if (s.vy < -7 || s.grounded) break;
      }
      return out;
    });
    await shoot(page, vpName, 'fall');
    const land = await ev(() => {
      const out = [];
      for (let i = 0; i < 90; i++) {
        window.__drv.step(1);
        const s = window.__probe.sample();
        out.push(s);
        if (s.grounded && out.length > 1 && out[out.length - 2].grounded) break;
      }
      for (let i = 0; i < 12; i++) {
        window.__drv.step(1);
        out.push(window.__probe.sample());
      }
      return out;
    });
    const all = [...rise, ...more, ...land];
    const peakJump = Math.max(...all.map((r) => r.weights.jump));
    const peakFall = Math.max(...all.map((r) => r.weights.fall));
    // Pops: the largest frame-to-frame change of any clip weight.
    let jerk = 0;
    for (let i = 1; i < all.length; i++) for (const k of Object.keys(all[i].weights)) jerk = Math.max(jerk, Math.abs(all[i].weights[k] - all[i - 1].weights[k]));
    const lowAfter = Math.min(...land.filter((r) => r.grounded).map((r) => r.minY));
    live.jump = { peakJump, peakFall, maxWeightStep: jerk, lowestAfterLanding: lowAfter, apex: Math.max(...all.map((r) => r.y)) };
    if (measureThis) {
      check(`[${vpName}] jump: Jump clip while rising, Fall clip coming down`, peakJump > 0.9 && peakFall > 0.9, `peak weights jump ${f(peakJump, 2)}, fall ${f(peakFall, 2)}`);
      check(`[${vpName}] jump: cross-fades are gradual (no weight step over 0.5 per frame)`, jerk < 0.5, `largest per-frame weight change ${f(jerk, 2)}`);
      check(`[${vpName}] landing: feet not through the floor`, lowAfter > -0.03, `lowest point after landing ${f(lowAfter)} m`);
    }
  } else if (measureThis) check(`[${vpName}] jump: found a clear stretch`, false);

  // ---- Roll: one somersault, on the floor, inside the hitbox ------------------------------------------
  ok = await ev(() => window.__probe.seek(40));
  if (ok) {
    await ev(() => {
      window.__drv.key('keydown', 'ArrowDown');
      window.__drv.key('keyup', 'ArrowDown');
    });
    const a = await ev(() => window.__probe.record(15));
    await shoot(page, vpName, 'roll');
    const b = await ev(() => window.__probe.record(45));
    const rec = [...a, ...b];
    const rolling = rec.filter((r) => r.rollT > 0);
    let turned = 0;
    let backwards = 0;
    for (let i = 1; i < rolling.length; i++) {
      const d = rolling[i].somersault - rolling[i - 1].somersault;
      turned += d;
      if (d > 1e-4) backwards++;
    }
    const first = rolling[0]?.somersault ?? 0;
    const total = Math.abs(first + turned);
    const settled = rolling.filter((r) => r.weights.roll > 0.95);
    const tucked = rolling.slice(6);
    const tall = Math.max(...tucked.map((r) => r.bodyMaxY));
    const tallAll = Math.max(...tucked.map((r) => r.maxY));
    const low = Math.min(...settled.map((r) => r.minY));
    const high = Math.max(...settled.map((r) => r.minY));
    const end = rec[rec.length - 1];
    live.roll = { frames: rolling.length, totalTurn: total, backwards, tallest: tall, lowest: low, highestGap: high, endAngle: end.somersault, endSize: end.size };
    if (measureThis) {
      check(`[${vpName}] roll: exactly one somersault, never reversing (no double rotation)`, Math.abs(total - Math.PI * 2) < 0.35 && backwards === 0, `${f(total, 2)} rad over ${rolling.length} frames (2π = 6.28), ${backwards} reversed frames`);
      check(`[${vpName}] roll: rides the floor`, low > -0.05 && high < 0.06, `lowest vertex between ${f(low)} and ${f(high)} m through the turn (mantle hem included)`);
      check(`[${vpName}] roll: tuck stays under the 0.72 m roll hitbox`, tall <= 0.72, `from 0.1 s into the roll the body (hat brim and mantle included) tops out at ${f(tall)} m; with the trailing scarf tail ${f(tallAll)} m`);
      const out = rec.filter((r) => r.rollT <= 0);
      const sunk = Math.min(...out.map((r) => Math.min(r.ballL[1], r.ballR[1]) - r.rootY));
      live.roll.lowestBallAfter = sunk;
      check(`[${vpName}] roll: feet stay on the floor while she stands back up`, sunk > -0.01, `lowest ball of foot ${f(sunk)} m after the roll`);
      check(`[${vpName}] roll: upright again afterwards`, Math.abs(end.somersault) < 0.02 && Math.abs(end.size - 1) < 0.03, `angle ${f(end.somersault)} rad, size ${f(end.size, 2)}`);
    }
  } else if (measureThis) check(`[${vpName}] roll: found a clear stretch`, false);

  // ---- Glide ------------------------------------------------------------------------------------------
  ok = await ev(() => window.__probe.seek(70));
  if (ok) {
    const rec = await ev(() => {
      const drv = window.__drv;
      drv.key('keydown', 'ArrowUp');
      drv.key('keyup', 'ArrowUp');
      const out = [];
      for (let i = 0; i < 20; i++) {
        drv.step(1);
        out.push(window.__probe.sample());
      }
      drv.hold(true);
      for (let i = 0; i < 60; i++) {
        drv.step(1);
        const s = window.__probe.sample();
        out.push(s);
        if (s.gliding && out.filter((r) => r.gliding).length >= 12) break;
      }
      return out;
    });
    await shoot(page, vpName, 'glide');
    const rest = await ev(() => {
      const drv = window.__drv;
      const out = [];
      for (let i = 0; i < 200; i++) {
        drv.step(1);
        const s = window.__probe.sample();
        out.push(s);
        if (s.grounded) break;
      }
      drv.hold(false);
      for (let i = 0; i < 20; i++) {
        drv.step(1);
        out.push(window.__probe.sample());
      }
      return out;
    });
    const all = [...rec, ...rest];
    const gl = all.filter((r) => r.gliding);
    const peak = Math.max(0, ...gl.map((r) => r.weights.glide));
    live.glide = { frames: gl.length, peakWeight: peak, wing: gl.some((r) => r.gliderVisible), alive: all[all.length - 1].alive };
    if (measureThis) check(`[${vpName}] glide: Glide clip under the wing`, gl.length > 10 && peak > 0.95 && gl.some((r) => r.gliderVisible), `${gl.length} gliding frames, glide weight ${f(peak, 2)}, wing visible: ${gl.some((r) => r.gliderVisible)}`);
  } else if (measureThis) check(`[${vpName}] glide: found a clear stretch`, false);

  const end = await ev(() => window.__probe.sample());
  live.end = { d: end.d, alive: end.alive, phase: end.phase };
  if (measureThis) {
    check(`[${vpName}] she is still running after every test`, end.alive && end.phase === 'running', `at ${f(end.d, 0)} m`);
    check(`[${vpName}] no errors or explorer warnings during the run`, mine(errors).length === 0, (mine(errors).join('; ') || 'none') + others(errors));
  }
  await ctx.close();
}

// ---- Part 3: the fallback is loud -------------------------------------------------------------------------
{
  console.log('\n== Fallback (explorer.glb answered 404) ==');
  const ctx = await browser.newContext(VIEWPORTS.desktop);
  await deterministic(ctx);
  await ctx.route('**/models/explorer.glb*', (r) => r.fulfill({ status: 404, body: 'not found' }));
  const errors = [];
  const page = await openGame(ctx, gameUrl, { errors });
  const s = await page.evaluate(() => window.__vs.rig.inspect());
  const warn = errors.filter((e) => /\[assets\]/.test(e) && /fallback/i.test(e));
  report.fallback = { source: s.source, warnings: errors };
  check('without the file the procedural explorer appears', s.source === 'procedural' && s.bodyVisible === true, s.source);
  check('…and a console.warn with [assets] and "fallback" says so', warn.length > 0, warn[0] ?? 'no warning seen');
  if (shots) await page.screenshot({ path: `${shots}/fallback-procedural.png` });
  await ctx.close();
}

await browser.close();
if (server) await server.close();
const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed${failed.length ? `; FAILED: ${failed.map((c) => c.name).join(' | ')}` : ''}`);
if (args.json) writeFileSync(args.json, JSON.stringify(report, null, 2));
process.exit(failed.length ? 1 : 0);
