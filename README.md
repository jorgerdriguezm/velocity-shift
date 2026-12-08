# VELOCITY SHIFT

A 60 FPS, three-lane endless runner built with **Vite + TypeScript + Three.js (WebGL2)**, with no external assets: every mesh, texture, shader, sound and piece of music is procedural.

**▶ Play:** https://jorgeaistatistics.github.io/velocity-shift/

## Highlights

- **Tight lane feel:** critically damped lane springs, a 150 ms input buffer, coyote time, and a slam that cancels into a roll.
- **Fair generator:** every chunk is proven traversable by a breadth-first search over the real player controller before it spawns.
- **Flux & Flow:** close calls, grinds, wall-runs and slams chain into ×2/×4/×8 multipliers and fill Overdrive, which lets you smash through barriers.
- **Four districts** behind seamless warp tunnels: Metro Yard, Skyline Overpass, Sunken Aqueduct and Maglev Core.
- **Sentinel Pursuit Drone** every 1,200 m: dodge its lane locks and sweeps, or grab 3 EMP cells to shoot it down.
- **Tech Rigs:** Aegis Board, Phase Blink or Pulse Magnet, each with buyable gear mods.
- **Missions:** three active missions plus a daily challenge; clearing all three raises a permanent score multiplier, up to ×30.
- **Audio:** a synthesised, layered soundtrack that reacts to flow, Overdrive, the Sentinel and the current district.

## Controls

| Action | Keyboard | Touch |
|---|---|---|
| Change lane | ← → / A D | swipe left / right |
| Jump | ↑ / W | swipe up |
| Roll / slam | ↓ / S | swipe down |
| Rig | Space / E | double-tap |
| Pause / mute | Esc or P / M | — |

## Development

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + production build into dist/
```

Debug flags: `?debug=1` (overlay, F3), `?debug=collision` (hit-boxes, F4), `?from=1150` (start at a distance).
See [PLAN.md](PLAN.md) for the architecture and design decisions.
