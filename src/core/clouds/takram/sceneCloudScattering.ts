import { replaceExactlyOnce } from '@/core/clouds/appearance/cloudAppearanceShader'

// A broken bank below a continuous deck also sees diffuse light from
// above. The per-profile mask is a constant, including zero on open skies.
export const deckWeightGLSL = 'min(1., dot(cloudDeckMask, media.weight + .78 * step(vec4(height), minLayerHeights)))'

/** Local light redistribution for the volumetric forms. The weather, shadow
 * density, eclipse visibility and Beer–Lambert transmittance are unchanged. */
export function adaptSceneCloudScattering(shader: string, sceneReference: boolean): string {
  // The scene-reference source normalizes the unshadowed phase out of
  // direct light. The physical source already has a forward peak.
  const forward = sceneReference ? 2.8 : 0.55
  return replaceExactlyOnce(
    shader,
    /#ifdef POWDER\s+radiance \*= 1\.0 - powderScale [^;]+;\s+#endif \/\/ POWDER/g,
    `// Compare the integrated sun path with a homogeneous cell. A fall
      // in density along the ray exposes a lit face of the cloud.
      float localTau = media.extinction * sunRayDistance;
      float sunFace = (localTau - opticalDepth) / (.32 + localTau + opticalDepth);
      float openSky = 1. / (1. + 1.8 * opticalDepth);
      float heightLight = smoothstep(.54, .93, skyGradient);
      float fill = mix(.44, 1.26, heightLight) * mix(.62, 1.32, openSky);
      vec3 diffuse = mix(vec3(.78, .88, 1.), vec3(1.), openSky) * fill * (1. + .57 * sunFace);
      ${sceneReference ? `diffuse = mix(diffuse, vec3(1.,.96,.89), .74 * ${deckWeightGLSL} * (1.-openSky));` : ''}
      // A bounded forward lobe is strongest at optically thin edges.
      float lobe = 1. / (1. + 12. * max(0., 1. - cosTheta));
      float rim = ${forward} * lobe * lobe * openSky * openSky;
      #ifdef POWDER
      // Powder depends on optical thickness, not the unit of length.
      float depth = media.extinction * dot(cloudThickness, media.weight);
      diffuse *= 1. - powderScale * exp(-.82 * depth);
      #endif
      radiance *= diffuse + rim;`,
    'scene cloud',
    'local scattering'
  )
}
