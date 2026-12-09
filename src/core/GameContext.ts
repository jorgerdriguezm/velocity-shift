import type { BiomePalette } from '../config/Palettes';
import type { LoadedAssets } from '../graphics/AssetManager';
import type { TextureLibrary } from '../graphics/ProceduralTextures';
import type { TrainFactory } from '../graphics/TrainFactory';
import type { BatchRegistry } from '../render/InstanceBatch';
import type { WorldMaterials } from '../render/Materials';
import type { WorldAtlas } from '../render/WorldAtlas';
import type { InputManager } from '../input/InputManager';
import type { PlayerController } from '../player/PlayerController';
import type { CameraRig } from '../render/CameraRig';
import type { RenderContext } from '../render/RenderContext';
import type { SurfaceQuery } from '../world/SurfaceQuery';
import type { EventBus } from './EventBus';
import type { Rng } from './MathUtil';
import type { SaveSystem } from '../meta/SaveSystem';
import type { GearStats } from '../meta/Gear';

/** ready → running ⇄ paused → dead (caught / crashed, sim keeps running for the beat) → over. */
export type RunPhase = 'ready' | 'running' | 'paused' | 'dead' | 'over';
export type DeathCause = 'crash' | 'caught';

export interface RunState {
  phase: RunPhase;
  /** Metres travelled this run. */
  distance: number;
  /** Current forward speed (m/s). */
  speed: number;
  /** Speed normalised 0 (base) → 1 (max). */
  speedNorm: number;
  /** Scaled simulation clock (s). */
  simTime: number;
  coins: number;
  /** Sim time of the last stumble (−∞ if none this run). */
  lastStumble: number;
  /** No further stumbles before this sim time. */
  invulnUntil: number;
  /** Post-stumble speed multiplier, recovering to 1. */
  speedMul: number;
  deathCause: DeathCause | null;
  /** Sim time the run ended. */
  deathTime: number;

  // --- Phase 3: score / flow / flux / rigs
  score: number;
  /** 0..1 — full triggers Overdrive. */
  flux: number;
  /** Actions in the current chain (each within `chainWindow` of the last). */
  chain: number;
  /** Seconds left before the chain drops. */
  chainLeft: number;
  /** Live flow multiplier: 1, 2, 4 or 8. */
  flow: number;
  peakFlow: number;
  closeCalls: number;
  /** Seconds of Overdrive left (0 = off). */
  overdrive: number;
  /** Extra pace from Overdrive / grinding (multiplies run speed). */
  boostMul: number;
  /** Collisions are skipped entirely until this sim time (Phase Blink). */
  ghostUntil: number;
  /** Aegis armed: the next fatal hit is absorbed. */
  shield: boolean;
  /** Seconds of Pulse Magnet left. */
  magnet: number;
  rig: RigId;
  /** 0..1 rig charge; 1 = ready. */
  rigCharge: number;
  /** Seconds the active rig effect has left (for HUD). */
  rigActive: number;

  // --- Phase 4: districts / Sentinel
  /** Biome index 0..3 currently shown (switches mid-tunnel). */
  biome: number;
  /** District count since the start (unbounded). */
  district: number;
  sentinel: SentinelPhase;
  /** EMP cells collected in the current encounter. */
  cells: number;
  /** 0..1 progress through the current encounter. */
  encounter: number;
  /** Encounters cleared (permanent pace tier). */
  speedTier: number;

  // --- Phase 5: meta
  /** Permanent mission score multiplier (×1..×30), multiplies every score gain. */
  rank: number;

  // --- Post-playtest pass: Split Gates / score economy
  /** Inside a Flux Vault right now. */
  vault: boolean;
  /** Vault Shards picked up this run (banked at the end; they buy colourways and trails). */
  shards: number;
  /** Parkour links in the current chain (wall-run ▸ grind ▸ roof), 0..3+. */
  links: number;
  /** Score that came from the Sentinel (evade bonus, cells, overload, dodges) and from Flux Vaults. */
  scoreBoss: number;
  scoreVault: number;

  // --- Home page
  /** Home diorama blend: 1 = hero camera on the menu, 0 = gameplay camera (eases across a launch). */
  menu: number;
}

export type SentinelPhase = 'idle' | 'warn' | 'engaged' | 'down' | 'evaded';

export type RigId = 'aegis' | 'blink' | 'pulse';

export interface DebugFlags {
  overlay: boolean;
  platforms: boolean;
  /** Draw obstacle / player hit-boxes (F4, `?debug=collision`). */
  collision: boolean;
  /** Start runs at this distance (`?from=1150`) — for testing districts / encounters. */
  startD: number;
}

export interface Graphics {
  textures: TextureLibrary;
  /** Texture-array atlas behind the single world material. */
  atlas: WorldAtlas;
  materials: WorldMaterials;
  trains: TrainFactory;
  /** Immediate-mode instanced batches, refilled every frame (trains, obstacles…). */
  batches: BatchRegistry;
  assets: LoadedAssets;
}

export interface GameContext {
  rc: RenderContext;
  gfx: Graphics;
  cameraRig: CameraRig;
  bus: EventBus;
  input: InputManager;
  surfaces: SurfaceQuery;
  player: PlayerController;
  run: RunState;
  palette: BiomePalette;
  rng: Rng;
  debug: DebugFlags;
  /** Persistent save (missions, rank, bank, gear, settings). */
  save: SaveSystem;
  /** Rig numbers for this run with the equipped gear mod applied. */
  gear: GearStats;
  /** Freeze/slow the simulation for `seconds` of real time (hitstop / slow-mo). */
  hitstop(seconds: number, timeScale?: number): void;
}
