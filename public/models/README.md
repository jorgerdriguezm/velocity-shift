# Optional explorer model

The game ships with a procedural explorer. To use your own character instead, drop a file here and reload:

| File | Contents |
|---|---|
| `explorer.glb` | Rigged character (Mixamo-compatible skeleton), about 1.8 m tall (auto-normalised), feet at y = 0, **facing −Z**. Animation clips are matched by case-insensitive substring: `Idle`, `Run`, `Jump`, `Fall`, `Glide`, `Roll`. |

Export as an uncompressed binary glTF (`.glb`) — Draco / meshopt compression is not loaded. If the file is missing or fails to parse, the procedural explorer is used.
