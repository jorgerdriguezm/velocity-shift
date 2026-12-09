import { HalfFloatType, LinearFilter, NoBlending, ShaderMaterial, Vector2, WebGLRenderTarget, type WebGLRenderer } from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`;

/** Bright-pass + 4-tap downsample. Karis-weighted so a single hot pixel can't flicker the bloom. */
const PREFILTER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
float luma( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
void main() {
  vec3 a = texture2D( tDiffuse, vUv + uTexel * vec2( -1.0, -1.0 ) ).rgb;
  vec3 b = texture2D( tDiffuse, vUv + uTexel * vec2(  1.0, -1.0 ) ).rgb;
  vec3 c = texture2D( tDiffuse, vUv + uTexel * vec2( -1.0,  1.0 ) ).rgb;
  vec3 d = texture2D( tDiffuse, vUv + uTexel * vec2(  1.0,  1.0 ) ).rgb;
  float wa = 1.0 / ( 1.0 + luma( a ) ), wb = 1.0 / ( 1.0 + luma( b ) ), wc = 1.0 / ( 1.0 + luma( c ) ), wd = 1.0 / ( 1.0 + luma( d ) );
  vec3 s = min( ( a * wa + b * wb + c * wc + d * wd ) / ( wa + wb + wc + wd ), vec3( 6.0 ) );
  // Soft-knee threshold: only genuinely HDR surfaces (neon, lamps, telegraphs) pass.
  float br = max( s.r, max( s.g, s.b ) );
  float soft = clamp( br - uThreshold + uKnee, 0.0, 2.0 * uKnee );
  soft = soft * soft / ( 4.0 * uKnee + 1e-4 );
  gl_FragColor = vec4( s * max( soft, br - uThreshold ) / max( br, 1e-4 ), 1.0 );
}`;

/** 9-tap Gaussian as 5 bilinear taps. */
const BLUR = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  vec3 c = texture2D( tDiffuse, vUv ).rgb * 0.227027;
  c += texture2D( tDiffuse, vUv + uDir * 1.384615 ).rgb * 0.316216;
  c += texture2D( tDiffuse, vUv - uDir * 1.384615 ).rgb * 0.316216;
  c += texture2D( tDiffuse, vUv + uDir * 3.230769 ).rgb * 0.070270;
  c += texture2D( tDiffuse, vUv - uDir * 3.230769 ).rgb * 0.070270;
  gl_FragColor = vec4( c, 1.0 );
}`;

/**
 * Final composite, linear HDR in → tone-mapped sRGB out, in ONE pass:
 *  - adds the two bloom levels;
 *  - OVERDRIVE look: no colour wash and no darkening (obstacle luminance contrast is preserved) —
 *    just a saturation lift, crisp radial speed-lines confined to the outer screen, a subtle
 *    chromatic split toward the edges and a thin cyan / magenta edge accent;
 *  - ACES tone map + output colour space (the renderer's own chunks).
 */
const FINAL = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tBloomA;
uniform sampler2D tBloomB;
uniform float uStrength;
uniform float uOverdrive;
uniform float uTime;
uniform float uAspect;
varying vec2 vUv;
float hash( float n ) { return fract( sin( n * 91.3458 ) * 47453.5453 ); }
void main() {
  vec2 d = vUv - 0.5;
  float r2 = dot( d, d );
  vec3 c;
  if ( uOverdrive > 0.002 ) {
    // Chromatic edge accent: zero at the centre (track stays razor sharp), a few pixels at the rim.
    vec2 ca = d * ( 0.012 * uOverdrive * smoothstep( 0.05, 0.42, r2 ) );
    c.r = texture2D( tDiffuse, vUv + ca ).r;
    c.g = texture2D( tDiffuse, vUv ).g;
    c.b = texture2D( tDiffuse, vUv - ca ).b;
  } else {
    c = texture2D( tDiffuse, vUv ).rgb;
  }
  c += ( texture2D( tBloomA, vUv ).rgb * 0.55 + texture2D( tBloomB, vUv ).rgb * 0.8 ) * uStrength;
  if ( uOverdrive > 0.002 ) {
    float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
    c = max( mix( vec3( l ), c, 1.0 + 0.22 * uOverdrive ), 0.0 );
    // Radial speed-lines: 96 angular cells, ~1 in 4 carries a thin dash racing outward.
    vec2 p = d * vec2( uAspect, 1.0 );
    float rad = length( p );
    float cellF = ( atan( p.y, p.x ) / 6.2831853 + 0.5 ) * 96.0;
    float cell = floor( cellF );
    float h = hash( cell );
    float thin = 1.0 - smoothstep( 0.05, 0.16, abs( fract( cellF ) - 0.5 ) );
    float on = step( 0.74, h );
    float dash = fract( rad * 1.3 - uTime * ( 1.6 + h * 2.2 ) + h * 9.0 );
    dash = smoothstep( 0.0, 0.08, dash ) * ( 1.0 - smoothstep( 0.28, 0.55, dash ) );
    float rim = smoothstep( 0.36, 0.7, rad );
    vec3 lineCol = mix( vec3( 0.55, 1.0, 1.0 ), vec3( 1.0, 0.6, 0.95 ), step( 0.5, hash( cell + 17.0 ) ) );
    c += lineCol * ( thin * on * dash * rim * 0.9 * uOverdrive );
    // Edge accent: cyan on the left, magenta on the right, additive only.
    vec3 edge = mix( vec3( 0.1, 0.85, 1.0 ), vec3( 1.0, 0.15, 0.75 ), smoothstep( 0.25, 0.75, vUv.x ) );
    c += edge * ( smoothstep( 0.2, 0.52, r2 ) * ( 0.16 + 0.05 * sin( uTime * 9.0 ) ) * uOverdrive );
  }
  gl_FragColor = vec4( c, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function fsMaterial(fragmentShader: string, uniforms: ShaderMaterial['uniforms'], toneMapped: boolean): ShaderMaterial {
  return new ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped });
}

function target(): WebGLRenderTarget {
  const t = new WebGLRenderTarget(8, 8, { type: HalfFloatType, depthBuffer: false });
  t.texture.minFilter = t.texture.magFilter = LinearFilter;
  t.texture.generateMipmaps = false;
  return t;
}

/**
 * The whole post chain as one composer pass: bright-pass → two blurred bloom levels (¼ and ⅛
 * resolution) → final composite + grade + tone mapping. Six full-screen draws in total (the stock
 * UnrealBloom + grade + output chain was fifteen), and bloom resolution can be scaled at runtime.
 */
export class PostPass extends Pass {
  threshold = 0.9;
  knee = 0.12;
  strength = 0.26;
  overdrive = 0;
  time = 0;
  bloomEnabled = true;
  private bloomScale = 1;
  private width = 8;
  private height = 8;
  private readonly a1 = target();
  private readonly b1 = target();
  private readonly a2 = target();
  private readonly b2 = target();
  private readonly quad = new FullScreenQuad();
  private readonly pre = fsMaterial(PREFILTER, { tDiffuse: { value: null }, uTexel: { value: new Vector2() }, uThreshold: { value: 0.9 }, uKnee: { value: 0.12 } }, false);
  private readonly blur = fsMaterial(BLUR, { tDiffuse: { value: null }, uDir: { value: new Vector2() } }, false);
  private readonly final = fsMaterial(
    FINAL,
    {
      tDiffuse: { value: null },
      tBloomA: { value: null },
      tBloomB: { value: null },
      uStrength: { value: 0.26 },
      uOverdrive: { value: 0 },
      uTime: { value: 0 },
      uAspect: { value: 1 },
    },
    true,
  );

  /** 1 = bloom at ¼ / ⅛ of the frame, 0.5 = half that again (quality ladder). */
  setBloomScale(s: number): void {
    if (s === this.bloomScale) return;
    this.bloomScale = s;
    this.setSize(this.width, this.height);
  }

  override setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    const w1 = Math.max(8, Math.round((width / 4) * this.bloomScale));
    const h1 = Math.max(8, Math.round((height / 4) * this.bloomScale));
    this.a1.setSize(w1, h1);
    this.b1.setSize(w1, h1);
    this.a2.setSize(Math.max(4, w1 >> 1), Math.max(4, h1 >> 1));
    this.b2.setSize(Math.max(4, w1 >> 1), Math.max(4, h1 >> 1));
    (this.final.uniforms.uAspect as { value: number }).value = width / Math.max(1, height);
  }

  private draw(renderer: WebGLRenderer, mat: ShaderMaterial, to: WebGLRenderTarget | null): void {
    renderer.setRenderTarget(to);
    this.quad.material = mat;
    this.quad.render(renderer);
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const bloom = this.bloomEnabled && this.strength > 0.001;
    if (bloom) {
      const pu = this.pre.uniforms;
      pu.tDiffuse.value = readBuffer.texture;
      (pu.uTexel.value as Vector2).set(1 / readBuffer.width, 1 / readBuffer.height);
      pu.uThreshold.value = this.threshold;
      pu.uKnee.value = this.knee;
      this.draw(renderer, this.pre, this.a1);
      const bu = this.blur.uniforms;
      const dir = bu.uDir.value as Vector2;
      bu.tDiffuse.value = this.a1.texture;
      dir.set(1 / this.a1.width, 0);
      this.draw(renderer, this.blur, this.b1);
      bu.tDiffuse.value = this.b1.texture;
      dir.set(0, 1 / this.a1.height);
      this.draw(renderer, this.blur, this.a1);
      // Second, wider level: downsample the first while blurring.
      bu.tDiffuse.value = this.a1.texture;
      dir.set(1.5 / this.a2.width, 0);
      this.draw(renderer, this.blur, this.b2);
      bu.tDiffuse.value = this.b2.texture;
      dir.set(0, 1.5 / this.a2.height);
      this.draw(renderer, this.blur, this.a2);
    }
    const fu = this.final.uniforms;
    fu.tDiffuse.value = readBuffer.texture;
    fu.tBloomA.value = this.a1.texture;
    fu.tBloomB.value = this.a2.texture;
    fu.uStrength.value = bloom ? this.strength : 0;
    fu.uOverdrive.value = this.overdrive;
    fu.uTime.value = this.time;
    this.draw(renderer, this.final, this.renderToScreen ? null : writeBuffer);
  }

  override dispose(): void {
    for (const t of [this.a1, this.b1, this.a2, this.b2]) t.dispose();
    for (const m of [this.pre, this.blur, this.final]) m.dispose();
    this.quad.dispose();
  }
}
