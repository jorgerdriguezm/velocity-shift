import { BackSide, Mesh, ShaderMaterial, SphereGeometry, Vector3, type Scene } from 'three';
import { SUN_DIR } from '../render/Renderer';
import { Frame } from './Path';

/**
 * Gradient sky dome: zenith → horizon → the canyon mist below, plus the sun's disc and halo. It is
 * a single shader on a sphere that follows the camera — no texture, no cube map.
 */
export class Sky {
  readonly top = new Vector3(0.1, 0.6, 0.85);
  readonly horizon = new Vector3(0.8, 0.95, 0.9);
  readonly mist = new Vector3(0.95, 0.66, 0.57);
  readonly sun = new Vector3(1, 0.94, 0.76);
  private readonly mesh: Mesh;

  constructor(scene: Scene) {
    const mat = new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      uniforms: {
        uTop: { value: this.top },
        uHorizon: { value: this.horizon },
        uMist: { value: this.mist },
        uSun: { value: this.sun },
        uSunDir: { value: SUN_DIR },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        uniform vec3 uMist;
        uniform vec3 uSun;
        uniform vec3 uSunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize( vDir );
          float up = max( d.y, 0.0 );
          vec3 col = mix( uHorizon, uTop, pow( up, 0.48 ) );
          // A brighter band just above the horizon, as air thickens toward it.
          col = mix( col, uHorizon * 1.06, exp( -up * 14.0 ) * 0.5 );
          col = mix( col, uMist, smoothstep( 0.0, -0.2, d.y ) * 0.9 );
          float s = max( dot( d, uSunDir ), 0.0 );
          col += uSun * ( pow( s, 1200.0 ) * 2.2 + pow( s, 40.0 ) * 0.22 + pow( s, 6.0 ) * 0.12 );
          gl_FragColor = vec4( col, 1.0 );
        }`,
    });
    this.mesh = new Mesh(new SphereGeometry(2200, 24, 14), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.matrixAutoUpdate = false;
    scene.add(this.mesh);
  }

  follow(cam: Vector3): void {
    // The dome is fixed to the world: it turns with the route, so the sun stays where the light comes from.
    this.mesh.matrix.makeRotationY(Frame.th).setPosition(cam.x, cam.y, cam.z);
    this.mesh.matrixWorldNeedsUpdate = true;
  }
}
