// Page-side helpers shared by playtest / perf / record, layered on the harness driver (`window.__drv`).
//
//   installPilot(page)  → window.__pilot
//     events            every gameplay event the game's own EventBus emitted, with the distance it
//                       happened at (coins are counted, not listed)
//     think(policy)     one decision of the scripted player. It reads the course ahead exactly as a
//                       player sees it (obstacle pool + floor spans) and presses keyboard keys by
//                       dispatching KeyboardEvents on `window`, i.e. through InputManager's own
//                       listener — nothing is injected into the simulation.
//     fly(until, policy) stepped-clock loop: think → one 1/60 s frame → trace, until `until` metres
//     forceSpeed(v, cal) pin the cruise speed (see the comment on it for exactly what is patched)
//     course()          a plain-data copy of the course pools (spans / obstacles / pickups)
//
// Policy:
//   route   'low'   never takes the 598 m mushroom: out of the centre lane from `dodgeFrom` to 601 m
//           'high'  centre lane at 598 m, along the iron walkway, jumps off its end through the
//                   boost ring and glides until it lands
//   lane    −1 | 0 | 1   the lane the pilot returns to whenever it is free (default: stay put)
//   rings   jump off the end of a high walkway (default: only on the authored high route)
//   avoidBounce  steer round optional mushrooms (default: in the endless course on the low route)
//
// The pilot is a test instrument, not a proof of fairness: when it dies, look at where and why.
import { installDriver } from './harness.mjs';

export const EVENT_TYPES = ['launch', 'home', 'runStart', 'pause', 'jump', 'land', 'slamStart', 'slam', 'roll', 'glide', 'dash', 'laneChange', 'laneBlocked', 'bounce', 'hop', 'shatter', 'nearMiss', 'ring', 'relic', 'split', 'stumble', 'death', 'flowLost', 'zone', 'goal', 'rankUp', 'gameOver'];

export async function installPilot(page) {
  if (!(await page.evaluate(() => !!window.__drv))) await installDriver(page);
  await page.evaluate((types) => {
    const g = window.__vs;
    const drv = window.__drv;
    const LANE = 2;
    const pilot = (window.__pilot = {
      events: [],
      coins: 0,
      trace: [],
      latch: false,
      lastLaneAt: -1e9,
      frame: 0,
      forced: null,

      state() {
        const p = g.player;
        const r = g.run;
        return {
          ...drv.state(),
          supportY: p.supportY,
          slamming: p.slamming,
          dashT: p.dashT,
          dashCd: p.dashCd,
          rollT: p.rollT,
          speedMul: r.speedMul,
          simTime: r.simTime,
          zoneIndex: r.zoneIndex,
          bounces: r.bounces,
          shatters: r.shatters,
          nearMisses: r.nearMisses,
          flow: r.flow,
          threat: r.threat,
        };
      },

      /** Events since index `from` (default: all). */
      since(from = 0) {
        return pilot.events.slice(from);
      },

      /**
       * Where decisions go. null (default): KeyboardEvents on `window`. An array: the decisions are
       * queued as { tap: code } / { hold: boolean } for the caller to perform some other way
       * (tools/playtest.mjs turns them into real touch gestures on the portrait viewport).
       */
      out: null,
      held: false,
      tap(code) {
        if (pilot.out) {
          pilot.out.push({ tap: code });
          return;
        }
        // A tap of jump while it is already held would be swallowed: release first.
        if (code === 'ArrowUp' && drv.jumpHeld) drv.hold(false);
        drv.key('keydown', code);
        drv.key('keyup', code);
      },
      hold(on) {
        if (pilot.out) {
          if (on !== pilot.held) pilot.out.push({ hold: on });
          pilot.held = on;
          return;
        }
        pilot.held = on;
        drv.hold(on);
      },
      /** Let go of everything the pilot may be holding. */
      release() {
        pilot.hold(false);
        pilot.latch = false;
      },
      /** RUN from the home page (the game's own launch()), stepped until control is handed over. Returns the frames it took. */
      begin() {
        g.launch();
        return pilot.stepUntil(() => g.run.phase === 'running', 120);
      },
      /** The live obstacle of `kind` nearest to distance `d` in `lane` (or any lane when omitted). */
      ob(kind, d, lane) {
        let best = null;
        for (let i = 0; i < g.course.obs.n; i++) {
          const o = g.course.obs.items[i];
          if (o.kind !== kind || (lane !== undefined && Math.abs(o.x - lane * LANE) > 0.1)) continue;
          if (!best || Math.abs(o.d - d) < Math.abs(best.d - d)) best = o;
        }
        return best;
      },

      think(policy = {}) {
        const p = g.player;
        const r = g.run;
        const c = g.course;
        if (r.phase !== 'running') return;
        pilot.frame++;
        const D = r.distance;
        const v = Math.max(8, r.speed);
        const O = c.obs.items;
        const nO = c.obs.n;
        const baseY = p.grounded ? p.y : p.supportY;
        const HZ = v * 1.5;
        const authoredEnd = policy.authoredEnd ?? 780;
        const route = policy.route ?? 'low';
        const rings = policy.rings ?? (route === 'high' && D < authoredEnd);
        const avoidBounce = policy.avoidBounce ?? (D > authoredEnd - 30 || (route === 'low' && D > 560));
        const onLevel = (o) => Math.abs(o.y - baseY) < 1.2;
        const inLane = (o, L) => Math.abs(o.x - L * LANE) < 1.05;
        const mushroomBefore = (L, s) => {
          for (let i = 0; i < nO; i++) {
            const o = O[i];
            if (o.kind === 7 && inLane(o, L) && o.d > s - 3.5 && o.d < s + 0.5 && Math.abs(o.y - baseY) < 1.2) return true;
          }
          return false;
        };
        const voidCost = (L, s, e) => {
          const len = e - s;
          if (mushroomBefore(L, s)) return len <= v * 2.2 ? 1 : 100;
          return len <= v * 0.42 ? 2 : 100;
        };
        const cost = (L) => {
          const x = L * LANE;
          let cst = 0;
          let optional = false;
          for (let i = 0; i < nO; i++) {
            const o = O[i];
            const rel = o.d - D;
            if (rel < -0.8 || rel > HZ || !inLane(o, L) || o.hit || !onLevel(o)) continue;
            if (o.kind === 7) {
              if (rel > 0) optional = true;
              continue;
            }
            if (o.kind === 8) continue;
            cst += o.kind === 2 ? 100 : o.kind === 3 ? 4 : 1;
          }
          let s = -1;
          let voids = 0;
          for (let d = D + 0.5; d <= D + HZ; d += 0.5) {
            const isVoid = c.floorAt(x, d, baseY + 0.3) === -Infinity;
            if (isVoid && s < 0) s = d;
            else if (!isVoid && s >= 0) {
              cst += voidCost(L, s, d);
              voids++;
              s = -1;
            }
          }
          if (s >= 0) {
            cst += voidCost(L, s, D + HZ + v);
            voids++;
          }
          // A mushroom with paving behind it is an invitation, not a crossing.
          if (optional && voids === 0 && avoidBounce) cst += 3;
          return cst;
        };

        // ---- which lane ---------------------------------------------------------------------------
        let want = policy.lane ?? null;
        if (route === 'low' && D >= (policy.dodgeFrom ?? 578) && D < 601) {
          const home = policy.lane ?? p.lane;
          want = home === 0 ? (policy.dodge ?? -1) : home;
        } else if (route === 'high' && D >= (policy.highFrom ?? 575) && D < 690) want = 0;
        const costs = [cost(-1), cost(0), cost(1)];
        let target = want ?? p.lane;
        if (want === null || costs[want + 1] >= 100) {
          let best = p.lane;
          let bestC = costs[p.lane + 1] - 0.5;
          for (let L = -1; L <= 1; L++) {
            const cc = costs[L + 1] + 0.3 * Math.abs(L - p.lane);
            if (cc < bestC) {
              bestC = cc;
              best = L;
            }
          }
          target = best;
        }
        // The authored windows are not negotiable.
        if (want !== null && ((route === 'low' && D >= (policy.dodgeFrom ?? 578) && D < 601) || (route === 'high' && D >= (policy.highFrom ?? 575) && D < 690))) target = want;
        if (target !== p.lane && p.laneT > 0.13 && pilot.frame - pilot.lastLaneAt > 4) {
          const dir = Math.sign(target - p.lane);
          const adj = p.lane + dir;
          let clear = true;
          for (let i = 0; i < nO && clear; i++) {
            const o = O[i];
            if (o.kind > 6 || o.hit || !inLane(o, adj) || !onLevel(o)) continue;
            const rel = o.d - D;
            if (rel > -1.2 && rel < (v + o.vz) * 0.3 + 1) clear = false;
          }
          if (clear && p.grounded) clear = c.floorAt(adj * LANE, D + 0.4, p.y + 0.4) > -Infinity || c.floorAt(adj * LANE, D + r.speed * 0.16, p.y + 0.4) > -Infinity;
          // In the air nothing stops a change into open sky: only steer over floor that is still there on the way down.
          if (clear && !p.grounded) for (let d = D; d <= D + v * 0.8 && clear; d += 0.5) clear = c.floorAt(adj * LANE, d, Math.max(p.y, baseY) + 0.3) > -Infinity;
          if (clear) {
            pilot.tap(dir < 0 ? 'ArrowLeft' : 'ArrowRight');
            pilot.lastLaneAt = pilot.frame;
          }
        }

        // ---- glide --------------------------------------------------------------------------------
        const under = c.floorAt(p.x, D, p.y + 0.5);
        const ahead = c.floorAt(p.x, D + v * 0.25, p.y + 0.5);
        if (p.grounded && pilot.latch && p.landT < 0.1) pilot.latch = false;
        const wantGlide = !p.grounded && p.vy < 0 && (under === -Infinity || ahead === -Infinity || policy.glideAlways || pilot.latch);
        pilot.hold(wantGlide && policy.glide !== false);

        // ---- the nearest thing in this lane -------------------------------------------------------
        let near = null;
        for (let i = 0; i < nO; i++) {
          const o = O[i];
          const rel = o.d - D;
          if (o.kind > 6 || o.hit || rel < 0.3 || !inLane(o, p.lane) || !onLevel(o)) continue;
          const tc = rel / (v + o.vz);
          if (tc > 0.5) continue;
          if (!near || tc < near.tc) near = { o, tc };
        }
        if (near) {
          const k = near.o.kind;
          if ((k === 0 || k === 5 || k === 6) && p.grounded && near.tc < 0.27) pilot.tap('ArrowUp');
          else if ((k === 1 || k === 4) && p.grounded && p.rollT <= 0.2 && near.tc < 0.24) pilot.tap('ArrowDown');
          else if (k === 3 && p.dashCd <= 0 && near.tc < 0.2) pilot.tap('KeyE');
        }
        if (p.grounded) {
          // A short break in the floor with nothing to bounce on: jump it.
          const x = p.lane * LANE;
          if (c.floorAt(x, D + v * 0.045, p.y + 0.3) === -Infinity && c.floorAt(x, D, p.y + 0.3) > -Infinity && !mushroomBefore(p.lane, D + v * 0.045)) pilot.tap('ArrowUp');
          // Off the end of a high walkway through its boost ring, then glide until it lands.
          if (rings && baseY > 2) {
            const s = c.spanUnder(p.x, D, p.y);
            if (s && s.d1 - D < v * 0.035) {
              pilot.tap('ArrowUp');
              pilot.latch = true;
            }
          }
        }
      },

      /**
       * Stepped-clock play: think, advance one 1/60 s frame, record
       * [distance, x, y, lane, grounded, gliding, speed, supportY] — until `until` metres, the run
       * leaves 'running', or `maxFrames` pass.
       */
      fly(until, policy = {}, maxFrames = 60 * 300) {
        const p = g.player;
        const r = g.run;
        const tr = (pilot.trace = []);
        for (let i = 0; i < maxFrames; i++) {
          if (r.distance >= until || (r.phase !== 'running' && r.phase !== 'ready')) break;
          pilot.think(policy);
          drv.step(1);
          drv.note();
          tr.push([+r.distance.toFixed(3), +p.x.toFixed(3), +p.y.toFixed(3), p.lane, p.grounded ? 1 : 0, p.gliding ? 1 : 0, +r.speed.toFixed(3), +p.supportY.toFixed(2)]);
        }
        return pilot.state();
      },

      /** Step frames (no decisions) until `test()` is true; returns the frames taken, or −1. */
      stepUntil(test, max = 600) {
        for (let i = 0; i < max; i++) {
          if (test()) return i;
          drv.step(1);
        }
        return test() ? max : -1;
      },

      /**
       * Pin the cruise speed to `target` m/s (null restores the game's own curve).
       *
       * What is patched: the `fixedUpdate` method of the game's Rules system (found by name in the
       * Game's private `fixed` list) is wrapped so that, immediately before every 1/120 s rules step,
       * `run.speedMul` — the game's own stumble-recovery multiplier — is set to
       * `target / cruise(distance)`. The cruise curve itself is not touched: it is read back from the
       * game (`run.speedNorm`, calibrated by `calibrateSpeed`). Dash and ring boosts still multiply on
       * top, and a stumble's slow-down is overridden (stumbles are still reported as events).
       */
      forceSpeed(target, cal) {
        const rules = g.fixed.find((s) => s.name === 'rules');
        if (!rules) throw new Error('no rules system');
        if (!rules.__orig) rules.__orig = rules.fixedUpdate;
        if (target === null || target === undefined) {
          rules.fixedUpdate = rules.__orig;
          pilot.forced = null;
          g.run.speedMul = 1;
          return;
        }
        pilot.forced = target;
        rules.fixedUpdate = function (ctx, t) {
          if (ctx.run.phase === 'running') ctx.run.speedMul = target / (cal.start + (cal.max - cal.start) * ctx.run.speedNorm);
          return rules.__orig.call(this, ctx, t);
        };
      },

      /** Two (speed, speedNorm) samples from a clean run give the curve's end points. Call while running, un-dashed. */
      sampleSpeed() {
        return { speed: g.run.speed, norm: g.run.speedNorm, mul: g.run.speedMul, d: g.run.distance };
      },

      course() {
        const c = g.course;
        const obs = [];
        for (let i = 0; i < c.obs.n; i++) {
          const o = c.obs.items[i];
          obs.push({ kind: o.kind, d: +o.d.toFixed(3), x: o.x, y: o.y, hit: o.hit, vz: o.vz, chain: o.chain });
        }
        const spans = [];
        for (let i = 0; i < c.spans.n; i++) {
          const s = c.spans.items[i];
          spans.push({ id: s.id, d0: +s.d0.toFixed(3), d1: +s.d1.toFixed(3), x0: +s.x0.toFixed(3), x1: +s.x1.toFixed(3), y: s.y, kind: s.kind, fall: s.fall });
        }
        const picks = [];
        for (let i = 0; i < c.picks.n; i++) {
          const k = c.picks.items[i];
          picks.push({ d: +k.d.toFixed(3), x: k.x, y: +k.y.toFixed(3), relic: k.relic });
        }
        const gen = g.gen;
        return { obs, spans, picks, dropped: c.dropped, gen: { cursor: gen.cursor, chunks: gen.chunks, repaired: gen.repaired, lastKind: gen.lastKind } };
      },

      /** The relic pulse front in the world, or undefined when this build has none / hides it. */
      pulse() {
        const frame = g.frame;
        if (!Array.isArray(frame)) return undefined;
        for (const s of frame) if (s && s.world && typeof s.world.pulse === 'number') return s.world.pulse;
        return undefined;
      },
    });

    for (const type of types)
      g.bus.on(type, (payload) => {
        const e = { e: type, d: +g.run.distance.toFixed(2), t: +g.run.simTime.toFixed(3) };
        if (payload && typeof payload === 'object') for (const [k, val] of Object.entries(payload)) if (typeof val !== 'object') e[k] = typeof val === 'number' ? +val.toFixed(3) : val;
        pilot.events.push(e);
      });
    g.bus.on('coin', () => pilot.coins++);
  }, EVENT_TYPES);
}

/** Hide everything that is not the game's own picture + HUD: debug overlay, asset-fallback banner. */
export async function hideDebugChrome(page) {
  await page.evaluate(() => {
    if (window.__vs) window.__vs.ctx.debug.overlay = false;
    let s = document.getElementById('__qa_style');
    if (!s) {
      s = document.createElement('style');
      s.id = '__qa_style';
      document.head.appendChild(s);
    }
    s.textContent = '.dbg, #debug, #asset-warning, .hud-fps { display: none !important; }';
  });
}

/** Split serveDist's request log into transfer buckets. */
export function transferSummary(log) {
  const out = { js: 0, css: 0, models: 0, textures: 0, html: 0, other: 0, total: 0, requests: 0, failed: [] };
  for (const l of log) {
    if (l.status !== 200) {
      if (!/favicon\.ico$/.test(l.path)) out.failed.push(`${l.status} ${l.path}`);
      continue;
    }
    out.requests++;
    out.total += l.bytes;
    if (/\.m?js$/.test(l.path)) out.js += l.bytes;
    else if (/\.css$/.test(l.path)) out.css += l.bytes;
    else if (/\.(glb|gltf|bin)$/.test(l.path)) out.models += l.bytes;
    else if (/\.(png|jpe?g|webp|ktx2|basis|hdr)$/.test(l.path)) out.textures += l.bytes;
    else if (/(\/|\.html)$/.test(l.path)) out.html += l.bytes;
    else out.other += l.bytes;
  }
  return out;
}
