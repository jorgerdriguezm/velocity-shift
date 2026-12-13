# Reference: the supplied Sunwater study

`Sunwater.glb` is the aqueduct study that came with the brief (Sunwater_Blender_Kit.zip, built by its
`build_arcade.py` with Blender 4.3.2; 46,752 triangles, 8 meshes, no textures). It is the client's own
file, copied here unchanged as the technical starting point the new crossing is measured against.

It is **not part of the build**: nothing under `art/` is copied to `dist/`. The dev server can show it
in place of the new arcade for a side-by-side judgement:

    npm run dev        then open  http://localhost:5173/?sunwater=study     (alias: ?sunwater=1)

The study is mounted where its own patch put it — 2.1 m right of the centre line at 175 m, turned
0.28 rad against the path — and hidden after 222 m. Remove the query to see the shipped crossing.
