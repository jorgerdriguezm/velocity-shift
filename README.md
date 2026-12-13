# VELOCITY SHIFT — Lost Canopy

A sunlit three-lane adventure runner across a botanical ruins island, built with **Vite + TypeScript + Three.js (WebGL2)**. No external assets: every mesh, shader, sound and note of music is generated in code.

## The run

- **Feel first:** fixed 120 Hz simulation with interpolated rendering, a 150 ms input buffer, 90 ms coyote time, and a fast-fall slam that cancels into a roll.
- **Bounce-Mushrooms** launch you to the **High Canopy** iron walkways, where the coin arcs and Ancient Relics are.
- **Canopy Glide:** hold jump in the air (or keep your finger down after an up-swipe) for up to 1.8 s.
- **Dash-Shatter:** dash through cracked stone, or slam down onto hovering brass drones.
- **Path splits** every ~300 m: the Safe Stone Path, or the Wilds Shortcut — girders, mushroom chains and crumbling bridges with a Relic at the end.
- **Adventure Flow:** chain bounces, glides, shatters and near-misses for ×2 → ×4 → ×8.
- **The Relic Sentinel** floats above the track. Stumble and it swoops over your shoulder; stumble again while it is there and the run is over.
- **Two zones** alternate every 600 m — Emerald Canopy Bridges and Forgotten Mist Ruins — by crossfading light, fog, props and the music's key.
- **Expedition Goals:** three at a time; each one completed raises a permanent Rank multiplier (up to ×30) and unlocks cloak and glider styles.

## Controls

| Action | Keyboard | Touch |
|---|---|---|
| Change lane | ← → / A D | swipe left / right |
| Jump · hold to glide | ↑ / W | swipe up · keep holding |
| Roll · slam in the air | ↓ / S | swipe down |
| Dash-Shatter | Space / Shift | double-tap |
| Pause / mute | Esc or P / M | pause button |
| Run again / home (results) | Space or R / H | buttons |

## Development

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + production build into dist/
```

Debug: `?debug=1` shows FPS, draw calls, triangles and generator state (toggle with F3); `?debug=boxes`, or F4 in a debug session, draws every collision box over its mesh. Without `?debug` in the address neither key does anything. In `npm run dev` only, `?sunwater=study` stands the supplied aqueduct study beside the built one for comparison.

## How it is put together

```
src/
  main.ts                 boot: assets, Game, HUD, home page, settings, audio unlock
  config/Tuning.ts        every gameplay constant
  core/                   Game (fixed-step loop, phases), EventBus, Types, MathUtil, Spring
  input/                  keyboard + swipe → buffered actions
  player/                 Player (controller) · ExplorerRig (procedural character, poncho + scarf springs)
  gameplay/Rules.ts       collisions, scoring, Flow, stumbles, deaths, path splits
  world/                  Course (pooled spans / obstacles / pickups) · Generator (chunks + Fair-Path check)
                          CourseView · Obstacles (meshes + boxes) · Scenery · Sky · Zones
  actors/Guardian.ts      the Relic Sentinel
  fx/Fx.ts                particles and additive glow sprites
  render/                 Renderer · CurvedWorld (bend + height fog shader patch) · Batch (instancing)
                          Geo (vertex-coloured mesh builder) · Materials · CameraRig
  audio/AdventureAudio.ts Web Audio music (five quantised stems) and SFX
  meta/                   SaveSystem (localStorage) · Goals · Styles
  ui/                     Home · Hud · Settings
```

- **Rendering budget:** one forward pass, no post-processing. Everything repeated is an `InstancedMesh`. The authored opening (0–800 m) is built from Blender-exported sets with three levels of detail and shadow proxies: about 250–430 draw calls and 0.7–1.5 M triangles a frame including the shadow pass; the endless course beyond it is ~110 calls.
- **The Sunwater Crossing (0–800 m):** an authored route along a curved path frame (`world/Path.ts`, distances in `world/Plan.ts`): root garden, aqueduct and lift wheel, the broken span, the terrace, and the glasshouse gallery, rotunda and cistern. The simulation stays in lane space; `world/World.ts` places the scenery, `world/Stage.ts` batches it by distance. Models come from `art/` (see [art/README.md](art/README.md)); checks and capture tools are in [tools/README.md](tools/README.md).
- **World space:** the runner stays at `z = 0`; objects store a track distance and are placed relative to it, so coordinates never grow. The curve and rolling hills are a vertex-shader displacement that is exactly zero at the runner, so gameplay stays straight.
- **Collision:** every obstacle's boxes are constants added to its pooled position — the same numbers the mesh is built from.
- **Fairness:** each generated chunk is swept on a lane × metre grid and repaired until a path exists.
- **Models:** the hero and the three environment sets are described in [public/models/README.md](public/models/README.md). Each falls back to a code-built stand-in if its file is missing, with a loud warning in dev and `?debug` sessions.

The previous neon-subway version of the game lives in the git history before the `lost-canopy` branch.
