import { DataTexture, NearestFilter, NearestMipmapNearestFilter, RepeatWrapping, Vector2, Vector3 } from 'three'
import { sceneCloudMapGLSL } from '@/core/clouds/receivers/sceneCloudMapShader'
import { createGpuReadback } from '../earth/gpuTestHarness'

export function checkFarMapSeam(check: (ok: boolean, label: string) => void): void {
  const gpu = createGpuReadback()
  const white = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  white.needsUpdate = true
  const mips = new DataTexture(new Uint8Array(64 * 32 * 4), 64, 32)
  mips.mipmaps = Array.from({ length: 7 }, (_, level) => {
    const width = Math.max(1, 64 >> level),
      height = Math.max(1, 32 >> level)
    return { width, height, data: new Uint8Array(width * height * 4).fill(level === 0 ? 255 : 0) }
  })
  mips.wrapS = RepeatWrapping
  mips.magFilter = NearestFilter
  mips.minFilter = NearestMipmapNearestFilter
  mips.needsUpdate = true
  try {
    for (const sampler of ['coverage', 'color'])
      for (const longitude of [0, 0.5])
        for (const footprint of [0.008, 0.04]) {
          const pixels = gpu.run(
            `float phi = PI2 * ((gl_FragCoord.x - 1.) * footprint + longitude) - sceneCloudLongitudeOffset;
             vec3 dir = vec3(-cos(phi), 0., sin(phi));
             gl_FragColor = vec4(sceneCloudFarComposite(vec3(0.), -dir, dir, dir), 1.);`,
            `#define SCENE_CLOUD_FAR_MAP 1
             #define SCENE_CLOUD_FAR_COLOR 1
             const float PI = 3.141592653589793, PI2 = 6.283185307179586, uBodyRadiusUnits = 1.;
             uniform float footprint, longitude;
             float eclipseLight(vec3 p) { return 1.; }
             ${sceneCloudMapGLSL}`,
            {
              footprint: { value: footprint },
              longitude: { value: longitude },
              sceneCloudLongitudeOffset: { value: 0.23 },
              sceneCloudFarEnabled: { value: true },
              sceneCloudMappedColor: { value: true },
              sceneCloudColorStrength: { value: 1 },
              sceneCloudMap: { value: sampler === 'coverage' ? mips : white },
              sceneCloudColorMap: { value: sampler === 'color' ? mips : white },
              sceneCloudInputRange: { value: new Vector2(0, 1) },
              sceneCloudExponent: { value: 1 },
              sceneCloudLightColor: { value: new Vector3(1, 1, 1) }
            },
            4,
            2
          )
          const expected = footprint * 64 < 1 ? 1 : 0
          check(
            pixels.every((v, i) => i % 4 === 3 || v === expected),
            `far mip ${sampler} at ${longitude}, footprint ${footprint}: ${pixels[0]}`
          )
        }
  } finally {
    white.dispose()
    mips.dispose()
    gpu.dispose()
  }
}
