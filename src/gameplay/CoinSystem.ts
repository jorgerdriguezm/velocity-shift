import { Color, CylinderGeometry, DynamicDrawUsage, Euler, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, TorusGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Tuning, vaultGateAt } from '../config/Tuning';
import type { GameContext } from '../core/GameContext';
import type { FrameTime, System } from '../core/System';
import { applyCurvedWorld } from '../render/CurvedWorld';
import type { ObstacleSystem } from './ObstacleSystem';
import type { Chunk } from './PatternGenerator';

const MAX_COINS = 420;
const POP_TIME = 0.22;

interface LiveCoin {
  d: number;
  x: number;
  y: number;
  /** −1 = not collected; otherwise seconds since pickup (pop animation). */
  pop: number;
  /** 1 = Flux Vault coin (worth 3, magenta-gold). */
  kind: number;
}

/** Instance tints: plain gold, and the hot magenta-gold of a Flux Vault coin. */
const GOLD = new Color(1, 1, 1);
// Instance tint multiplies the gold base (whose linear blue is ~0.04), hence the large blue factor.
const VAULT = new Color(0.95, 0.38, 22);

/**
 * Coins laid along each chunk's solved path. One InstancedMesh (1 draw call) for every coin;
 * pickup is a cheap proximity test against the few coins within a metre of the runner.
 */
export class CoinSystem implements System {
  readonly name = 'coins';
  private readonly mesh: InstancedMesh;
  private readonly live: LiveCoin[] = [];
  private chunk: Chunk | null = null;
  private coinIdx = 0;
  private time = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly p = new Vector3();
  private readonly s = new Vector3();

  constructor(
    ctx: GameContext,
    private readonly obstacles: ObstacleSystem,
  ) {
    const disc = new CylinderGeometry(0.29, 0.29, 0.08, 24);
    disc.rotateX(Math.PI / 2);
    const rim = new TorusGeometry(0.3, 0.05, 8, 28);
    disc.deleteAttribute('uv');
    rim.deleteAttribute('uv');
    const geo = mergeGeometries([disc.toNonIndexed(), rim.toNonIndexed()])!;
    const mat = applyCurvedWorld(
      new MeshStandardMaterial({ color: 0xffc23a, metalness: 0.85, roughness: 0.28, emissive: 0xff9a1a, emissiveIntensity: 0.3, envMapIntensity: 1.3 }),
      { rim: true },
    );
    this.mesh = new InstancedMesh(geo, mat, MAX_COINS);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    for (let i = 0; i < MAX_COINS; i++) this.mesh.setColorAt(i, GOLD);
    this.mesh.instanceColor!.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    ctx.rc.scene.add(this.mesh);
  }

  reset(ctx: GameContext): void {
    this.live.length = 0;
    this.chunk = null;
    this.coinIdx = 0;
    this.spawn(ctx.run.distance);
  }

  private spawn(D: number): void {
    const horizon = D + Tuning.obstacles.spawnAhead;
    const chunks = this.obstacles.chunks;
    let ci = this.chunk ? chunks.indexOf(this.chunk) : 0;
    if (ci < 0) ci = 0;
    while (ci < chunks.length) {
      const c = chunks[ci];
      if (c !== this.chunk) {
        this.chunk = c;
        this.coinIdx = 0;
      }
      while (this.coinIdx < c.coins.length && c.coins[this.coinIdx].d < horizon && this.live.length < MAX_COINS) {
        const k = c.coins[this.coinIdx++];
        if (k.d > D) this.live.push({ d: k.d, x: k.x, y: k.y, pop: -1, kind: k.kind ?? 0 });
      }
      if (this.coinIdx < c.coins.length) break;
      if (ci + 1 >= chunks.length) break;
      ci++;
    }
  }

  fixedUpdate(ctx: GameContext, t: FrameTime): void {
    if (ctx.run.phase !== 'running') return;
    const p = ctx.player;
    const D = ctx.run.distance;
    const r = Tuning.coins.pickupRadius;
    const cy = p.y + p.height * 0.5;
    // Pulse Magnet: coins within reach home in on the runner (same rate for all → order is kept).
    const magnet = ctx.run.magnet > 0;
    const reach = magnet ? ctx.gear.magnetRadius : 1.2;
    const pull = magnet ? 1 - Math.exp(-t.dt * 10) : 0;
    for (let i = 0; i < this.live.length; i++) {
      const c = this.live[i];
      if (c.pop >= 0) continue;
      if (c.d > D + reach) break; // live is in track order
      // The magnet doesn't reach through a vault divider.
      if (magnet && c.d > D - 1.5 && !(c.kind === 1 && !ctx.run.vault && vaultGateAt(c.d) >= 0)) {
        c.d += (D - c.d) * pull;
        c.x += (p.x - c.x) * pull;
        c.y += (cy - c.y) * pull;
      }
      if (Math.abs(c.d - D) > 1.0) continue;
      if (Math.abs(c.x - p.x) > r) continue;
      if (Math.abs(c.y - cy) > r + p.height * 0.35) continue;
      c.pop = 0;
      // Vault coins only pay out to a runner who is actually inside the vault.
      const vault = c.kind === 1 && ctx.run.vault;
      ctx.run.coins += vault ? Tuning.split.coinValue : 1;
      ctx.bus.emit('coin', { total: ctx.run.coins, x: c.x, y: c.y, kind: vault ? 1 : 0 });
    }
  }

  frameUpdate(ctx: GameContext, t: FrameTime): void {
    const D = ctx.run.distance;
    this.time += t.dt;
    this.spawn(D);
    // Recycle coins behind the camera.
    let w = 0;
    for (let i = 0; i < this.live.length; i++) {
      const c = this.live[i];
      if (c.pop >= 0) c.pop += t.dt;
      if (c.d < D - Tuning.camera.distance - 1 || c.pop > POP_TIME) continue;
      this.live[w++] = c;
    }
    this.live.length = w;

    const spin = this.time * 3.2;
    for (let i = 0; i < w; i++) {
      const c = this.live[i];
      let scale = 1;
      let lift = 0;
      if (c.pop >= 0) {
        const k = c.pop / POP_TIME;
        scale = 1 + k * 0.25 - k * k * 1.2;
        lift = k * 1.1;
      }
      const bob = Math.sin(this.time * 4 + c.d * 0.35) * 0.06;
      this.e.set(0, spin + c.d * 0.25 + (c.pop >= 0 ? c.pop * 30 : 0), 0);
      this.q.setFromEuler(this.e);
      this.p.set(c.x, c.y + bob + lift, -(c.d - D));
      this.s.setScalar(Math.max(0.01, scale));
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(i, this.m);
      this.mesh.setColorAt(i, c.kind ? VAULT : GOLD);
    }
    this.mesh.count = w;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}
