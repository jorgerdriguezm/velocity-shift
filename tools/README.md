# tools/

Headless checks for Velocity Shift. Plain Node ESM, no dependencies beyond the project's own
(`playwright`, already a dev dependency) and, for `record.mjs`, `ffmpeg` on PATH.

## Setup

```
npm install
npx playwright install chromium      # once per machine: the browser every tool drives
npx vite build --outDir /some/scratch/dist --emptyOutDir   # a private build to test (or `npm run build` → dist/)
```

Every tool serves a **built** copy itself (`--dist <dir>`, default `dist`) on a random local port, or
takes a running server with `--url`. Nothing opens a window. All browser tools go through
`tools/lib/harness.mjs`.

**GPU.** The default launch asks for the real GPU (`--enable-gpu --ignore-gpu-blocklist`, plus
`--use-angle=metal` on macOS). Override with `VS_GPU_FLAGS`:

```
VS_GPU_FLAGS="--use-angle=swiftshader --enable-unsafe-swiftshader" node tools/playtest.mjs   # software rendering
VS_GPU_FLAGS="" node tools/playtest.mjs                                                       # Chromium's own defaults
node tools/perf.mjs --mode software      # perf.mjs sets the SwiftShader flags itself
```

Each tool prints the renderer string it actually got; believe that line, not the flags.

## The tools

| Tool | Command | Proves | Cannot prove |
| --- | --- | --- | --- |
| **playtest.mjs** | `node tools/playtest.mjs --dist dist [--base /] [--out report-dir] [--allow-fallback] [--only id,id] [--seeds 3] [--list]` | Gameplay regression: 31 named cases, PASS / FAIL / WARN / SKIP with a one-line reason, exit 1 on any FAIL. Boot, base path, no debug surface, launch, lanes, jump, roll, slam, dash, the 330–342 m glide, collision edges, the relic and pulse, LOW and HIGH routes to 800 m, fairness at 13 and 25 m/s, the endless hand-over to 1500 m, pause, death and restart, saves (fresh, reload, old fixture, corrupted), 390×844 touch. | That it is fun, readable or fair to a human; anything visual; anything that depends on real frame pacing (the clock is stepped); audio; real phones. |
| **perf.mjs** | `node tools/perf.mjs --dist baseline=/old/dist,final=dist [--mode 60\|uncapped\|software] [--seconds N] [--route high\|low] [--vp desktop\|portrait] [--out perf.json] [--raw]` | Real-time frame intervals of each build over its authored route (median, p95, p99, max, share over 16.67 / 8.33 ms, stalls over 50 ms with the distance of each), draw calls and triangles, colour/shadow split at 150 m and 262 m, bytes transferred by type, JS heap. Side by side. | Performance on a real display, a phone, or another GPU. `uncapped` is frame *cost*, not a 120 Hz display test. `software` is SwiftShader only. GPU memory and GPU time are not visible. One run per build: rerun before trusting a small difference. |
| **record.mjs** | `node tools/record.mjs --dist dist --out shots/sunwater/video/gameplay.mp4 [--route high\|low] [--until 800] [--from 0] [--vp desktop\|portrait] [--fps 60\|30] [--hud 1\|0]` | An uncut H.264 video of the pilot playing, real HUD in frame, exactly at game speed. | Smoothness: it is a stepped capture (one picture per simulated 1/60 s), so it looks perfect on any machine. Use perf.mjs for frame rate. |
| **capture.mjs** | `node tools/capture.mjs --out shots/sunwater/after [--dist dist] [--set matched,clean] [--only 150,262] [--at 175,420] [--query k=v]` | Repeatable stills for art review: `matched` (frozen at fixed distances, same camera, HUD on) and `clean` (a real scripted run, HUD off), desktop and portrait. | Motion, timing, anything between the listed distances. |
| **shots.mjs** | `node tools/shots.mjs <outDir> [baseUrl]` | Nothing of its own: a wrapper that forwards to capture.mjs so the old command keeps working. | — |
| **budget.mjs** | `node tools/budget.mjs [--dist dist] [--at 150,262] [--out file.json]` | Where a frame's triangles go at given distances: per batch, colour pass and shadow pass. | Cost in milliseconds (triangles are not time); overdraw; shader cost. |
| **plan.mjs** | `node tools/plan.mjs --out shots/sunwater/plan [--dist dist] [--at 200] [--view top\|east\|south] [--cx --cz --span] [--eye x,y,z --look x,y,z --fov 50 --name tag] [--pulse seconds]` | Orthographic plan and elevation pictures of the authored world, to check layout against the route; with `--eye/--look`, a free perspective camera for inspecting one spot; `--pulse` fires the relic pulse first. | What the player sees; collisions (it draws scenery, not the course). |
| **validate-assets.mjs** | `node tools/validate-assets.mjs [--out shots/sunwater/evidence/assets.json]` | Every `public/models/*.glb` loads through the game's GLTFLoader with sane geometry, LOD families that get lighter, every piece the world places by name, the hero's size and clips, manifest agreement. Exit 1 on error. | How the models look in the game's lighting; runtime cost. Reads `public/`, not a build. |
| **late-assets.mjs** | `node tools/late-assets.mjs [--dist dist] [--delay 12] [--out dir]` | The streamed glasshouse on a bad connection: with the file held back the home screen and a run start without it and the building is raised when it lands; with the file refused the run continues and a `?debug` session shows the asset warning. Exit 1 on failure. | How the late arrival looks (the building appears on the horizon when its file lands); real network conditions. |
| **validate-explorer.mjs** | `node tools/validate-explorer.mjs [--dist dist \| --url …] [--shots dir] [--json report.json]` | The hero model as loaded by the game: height, facing, bones, clips, foot slip against ground speed, roll, glide, the loud fallback when the file is missing. Exit 1 on failure. | Other models; animation taste. |

Every tool waits for `window.__vs.assetsSettled` before it starts, so the glasshouse (which streams in
after the home screen) is always in place. Builds that predate the flag are treated as settled.

Shared code: `lib/harness.mjs` (server, browser launch, stepped clock, the `window.__drv` driver),
`lib/pilot.mjs` (event recorder and the route-flying pilot used by playtest, perf and record),
`fixtures/save-v1-baseline.json` (a save written by the original build; never edit by hand).

## How playtest.mjs works, and what to keep in mind when reading it

- **Clock.** The game's clock is taken over and stepped 1/60 s at a time (two 120 Hz simulation steps),
  with a fixed `Date.now` and seeded `Math.random`. Same build, same result, on any machine.
- **Input.** Unit cases press real keys (`page.keyboard`) and real touches (CDP
  `Input.dispatchTouchEvent`, which the browser turns into trusted pointer events). Long flights
  (routes, speed, endless) are flown by the pilot, which dispatches `KeyboardEvent`s on `window` from
  inside the page; in the portrait case its decisions are performed as swipes.
- **`?debug=1`.** Most cases load with `?debug=1` so they can read `window.__vs`. The cases `no-debug`
  and `no-debug-keys` load without it and check that nothing is exposed.
- **Speed cases.** `speed-min` / `speed-max` wrap the rules system's fixed update and set
  `run.speedMul = target / cruise` before every 1/120 s step, so the whole route is run at a constant
  13 or 25 m/s (the ends of the game's own speed curve, read back from the build). Nothing else is
  changed. This is a patch of one multiplier at runtime; it is not a state the game reaches by itself
  inside the first 800 m.
- **Endless cases.** `endless-course` reads the generated course out of the build (floor spans,
  obstacles, pickups) and checks it geometrically; `endless-run` has the pilot play it. `--seeds N`
  repeats both with N different `Date.now` seeds (default 3).
- **Asset fallbacks.** Any `[assets] FALLBACK:` warning is listed and makes `boot` FAIL. With
  `--allow-fallback` it becomes WARN (for work in progress); a final run must be made without the flag.
- **WARN** does not fail the run. **SKIP** means the check could not be made faithfully on this build
  and says why. A check is never loosened to pass.
- **The old save.** `--write-fixture <baseline dist>` regenerates the fixture by playing two runs on
  the original build. Do this only if the baseline build itself is replaced.

## Reading perf.mjs

Each build gets a fresh browser (cold caches, shaders not yet compiled), so first-run compile stalls
are in the numbers; the distance of every stall is printed. The pilot plays in real time through the
game's own `requestAnimationFrame` loop. The header states the browser, the renderer string, the
viewport and the measured compositor cadence; on a machine whose headless compositor runs at 120 Hz,
mode `60` is in fact a 120 Hz-paced run and the header says so. Numbers from different machines, or
from a machine doing other work, are not comparable.
