# VELOCITY SHIFT — Technical Plan

Vite + TypeScript (strict) + Three.js (WebGL2). No external assets: all geometry, shaders and audio are procedural.

## Architecture in one paragraph

A single `Game` owns a fixed list of **systems** that run in a fixed order every frame
(`Input → Player → World/Track → Rig → Camera → Debug`). Systems share a `GameContext`
(renderer, scene, tuning, event bus, run state) and talk to each other through a typed
`EventBus` (`jump`, `land`, `slam`, `laneChange`, …) so that audio, particles and scoring can be
bolted on later without touching gameplay code. Gameplay logic (`PlayerController`) is pure data +
math with no Three.js dependency, so it can be stepped and tested headlessly. Everything that is spawned
at runtime lives in an `ObjectPool`; nothing is allocated in the frame loop.

**World space:** the player stays at `z = 0` and runs toward `-Z`. World objects store a *track
distance* `d` and are placed at `z = -(d - runDistance)` each frame, so coordinates never grow large
(no float-precision drift on long runs, which also keeps the curved-world shader exact).

## File tree (✅ = built in Phase 1)

```
index.html                         ✅ canvas host, HUD root, touch-action:none
vite.config.ts                     ✅
src/
  main.ts                          ✅ bootstrap, WebGL2 check, start overlay
  config/
    Tuning.ts                      ✅ every gameplay constant in one place (lanes, spring, jump, buffer…)
    Palettes.ts                    ✅ per-biome colour/fog/sky palettes (Metro Yard in P1; 4 biomes in P4)
  core/
    Game.ts                        ✅ RAF loop, dt clamp + sub-stepping, time-scale (hitstop), pause on blur
    GameContext.ts                 ✅ shared state handed to systems
    System.ts                      ✅ System interface
    EventBus.ts                    ✅ typed pub/sub
    ObjectPool.ts                  ✅ generic pre-allocated pool
    Spring.ts                      ✅ critically damped spring (exact closed form, frame-rate independent)
    MathUtil.ts                    ✅ damp, clamp, remap, seeded RNG
  input/
    InputManager.ts                ✅ keyboard + low-latency touch swipe (deadzone) + double-tap
    InputBuffer.ts                 ✅ 150 ms timestamped action queue
  player/
    PlayerController.ts            ✅ lanes, jump, coyote, slam, roll, lean — pure logic
    PlayerSystem.ts                ✅ glues input buffer → controller → events
    RunnerRig.ts                   ✅ chunky rounded runner (capsules, lathe hoodie, cap, headphones,
                                      oversized sneakers), parts merged per joint, scarf ribbon, contact shadow
    GlbRunner.ts                   ✅ runner.glb driver: clip cross-fades (Idle/Run/Jump/Roll/Stumble)
    RunnerAnimator.ts              ✅ run cycle, tuck, slam, roll spin, bank
  graphics/                        ── Art-direction pass ──
    ProceduralTextures.ts          ✅ canvas-painted maps + derived bump/roughness/emissive (gravel, oil-stained
                                      trackbed, wood ties w/ bolt plates, steel, concrete, tiles, hazard stripes,
                                      brick, 2 facades w/ lit windows, roof, metal, graffiti atlas, foliage,
                                      neon sign atlas, train livery)
    AssetManager.ts                ✅ optional /models/runner.glb + train.glb (GLTF + Draco), normalise, patch, guide
    TrainFactory.ts                ✅ procedural rounded car (baked per material) or GLB clone
    SpeedParticles.ts              ✅ dust motes + neon sparks
  render/
    RenderContext.ts               ✅ ACES, PCF soft shadows (sun follows runner), PMREM sky env,
                                      EffectComposer (MSAA HDR → UnrealBloom → OutputPass), adaptive DPR
    CurvedWorld.ts                 ✅ shared uniforms + onBeforeCompile hook (bend + sway) + Fresnel rim
    Materials.ts                   ✅ textured MeshStandard world materials, character/glow materials
    Sky.ts                         ✅ gradient sky, sun disc, fbm stylised clouds, stars
    CameraRig.ts                   ✅ follow, trauma-based shake, FOV kick, roll tilt
  world/
    GeometryKit.ts                 ✅ MultiBuilder: per-material merge (1 draw/material), world-scale UVs,
                                      rounded/extruded/tube/capsule primitives, baked AO tint
    SegmentTemplates.ts            ✅ 4 Metro Yard variants → near (casts) / far / fx meshes + train slots
    TrackSystem.ts                 ✅ pooled scrolling segments
    SurfaceQuery.ts                ✅ ground-height provider interface (trains/roofs plug in P2)
    DebugPlatforms.ts              ✅ ?debug=platforms raised blocks to exercise coyote/landing
  debug/
    DebugOverlay.ts                ✅ FPS, speed, state, buffer contents (F3 / ?debug)
  ── Phase 2 ── (✅ built)
  gameplay/Obstacles.ts            ✅ pure-data obstacles (train/ramp/hurdle/overhead), ObstacleField = roofs/ramps
                                      SurfaceProvider + swept collision classifier (crash/graze/clip/mantle)
  gameplay/PathValidator.ts        ✅ BFS over the real PlayerController (decision every 0.1 s, inflated boxes,
                                      no coyote/mantle forgiveness) → proves all 3 lanes survivable; cheapest path
  gameplay/PatternLibrary.ts       ✅ 7 patterns (gates, trainWall, duckJump, rampClimb, slalom, oncoming, roofRun)
                                      + breather; 6 distance tiers unlock patterns and tighten lead/gap
  gameplay/PatternGenerator.ts     ✅ weighted pick → validate (time-sliced ≤2.5 ms/frame) → retry/fallback; coins
                                      laid along the solved path
  gameplay/ObstacleSystem.ts       ✅ spawn/despawn, contact response (bounce-back, knock-over, mantle), `hit` event
  gameplay/ObstacleViews.ts        ✅ pooled cars (TrainFactory) + merged ramp/hurdle/overhead meshes
  gameplay/CoinSystem.ts           ✅ one InstancedMesh for all coins, proximity pickup
  gameplay/RunRules.ts             ✅ stumble window 6 s, invuln 0.7 s, slow-down, head-on / 2nd stumble = over
  actors/Chaser.ts                 ✅ the Warden: procedural security robot, intro / chase / catch / away
  ui/Hud.ts                        ✅ distance, coins, Warden warning bar, game-over card, best (localStorage)
  debug/CollisionDebug.ts          ✅ F4 / ?debug=collision curved wireframe hit-boxes
  ── Phase 3 ── (✅ built)
  gameplay/Obstacles.ts            ✅ + wall panels (outer boundaries) and mag-rails (roof-to-roof, walkable 'rail' tag)
  player/PlayerController.ts       ✅ + wall-run latch (swipe toward an adjacent panel), push-off, grind state, jump boost
  gameplay/PatternLibrary.ts       ✅ + wallRun and railBridge patterns; roofRun now links roofs with a rail
  gameplay/PathValidator.ts        ✅ + wall latch / rail moves in the search; style bonus routes coins over walls & rails
  gameplay/NearMiss.ts             ✅ timing-based CLOSE CALL: on lane change / jump / roll, the obstacle the old body
                                      would have hit within 0.3 s → awarded once the face is passed cleanly
  gameplay/FluxSystem.ts           ✅ score, flux (+15 % per close call, grind/wall per second), flow chain ×1/×2/×4/×8
                                      (2.5 s window, held open while grinding / wall-running), Overdrive timer
  gameplay/RigSystem.ts            ✅ Aegis Board / Phase Blink / Pulse Magnet; charge from distance + stunts; choice saved
  gameplay/RunRules.ts             ✅ + ghost frames, Overdrive / Aegis absorb → shockwave
  graphics/Sparks.ts               ✅ pooled additive spark bursts (close call, grind, wall, smash, shockwave, blink)
  render/RenderContext.ts          ✅ + Overdrive neon grade pass (HDR, before tone mapping) + bloom boost
  ui/Hud.ts                        ✅ score, flow badge + chain timer, curved flux arc, rig charge icon, popups,
                                      game-over (score/best/peak combo) + rig picker (title too; keys 1–3)
  ── Phase 4 ── (✅ built)
  config/Tuning.ts                 ✅ + biomes / sentinel blocks; pure schedule fns: districtAt, zoneAt, encounterRange,
                                      speedTierAt, speedForDistance (base + tier bonus, cap 33 m/s)
  config/Palettes.ts               ✅ + Skyline Night, Aqueduct Gold, Maglev Dawn (fog range, stars, clouds, sun, grid, rim)
  render/Sky.ts                    ✅ + stars / clouds / sun-size / synthwave-grid uniforms, blend(a, b, t)
  render/RenderContext.ts          ✅ + per-district PMREM bake, blendPalette, bloomBoost, prewarm (compile every template)
  world/SegmentTemplates.ts        ✅ shared kit (track, gantry, lamp, sign, building…) + buildTemplates(palette, builders)
  world/biomes/SkylineOverpass.ts  ✅ viaduct / monorail / canyon: glass parapets, LED curbs, holo boards, sky-bridges
  world/biomes/SunkenAqueduct.ts   ✅ channel / arcade / ruins: stone arcades, water channels, copper hydro-pipes, falls
  world/biomes/MaglevCore.ts       ✅ guideway / gates / spire: per-lane beams over a void grid, octagonal energy gates
  world/biomes/index.ts            ✅ BIOMES: palette, curve bend/sway, atmosphere levels per district
  world/WarpTunnel.ts              ✅ 80 m octagonal tube (2 × 40 m templates): rings every 4 m, portals, chevrons
  world/BiomeDirector.ts           ✅ picks district templates, cross-fades palette/curve/atmos inside the tunnel,
                                      env-map swap at the midpoint, exit flash, `warp` / `district` events
  world/Atmosphere.ts              ✅ rain (Skyline), mist (Aqueduct), motes (Maglev), warp streaks
  gameplay/PatternGenerator.ts     ✅ zone-aware: empty warp/recover chunks, shock-only encounter chunks, 3 EMP cells
                                      on the solved line, no pattern straddles a zone edge
  gameplay/PatternLibrary.ts       ✅ + shockRows / shockGate / shockStagger, per-district pattern bias
  gameplay/ObstacleViews.ts        ✅ shock hurdle / overhead pools with drop-in animation
  encounters/SentinelDrone.ts      ✅ warn → swoop → engaged (lane lock, low/high sweeps) → down (3 cells) | evaded
  ui/Hud.ts                        ✅ sentinel bar + cell pips, district banner, threat prompt, PACE TIER popup
  ── Phase 5 ── (✅ built)
  meta/SaveSystem.ts               ✅ one versioned, sanitised localStorage blob: best + top-5 runs, coin bank, mission rank,
                                      missions + daily, rig, gear mods, audio settings, lifetime stats (migrates P2–4 keys)
  meta/Missions.ts                 ✅ 19 mission types (per-run best or cumulative), 5 target tiers; 3 active slots, all 3 →
                                      rank +1 (score ×1..×30) + fresh set mid-run; daily challenge (+300 coins)
  meta/Gear.ts                     ✅ 2 gear mods per rig (reach / tempo), bought once with banked coins, one equipped per rig
  audio/Synth.ts                   ✅ lazy AudioContext (gesture unlock), music/sfx buses, compressor, procedural reverb,
                                      tempo delay, voice helpers + drum / bass / pad / lead / pluck / stab instruments
  audio/MusicEngine.ts             ✅ look-ahead 16th sequencer; layers: pad+pluck (menus), base beat, hats @×2, 16th hats @×4,
                                      lead @Overdrive, threat stabs @Sentinel; key per district, tempo per pace tier, warp LP sweep
  audio/Sfx.ts                     ✅ every gameplay event voiced: pentatonic coin ladder in the district key, panned close-call
                                      whoosh, grind / wall scrape loops, slam sub-drop + music duck, telegraph beeps, stingers
  fx/Particles.ts                  ✅ GPU particle pool: closed-form motion (drag + gravity) in the vertex shader, track-anchored,
                                      curved-world bend, ring buffer with range uploads; additive + soft instances
  fx/Effects.ts                    ✅ district footfall (dust / spray / ion motes), jump / land / slam rings, coin glints,
                                      shock-drop impacts, crash + drone smoke, Overdrive embers, magnet motes
  fx/FloatingText.ts               ✅ 12 pooled world-space score labels (canvas sprites redrawn only on reuse)
  ui/Loadout.ts                    ✅ title loadout: rig cards, gear mods, missions + daily, rank, bank, sound toggles
  ui/Hud.ts                        ✅ + mission ×rank chip, mission tracker flash, mission / rank-up banners, game-over card with
                                      missions progressed, banked coins, top-5 place, Loadout button (L)
```

## Key decisions

| Concern | Approach |
|---|---|
| Frame pacing | Variable `dt` (clamped to 50 ms) sub-stepped at ≤ 1/120 s; time-scale for hitstop/slow-mo applied to sim only, input-buffer timing uses real time. |
| Lane snap | Critically damped spring, exact solution, ω chosen so 95 % of a lane switch lands in ~110 ms. Lean = −lateral velocity. |
| Input buffer | Each action is timestamped; every sim step tries to execute every pending action; it is dropped only on success or after 150 ms. A blocked jump never blocks a later lane change. |
| Coyote | `lastGroundedTime` tracked; a jump is legal if grounded or within 90 ms of leaving ground without jumping. |
| Slam | Down while airborne: vertical velocity set to −slam speed + heavy gravity; landing converts straight into a roll and emits `slam`. |
| Curved world | `onBeforeCompile` replaces `project_vertex`: world-space `y -= k·d²`, `x += s(t)·d²` where `d` = distance ahead. Shared uniforms so biomes can tween them. Long geometry is z-subdivided so it bends. |
| Draw calls | Each track segment = 2 merged meshes (toon lit with vertex colours + unlit glow). Segment templates are built once; pooled segments just swap geometry references. |
| Look | Textured `MeshStandardMaterial` (procedural maps × vertex tint) + PMREM sky env, ACES @1.15, warm sun + peach/violet hemisphere, Fresnel rim on heroes, bloom only on HDR (>1) emissives. |
| Shadows vs curved world | Shadow casters and receivers both use *flat* world positions; the curve is applied afterwards to both, so shadows always line up. Only segments inside the sun frustum cast. |
| Fairness proof | Moving trains are a function of the runner's distance (`d = d0 − r·(pd − activate)`), so the world is deterministic per input sequence. The validator searches decisions every 0.1 s with +0.12 m hit-boxes and never uses coyote time or mantles; runtime uses −0.04 m. Headless replays at the runtime step (1/120) of every solved line: 0 failures over ~1.3k lane starts. |
| Close call | Timing, not distance: when you act, the obstacle your *previous* body would have hit within 0.3 s (closing speed includes oncoming trains) becomes a candidate; it pays out only when your front passes its face with no contact since. Once per obstacle. 25 ms hitstop, sparks off its edge, +15 % flux. |
| Flow & score | Score = metres × flow + stunt points × flow. Stunts: close call 250, grind/wall-run 150, roof hop/drop 80–100, slam roll 100 (1.1 s cooldown), mantle 60, smash 400. Any stunt within 2.5 s of the last extends the chain (2/4/7 → ×2/×4/×8); a stumble breaks it. |
| Overdrive | Auto at 100 % flux, 6 s: pace ×1.25 (eased), FOV +9°, neon grade. Hurdles/overheads are smashed for points; grazes don't stumble; a fatal hit is absorbed: Overdrive ends in a shockwave that clears solid obstacles 30 m ahead (except what you stand on) + 0.8 s ghost frames. |
| Rigs | One active rig, charged by distance (Aegis 420 m, Blink 240 m, Pulse 320 m) plus 4 % per stunt; starts at 50 %. Aegis arms a one-shot shield (also covers a 2nd stumble). Blink jumps 14 m, stretched past any solid in the lane at the landing point (oncoming trains evaluated where they will be), max 48 m, 0.45 s ghost. Pulse: 2× jump height + coin magnet (9 m) for 8 s. |
| Collision outcomes | Front face of a train with lateral overlap > 0.45 m = crash (run over). Smaller corner hits / side entry = graze (stumble + bounce back to previous lane). Hurdle/overhead = clip (stumble, barrier knocked flying). Feet within 0.6 m below a roof edge on a frontal hit = mantle (free save). |
| District schedule | Pure functions of distance in `Tuning.ts` (`zoneAt`, `districtAt`, `speedForDistance`) shared by generator, validator and runtime, so a run can start anywhere (`?from=N`) and the fairness proof still holds. Districts change every 600 m: Metro → Skyline → Aqueduct → Maglev → repeat. |
| Warp tunnel | Zone [B−50, B+45] is obstacle-free (a coin line only); the tube geometry covers [B−40, B+40] and hides the horizon, so the palette, fog, curve and atmosphere cross-fade (smoothstep over the middle 60 %) and the env map swaps at the midpoint unseen. Pace ×1.18 inside, bloom bell + exit flash. All templates and shaders are pre-warmed at load, so the swap never hitches. |
| Sentinel encounter | Encounter k starts at 1200k + 45 and lasts 15 s at that pace. The chunk holds only jump/roll shock barriers (never lane-blocking), and its 3 EMP cells sit on the solved line. Attacks are telegraphed for 0.85–1.15 s (shorter later on). A lane lock always covers the player's lane, plus at most one more, so a clean lane always exists. Sweeps only fire where no solid obstacle lies within 12 m. A hit is a stumble (clip), not a crash. 3 cells = SENTINEL DOWN (5,000 × flow) and the remaining barriers fizzle; outlasting it = EVADED (2,500 × flow). Either way: +1.1 m/s pace tier (eased over 60 m, capped at 33 m/s) and a 45 m empty recovery stretch. |
| Persistence | A single versioned JSON blob, sanitised field-by-field on load (corrupt data falls back per field, never crashes) and written only at explicit moments (run end, mission complete, purchase, settings). No storage = nothing persists, nothing breaks. |
| Missions | Counters are fed by the event bus plus per-step samples. "In one run" missions keep the best run, cumulative ones add to the stored value. Clearing all three slots raises the permanent multiplier (×1→×30, applied to every score gain alongside flow) and rolls a new seeded set on the spot that counts from that moment. Targets tier up every 4 ranks; Sentinel missions unlock from rank 2–3. The daily challenge is seeded by local date, avoids the active set, and pays 300 banked coins. |
| Gear (no pay-to-win) | Coins are earned only by running and banked at run end. Each rig has two mods, a "reach" one (450) and a "tempo" one (900); they're bought once, one equipped per rig, and turned into a `GearStats` the rig, coin magnet, Sentinel cells and shockwave read each run. |
| Audio | Fully synthesised: no files. The context is created on the first gesture and suspended while paused or hidden. Music is a look-ahead step sequencer on the audio clock (glitch-free under frame drops). The game moves only layer *targets* (flow ×2 → hats, Overdrive → lead, Sentinel → threat), and key/tempo follow the district and pace tier. SFX tune to the current key; impacts duck the music bus. |
| Particles | GPU-evaluated: a particle's position is a closed-form function of (spawn data, sim time, run distance), so live particles cost no CPU and stay correct through blinks and hitstop. Spawning writes one ring slot and uploads only the touched range. |
| Instant restart | Restart re-runs system resets only (no rebuild, shaders pre-warmed): 50–70 ms including the first frame. The card ignores input for 350 ms so a death-moment keypress doesn't skip it. |
