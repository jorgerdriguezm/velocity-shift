import {
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  SRGBColorSpace,
  type Object3D,
} from 'three';
import { Tuning, laneX, upcomingSplitGate } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { applyCurvedWorld } from '../render/CurvedWorld';
import { glowMaterial } from '../render/Materials';
import { MultiBuilder } from '../world/GeometryKit';
import type { FluxSystem } from './FluxSystem';
import type { ObstacleSystem } from './ObstacleSystem';
import type { CoinSpec } from './PatternGenerator';

// Colour grammar: cyan = the safe, rideable EXPRESS line; magenta + gold = FLUX VAULT.
const CYAN = new Color(0x3ff7ff);
const BLUE = new Color(0x3f8cff);
const MAGENTA = new Color(0xff3fa4);
const GOLD = new Color(0xffc23a);
const FRAME = new Color(0x23264a);
const FRAME_LT = new Color(0x3a3f6a);

const SHOW_AHEAD = 250;
const SHARD_POOL = 4;

interface LiveShard {
  spec: CoinSpec;
  d: number;
  x: number;
  y: number;
  taken: number;
  mesh: Mesh;
}

/** Sign faces: top half "EXPRESS LINE", bottom half "FLUX VAULT". */
function signTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;
  const font = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // EXPRESS
  g.fillStyle = '#081a33';
  g.fillRect(0, 0, 512, 128);
  g.strokeStyle = '#3ff7ff';
  g.lineWidth = 8;
  g.strokeRect(6, 6, 500, 116);
  g.fillStyle = '#bff9ff';
  g.font = `italic 900 50px ${font}`;
  g.fillText('◀ EXPRESS LINE', 256, 52, 470);
  g.font = `800 26px ${font}`;
  g.fillStyle = '#7fc8ff';
  g.fillText('STEADY PACE · STEADY COINS', 256, 100);
  // VAULT
  g.fillStyle = '#2a0828';
  g.fillRect(0, 128, 512, 128);
  g.strokeStyle = '#ff3fa4';
  g.strokeRect(6, 134, 500, 116);
  g.fillStyle = '#ffd86a';
  g.font = `italic 900 50px ${font}`;
  g.fillText('FLUX VAULT ▶', 256, 180, 470);
  g.font = `800 26px ${font}`;
  g.fillStyle = '#ff9ad2';
  g.fillText('×3 COINS · FLUX · SHARDS', 256, 228);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  return t;
}

/** Quads facing the runner (+Z), each mapped to the top or bottom half of the sign texture. */
function signGeometry(quads: { x: number; y: number; z: number; w: number; h: number; vault: boolean }[]): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  quads.forEach((q, i) => {
    const x0 = q.x - q.w / 2;
    const x1 = q.x + q.w / 2;
    const y0 = q.y - q.h / 2;
    const y1 = q.y + q.h / 2;
    pos.push(x0, y0, q.z, x1, y0, q.z, x1, y1, q.z, x0, y1, q.z);
    const v0 = q.vault ? 0 : 0.5;
    uv.push(0, v0, 1, v0, 1, v0 + 0.5, 0, v0 + 0.5);
    const o = i * 4;
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/**
 * Split Gates — the fork between warp tunnels.
 *
 * Schedule and content are deterministic (Tuning.splitGatesIn / PatternGenerator.buildSplit); this
 * system owns what you see and what you earn:
 * - a signpost gantry 45 m before the gate, the two-portal gate itself, the vault's divider fence,
 *   magenta lane edging, gold floor chevrons and an exit arch — two draw calls in total;
 * - route detection as the runner crosses the gate (right lane = FLUX VAULT, else EXPRESS LINE);
 * - inside the vault: rapid Flux charge, 3× coins (CoinSystem), Vault Shards on the solved line,
 *   and a clear bonus for running its whole length.
 */
export class SplitGates implements System {
  readonly name = 'splitGates';
  private readonly structure: Mesh;
  private readonly signs: Mesh;
  private readonly shardPool: Mesh[] = [];
  private readonly shards: LiveShard[] = [];
  private readonly seen = new Set<CoinSpec>();
  /** Gate currently shown / tracked (−1 = none ahead). */
  private gate = -1;
  private lastD = 0;
  private time = 0;
  private vaultCoins0 = 0;
  private vaultShards0 = 0;

  constructor(
    ctx: GameContext,
    private readonly obstacles: ObstacleSystem,
    private readonly flux: FluxSystem,
  ) {
    const P = Tuning.split;
    const b = new MultiBuilder();
    const DX = P.dividerX;
    const zs = P.signAhead;
    const V = P.vault;

    // --- Signpost gantry (45 m before the gate).
    for (const x of [-5.6, 5.6]) b.box('paint', 0.34, 7.6, 0.34, x, 3.5, zs, { tint: FRAME, ao: 0.3 });
    b.box('paint', 11.6, 0.34, 0.34, 0, 7.3, zs, { tint: FRAME_LT, ao: 0 });
    b.box('paint', 5.3, 1.65, 0.14, -1.35, 6.2, zs, { tint: FRAME, ao: 0 });
    b.box('paint', 5.3, 1.65, 0.14, 3.35 - 0.75, 6.2 - 2.05, zs + 0.01, { tint: FRAME, ao: 0 });
    // Lane arrows on the bed under the sign: cyan chevrons left / centre, gold on the right.
    for (let i = 0; i < 3; i++) {
      const z = zs - 6 - i * 7;
      for (const lane of [0, 1, 2]) {
        const c = lane === P.lane ? GOLD : CYAN;
        for (const s of [-1, 1]) b.glowBox(0.8, 0.03, 0.12, laneX(lane) + s * 0.28, 0.03, z, c, 1.6, { ry: s * 0.75 });
      }
    }

    // --- The gate: Express portal (two lanes, cyan / blue) and Vault portal (right lane, magenta / gold).
    const top = 6.4;
    for (const x of [-4.05, DX, 4.05]) b.box('paint', 0.36, top + 0.6, 0.5, x, top / 2, 0, { tint: FRAME, ao: 0.3 });
    b.box('paint', 8.5, 0.5, 0.5, 0, top + 0.05, 0, { tint: FRAME_LT, ao: 0 });
    b.glowBox(5.0, 0.12, 0.12, (-4.05 + DX) / 2, top - 0.28, 0.28, CYAN, 2.2);
    b.glowBox(0.1, top - 0.4, 0.1, -3.82, top / 2, 0.28, BLUE, 2.0);
    b.glowBox(0.1, top - 0.4, 0.1, DX - 0.23, top / 2, 0.28, CYAN, 2.0);
    b.glowBox(2.3, 0.12, 0.12, (DX + 4.05) / 2, top - 0.28, 0.28, MAGENTA, 2.4);
    b.glowBox(0.1, top - 0.4, 0.1, DX + 0.23, top / 2, 0.28, MAGENTA, 2.2);
    b.glowBox(0.1, top - 0.4, 0.1, 3.82, top / 2, 0.28, GOLD, 2.0);
    // Crown over the vault portal.
    for (let i = 0; i < 3; i++) for (const s of [-1, 1]) b.glowBox(0.7, 0.1, 0.1, laneX(P.lane) + s * 0.25, top + 0.75 + i * 0.42, 0.1, i % 2 ? MAGENTA : GOLD, 2.2, { rz: s * -0.6 });

    // --- Divider: a low fence between the centre and right lanes, the vault's whole length.
    b.box('paint', 0.1, 0.75, V + 2, DX, 0.375, -V / 2 + 1, { tint: FRAME, ao: 0.2 });
    b.glowBox(0.07, 0.06, V + 2, DX, 0.79, -V / 2 + 1, MAGENTA, 1.9);
    for (let z = 0; z <= V; z += 8) {
      b.box('paint', 0.16, 1.5, 0.16, DX, 0.75, -z, { tint: FRAME_LT, ao: 0.2 });
      b.glowBox(0.1, 0.1, 0.1, DX, 1.55, -z, z % 16 ? MAGENTA : GOLD, 2.4);
    }
    // Vault lane edging + gold floor chevrons (always on the dark bed: readable in every district).
    b.glowBox(0.05, 0.03, V, 3.86, 0.03, -V / 2, MAGENTA, 1.5);
    for (let z = 6; z < V; z += 12) for (const s of [-1, 1]) b.glowBox(0.7, 0.03, 0.1, laneX(P.lane) + s * 0.24, 0.03, -z, GOLD, 1.3, { ry: s * 0.75 });

    // --- Exit arch.
    for (const x of [DX, 4.05]) b.box('paint', 0.3, 5.2, 0.4, x, 2.6, -V, { tint: FRAME, ao: 0.3 });
    b.box('paint', 3.1, 0.4, 0.4, (DX + 4.05) / 2, 5.2, -V, { tint: FRAME_LT, ao: 0 });
    b.glowBox(2.3, 0.1, 0.1, (DX + 4.05) / 2, 4.92, -V + 0.22, GOLD, 2.2);

    const built = b.build();
    const mats = ctx.gfx.materials;
    this.structure = new Mesh(
      built.geometry,
      built.keys.map((k) => mats[k]),
    );
    this.structure.frustumCulled = false;
    this.structure.visible = false;
    this.structure.receiveShadow = true;

    const signMat = applyCurvedWorld(new MeshBasicMaterial({ map: signTexture(), side: DoubleSide, fog: true }));
    this.signs = new Mesh(
      signGeometry([
        { x: -1.35, y: 6.2, z: zs + 0.09, w: 5.0, h: 1.4, vault: false },
        { x: 2.6, y: 4.15, z: zs + 0.1, w: 5.0, h: 1.4, vault: true },
      ]),
      signMat,
    );
    this.signs.frustumCulled = false;
    this.signs.visible = false;
    ctx.rc.scene.add(this.structure, this.signs);

    // Vault Shards: gold-magenta crystals on the vault's solved line.
    const shardGeo = new OctahedronGeometry(0.34, 0).scale(0.8, 1.5, 0.8);
    for (let i = 0; i < SHARD_POOL; i++) {
      const m = new Mesh(shardGeo, glowMaterial(i % 2 ? MAGENTA : GOLD, 2.6));
      m.visible = false;
      m.frustumCulled = false;
      ctx.rc.scene.add(m);
      this.shardPool.push(m);
    }
  }

  /** Everything drawable, for GPU pre-warming. */
  get objects(): Object3D[] {
    return [this.structure, this.signs, ...this.shardPool];
  }

  reset(ctx: GameContext): void {
    const run = ctx.run;
    run.vault = false;
    run.shards = 0;
    this.lastD = run.distance;
    this.gate = upcomingSplitGate(run.distance);
    this.shards.length = 0;
    this.seen.clear();
    for (const m of this.shardPool) m.visible = false;
    this.structure.visible = this.signs.visible = false;
  }

  fixedUpdate(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const P = Tuning.split;
    const D = run.distance;
    const prev = this.lastD;
    this.lastD = D;
    if (run.phase !== 'running') return;
    // Follow the next gate once the current one is fully behind (the fork is 120 m + exit long).
    if (this.gate < 0 || D > this.gate + P.vault + P.exit + 30) this.gate = upcomingSplitGate(D);
    const G = this.gate;
    if (G < 0) return;

    if (prev < G && D >= G) {
      const vault = ctx.player.lane === P.lane;
      run.vault = vault;
      if (vault) {
        this.vaultCoins0 = run.coins;
        this.vaultShards0 = run.shards;
        this.flux.award('FLUX VAULT', P.enterPoints, { chain: true, flow: true, vault: true, flux: 0.04 });
      }
      ctx.bus.emit('splitGate', { route: vault ? 'vault' : 'express', d: G });
    }
    if (run.vault) {
      this.flux.addFlux(P.fluxPerSec * t.dt);
      if (D >= G + P.vault) {
        run.vault = false;
        this.flux.award('VAULT CLEARED', P.clearPoints, { chain: true, flow: true, vault: true, flux: 0.1 });
        run.shards += P.clearShards;
        ctx.bus.emit('vaultEnd', { cleared: true, shards: run.shards - this.vaultShards0, coins: run.coins - this.vaultCoins0 });
      }
    }
    this.updateShards(ctx, t);
  }

  private updateShards(ctx: GameContext, t: FrameTime): void {
    const run = ctx.run;
    const D = run.distance;
    const horizon = D + Tuning.obstacles.spawnAhead;
    const chunks = this.obstacles.chunks;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      if (c.startD > horizon) break;
      if (!c.shards) continue;
      for (let j = 0; j < c.shards.length; j++) {
        const spec = c.shards[j];
        if (this.seen.has(spec) || spec.d > horizon || spec.d < D - 2) continue;
        this.seen.add(spec);
        let mesh: Mesh | null = null;
        for (let k = 0; k < this.shardPool.length; k++) if (!this.shardPool[k].visible) mesh = this.shardPool[k];
        if (!mesh) continue;
        mesh.visible = true;
        this.shards.push({ spec, d: spec.d, x: spec.x, y: spec.y, taken: -1, mesh });
      }
    }
    const p = ctx.player;
    const cy = p.y + p.height * 0.5;
    const magnet = run.magnet > 0 && run.vault;
    const pull = magnet ? 1 - Math.exp(-t.dt * 8) : 0;
    for (let i = 0; i < this.shards.length; i++) {
      const s = this.shards[i];
      if (s.taken >= 0) continue;
      if (magnet && s.d - D < ctx.gear.magnetRadius && s.d > D - 1.5) {
        s.d += (D - s.d) * pull;
        s.x += (p.x - s.x) * pull;
        s.y += (cy - s.y) * pull;
      }
      if (Math.abs(s.d - D) > 1.2 || Math.abs(s.x - p.x) > 1.2 || Math.abs(s.y - cy) > 1.5) continue;
      s.taken = 0;
      run.shards++;
      this.flux.award('VAULT SHARD', 300, { flow: true, chain: true, vault: true, flux: 0.05 });
      ctx.bus.emit('shard', { total: run.shards, x: s.x, y: s.y });
    }
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const D = ctx.run.distance;
    const P = Tuning.split;
    this.time += t.realDt;
    const G = this.gate;
    const show = G >= 0 && G - D < SHOW_AHEAD && D < G + P.vault + 40;
    this.structure.visible = this.signs.visible = show;
    if (show) {
      this.structure.position.z = this.signs.position.z = -(G - D);
    }
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i];
      const m = s.mesh;
      if (s.taken >= 0) s.taken += t.dt;
      if (s.d < D - Tuning.camera.distance - 1 || s.taken > 0.3) {
        m.visible = false;
        this.shards.splice(i, 1);
        continue;
      }
      const k = s.taken >= 0 ? s.taken / 0.3 : 0;
      m.position.set(s.x, s.y + 0.15 + Math.sin(this.time * 3.4 + s.d) * 0.14 + k * 1.3, -(s.d - D));
      m.rotation.y = this.time * 2.6 + s.d;
      m.scale.setScalar(Math.max(0.01, 1 + k * 0.9 - k * k * 1.8));
    }
  }
}
