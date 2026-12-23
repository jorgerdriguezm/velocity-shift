/**
 * Camera comparison switch for local review (Phase 01).
 *
 *   baseline   Camera A: the original rig (trails 62 %, aims at 82 %, rolls with sideways speed)
 *   steady     Camera B: one lateral spring for both ends of the camera, level horizon
 *   close      Camera C: Camera B's lateral behaviour, framed about 18 % closer to the explorer.
 *              THE DEFAULT.
 *   noroll     Camera A with only its roll removed (an isolation test)
 *
 * A normal production build (`npm run build`) has no switch at all: it always runs DEFAULT_CAMERA
 * and ignores `?cam=`. The switch exists only
 *   - in `npm run dev`, and
 *   - in a build made with `VITE_CAMERA=<mode>` set, which also bakes that mode in as its default.
 * There `?cam=<mode>` picks the rig, and a small tag on screen names it.
 */
export type CameraMode = 'baseline' | 'steady' | 'close' | 'noroll';

/**
 * Chosen in side-by-side playtests on 2026-12-13: Camera B over the original, then Camera C over B.
 * To go back, set this to 'steady' (B) or 'baseline' (A); every rig is still in CameraRig.
 */
export const DEFAULT_CAMERA: CameraMode = 'close';

const MODES: readonly CameraMode[] = ['baseline', 'steady', 'close', 'noroll'];
const baked = import.meta.env.VITE_CAMERA as string | undefined;

export const CAMERA_REVIEW: boolean = import.meta.env.DEV || !!baked;

export const CAMERA_LABEL: Record<CameraMode, string> = {
  baseline: 'CAMERA A · ORIGINAL',
  steady: 'CAMERA B · STEADY',
  close: 'CAMERA C · STEADY + CLOSER',
  noroll: 'CAMERA A2 · ORIGINAL, ROLL OFF',
};

export function reviewCamera(): CameraMode {
  if (!CAMERA_REVIEW) return DEFAULT_CAMERA;
  const q = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('cam');
  const pick = (q ?? baked ?? DEFAULT_CAMERA) as CameraMode;
  return MODES.includes(pick) ? pick : DEFAULT_CAMERA;
}

const TUNABLE = ['follow', 'settle', 'tallFollow', 'tallSettle'] as const;
export type SteadyTune = Partial<Record<(typeof TUNABLE)[number], number>>;

/**
 * Review only: `?follow=0.4&settle=0.3&tallFollow=0.6&tallSettle=0.18` tries other steady-rig values
 * without a rebuild (shares 0..1, settle times 0.05..1 s). Ignored by a normal production build.
 */
export function reviewTune(): SteadyTune {
  const out: SteadyTune = {};
  if (!CAMERA_REVIEW || typeof location === 'undefined') return out;
  const q = new URLSearchParams(location.search);
  for (const k of TUNABLE) {
    const v = Number(q.get(k) ?? NaN);
    if (!Number.isFinite(v)) continue;
    out[k] = k.endsWith('ettle') ? Math.min(1, Math.max(0.05, v)) : Math.min(1, Math.max(0, v));
  }
  return out;
}

/**
 * Character comparison switch for local review.
 *
 *   current   the game's character, `public/models/explorer.glb`: the Phase 3 explorer, approved and made
 *             the default on 2026-12-16 (eyes that look, lids that blink, expressions, follow-through
 *             bones, the new clips). THE DEFAULT.
 *   previous  the character before her, unchanged: `review/models/explorer-previous.glb`
 *   h2e       the look study she was approved from (painted eyes, no expressions, over the triangle
 *             budget): `review/models/explorer-h2e.glb`
 *
 * The other two are not in `public/`: tools/review-models.mjs serves them to the dev server and
 * copies them into a build only when that build is made with `VITE_EXPLORER` set.
 *
 * A normal production build (`npm run build`) has no switch at all: it always loads the game's
 * character and ignores `?explorer=`. The switch exists only
 *   - in `npm run dev`, and
 *   - in a build made with `VITE_EXPLORER=<variant>` set, which also bakes that variant in as its default.
 * There `?explorer=previous` / `h2e` / `current` picks the character, and a tag on screen names it (click
 * the tag for the next one).
 *
 * Going back to the previous character for good needs no code: copy `review/models/explorer-previous.glb`
 * and `.json` over `public/models/explorer.glb` and `public/models/manifest.d/explorer.json`. What the
 * game does with a face, hair bones or the extra clips it does only if the model has them.
 */
export type ExplorerVariant = 'current' | 'previous' | 'h2e';

export const EXPLORER_VARIANTS: readonly ExplorerVariant[] = ['current', 'previous', 'h2e'];

const bakedExplorer = import.meta.env.VITE_EXPLORER as string | undefined;

export const EXPLORER_REVIEW: boolean = import.meta.env.DEV || !!bakedExplorer;

export const EXPLORER_LABEL: Record<ExplorerVariant, string> = {
  current: 'CHARACTER · PHASE 3 (DEFAULT)',
  previous: 'CHARACTER · PREVIOUS',
  h2e: 'CHARACTER · H2E (LOOK STUDY)',
};

function query(): URLSearchParams | null {
  return typeof location === 'undefined' ? null : new URLSearchParams(location.search);
}

export function reviewExplorer(): ExplorerVariant {
  if (!EXPLORER_REVIEW) return 'current';
  const pick = (query()?.get('explorer') ?? bakedExplorer ?? 'current') as ExplorerVariant;
  return EXPLORER_VARIANTS.includes(pick) ? pick : 'current';
}

/** Review only, the H2E look study only: `?hat=0` takes the hat off and lets the hair out from under it. */
export function reviewHatOff(): boolean {
  return EXPLORER_REVIEW && query()?.get('hat') === '0';
}

/**
 * Review only, a character whose face moves: `?face=blink:0.5,yaw:0.2` holds parts of the face still for a
 * look (blink, squint, smile, furrow, raise 0..1; yaw, pitch of the gaze in radians).
 */
export function reviewFace(): Record<string, number> {
  return pairs('face');
}

/**
 * Review only, the Meshy head only: `?head=key:value,key:value` tries other values for the
 * head's material without a rebuild (see HEAD_LOOK in ExplorerRig for the keys).
 */
export function reviewHeadLook(): Record<string, number> {
  return pairs('head');
}

function pairs(name: string): Record<string, number> {
  const out: Record<string, number> = {};
  const q = EXPLORER_REVIEW ? query()?.get(name) : null;
  for (const part of (q ?? '').split(',')) {
    const [k, v] = part.split(':');
    const n = Number(v);
    if (k && v !== undefined && Number.isFinite(n)) out[k] = n;
  }
  return out;
}

/**
 * World look review (Phase 4). `?look=sat:1.2,con:1.1,warm:0.8,grade:1,sun:4.4,hemi:0.4,env:0.6,exp:0.92`
 * tries other grade and light values without a rebuild. Only in `npm run dev` or a build made with
 * `VITE_WORLD` set; a production build ignores it.
 */
export const WORLD_REVIEW: boolean = import.meta.env.DEV || !!(import.meta.env.VITE_WORLD as string | undefined);

export function reviewLook(): Record<string, number> {
  const out: Record<string, number> = {};
  if (!WORLD_REVIEW || typeof location === 'undefined') return out;
  const q = new URLSearchParams(location.search).get('look');
  for (const part of (q ?? '').split(',')) {
    const [k, v] = part.split(':');
    const n = Number(v);
    if (k && v !== undefined && Number.isFinite(n)) out[k] = n;
  }
  return out;
}
