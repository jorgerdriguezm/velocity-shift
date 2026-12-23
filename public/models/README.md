# Models

## `explorer.glb` — the hero

Since 2026-12-16 this is the Phase 3 explorer: the previous character's body and clothes, the H2E head, and 12 clips.
`art/scripts/p3/run.sh` builds her in `../Explorer_H2D/work/p3/out/`; only its `install` step writes this file and its
manifest fragment. Budgets: LOD0 up to 34,000 triangles, LOD1 up to 6,000, file up to 6.3 MB, 46 bones. Her geometry is
Draco-packed. Her height is 1.5 m ± 1 % to the top of her hair; the hat comes on top of that.
Record: [Phase_03_Acceptance.md](../../docs/velocity/Phase_03_Acceptance.md).

### The previous hero, whose body she wears

Kept unchanged in `review/models/` (outside the build). The rest of this section describes how that
file is made, and the conventions both follow.

An original explorer authored in Blender: `art/scripts/build_explorer.py` (background mode; the only
outside source is the CC0 weave swatch of her jeans, `art/source/polyhaven/`) models her into the editable master `art/masters/explorer.blend` and exports the
GLB from that master. Do not edit the GLB by hand: change the master or the modelling modules and
export again (`-- --stage export` exports the master as it stands; see [art/README.md](../../art/README.md)).

```
blender --background --factory-startup --python-exit-code 1 --python art/scripts/build_explorer.py
```

The build writes her GLB and manifest fragment to `review/models/` (bytes,
dimensions, materials, triangles, bones, clips, attachment pivots), `art/generated/explorer.blend`
(the joined export scene), the jeans' texture set `art/textures/explorer/denim_*` (embedded in the GLB),
and the review sheets `shots/velocity/H2-denim/blender/master-*.png`.
From the waist down she is cut over a baked anatomical guide (`art/source/mpfb/`), read by the build as a file.
`node tools/validate-explorer.mjs` then checks the file as the game loads it and under real inputs.

What the game expects from the file (`src/graphics/ExplorerLoader.ts`, `src/player/ExplorerRig.ts`):

| | |
|---|---|
| Axes | +Y up, metres, **facing −Z**, feet at the origin. The loader scales the rest pose to 1.5 m and puts the lowest point at y = 0. |
| Nodes | `Explorer_LOD0` (full detail) and `Explorer_LOD1`, skinned to one armature. LOD0 is shown; `rig.setLod(1)` switches. |
| Clips | `Idle`, `Run`, `Jump`, `Fall`, `Roll`, `Glide` (matched case-insensitively by substring), all in place. |
| Run | Left foot planted for the first `vs_run_stance` of the cycle, right foot from 0.5; the ball of the planted foot travels `vs_run_stride` metres straight back. The rig scrubs the clip so that travel matches ground speed. |
| Roll | A held tuck with **no** rotation in the clip. The game supplies the single somersault about `vs_roll_pivot`, riding the `vs_roll_support` table (reach to the floor every 15°). |
| Glide | Hands on the wing's control bar at (0, 1.395, −0.065) m. |
| Scarf | Bones `Scarf_01…` under `Chest`. If present, the game drives them with its rope and hides its own ribbon; if absent, the procedural ribbon is used. Never both. |
| Materials | Named `Explorer_Cloth`, `_Fabric`, `_Leather`, `_Brass`, `_Skin`, `_Hat`; each is swapped by name for a game material. `Explorer_Hair`, `_Eye` and `_Glaze` have no game material of their own and are shown with the roughness the file gives them. Albedo and baked occlusion are in `COLOR_0`. |
| Textured surfaces | `Explorer_Denim` (the jeans) arrives with a base-colour map (sRGB), a tangent-space OpenGL normal map and an ORM map (occlusion R, roughness G, metallic B), all 1024² JPEG on `TEXCOORD_0`, embedded in the file. Any surface that arrives with maps is **not** swapped for a shared game material: `paintedMaterial()` in `ExplorerRig.ts` gives it its own material that keeps every map and factor and still takes the world's curve, mist and fog patch. Its `COLOR_0` is white × a soft occlusion only. The wardrobe never tints it. |
| Budget | Previous hero: 34,501 triangles near, 5,200 far. 42 bones: the body, two fingers-and-thumb chains per hand, `Pack`, `Mantle_R/L/Back`, `Scarf_01…06`. |
| Replaceable gear | In the master the hat, mantle (with cowl and scarf), pack and boots are separate objects on the same rig; `attachments` in the manifest lists each `Attach_*` empty, its bone and pivot. The game does not swap them yet. |
| Wardrobe | `_STYLE = (shade, trim, deepen)` on the cloth vertices; `setStyle` recolours mantle, scarf and trim from it. |

The `vs_*` values are custom properties on the `Explorer` armature node (glTF extras).

The hero's loader decodes Draco but not meshopt.
If the file is missing or fails to parse, the procedural explorer is used instead, and dev builds and `?debug`
sessions print a `console.warn` that starts with `[assets]` and contains `FALLBACK`.

## `garden.glb`, `crossing.glb`, `glasshouse.glb` — the Sunwater sets

Built by `art/scripts/build_crossing.py` (see [art/README.md](../../art/README.md) for the recipe and
the conventions). Draco-compressed; loaded by `src/graphics/SunwaterKit.ts` with three's `DRACOLoader`
and the decoder three.js bundles.

| | |
|---|---|
| Loading | `garden` and `crossing` are fetched before the home screen appears. `glasshouse` streams in afterwards and is built when it lands (`World.raiseHouse`); a run reaches it no sooner than about 20 s after launch. |
| Nodes | `Name_LOD0 / _LOD1 / _LOD2`, `Name_SHADOW` (shadow-pass proxy), `_FAR` (distant stand-in). `Petal_NN` keep their hinge frame. |
| Materials | By palette name only; the game supplies the shader and the base colour. `COLOR_0` is shading. |
| Missing or broken file | The code-built stand-ins are used for that set, and dev builds and `?debug` sessions show a red `#asset-warning` banner and print `[assets] FALLBACK`. `tools/playtest.mjs` fails on it. |

`manifest.json` (merged from `manifest.d/*.json`) lists, for every file, the bytes on disk, dimensions,
materials, triangles per level of detail, clip names and licence. `node tools/validate-assets.mjs`
loads each file through Three.js and compares it with the manifest and with what the world places.
