import { CanvasTexture, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import { Rng } from '../core/MathUtil';

/**
 * Hand-painted-style textures generated on canvases at startup (no image assets).
 * Each painter draws a colour canvas; bump and roughness maps are derived from its luminance
 * (plus painter-specific height hints) so lighting picks up stones, grain, grout and rivets.
 */

type Ctx = CanvasRenderingContext2D;

export interface TexSet {
  map: Texture;
  bump?: Texture;
  rough?: Texture;
  emissive?: Texture;
}

export interface TextureLibrary {
  gravel: TexSet;
  trackbed: TexSet;
  wood: TexSet;
  steel: TexSet;
  concrete: TexSet;
  tiles: TexSet;
  stripes: TexSet;
  brick: TexSet;
  facadeA: TexSet;
  facadeB: TexSet;
  roof: TexSet;
  metal: TexSet;
  graffiti: TexSet;
  foliage: TexSet;
  signs: TexSet;
  train: TexSet;
  water: TexSet;
  dust: Texture;
}

// ---------------------------------------------------------------- canvas helpers

function mk(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  return [c, ctx];
}

const hsl = (h: number, s: number, l: number, a = 1): string => `hsla(${h},${s}%,${l}%,${a})`;

/** Draw `fn` at (x,y) and at wrapped copies so the texture tiles seamlessly. */
function wrap(w: number, h: number, x: number, y: number, r: number, fn: (x: number, y: number) => void): void {
  for (const ox of [-w, 0, w]) {
    for (const oy of [-h, 0, h]) {
      const px = x + ox;
      const py = y + oy;
      if (px + r < 0 || px - r > w || py + r < 0 || py - r > h) continue;
      fn(px, py);
    }
  }
}

function blob(ctx: Ctx, rng: Rng, x: number, y: number, r: number, sides = 7, jitter = 0.35): void {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + rng.range(-0.2, 0.2);
    const rr = r * (1 - jitter + rng.next() * jitter * 2);
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr * rng.range(0.75, 1);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

/** Soft low-frequency mottling — the "painted" variation that kills flat colour. */
function mottle(ctx: Ctx, rng: Rng, w: number, h: number, n: number, rMin: number, rMax: number, colors: string[]): void {
  for (let i = 0; i < n; i++) {
    const x = rng.range(0, w);
    const y = rng.range(0, h);
    const r = rng.range(rMin, rMax);
    const col = rng.pick(colors);
    wrap(w, h, x, y, r, (px, py) => {
      const g = ctx.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, col);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(px - r, py - r, r * 2, r * 2);
    });
  }
}

function speckle(ctx: Ctx, rng: Rng, w: number, h: number, n: number, size: number, colors: string[]): void {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = rng.pick(colors);
    const s = rng.range(size * 0.4, size);
    ctx.fillRect(rng.range(0, w), rng.range(0, h), s, s);
  }
}

function crack(ctx: Ctx, rng: Rng, x: number, y: number, len: number, color: string, width = 1.2): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x, y);
  let a = rng.range(0, Math.PI * 2);
  for (let i = 0; i < 8; i++) {
    a += rng.range(-0.7, 0.7);
    x += Math.cos(a) * (len / 8);
    y += Math.sin(a) * (len / 8);
    ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Vertical grime gradient: darker toward the bottom of the canvas (baked AO / dirt). */
function grime(ctx: Ctx, w: number, h: number, strength: number, from = 0.55): void {
  const g = ctx.createLinearGradient(0, h * from, 0, h);
  g.addColorStop(0, 'rgba(30,15,25,0)');
  g.addColorStop(1, `rgba(30,15,25,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, h * from, w, h * (1 - from));
}

/** Grayscale map from luminance. `contrast` around mid grey, optional inversion and bias. */
function deriveGray(src: HTMLCanvasElement, contrast: number, bias = 0, invert = false): HTMLCanvasElement {
  const [c, ctx] = mk(src.width, src.height);
  const sctx = src.getContext('2d')!;
  const img = sctx.getImageData(0, 0, src.width, src.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let l = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
    if (invert) l = 1 - l;
    l = (l - 0.5) * contrast + 0.5 + bias;
    const v = Math.max(0, Math.min(255, l * 255));
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------------------------------------------------------------- painters

function paintGravel(rng: Rng, w: number, h: number, base: string, stoneHue: [number, number]): HTMLCanvasElement {
  const [c, ctx] = mk(w, h);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  speckle(ctx, rng, w, h, 3000, 3, ['rgba(20,10,20,0.35)', 'rgba(255,240,220,0.12)']);
  const n = Math.floor((w * h) / 95);
  for (let i = 0; i < n; i++) {
    const x = rng.range(0, w);
    const y = rng.range(0, h);
    const r = rng.range(3, 8.5);
    const hue = rng.range(stoneHue[0], stoneHue[1]) % 360;
    const sat = rng.range(4, 14);
    const lig = rng.range(36, 60);
    const sd = rng.int(1, 1e9);
    wrap(w, h, x, y, r + 3, (px, py) => {
      // Same seed for every wrapped copy → identical stone on both sides of the seam.
      const sr = new Rng(sd);
      ctx.fillStyle = 'rgba(18,8,18,0.55)';
      blob(ctx, new Rng(sd), px + 1.6, py + 2, r);
      ctx.fillStyle = hsl(hue, sat, lig);
      blob(ctx, sr, px, py, r);
      ctx.fillStyle = hsl(hue, sat, lig + 14, 0.8);
      blob(ctx, sr, px - r * 0.25, py - r * 0.3, r * 0.45, 5);
    });
  }
  return c;
}

function gravelSet(rng: Rng): { color: HTMLCanvasElement } {
  return { color: paintGravel(rng, 512, 512, '#5a5258', [20, 60]) };
}

function trackbed(rng: Rng): HTMLCanvasElement {
  const [c, ctx] = mk(256, 512);
  ctx.drawImage(paintGravel(rng, 256, 512, '#4a4248', [15, 50]), 0, 0);
  // Oil-stained centre
  const g = ctx.createLinearGradient(0, 0, 256, 0);
  g.addColorStop(0.25, 'rgba(25,12,22,0)');
  g.addColorStop(0.5, 'rgba(25,12,22,0.55)');
  g.addColorStop(0.75, 'rgba(25,12,22,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 26; i++) {
    const x = rng.range(90, 166);
    const y = rng.range(0, 512);
    const r = rng.range(8, 26);
    const a = rng.range(0.15, 0.35);
    const ry = r * rng.range(1.2, 2.2);
    wrap(256, 512, x, y, ry, (px, py) => {
      ctx.fillStyle = `rgba(15,6,15,${a})`;
      ctx.beginPath();
      ctx.ellipse(px, py, r, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  // Rust dust under the rails
  for (const u of [0.187, 0.813]) {
    const rg = ctx.createLinearGradient(256 * u - 26, 0, 256 * u + 26, 0);
    rg.addColorStop(0, 'rgba(170,80,40,0)');
    rg.addColorStop(0.5, 'rgba(170,80,40,0.32)');
    rg.addColorStop(1, 'rgba(170,80,40,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(256 * u - 26, 0, 52, 512);
  }
  return c;
}

function wood(rng: Rng): HTMLCanvasElement {
  const w = 512;
  const h = 128;
  const [c, ctx] = mk(w, h);
  ctx.fillStyle = '#7d4b33';
  ctx.fillRect(0, 0, w, h);
  // Grain
  for (let i = 0; i < 70; i++) {
    const y0 = rng.range(0, h);
    ctx.strokeStyle = rng.chance(0.5) ? `rgba(60,30,20,${rng.range(0.25, 0.6)})` : `rgba(190,130,90,${rng.range(0.15, 0.35)})`;
    ctx.lineWidth = rng.range(0.8, 2.6);
    ctx.beginPath();
    const amp = rng.range(1, 4);
    const f = rng.range(0.01, 0.03);
    const ph = rng.range(0, 6);
    for (let x = 0; x <= w; x += 8) {
      const y = y0 + Math.sin(x * f + ph) * amp;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // Knots + cracks
  for (let i = 0; i < 4; i++) {
    const x = rng.range(150, 360);
    const y = rng.range(20, 108);
    ctx.fillStyle = 'rgba(55,25,15,0.7)';
    ctx.beginPath();
    ctx.ellipse(x, y, rng.range(5, 10), rng.range(3, 6), 0, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 5; i++) crack(ctx, rng, rng.range(0, w), rng.range(10, 118), rng.range(30, 90), 'rgba(30,12,8,0.8)', 1.5);
  // Weathered top highlight & edges
  mottle(ctx, rng, w, h, 30, 20, 60, ['rgba(160,120,100,0.18)', 'rgba(40,20,20,0.2)']);
  // Iron tie plates under each rail with bolts
  for (const u of [0.149, 0.851]) {
    const px = w * u;
    ctx.fillStyle = '#4a4650';
    roundRect(ctx, px - 30, 18, 60, 92, 4);
    ctx.fill();
    ctx.fillStyle = 'rgba(160,80,40,0.45)';
    roundRect(ctx, px - 30, 18, 60, 92, 4);
    ctx.fill();
    ctx.fillStyle = '#6e6a76';
    roundRect(ctx, px - 26, 22, 52, 84, 3);
    ctx.fill();
    for (const [bx, by] of [
      [-16, 34],
      [16, 94],
      [16, 34],
      [-16, 94],
    ]) {
      ctx.fillStyle = '#2b2830';
      ctx.beginPath();
      ctx.arc(px + bx, by, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#9a96a2';
      ctx.beginPath();
      ctx.arc(px + bx - 1, by - 1, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return c;
}

function steel(rng: Rng): HTMLCanvasElement {
  const [c, ctx] = mk(128, 256);
  const g = ctx.createLinearGradient(0, 0, 128, 0);
  g.addColorStop(0, '#6a5a58');
  g.addColorStop(0.5, '#b9b6c4');
  g.addColorStop(1, '#6a5a58');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 256);
  mottle(ctx, rng, 128, 256, 30, 6, 24, ['rgba(150,70,35,0.35)', 'rgba(90,40,30,0.3)']);
  speckle(ctx, rng, 128, 256, 600, 2, ['rgba(255,255,255,0.15)', 'rgba(40,20,20,0.25)']);
  return c;
}

function concrete(rng: Rng, base: string, warmth: string[]): HTMLCanvasElement {
  const s = 512;
  const [c, ctx] = mk(s, s);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, s, s);
  mottle(ctx, rng, s, s, 90, 30, 110, warmth);
  speckle(ctx, rng, s, s, 4500, 2.5, ['rgba(40,25,35,0.22)', 'rgba(255,245,230,0.18)']);
  // Formwork joints + tie holes
  ctx.strokeStyle = 'rgba(40,25,35,0.35)';
  ctx.lineWidth = 3;
  for (const y of [0, 256]) {
    ctx.beginPath();
    ctx.moveTo(0, y + 1);
    ctx.lineTo(s, y + 1);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(256, 0);
  ctx.lineTo(256, s);
  ctx.stroke();
  for (let x = 64; x < s; x += 128) {
    for (let y = 64; y < s; y += 128) {
      ctx.fillStyle = 'rgba(30,20,30,0.45)';
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (let i = 0; i < 6; i++) crack(ctx, rng, rng.range(0, s), rng.range(0, s), rng.range(40, 120), 'rgba(35,20,30,0.5)');
  // Water streaks
  for (let i = 0; i < 18; i++) {
    const x = rng.range(0, s);
    const g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, 'rgba(40,25,40,0.2)');
    g.addColorStop(1, 'rgba(40,25,40,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, rng.range(2, 7), rng.range(60, 300));
  }
  return c;
}

function tiles(rng: Rng): HTMLCanvasElement {
  const s = 512;
  const [c, ctx] = mk(s, s);
  ctx.fillStyle = '#5e5058';
  ctx.fillRect(0, 0, s, s);
  const n = 4;
  const t = s / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const hue = rng.range(18, 34);
      ctx.fillStyle = hsl(hue, rng.range(22, 38), rng.range(62, 72));
      roundRect(ctx, i * t + 3, j * t + 3, t - 6, t - 6, 6);
      ctx.fill();
      // Bevel light/dark edges
      ctx.fillStyle = 'rgba(255,250,240,0.25)';
      ctx.fillRect(i * t + 5, j * t + 4, t - 10, 4);
      ctx.fillStyle = 'rgba(40,20,30,0.2)';
      ctx.fillRect(i * t + 5, j * t + t - 8, t - 10, 4);
      if (rng.chance(0.25)) {
        ctx.fillStyle = 'rgba(60,40,50,0.3)';
        blob(ctx, rng, i * t + rng.range(10, t - 10), j * t + rng.range(10, t - 10), rng.range(6, 14));
      }
    }
  }
  mottle(ctx, rng, s, s, 40, 30, 90, ['rgba(60,30,40,0.12)', 'rgba(255,230,200,0.1)']);
  speckle(ctx, rng, s, s, 2500, 2, ['rgba(40,20,30,0.25)']);
  return c;
}

/** Yellow/black hazard stripes running along V (track direction), worn. 128 (across) × 512 (along). */
function stripes(rng: Rng): HTMLCanvasElement {
  const [c, ctx] = mk(128, 512);
  ctx.fillStyle = '#f7c531';
  ctx.fillRect(0, 0, 128, 512);
  ctx.fillStyle = '#1f1a24';
  const period = 128;
  for (let k = -2; k < 8; k++) {
    ctx.beginPath();
    const y = k * period;
    ctx.moveTo(0, y);
    ctx.lineTo(128, y + 64);
    ctx.lineTo(128, y + 64 + period / 2);
    ctx.lineTo(0, y + period / 2);
    ctx.closePath();
    ctx.fill();
  }
  // Wear: scuffs revealing concrete
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(190,175,160,${rng.range(0.15, 0.55)})`;
    blob(ctx, rng, rng.range(0, 128), rng.range(0, 512), rng.range(1.5, 6), 5);
  }
  // Edge darkening across the width (makes the curb read)
  const g = ctx.createLinearGradient(0, 0, 128, 0);
  g.addColorStop(0, 'rgba(30,15,25,0.35)');
  g.addColorStop(0.15, 'rgba(30,15,25,0)');
  g.addColorStop(0.85, 'rgba(30,15,25,0)');
  g.addColorStop(1, 'rgba(30,15,25,0.35)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 512);
  return c;
}

function brick(rng: Rng): HTMLCanvasElement {
  const s = 512;
  const [c, ctx] = mk(s, s);
  ctx.fillStyle = '#6d5a63';
  ctx.fillRect(0, 0, s, s);
  const bh = 32;
  const bw = 96;
  for (let row = 0; row < s / bh; row++) {
    const off = row % 2 ? bw / 2 : 0;
    for (let x = -bw; x < s + bw; x += bw) {
      const hue = rng.range(352, 372) % 360;
      ctx.fillStyle = hsl(hue, rng.range(38, 55), rng.range(40, 54));
      roundRect(ctx, x + off + 3, row * bh + 3, bw - 6, bh - 6, 4);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,220,200,0.15)';
      ctx.fillRect(x + off + 5, row * bh + 4, bw - 10, 3);
    }
  }
  mottle(ctx, rng, s, s, 50, 30, 120, ['rgba(80,40,90,0.2)', 'rgba(255,190,150,0.12)', 'rgba(30,20,30,0.2)']);
  speckle(ctx, rng, s, s, 3000, 2, ['rgba(30,15,25,0.25)', 'rgba(255,230,210,0.12)']);
  grime(ctx, s, s, 0.4, 0.6);
  return c;
}

/**
 * Building facade: 4 bays × 4 floors per tile (tile = 12 m). Recessed frames, sills, tinted glass with a
 * diagonal specular streak. The emissive canvas lights a random subset of windows warm or cool.
 */
function facade(rng: Rng, style: 'stucco' | 'panel'): { color: HTMLCanvasElement; emissive: HTMLCanvasElement } {
  const s = 512;
  const [c, ctx] = mk(s, s);
  const [e, ectx] = mk(s, s);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, s, s);
  if (style === 'stucco') {
    ctx.fillStyle = '#d8c3b4';
    ctx.fillRect(0, 0, s, s);
    mottle(ctx, rng, s, s, 70, 30, 120, ['rgba(160,110,110,0.18)', 'rgba(255,240,225,0.2)', 'rgba(90,60,80,0.12)']);
    speckle(ctx, rng, s, s, 3000, 2, ['rgba(60,40,50,0.18)']);
  } else {
    ctx.fillStyle = '#c3c9d6';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(50,50,70,0.35)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= s; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, s);
      ctx.stroke();
    }
    mottle(ctx, rng, s, s, 50, 30, 100, ['rgba(80,90,130,0.15)', 'rgba(255,255,255,0.18)']);
  }
  const floors = 4;
  const bays = 4;
  const fh = s / floors;
  const bw = s / bays;
  for (let f = 0; f < floors; f++) {
    // Floor band
    ctx.fillStyle = style === 'stucco' ? 'rgba(120,80,80,0.25)' : 'rgba(60,70,100,0.3)';
    ctx.fillRect(0, f * fh + fh - 10, s, 8);
    for (let b = 0; b < bays; b++) {
      const ww = style === 'stucco' ? bw * 0.52 : bw * 0.84;
      const wh = fh * 0.56;
      const x = b * bw + (bw - ww) / 2;
      const y = f * fh + fh * 0.18;
      // Recess shadow + frame
      ctx.fillStyle = 'rgba(40,25,40,0.55)';
      roundRect(ctx, x - 7, y - 7, ww + 14, wh + 14, 4);
      ctx.fill();
      ctx.fillStyle = style === 'stucco' ? '#efe4d8' : '#8a93a8';
      roundRect(ctx, x - 4, y - 4, ww + 8, wh + 8, 3);
      ctx.fill();
      // Glass
      const gg = ctx.createLinearGradient(x, y, x + ww, y + wh);
      gg.addColorStop(0, '#2c3a5e');
      gg.addColorStop(1, '#151a33');
      ctx.fillStyle = gg;
      ctx.fillRect(x, y, ww, wh);
      // Inner recess shadow at top/left
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(x, y, ww, 6);
      ctx.fillRect(x, y, 5, wh);
      // Specular streak
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, ww, wh);
      ctx.clip();
      ctx.fillStyle = 'rgba(200,230,255,0.22)';
      ctx.beginPath();
      ctx.moveTo(x + ww * 0.15, y + wh);
      ctx.lineTo(x + ww * 0.4, y + wh);
      ctx.lineTo(x + ww * 0.85, y);
      ctx.lineTo(x + ww * 0.6, y);
      ctx.fill();
      ctx.restore();
      // Mullion
      ctx.fillStyle = style === 'stucco' ? '#efe4d8' : '#8a93a8';
      ctx.fillRect(x + ww / 2 - 2, y, 4, wh);
      // Sill
      ctx.fillStyle = 'rgba(255,245,235,0.7)';
      ctx.fillRect(x - 8, y + wh + 4, ww + 16, 5);
      // Lit windows
      if (rng.chance(0.42)) {
        const warm = rng.chance(0.72);
        const eg = ectx.createLinearGradient(0, y, 0, y + wh);
        eg.addColorStop(0, warm ? '#ffc47a' : '#9ad8ff');
        eg.addColorStop(1, warm ? '#c76a2a' : '#4a7fd0');
        ectx.fillStyle = eg;
        ectx.fillRect(x + 4, y + 5, ww - 8, wh - 8);
        if (rng.chance(0.5)) {
          // Curtain silhouette
          ectx.fillStyle = 'rgba(0,0,0,0.55)';
          ectx.fillRect(x + 4, y + 5, (ww - 8) * rng.range(0.2, 0.45), wh - 8);
        }
        ectx.fillStyle = '#000';
        ectx.fillRect(x + ww / 2 - 2, y, 4, wh);
      }
    }
  }
  // AC units hanging under some windows (painted detail)
  for (let i = 0; i < 4; i++) {
    const f = rng.int(0, floors - 1);
    const b = rng.int(0, bays - 1);
    const x = b * bw + bw * 0.62;
    const y = f * fh + fh * 0.8;
    ctx.fillStyle = '#e6e3ea';
    roundRect(ctx, x, y, 34, 20, 3);
    ctx.fill();
    ctx.fillStyle = 'rgba(40,40,60,0.6)';
    for (let k = 0; k < 4; k++) ctx.fillRect(x + 4 + k * 7, y + 4, 3, 12);
  }
  grime(ctx, s, s, 0.12, 0.0);
  return { color: c, emissive: e };
}

function roof(rng: Rng): HTMLCanvasElement {
  const s = 256;
  const [c, ctx] = mk(s, s);
  ctx.fillStyle = '#5a4d5c';
  ctx.fillRect(0, 0, s, s);
  mottle(ctx, rng, s, s, 40, 15, 60, ['rgba(120,100,120,0.3)', 'rgba(30,20,30,0.3)']);
  speckle(ctx, rng, s, s, 2500, 2, ['rgba(200,190,200,0.2)', 'rgba(20,10,20,0.3)']);
  ctx.strokeStyle = 'rgba(25,15,25,0.5)';
  ctx.lineWidth = 2;
  for (let x = 0; x < s; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, s);
    ctx.stroke();
  }
  return c;
}

function metal(rng: Rng): HTMLCanvasElement {
  const s = 256;
  const [c, ctx] = mk(s, s);
  ctx.fillStyle = '#c8c6d0';
  ctx.fillRect(0, 0, s, s);
  mottle(ctx, rng, s, s, 30, 15, 60, ['rgba(255,255,255,0.25)', 'rgba(70,60,80,0.18)']);
  // Brushed scratches
  for (let i = 0; i < 120; i++) {
    ctx.strokeStyle = `rgba(255,255,255,${rng.range(0.05, 0.2)})`;
    ctx.lineWidth = 1;
    const x = rng.range(0, s);
    const y = rng.range(0, s);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + rng.range(-30, 30), y + rng.range(-4, 4));
    ctx.stroke();
  }
  // Rust spots + rivet line
  mottle(ctx, rng, s, s, 10, 4, 14, ['rgba(170,80,40,0.4)']);
  for (let x = 8; x < s; x += 32) {
    ctx.fillStyle = 'rgba(50,40,60,0.5)';
    ctx.beginPath();
    ctx.arc(x, 8, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath();
    ctx.arc(x - 1, 7, 1.3, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

const GRAFFITI_WORDS = ['VELO', 'SHFT', 'FLUX', 'RUN!'];
const GRAFFITI_PALETTES: [string, string, string][] = [
  ['#ff3fa4', '#ffb347', '#3ff7ff'],
  ['#3ff7ff', '#7b5cff', '#fff35c'],
  ['#9dff5c', '#00c2a8', '#ff3fa4'],
  ['#ffb347', '#ff4d4d', '#ffffff'],
];

/** 2×2 atlas of street-art pieces on a transparent background (alpha-tested). */
function graffiti(rng: Rng): HTMLCanvasElement {
  const s = 1024;
  const q = s / 2;
  const [c, ctx] = mk(s, s);
  ctx.clearRect(0, 0, s, s);
  for (let i = 0; i < 4; i++) {
    const ox = (i % 2) * q;
    const oy = Math.floor(i / 2) * q;
    const [a, b, hi] = GRAFFITI_PALETTES[i];
    ctx.save();
    ctx.translate(ox + q / 2, oy + q / 2);
    ctx.rotate(rng.range(-0.18, 0.12));
    if (i === 3) {
      // Abstract piece: arrows, stars and a bubble bomb
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (let k = 0; k < 3; k++) {
        const y = -110 + k * 90;
        ctx.strokeStyle = '#1b1024';
        ctx.lineWidth = 46;
        ctx.beginPath();
        ctx.moveTo(-190, y);
        ctx.quadraticCurveTo(0, y - 70, 170, y + 10);
        ctx.stroke();
        ctx.strokeStyle = [a, b, hi][k];
        ctx.lineWidth = 30;
        ctx.stroke();
        ctx.fillStyle = '#1b1024';
        ctx.beginPath();
        ctx.moveTo(150, y - 30);
        ctx.lineTo(225, y + 15);
        ctx.lineTo(150, y + 50);
        ctx.fill();
      }
    } else {
      const word = GRAFFITI_WORDS[i];
      ctx.font = `900 ${150}px "Arial Black", "Arial Rounded MT Bold", Impact, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      // Extruded 3D shadow
      for (let k = 14; k > 0; k -= 2) {
        ctx.fillStyle = '#1b1024';
        ctx.fillText(word, k, k);
      }
      ctx.strokeStyle = '#1b1024';
      ctx.lineWidth = 30;
      ctx.strokeText(word, 0, 0);
      ctx.strokeStyle = hi;
      ctx.lineWidth = 14;
      ctx.strokeText(word, 0, 0);
      const g = ctx.createLinearGradient(0, -70, 0, 70);
      g.addColorStop(0, a);
      g.addColorStop(1, b);
      ctx.fillStyle = g;
      ctx.fillText(word, 0, 0);
      // Highlight dashes
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (let k = 0; k < 6; k++) ctx.fillRect(rng.range(-170, 140), rng.range(-55, -35), rng.range(10, 26), 6);
      // Drips
      ctx.fillStyle = b;
      for (let k = 0; k < 7; k++) {
        const x = rng.range(-170, 170);
        const len = rng.range(20, 80);
        roundRect(ctx, x, 50, 9, len, 5);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x + 4.5, 50 + len, 7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Sparkle stars
    for (let k = 0; k < 4; k++) {
      const x = rng.range(-210, 210);
      const y = rng.range(-170, 170);
      const r = rng.range(10, 20);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      for (let p = 0; p < 8; p++) {
        const ang = (p / 8) * Math.PI * 2;
        const rr = p % 2 ? r * 0.3 : r;
        ctx.lineTo(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr);
      }
      ctx.fill();
    }
    ctx.restore();
  }
  return c;
}

function foliage(rng: Rng): HTMLCanvasElement {
  const s = 256;
  const [c, ctx] = mk(s, s);
  ctx.fillStyle = '#4f8a4a';
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 900; i++) {
    const x = rng.range(0, s);
    const y = rng.range(0, s);
    const r = rng.range(4, 11);
    const fill = hsl(rng.range(85, 135), rng.range(35, 60), rng.range(30, 66));
    const rot = rng.range(0, Math.PI);
    wrap(s, s, x, y, r, (px, py) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.ellipse(px, py, r, r * 0.6, rot, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  return c;
}

const SIGN_TEXT = [
  ['SHIFT', 'COLA'],
  ['FLUX', 'FM 99.1'],
  ['NEON', '24/7'],
  ['METRO', 'YARD'],
];
const SIGN_COLORS = ['#ff3fa4', '#3ff7ff', '#ffb347', '#9dff5c'];

/** 2×2 atlas of neon billboards. Rendered unlit and brighter than 1.0 so bloom catches the tubes. */
function signs(rng: Rng): HTMLCanvasElement {
  const w = 1024;
  const h = 512;
  const [c, ctx] = mk(w, h);
  for (let i = 0; i < 4; i++) {
    const ox = (i % 2) * 512;
    const oy = Math.floor(i / 2) * 256;
    const col = SIGN_COLORS[i];
    const g = ctx.createLinearGradient(ox, oy, ox, oy + 256);
    g.addColorStop(0, '#1d1033');
    g.addColorStop(1, '#0c0618');
    ctx.fillStyle = g;
    ctx.fillRect(ox, oy, 512, 256);
    ctx.save();
    ctx.shadowColor = col;
    ctx.shadowBlur = 18;
    ctx.strokeStyle = col;
    ctx.lineWidth = 7;
    roundRect(ctx, ox + 18, oy + 18, 476, 220, 26);
    ctx.stroke();
    ctx.font = '900 92px "Arial Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.shadowBlur = 26;
    ctx.fillText(SIGN_TEXT[i][0], ox + 256, oy + 108);
    ctx.font = '700 40px "Arial Rounded MT Bold", Arial, sans-serif';
    ctx.fillStyle = col;
    ctx.fillText(SIGN_TEXT[i][1], ox + 256, oy + 186);
    ctx.restore();
    for (let k = 0; k < 20; k++) {
      ctx.fillStyle = `rgba(255,255,255,${rng.range(0.05, 0.15)})`;
      ctx.fillRect(ox + rng.range(30, 480), oy + rng.range(30, 230), 2, 2);
    }
  }
  return c;
}

/**
 * Train car side livery: 1024 (12 m length) × 256 (3 m height). Painted panels, riveted seams,
 * door outlines, dark-tinted windows with specular reflections, accent stripes, grime at the bottom.
 */
function train(rng: Rng): { color: HTMLCanvasElement; emissive: HTMLCanvasElement } {
  const w = 1024;
  const h = 256;
  const [c, ctx] = mk(w, h);
  const [e, ectx] = mk(w, h);
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#f2f0f7');
  g.addColorStop(0.6, '#dcdae6');
  g.addColorStop(1, '#a9a6b8');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // Livery stripes
  ctx.fillStyle = '#00b3c7';
  ctx.fillRect(0, 168, w, 22);
  ctx.fillStyle = '#ff3fa4';
  ctx.fillRect(0, 194, w, 8);
  // Panel seams with rivets
  for (let x = 0; x <= w; x += 128) {
    ctx.fillStyle = 'rgba(60,55,80,0.45)';
    ctx.fillRect(x - 1, 0, 3, h);
    for (let y = 10; y < h; y += 18) {
      ctx.fillStyle = 'rgba(60,55,80,0.55)';
      ctx.beginPath();
      ctx.arc(x + 7, y, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.beginPath();
      ctx.arc(x + 6.4, y - 0.6, 1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Doors
  for (const dx of [200, 760]) {
    ctx.strokeStyle = 'rgba(50,45,70,0.7)';
    ctx.lineWidth = 4;
    roundRect(ctx, dx, 28, 76, 214, 8);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(dx + 38, 28);
    ctx.lineTo(dx + 38, 242);
    ctx.stroke();
    for (const wx of [dx + 8, dx + 44]) drawTrainWindow(ctx, ectx, wx, 46, 24, 70, rng);
  }
  // Window band
  for (let x = 40; x < w - 60; x += 96) {
    if ((x > 180 && x < 290) || (x > 740 && x < 850)) continue;
    drawTrainWindow(ctx, ectx, x, 48, 70, 80, rng);
  }
  mottle(ctx, rng, w, h, 30, 20, 70, ['rgba(80,70,100,0.12)', 'rgba(255,255,255,0.15)']);
  grime(ctx, w, h, 0.55, 0.62);
  return { color: c, emissive: e };
}

function drawTrainWindow(ctx: Ctx, ectx: Ctx, x: number, y: number, ww: number, wh: number, rng: Rng): void {
  ctx.fillStyle = 'rgba(40,35,60,0.8)';
  roundRect(ctx, x - 5, y - 5, ww + 10, wh + 10, 12);
  ctx.fill();
  const g = ctx.createLinearGradient(x, y, x + ww, y + wh);
  g.addColorStop(0, '#26305a');
  g.addColorStop(1, '#0f1229');
  ctx.fillStyle = g;
  roundRect(ctx, x, y, ww, wh, 9);
  ctx.fill();
  ctx.save();
  roundRect(ctx, x, y, ww, wh, 9);
  ctx.clip();
  ctx.fillStyle = 'rgba(210,235,255,0.35)';
  ctx.beginPath();
  ctx.moveTo(x + ww * 0.1, y + wh);
  ctx.lineTo(x + ww * 0.35, y + wh);
  ctx.lineTo(x + ww * 0.8, y);
  ctx.lineTo(x + ww * 0.55, y);
  ctx.fill();
  ctx.fillStyle = 'rgba(210,235,255,0.18)';
  ctx.fillRect(x, y, ww, 6);
  ctx.restore();
  // Faint warm interior glow (emissive)
  ectx.fillStyle = `rgba(255,190,120,${rng.range(0.18, 0.4)})`;
  roundRect(ectx, x + 3, y + 3, ww - 6, wh - 6, 8);
  ectx.fill();
}

/** Teal water with soft caustic ribbons (tiles; scrolled at runtime for flow). */
function water(rng: Rng): HTMLCanvasElement {
  const W = 256;
  const [c, ctx] = mk(W, W);
  ctx.fillStyle = '#2c8f98';
  ctx.fillRect(0, 0, W, W);
  mottle(ctx, rng, W, W, 26, 20, 60, ['rgba(20,90,110,0.35)', 'rgba(70,170,170,0.3)', 'rgba(30,110,140,0.3)']);
  ctx.lineCap = 'round';
  for (let i = 0; i < 46; i++) {
    const x = rng.range(0, W);
    const y = rng.range(0, W);
    const len = rng.range(18, 60);
    const a = rng.range(-0.5, 0.5) + Math.PI / 2;
    ctx.strokeStyle = `rgba(190,255,245,${rng.range(0.12, 0.35)})`;
    ctx.lineWidth = rng.range(1, 3);
    wrap(W, W, x, y, len, (px, py) => {
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(px + Math.cos(a) * len * 0.5 + rng.range(-10, 10), py + Math.sin(a) * len * 0.5, px + Math.cos(a) * len, py + Math.sin(a) * len);
      ctx.stroke();
    });
  }
  return c;
}

function dust(): Texture {
  const [c, ctx] = mk(64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------- packaging

function texture(c: HTMLCanvasElement, srgb: boolean, aniso: number, repeat = true): Texture {
  const t = new CanvasTexture(c);
  t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  t.anisotropy = aniso;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

interface SetOpts {
  bump?: number;
  bumpBias?: number;
  rough?: { contrast: number; bias: number; invert?: boolean };
  emissive?: HTMLCanvasElement;
  repeat?: boolean;
}

function set(color: HTMLCanvasElement, aniso: number, o: SetOpts = {}): TexSet {
  const repeat = o.repeat ?? true;
  const out: TexSet = { map: texture(color, true, aniso, repeat) };
  if (o.bump) out.bump = texture(deriveGray(color, o.bump, o.bumpBias ?? 0), false, aniso, repeat);
  if (o.rough) out.rough = texture(deriveGray(color, o.rough.contrast, o.rough.bias, o.rough.invert), false, aniso, repeat);
  if (o.emissive) out.emissive = texture(o.emissive, true, aniso, repeat);
  return out;
}

export function buildTextureLibrary(aniso: number, seed = 20261207): TextureLibrary {
  const rng = new Rng(seed);
  const t0 = performance.now();
  const fA = facade(rng, 'stucco');
  const fB = facade(rng, 'panel');
  const tr = train(rng);
  const roughMatte = { contrast: 0.5, bias: 0.35 };
  const lib: TextureLibrary = {
    gravel: set(gravelSet(rng).color, aniso, { bump: 1.6, rough: { contrast: 0.4, bias: 0.4, invert: true } }),
    trackbed: set(trackbed(rng), aniso, { bump: 1.4, rough: { contrast: 0.6, bias: 0.2 } }),
    wood: set(wood(rng), aniso, { bump: 1.5, rough: roughMatte }),
    steel: set(steel(rng), aniso, { bump: 0.6, rough: { contrast: 1.2, bias: -0.15, invert: true } }),
    concrete: set(concrete(rng, '#b9a596', ['rgba(150,110,100,0.25)', 'rgba(240,225,205,0.25)', 'rgba(110,90,120,0.15)']), aniso, {
      bump: 1.0,
      rough: roughMatte,
    }),
    tiles: set(tiles(rng), aniso, { bump: 1.4, rough: { contrast: 0.8, bias: -0.05, invert: true } }),
    stripes: set(stripes(rng), aniso, { bump: 0.8, rough: roughMatte }),
    brick: set(brick(rng), aniso, { bump: 1.6, rough: roughMatte }),
    facadeA: set(fA.color, aniso, { bump: 1.0, rough: { contrast: 1.0, bias: -0.05, invert: true }, emissive: fA.emissive }),
    facadeB: set(fB.color, aniso, { bump: 0.8, rough: { contrast: 1.0, bias: -0.1, invert: true }, emissive: fB.emissive }),
    roof: set(roof(rng), aniso, { bump: 1.2, rough: roughMatte }),
    metal: set(metal(rng), aniso, { bump: 0.5, rough: { contrast: 0.9, bias: -0.1, invert: true } }),
    graffiti: set(graffiti(rng), aniso, { repeat: false }),
    foliage: set(foliage(rng), aniso, { bump: 1.8, rough: roughMatte }),
    signs: set(signs(rng), aniso, { repeat: false }),
    train: set(tr.color, aniso, { bump: 0.7, rough: { contrast: 1.0, bias: -0.2, invert: true }, emissive: tr.emissive, repeat: false }),
    water: set(water(rng), aniso, { bump: 0.9 }),
    dust: dust(),
  };
  console.info(`[gfx] procedural textures generated in ${(performance.now() - t0).toFixed(0)} ms`);
  return lib;
}
