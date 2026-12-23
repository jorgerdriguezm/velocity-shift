import { AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, Mesh, NormalBlending, Points, ShaderMaterial, Vector2, Vector3 } from 'three';
import { SUN_DIR } from '../render/Renderer';
import { WorldUniforms } from '../render/CurvedWorld';

// Light and water in the air. Both live in the authored world's group, in world coordinates, and
// only inside the authored route (where the far-distance world bend is still zero), so neither needs
// the curved-world patch.

const NOISE = /* glsl */ `
float hash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float vnoise( vec2 p ) {
  vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hash( i ), hash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( hash( i + vec2( 0.0, 1.0 ) ), hash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}`;

export interface Shaft {
  /** Where the light comes through the canopy (world). */
  x: number;
  y: number;
  z: number;
  /** Radius of the gap (m). */
  r: number;
  /** Ground height it falls to. */
  ground?: number;
  /** 0…1. */
  strength?: number;
}

/**
 * Sun shafts: for each gap in the canopy, a beam from the gap to the ground along the sun's own
 * direction — the same direction the shadow map uses, so the foot of every beam stands in a pool of
 * light on the paving. Each beam is three crossed ribbons with soft edges; a ribbon fades as it turns
 * edge-on to the camera, so the beam has no visible planes from any side.
 */
export function lightShafts(list: readonly Shaft[]): Mesh {
  const pos: number[] = [];
  const uv: number[] = [];
  const nor: number[] = [];
  const seed: number[] = [];
  const idx: number[] = [];
  const L = new Vector3(-SUN_DIR.x, -SUN_DIR.y, -SUN_DIR.z);
  const side = new Vector3();
  const up = new Vector3(0, 1, 0);
  const a = new Vector3();
  const n = new Vector3();
  list.forEach((s, k) => {
    const len = (s.y - (s.ground ?? 0)) / -L.y;
    const PLANES = 3;
    for (let p = 0; p < PLANES; p++) {
      // Ribbon directions spread around the beam's axis.
      side.crossVectors(L, up).normalize().applyAxisAngle(L, (p / PLANES) * Math.PI + k * 0.7);
      n.crossVectors(side, L).normalize();
      const base = pos.length / 3;
      const SEG = 6;
      for (let i = 0; i <= SEG; i++) {
        const t = i / SEG;
        // Beams widen a little as they fall (the sun is a disc, the gap is ragged).
        const w = s.r * (1 + t * 0.35);
        for (const u of [-1, 1]) {
          a.set(s.x, s.y, s.z).addScaledVector(L, t * len).addScaledVector(side, u * w);
          pos.push(a.x, a.y, a.z);
          uv.push(u, t);
          nor.push(n.x, n.y, n.z);
          seed.push(k * 3.1 + p * 1.7, s.strength ?? 1);
        }
        if (i > 0) {
          const q = base + (i - 1) * 2;
          idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
        }
      }
    }
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('aSeed', new BufferAttribute(new Float32Array(seed), 2));
  g.setIndex(idx);
  const mat = new ShaderMaterial({
    uniforms: { uTime: WorldUniforms.uTime, uGain: { value: 1 } },
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    fog: false,
    vertexShader: /* glsl */ `
      attribute vec2 aSeed;
      varying vec2 vUv; varying vec2 vSeed; varying vec3 vN; varying vec3 vV; varying float vDist;
      void main() {
        vUv = uv; vSeed = aSeed;
        vec4 mv = modelViewMatrix * vec4( position, 1.0 );
        vN = normalize( normalMatrix * normal );
        vV = normalize( -mv.xyz );
        vDist = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uGain;
      varying vec2 vUv; varying vec2 vSeed; varying vec3 vN; varying vec3 vV; varying float vDist;
      ${NOISE}
      void main() {
        float across = 1.0 - vUv.x * vUv.x;
        across *= across;
        // Streaks: the gap is ragged, so the beam is a bundle of thinner rays that slowly shift as leaves move.
        float rays = 0.55 + 0.45 * vnoise( vec2( vUv.x * 4.0 + vSeed.x * 9.0, uTime * 0.11 + vSeed.x ) );
        float dust = 0.82 + 0.18 * vnoise( vec2( vUv.x * 9.0 + vSeed.x, vUv.y * 14.0 - uTime * 0.05 ) );
        float along = smoothstep( 0.0, 0.1, vUv.y ) * ( 1.0 - 0.72 * smoothstep( 0.35, 1.0, vUv.y ) );
        float facing = smoothstep( 0.06, 0.5, abs( dot( normalize( vN ), normalize( vV ) ) ) );
        // Fade as the runner passes through it, so a beam never washes out the whole screen.
        float near = smoothstep( 2.5, 11.0, vDist );
        float a = across * rays * dust * along * facing * near * vSeed.y * uGain * 0.3;
        // Additive (source alpha, one): the colour is the light's, alpha is how much of it there is.
        gl_FragColor = vec4( 1.0, 0.86, 0.58, a );
      }`,
  });
  const m = new Mesh(g, mat);
  m.frustumCulled = false;
  m.matrixAutoUpdate = false;
  m.renderOrder = 6;
  m.name = 'light shafts';
  return m;
}

export interface Emitter {
  x: number;
  y: number;
  z: number;
  /** Half-size of the source (m), across and along. */
  spread: number;
  /** Mean launch velocity (m/s). */
  vx: number;
  vy: number;
  vz: number;
  /** Random part of the launch velocity (m/s). */
  jitter: number;
  /** Seconds a droplet lives. */
  life: number;
  /** Droplet size (m) at birth; it grows as it thins out. */
  size: number;
  count: number;
  /** 1 = falls like water, 0 = hangs like mist. */
  weight: number;
  opacity: number;
  /** Only runs while the water front (`Flow.value`, metres from the lift wheel's outlet) is between these. Default: always. */
  from?: number;
  until?: number;
  /**
   * Phase 4 refinement: thrown by the lift wheel's buckets, `sync` per turn. Each droplet's cycle is locked to the
   * wheel's angle (`Lift.value`) instead of the clock, so the spray comes in a burst as each bucket tips, and stops
   * when the wheel stops.
   */
  sync?: number;
}

/** How far the water has run from the lift wheel's outlet (m). Huge when it has always been running, negative when dry. */
export const Flow = { value: 1e9 };

/**
 * How far along the track (m) the water in the viaduct walk's glazed channels has come (Phase 4). Dry: very
 * negative; always running: huge. After the repair it sweeps in from behind the runner and races ahead.
 */
export const DeckWater = { front: 1e9 };

/** The lift wheel's angle (rad), for spray that is thrown by its buckets (`Emitter.sync`). */
export const Lift = { value: 0 };

/**
 * Spray and mist: droplets thrown where falling water lands or leaves a lip. Entirely in the vertex
 * shader — each point replays its own short arc from a seed — so it costs one draw call and no CPU.
 * Kept sparse on purpose: it should read as air full of water, not as a particle effect.
 */
export function spray(list: readonly Emitter[]): Points {
  const n = list.reduce((s, e) => s + e.count, 0);
  const pos = new Float32Array(n * 3);
  const vel = new Float32Array(n * 3);
  const par = new Float32Array(n * 4);
  const gate = new Float32Array(n * 2);
  const sync = new Float32Array(n);
  const lcg = (() => {
    let s = 12345;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  })();
  let i = 0;
  for (const e of list)
    for (let k = 0; k < e.count; k++, i++) {
      pos[i * 3] = e.x + (lcg() - 0.5) * 2 * e.spread;
      pos[i * 3 + 1] = e.y + (lcg() - 0.5) * 0.4;
      pos[i * 3 + 2] = e.z + (lcg() - 0.5) * 2 * e.spread;
      vel[i * 3] = e.vx + (lcg() - 0.5) * 2 * e.jitter;
      vel[i * 3 + 1] = e.vy + (lcg() - 0.5) * e.jitter;
      vel[i * 3 + 2] = e.vz + (lcg() - 0.5) * 2 * e.jitter;
      par[i * 4] = lcg();
      par[i * 4 + 1] = e.life * (0.7 + lcg() * 0.6);
      par[i * 4 + 2] = e.size * (0.6 + lcg() * 0.8);
      // Weight (0…1, in hundredths) and opacity (< 1) share one float.
      par[i * 4 + 3] = Math.round(e.weight * 100) + Math.min(0.99, e.opacity);
      gate[i * 2] = e.from ?? -1e9;
      gate[i * 2 + 1] = e.until ?? 1e12;
      sync[i] = e.sync ?? 0;
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('aVel', new BufferAttribute(vel, 3));
  g.setAttribute('aPar', new BufferAttribute(par, 4));
  g.setAttribute('aGate', new BufferAttribute(gate, 2));
  g.setAttribute('aSync', new BufferAttribute(sync, 1));
  const half = { value: 360 };
  const size = new Vector2();
  const mat = new ShaderMaterial({
    uniforms: { uTime: WorldUniforms.uTime, uHalf: half, uFlow: Flow, uLift: Lift },
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    fog: false,
    vertexShader: /* glsl */ `
      attribute vec3 aVel; attribute vec4 aPar; attribute vec2 aGate; attribute float aSync;
      uniform float uTime; uniform float uHalf; uniform float uFlow; uniform float uLift;
      varying float vA;
      void main() {
        float weight = floor( aPar.w ) * 0.01;
        float opacity = fract( aPar.w );
        float t = aSync > 0.0 ? fract( uLift * aSync / 6.2831853 - aPar.x * 0.3 ) : fract( uTime / aPar.y + aPar.x );
        float s = t * aPar.y;
        // Air drag: droplets lose their launch speed quickly, then fall (or hang, if they are mist).
        float k = 1.6;
        vec3 p = position + aVel * ( 1.0 - exp( -k * s ) ) / k + vec3( 0.0, -4.9 * weight * s * s, 0.0 );
        vec4 mv = modelViewMatrix * vec4( p, 1.0 );
        gl_Position = projectionMatrix * mv;
        float grow = 1.0 + t * 2.2 * ( 1.0 - weight * 0.6 );
        gl_PointSize = min( 220.0, aPar.z * grow * projectionMatrix[1][1] * uHalf / max( 0.5, -mv.z ) );
        vA = opacity * smoothstep( 0.0, 0.12, t ) * ( 1.0 - t ) * smoothstep( 1.0, 5.0, -mv.z ) * step( aGate.x, uFlow ) * step( uFlow, aGate.y );
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        vec2 c = gl_PointCoord * 2.0 - 1.0;
        float d = dot( c, c );
        float a = ( 1.0 - d ) * ( 1.0 - d ) * step( d, 1.0 ) * vA;
        gl_FragColor = vec4( vec3( 0.93, 0.99, 0.98 ), a );
      }`,
  });
  const pts = new Points(g, mat);
  pts.frustumCulled = false;
  pts.matrixAutoUpdate = false;
  pts.renderOrder = 5;
  pts.name = 'spray';
  pts.onBeforeRender = (renderer) => {
    half.value = renderer.getDrawingBufferSize(size).y * 0.5;
  };
  return pts;
}

/** Fine spray where a sheet of falling water lands. */
export const splash = (x: number, y: number, z: number, wide = 2.5, scale = 1): Emitter[] => [
  { x, y, z, spread: wide, vx: 0, vy: 5.5 * scale, vz: 0, jitter: 5 * scale, life: 1.5, size: 0.22 * scale, count: Math.round(34 * scale), weight: 0.8, opacity: 0.5 },
  { x, y: y + 0.6, z, spread: wide * 1.3, vx: 0.8, vy: 2.4 * scale, vz: 0.5, jitter: 2.2, life: 4.5, size: 2.6 * scale, count: Math.round(10 * scale), weight: 0.02, opacity: 0.16 },
];
