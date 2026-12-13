"""Tileable tangent-space detail normal maps for the crossing's masonry, tile and copper.

Writes three 512x512 PNGs into public/textures/ (OpenGL convention: +Y up, flat = (128, 128, 255)):

    limestone_n.png   fine tooling and pitting, meant for a 2.4 m repeat. No block joints: the game's
                      shader draws the mortar courses itself.
    tile_n.png        glazed tiles, 4 x 4 per repeat (1 m repeat): pillowed faces, recessed grout.
    copper_n.png      hand-hammered dimples, 0.6 m repeat.

Only numpy and the standard library are used (no bpy), so `python textures_stone.py` works too.
Everything is seeded: the files are byte-identical from run to run. Amplitudes are kept moderate and
the spectra are band-limited on purpose: high-frequency normal noise shimmers at running speed.
"""
from __future__ import annotations

import struct
import zlib
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
TEXTURES = ROOT / "public" / "textures"
N = 512


def _png(path: Path, rgb: np.ndarray) -> None:
    h, w, _ = rgb.shape
    raw = b"".join(b"\x00" + rgb[y].tobytes() for y in range(h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def _band_noise(rng: np.random.Generator, lo: float, hi: float, aniso=(1.0, 1.0), angle: float = 0.0) -> np.ndarray:
    """Periodic noise with energy between `lo` and `hi` cycles per tile (Gaussian band), optionally
    stretched along a direction. Built in the frequency domain, so it tiles exactly."""
    fy = np.fft.fftfreq(N)[:, None] * N
    fx = np.fft.fftfreq(N)[None, :] * N
    c, s = np.cos(angle), np.sin(angle)
    u = (fx * c + fy * s) * aniso[0]
    v = (-fx * s + fy * c) * aniso[1]
    r = np.sqrt(u * u + v * v)
    mid, width = (lo + hi) / 2, max(1e-3, (hi - lo) / 2)
    env = np.exp(-(((r - mid) / width) ** 2))
    spec = np.fft.fft2(rng.standard_normal((N, N))) * env
    out = np.real(np.fft.ifft2(spec))
    return out / (np.abs(out).max() + 1e-9)


def _blur(h: np.ndarray, sigma: float) -> np.ndarray:
    fy = np.fft.fftfreq(N)[:, None]
    fx = np.fft.fftfreq(N)[None, :]
    g = np.exp(-2 * (np.pi * sigma) ** 2 * (fx * fx + fy * fy))
    return np.real(np.fft.ifft2(np.fft.fft2(h) * g))


def _normal(h: np.ndarray, strength: float) -> np.ndarray:
    """Height (arbitrary units, tiles) -> 8-bit normal map. Rows run top to bottom, V runs bottom to
    top, so +Y (green) uses the row derivative with the sign flipped twice."""
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5
    dr = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5
    nx, ny, nz = -dx * strength, dr * strength, np.ones_like(h)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    n = np.stack([nx / ln, ny / ln, nz / ln], -1)
    return np.clip(np.rint(n * 127.5 + 127.5), 0, 255).astype(np.uint8)


def limestone() -> np.ndarray:
    rng = np.random.default_rng(1107)
    # Broad swell of the dressed face, two crossing families of soft chisel tooling, a few pits.
    # Nothing above ~20 cycles per tile: at a 2.4 m repeat that is 12 cm, which holds still at speed.
    h = 0.70 * _band_noise(rng, 1, 5)
    h += 0.34 * _band_noise(rng, 5, 16, aniso=(1.0, 0.28), angle=0.55)
    h += 0.16 * _band_noise(rng, 7, 20, aniso=(1.0, 0.35), angle=-0.95)
    pits = np.zeros((N, N))
    ys, xs = rng.integers(0, N, 70), rng.integers(0, N, 70)
    pits[ys, xs] = rng.uniform(0.4, 1.0, 70)
    pits = _blur(pits, 4.0)
    h -= 0.55 * pits / (pits.max() + 1e-9)
    return _normal(h, 3.4)


def tile() -> np.ndarray:
    rng = np.random.default_rng(2203)
    cells = 4
    px = N // cells
    yy, xx = np.mgrid[0:N, 0:N]
    cx = (xx % px) / px - 0.5
    cy = (yy % px) / px - 0.5
    grout = 0.045  # half-width of the joint as a fraction of a tile
    edge = 0.5 - grout
    # Pillowed face: flat-ish centre rolling off to the edge, with a soft superellipse corner.
    d = (np.abs(cx) / edge) ** 6 + (np.abs(cy) / edge) ** 6
    face = np.clip(1 - d, 0, 1) ** 0.6
    pillow = 0.75 * face + 0.25 * np.clip(1 - (cx * cx + cy * cy) * 3.2, 0, 1)
    h = pillow * 1.0
    # Each tile sits a hair proud / tilted differently (hand-set), glaze pools slightly.
    ix, iy = xx // px, yy // px
    lift = rng.uniform(-0.08, 0.08, (cells, cells))[iy, ix]
    tx = rng.uniform(-0.12, 0.12, (cells, cells))[iy, ix]
    ty = rng.uniform(-0.12, 0.12, (cells, cells))[iy, ix]
    h += (lift + tx * cx + ty * cy) * (face > 0)
    h += 0.035 * _band_noise(rng, 3, 9) * (face > 0)
    h = _blur(h, 1.4)
    return _normal(h, 9.0)


def copper() -> np.ndarray:
    rng = np.random.default_rng(3301)
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float64)
    # Hand-hammered sheet: every blow leaves a shallow bowl; the surface is the lower envelope of the
    # bowls, so neighbouring blows meet in soft ridges (planished facets) and no flat sheet is left.
    h = np.full((N, N), 0.0)
    n = 120
    for cx, cy, r, depth in zip(rng.uniform(0, N, n), rng.uniform(0, N, n), rng.uniform(46, 78, n), rng.uniform(0.7, 1.0, n)):
        dx = np.abs(xx - cx)
        dy = np.abs(yy - cy)
        dx = np.minimum(dx, N - dx)
        dy = np.minimum(dy, N - dy)
        q = (dx * dx + dy * dy) / (r * r)
        h = np.minimum(h, (q - 1.0) * depth)
    h = _blur(h, 3.0)
    h += 0.05 * _band_noise(rng, 1, 4)
    return _normal(h, 15.0)


def build() -> list[Path]:
    out = []
    for name, fn in (("limestone_n", limestone), ("tile_n", tile), ("copper_n", copper)):
        p = TEXTURES / f"{name}.png"
        _png(p, fn())
        out.append(p)
        print(f"[textures_stone] wrote {p.name}")
    return out


if __name__ == "__main__":
    build()
