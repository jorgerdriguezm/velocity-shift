import type { Material } from 'three';

/**
 * How far up the hanging tree has woken (Phase 6): the height (m) the wave of new leaves has reached. Far above it, every
 * leaf is exactly where the model has it, so Endless and the home page draw the tree they always did; below the roots, the
 * tree is asleep: bare boughs with a few dry leaves drawn in to them.
 */
export const OPEN = 1e3;
export const ASLEEP = -40;
export const TreeWave = { value: { x: OPEN, y: 0, z: 0, w: 0 } };

/** A leaf material of the tree: it unfurls outward from the bough as the wave passes its height, bright, then its own green. */
export function growing<M extends Material>(m: M): M {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    shader.uniforms.uTree = TreeWave;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uTree;\nvarying float vGrow;\nvarying vec3 vTreeP;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vTreeP = transformed;
        vGrow = smoothstep( 0.0, 8.0, uTree.x - transformed.y + 2.2 * sin( transformed.x * 0.55 ) + 2.2 * sin( transformed.z * 0.6 + 1.0 ) );
        if ( vGrow < 0.9999 ) {
          float out_ = vGrow + 0.55 * vGrow * ( 1.0 - vGrow );
          transformed.xz *= 0.8 + 0.2 * out_;
          transformed.y -= ( 1.0 - out_ ) * 1.1;
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGrow;\nvarying vec3 vTreeP;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        if ( vGrow < 0.9999 ) {
          float gN = cwNoise( vTreeP * 0.75 ) * 0.7 + cwNoise( vTreeP * 2.3 ) * 0.3;
          if ( gN > 0.36 + 0.75 * vGrow ) discard;
          float gL = dot( diffuseColor.rgb, vec3( 0.3, 0.55, 0.15 ) );
          diffuseColor.rgb = mix( vec3( 1.25, 0.92, 0.55 ) * gL, diffuseColor.rgb, smoothstep( 0.05, 0.6, vGrow ) );
          diffuseColor.rgb += vec3( 0.2, 0.26, 0.03 ) * 3.2 * vGrow * ( 1.0 - vGrow );
        }`);
  };
  return m;
}
