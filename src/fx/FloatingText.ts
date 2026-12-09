import { CanvasTexture, LinearFilter, SRGBColorSpace, Sprite, SpriteMaterial } from 'three';
import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { CurveUniforms } from '../render/CurvedWorld';

const POOL = 12;
const W = 512;
const H = 160;
const LIFE = 1.0;
/** World height of a label (m); width follows the canvas aspect. */
const SCALE_Y = 0.8;

interface Label {
  sprite: Sprite;
  mat: SpriteMaterial;
  tex: CanvasTexture;
  g: CanvasRenderingContext2D;
  x: number;
  y: number;
  d: number;
  age: number;
  big: number;
}

interface Pending {
  name: string;
  points: number;
}

const STYLE: Record<string, { fill: string; glow: string }> = {
  'CLOSE CALL': { fill: '#bff9ff', glow: '#3ff7ff' },
  SMASH: { fill: '#ffd0ea', glow: '#ff3fa4' },
  DODGE: { fill: '#ffd4dc', glow: '#ff4a6a' },
  // Colour grammar: cyan = rideable / parkour, magenta = EMP / Overdrive / vault, gold = coins.
  'WALL RUN': { fill: '#bff9ff', glow: '#3ff7ff' },
  GRIND: { fill: '#bff9ff', glow: '#3ff7ff' },
  PHASE: { fill: '#bff9ff', glow: '#3ff7ff' },
  'EMP CELL': { fill: '#ffd6f4', glow: '#ff3fd0' },
  'EMP OVERLOAD': { fill: '#ffffff', glow: '#ff3fd0' },
  'SENTINEL EVADED': { fill: '#ffffff', glow: '#9d7bff' },
  'FLUX VAULT': { fill: '#ffe9a6', glow: '#ff3fa4' },
  'VAULT SHARD': { fill: '#ffe9a6', glow: '#ff3fa4' },
  'VAULT CLEARED': { fill: '#ffe9a6', glow: '#ff3fa4' },
};
const DEFAULT_STYLE = { fill: '#fff3d6', glow: '#ffb02e' };

/**
 * Pooled world-space score labels ("CLOSE CALL +250" hovering where it happened). Each of the
 * twelve sprites owns a small canvas that is redrawn only when the sprite is reused, so nothing
 * allocates per frame. Labels ride the track (stored by distance) and follow the curved-world bend
 * on the CPU, since sprites don't go through the patched projection.
 */
export class FloatingText implements System {
  readonly name = 'floatingText';
  private readonly labels: Label[] = [];
  private readonly queue: Pending[] = [];
  private next = 0;
  private lastCC = { x: 0, y: 1 };
  private lastSmash = { x: 0, y: 1, d: 0 };
  private lastCell = { x: 0, y: 1 };

  constructor(private readonly ctx: GameContext) {
    for (let i = 0; i < POOL; i++) {
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const g = c.getContext('2d')!;
      const tex = new CanvasTexture(c);
      tex.colorSpace = SRGBColorSpace;
      tex.minFilter = LinearFilter;
      tex.generateMipmaps = false;
      const mat = new SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, fog: false });
      const sprite = new Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = 20;
      sprite.frustumCulled = false;
      ctx.rc.scene.add(sprite);
      this.labels.push({ sprite, mat, tex, g, x: 0, y: 0, d: 0, age: LIFE, big: 0 });
    }
    const bus = ctx.bus;
    bus.on('closeCall', ({ x, y }) => (this.lastCC = { x, y }));
    bus.on('smash', ({ x, y, d }) => (this.lastSmash = { x, y, d }));
    bus.on('empCell', ({ x, y }) => (this.lastCell = { x, y }));
    // Stunts can fire from inside other handlers; place them once this frame's events are in.
    bus.on('stunt', ({ name, points }) => {
      if (this.queue.length < 6) this.queue.push({ name, points });
    });
  }

  get objects(): Sprite[] {
    return this.labels.map((l) => l.sprite);
  }

  reset(): void {
    this.queue.length = 0;
    for (const l of this.labels) {
      l.age = LIFE;
      l.sprite.visible = false;
    }
  }

  private draw(l: Label, title: string, pts: string, big: boolean): void {
    const g = l.g;
    const st = STYLE[title] ?? DEFAULT_STYLE;
    g.clearRect(0, 0, W, H);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    const font = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    // Title.
    g.font = `italic 900 ${big ? 54 : 44}px ${font}`;
    g.shadowColor = st.glow;
    g.shadowBlur = 22;
    g.lineWidth = 9;
    g.strokeStyle = 'rgba(10,6,24,0.85)';
    g.strokeText(title, W / 2, 50);
    g.fillStyle = st.fill;
    g.fillText(title, W / 2, 50);
    // Points.
    g.font = `italic 800 ${big ? 60 : 46}px ${font}`;
    g.shadowBlur = 14;
    g.strokeText(pts, W / 2, 114);
    g.fillStyle = '#ffffff';
    g.fillText(pts, W / 2, 114);
    g.shadowBlur = 0;
    l.tex.needsUpdate = true;
  }

  private spawn(p: Pending): void {
    const ctx = this.ctx;
    const D = ctx.run.distance;
    const pl = ctx.player;
    let x = pl.x;
    let y = pl.y + 2.3;
    let d = D + 2.5;
    let big = false;
    switch (p.name) {
      case 'CLOSE CALL':
        x = pl.x * 0.4 + this.lastCC.x * 0.6;
        y = Math.max(this.lastCC.y, pl.y) + 1.8;
        d = D + 2;
        break;
      case 'SMASH':
        x = this.lastSmash.x;
        y = this.lastSmash.y + 1.2;
        d = Math.max(D + 2, this.lastSmash.d);
        break;
      case 'EMP CELL':
        x = this.lastCell.x;
        y = this.lastCell.y + 1.2;
        d = D + 2.5;
        break;
      case 'EMP OVERLOAD':
      case 'SENTINEL EVADED':
        x = 0;
        y = 4.6;
        d = D + 12;
        big = true;
        break;
    }
    // Stack above labels that are still young so bursts don't overlap.
    for (const o of this.labels) if (o.sprite.visible && o.age < 0.35 && Math.abs(o.d - d) < 3) y = Math.max(y, o.y + o.age * 1.3 + 0.85);
    const l = this.labels[this.next];
    this.next = (this.next + 1) % POOL;
    l.x = x;
    l.y = y;
    l.d = d;
    l.age = 0;
    l.big = big ? 1 : 0;
    this.draw(l, p.name, `+${p.points.toLocaleString('en-US')}`, big);
    l.sprite.visible = true;
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    while (this.queue.length) this.spawn(this.queue.shift()!);
    const D = ctx.run.distance;
    const bend = CurveUniforms.uCurveBend.value;
    const sway = CurveUniforms.uCurveSwayX.value;
    const dt = t.realDt;
    for (const l of this.labels) {
      if (!l.sprite.visible) continue;
      l.age += dt;
      if (l.age >= LIFE) {
        l.sprite.visible = false;
        continue;
      }
      const k = l.age / LIFE;
      const z = -(l.d - D);
      const ahead = Math.max(0, -z);
      const rise = l.age * (l.big ? 0.8 : 1.3);
      l.sprite.position.set(l.x + sway * ahead * ahead, l.y + rise - bend * ahead * ahead, z);
      // Pop in (overshoot), hold, fade.
      const pop = k < 0.12 ? 0.55 + (k / 0.12) * 0.6 : k < 0.2 ? 1.15 - ((k - 0.12) / 0.08) * 0.15 : 1;
      const s = SCALE_Y * (l.big ? 2.4 : 1) * pop;
      l.sprite.scale.set(s * (W / H), s, 1);
      l.mat.opacity = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
    }
  }
}
