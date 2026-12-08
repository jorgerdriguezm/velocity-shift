import { AnimationMixer, Group, LoopOnce, Vector3, type AnimationAction, type Bone, type Object3D, type Scene } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { AssetManager } from '../graphics/AssetManager';

export type RunnerClip = 'Idle' | 'Run' | 'Jump' | 'Roll' | 'Stumble';
const CLIPS: RunnerClip[] = ['Idle', 'Run', 'Jump', 'Roll', 'Stumble'];

/**
 * Drives an imported runner.glb: normalises it (1.8 m, feet at 0, facing −Z), patches materials,
 * and cross-fades between named clips based on the controller state.
 */
export class GlbRunner {
  readonly root = new Group();
  /** Inner pivot for procedural roll spin when the file has no Roll clip. */
  readonly spin = new Group();
  readonly mixer: AnimationMixer;
  private readonly actions = new Map<RunnerClip, AnimationAction>();
  private current: RunnerClip | null = null;
  private readonly neck: Object3D | null;

  constructor(gltf: GLTF, scene: Scene) {
    const model = gltf.scene;
    AssetManager.prepare(model, 'y', 1.8, true);
    this.spin.position.y = 0.5;
    model.position.y -= 0.5;
    this.spin.add(model);
    this.root.add(this.spin);
    scene.add(this.root);
    this.mixer = new AnimationMixer(model);
    for (const name of CLIPS) {
      const clip = gltf.animations.find((a) => a.name.toLowerCase().includes(name.toLowerCase()));
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      if (name === 'Jump' || name === 'Roll' || name === 'Stumble') {
        action.setLoop(LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(name, action);
    }
    let neck: Object3D | null = null;
    model.traverse((o) => {
      if (!neck && (o as Bone).isBone && /neck|head/i.test(o.name)) neck = o;
    });
    this.neck = neck;
    const missing = CLIPS.filter((c) => !this.actions.has(c));
    if (missing.length) console.warn(`[assets] runner.glb is missing clips: ${missing.join(', ')} (procedural fallback used where possible)`);
  }

  has(clip: RunnerClip): boolean {
    return this.actions.has(clip);
  }

  play(clip: RunnerClip, fade = 0.12, restart = false): void {
    if (this.current === clip && !restart) return;
    const next = this.actions.get(clip) ?? this.actions.get('Run') ?? this.actions.get('Idle');
    if (!next) return;
    const prev = this.current ? this.actions.get(this.current) : undefined;
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
    if (prev && prev !== next) prev.fadeOut(fade);
    this.current = clip;
  }

  setRunRate(rate: number): void {
    const run = this.actions.get('Run');
    if (run) run.timeScale = rate;
  }

  /** World-space scarf anchor: neck bone if present, otherwise a fixed offset. */
  anchor(out: Vector3): Vector3 {
    if (this.neck) {
      this.neck.getWorldPosition(out);
      out.z += 0.1;
      return out;
    }
    return out.set(this.root.position.x, this.root.position.y + 1.5, 0.12);
  }

  update(dt: number): void {
    this.mixer.update(dt);
  }
}
