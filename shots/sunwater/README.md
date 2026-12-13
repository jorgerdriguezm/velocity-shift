# Sunwater Crossing: evidence

Everything here was produced by the tools in `tools/` from a build of this branch (`npm run build`)
and, for "before", from a build of `main` at 864e7f4. Machine: Apple M3 Pro, headless Chromium 151,
ANGLE Metal. Commands are in [tools/README.md](../../tools/README.md).

| Folder | What | Made by |
|---|---|---|
| `baseline/` | The original build at home, 14, 150, 262, 334, 352 m; 1280×720 and 390×844. `matched-*` = frozen sim, HUD on; `clean-*` = real scripted run, gameplay camera, HUD off. | `capture.mjs --dist <baseline build>` |
| `after/` | The same spots on this branch, plus 60, 175, 300, 420, 470, 520, 600, 640, 700, 760 m. | `capture.mjs --dist dist --at …` |
| `compare/` | `before-after-desktop.png` (left before, right after), `before-after-portrait.png` (top before, bottom after), `pass2-*.png` (the new route past 480 m), `study-vs-built-150m.png` (left: the supplied aqueduct study dropped into the game with `?sunwater=study`; right: the shipped aqueduct). | ffmpeg from the frames above |
| `video/` | `gameplay.mp4`: uncut, HUD on, home screen to 800 m by the high route, 1280×720. `gameplay-portrait-low.mp4`: the low route at 390×844 @2x. Stepped captures: exact game speed, no information about frame rate. Not tracked by git (size). | `record.mjs` |
| `report/` | `playtest/playtest.json` (31-case regression), `perf-60.json`, `perf-uncapped.json`, `perf-60-portrait.json`, `perf-software.json`, `late-assets.json`, `assets.json`, `budget.json`. | `playtest.mjs`, `perf.mjs`, `late-assets.mjs`, `validate-assets.mjs`, `budget.mjs` |
| `art/` | Blender review renders of each set (turnarounds, levels of detail, material sheets) written by the generators. | `build_crossing.py` |
| `hero/` | The explorer: silhouette sheet, turnaround, in-game pose crops, the procedural fallback. | `build_explorer.py`, `validate-explorer.mjs` |

## Measured, original build vs this branch

Desktop 1280×720, pilot on the high route, each build over its own authored route (480 m vs 780 m).
One run per build per mode in the table; the paced run was made three times and its percentiles
agreed within 0.6 ms.

| | Original | This branch |
|---|---|---|
| Frame time, compositor-paced (this machine paces at 120 Hz): median / p95 / p99 | 8.3 / 10.0 / 10.3 ms | 8.3 / 9.7 / 10.2 ms |
| Frames over 16.67 ms / over 8.33 ms | 1 / 3 of 3929 | 1 / 3 of 5978 |
| Frame cost, vsync off: median / p95 / p99 | 3.0 / 3.6 / 5.1 ms | 2.9 / 4.7 / 5.2 ms |
| Stalls over 50 ms | 1 (launch, 129–142 ms) | 1 (launch, 125–126 ms) |
| Portrait 390×844 @2x, paced: median / p95 / p99 | 8.3 / 9.9 / 10.2 ms | 8.3 / 9.7 / 10.2 ms |
| Draw calls: min / median / max | 99 / 126 / 154 | 90 / 272 / 443 |
| Triangles incl. shadow pass: min / median / max | 1.77 M / 1.94 M / 2.07 M | 0.63 M / 1.28 M / 1.50 M |
| Drawn at 150 m: calls / triangles | 102 / 1.87 M | 329 / 1.21 M |
| Shadow casters in scene at 150 m | 579 k | 194 k |
| Transfer, first visit | 0.80 MB, 3 requests | 21.8 MB, 16 requests (models 18.3, textures 2.3, script 0.9) |
| Needed before the home screen | 0.80 MB | about 10.3 MB; the 11.5 MB glasshouse streams in afterwards |
| JS heap peak (performance.memory) | 86–177 MB | 170–185 MB |
| JS heap retained after the run | 8–9 MB | 16–17 MB |
| Software rendering (SwiftShader), 20 s | 1.2 fps | 1.5 fps |

Not measured: a real 60 Hz or 120 Hz display, any phone, GPU memory, GPU time. The headless compositor
on this machine paces at 120 Hz, so there is no separate 60 Hz run; "uncapped" is frame cost against
the budget, not a display test. Heap peaks vary run to run with garbage-collection timing.

## Regression

`playtest.mjs` on the final build: 31 of 31 cases pass, also when served below `/velocity-shift/`
(`report/playtest/`). The same suite on the original build: 19 pass, 12 fail (`report/playtest-baseline/`):

* 6 exercise the route past 480 m, which the original does not have (`route-low`, `route-high`,
  `speed-min`, `speed-max`, `endless-course`, `endless-run`). Expected, not defects.
* 3 trip on the original's request for a hero model that was never shipped, a 404 for
  `models/explorer.glb` (`boot`, `boot-base-path`, `portrait-touch`). The model now exists.
* 3 are defects that were in the original and are fixed here: F3 opened the debug overlay for any
  player (`no-debug-keys`), a tap outside the pause card did not resume (`pause-tap-anywhere`), and the
  Space that pressed RUN AGAIN was also played as a dash (`restart-space`).

`late-assets.mjs`: with the glasshouse file held back 12 s the home screen appears in about 1 s and a
run starts without it; the building is raised when the file lands. With the file refused the run
continues without those models and a `?debug` session shows the asset warning.
