import { BackSide, Mesh, ShaderMaterial, SphereGeometry, Vector3, type Camera } from 'three';
import type { BiomePalette } from '../config/Palettes';

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize( position );
  vec4 p = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w; // pin to far plane
}
`;

const FRAG = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uBottom;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform float uTime;
uniform float uStars;
uniform float uClouds;
uniform float uSunSize;
uniform float uGrid;
varying vec3 vDir;

float hash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float vnoise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hash( i ), hash( i + vec2( 1, 0 ) ), u.x ), mix( hash( i + vec2( 0, 1 ) ), hash( i + vec2( 1, 1 ) ), u.x ), u.y );
}
float fbm( vec2 p ) {
  float v = 0.0, a = 0.5;
  for ( int i = 0; i < 5; i++ ) { v += a * vnoise( p ); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}

void main() {
  vec3 d = normalize( vDir );
  float h = d.y;
  vec3 col = h > 0.0
    ? mix( uHorizon, uTop, pow( smoothstep( 0.0, 0.6, h ), 0.7 ) )
    : mix( uHorizon, uBottom, smoothstep( 0.0, -0.3, h ) );

  vec3 sd = normalize( uSunDir );
  float s = max( dot( d, sd ), 0.0 );
  // Warm glow around the sun, broad haze along the horizon
  col += uSun * pow( s, 6.0 ) * 0.3;
  col += uSun * smoothstep( 0.18, 0.0, abs( h ) ) * 0.12;

  // Stylised clouds: fbm on a plane above the camera, soft-thresholded, lit from the sun side.
  if ( h > 0.01 && uClouds > 0.001 ) {
    vec2 cp = d.xz / ( h + 0.08 ) * 0.55 + vec2( uTime * 0.012, uTime * 0.004 );
    float n = fbm( cp );
    float n2 = fbm( cp + sd.xz * 0.09 );
    float mask = smoothstep( 0.5, 0.62, n ) * smoothstep( 0.015, 0.1, h ) * ( 1.0 - smoothstep( 0.32, 0.6, h ) );
    float lit = clamp( 0.5 + ( n - n2 ) * 6.0, 0.0, 1.0 );
    vec3 cc = mix( uCloudShade, uCloudLit, lit );
    cc += uSun * pow( s, 4.0 ) * 0.35 * lit;
    col = mix( col, cc, mask * 0.92 * uClouds );
  }

  // Sun disc (drawn over clouds a little so it reads through them)
  float disc = 1.0 - 0.0025 * uSunSize * uSunSize;
  // Disc stays just under the bloom knee so it never floods the frame.
  col = mix( col, uSun * 1.05, smoothstep( disc, disc + 0.001, s ) );
  col += uSun * pow( s, 60.0 / max( uSunSize, 0.3 ) ) * 0.16 * uSunSize;

  // Stars: a few at dusk, a full field at night.
  if ( h > 0.12 && uStars > 0.001 ) {
    vec2 g = floor( vec2( atan( d.z, d.x ) * 140.0, h * 160.0 ) );
    float r = hash( g );
    float tw = 0.6 + 0.4 * sin( uTime * 2.0 + r * 40.0 );
    float th = mix( 0.998, 0.985, uStars );
    col += step( th, r ) * smoothstep( 0.12, 0.6, h ) * 0.8 * tw * uStars;
  }

  // Synthwave grid on the void below the horizon (Maglev Core).
  if ( h < -0.005 && uGrid > 0.001 ) {
    vec2 gp = d.xz / ( -h ) * 4.0 + vec2( 0.0, uTime * 6.0 );
    vec2 gl = abs( fract( gp ) - 0.5 );
    float line = smoothstep( 0.47, 0.5, max( gl.x, gl.y ) );
    float fade = smoothstep( -0.005, -0.06, h ) * ( 1.0 - smoothstep( -0.2, -0.45, h ) );
    col += vec3( 0.3, 0.95, 1.2 ) * line * fade * uGrid;
  }

  gl_FragColor = vec4( col, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const _a = new Vector3();
const _b = new Vector3();

export class Sky {
  readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;

  constructor(palette: BiomePalette) {
    this.mat = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: {
        uTop: { value: palette.skyTop.clone() },
        uHorizon: { value: palette.skyHorizon.clone() },
        uBottom: { value: palette.skyBottom.clone() },
        uSun: { value: palette.sun.clone() },
        uSunDir: { value: new Vector3(...palette.sunDir).normalize() },
        uCloudLit: { value: palette.cloudLit.clone() },
        uCloudShade: { value: palette.cloudShade.clone() },
        uTime: { value: 0 },
        uStars: { value: palette.stars },
        uClouds: { value: palette.clouds },
        uSunSize: { value: palette.sunSize },
        uGrid: { value: palette.grid },
      },
    });
    this.mesh = new Mesh(new SphereGeometry(800, 32, 16), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }

  /** Cross-fade between two palettes (biome warp). */
  blend(a: BiomePalette, b: BiomePalette, t: number): void {
    const u = this.mat.uniforms;
    u.uTop.value.copy(a.skyTop).lerp(b.skyTop, t);
    u.uHorizon.value.copy(a.skyHorizon).lerp(b.skyHorizon, t);
    u.uBottom.value.copy(a.skyBottom).lerp(b.skyBottom, t);
    u.uSun.value.copy(a.sun).lerp(b.sun, t);
    u.uCloudLit.value.copy(a.cloudLit).lerp(b.cloudLit, t);
    u.uCloudShade.value.copy(a.cloudShade).lerp(b.cloudShade, t);
    _a.set(...a.sunDir).normalize();
    _b.set(...b.sunDir).normalize();
    u.uSunDir.value.copy(_a).lerp(_b, t).normalize();
    u.uStars.value = a.stars + (b.stars - a.stars) * t;
    u.uClouds.value = a.clouds + (b.clouds - a.clouds) * t;
    u.uSunSize.value = a.sunSize + (b.sunSize - a.sunSize) * t;
    u.uGrid.value = a.grid + (b.grid - a.grid) * t;
  }

  update(camera: Camera, time: number): void {
    this.mesh.position.copy(camera.position);
    this.mat.uniforms.uTime.value = time;
  }
}
