import { DataTexture, NearestFilter, NearestMipmapNearestFilter, RepeatWrapping, Vector2, Vector3 } from 'three'
import { eclipseFunctions, eclipseHostFunctions } from '@/core/materials/shaders/lib/chunks/Eclipse'
import { sceneCloudMapGLSL } from '@/core/clouds/receivers/sceneCloudMapShader'
import { createGpuReadback } from '../earth/gpuTestHarness'

export function checkFarMapSeam(check: (ok: boolean, label: string) => void): void {
  const gpu = createGpuReadback()
  // A single, opaque cloud east of longitude zero. Rays from just
  // west of the seam can hit it before leaving the cloud shell.
  const pixels = new Uint8Array(1024 * 4)
  pixels.fill(255, 0, 5 * 4)
  const bank = new DataTexture(pixels, 1024, 1)
  bank.wrapS = RepeatWrapping
  bank.needsUpdate = true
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
    const light = (offset: number, x: number, z: number, height: number, rgb: boolean, eclipse = 1, opacity = 1) =>
      gpu.run(
        `float phi = PI2 * sampleOffset / 1024.;
         vec3 dir = vec3(-cos(phi), 0., sin(phi));
         gl_FragColor = vec4(sceneCloudFarComposite(vec3(.4), -dir, dir, sun), 1.);`,
        `#define SCENE_CLOUD_FAR_MAP 1
         const float PI = 3.141592653589793, PI2 = 6.283185307179586, uBodyRadiusUnits = 1.;
         uniform float sampleOffset, visibility;
         uniform vec3 sun;
         vec3 eclipseLight(vec3 p) { return vec3(visibility); }
         ${sceneCloudMapGLSL}`,
        {
          sceneCloudFarEnabled: { value: true },
          sceneCloudFarOpacity: { value: opacity },
          sceneCloudMap: { value: bank },
          sceneCloudShadowHeightMeters: { value: height },
          sceneCloudDatumRadiusMeters: { value: 1000000 },
          sceneCloudEncoding: { value: rgb ? 1 : 0 },
          sceneCloudInputRange: { value: new Vector2(0, 1) },
          sceneCloudExponent: { value: 1 },
          sceneCloudLambert: { value: 1 },
          sceneCloudAmbient: { value: 0.3 },
          // Keep the sunlit crest inside the range of the RGBA8 readback.
          sceneCloudLightColor: { value: new Vector3(0.75, 0.75, 0.75) },
          sceneCloudColor: { value: new Vector3(1, 1, 1) },
          sun: { value: new Vector3(x, 0, z) },
          visibility: { value: eclipse },
          sampleOffset: { value: offset }
        }
      )[0]
    for (const rgb of [false, true]) {
      const cast = light(-1.5, -1, 1, 15000, rgb)
      check(cast < 0.33 && cast > 0.08, 'Bank casts a penumbra west across longitude zero: ' + cast)
      for (const clear of [
        light(-1.5, -1, 1, 0, rgb),
        light(-1.5, -1, 1, 2500, rgb),
        light(-1.5, -1, -1, 15000, rgb),
        light(-1.5, 1, 1, 15000, rgb),
        light(-1.5, -1, 1, 15000, rgb, 0)
      ])
        check(Math.abs(clear - 0.4) < 0.001, 'No phantom orbital shadow: ' + clear)
      const crest = light(4.5, -1, 1, 15000, rgb)
      check(crest > light(4.5, -1, 1, 0, rgb) + 0.05, 'Highlights face the sun: ' + crest)
      for (const opacity of [0, 0.5]) {
        for (const [offset, full] of [[-1.5, cast], [4.5, crest]]) {
          const faded = light(offset, -1, 1, 15000, rgb, 1, opacity)
          check(Math.abs(faded - (0.4 + (full - 0.4) * opacity)) < 1 / 255, 'Below cloud deck: ' + faded)
        }
      }
      for (const visible of [0, 0.35]) {
        const dark = light(4.5, -1, 1, 15000, rgb, visible)
        check(
          Math.abs(dark - crest * visible) < 1 / 255,
          'Eclipse dims both crest and skylight without opening a hole: ' + dark
        )
        const shade = light(-1.5, -1, 1, 15000, rgb, visible)
        check(
          Math.abs(shade - (0.4 + (cast - 0.4) * visible)) < 1 / 255,
          'Cloud shadow follows the visible sun: ' + shade
        )
      }
      check(Math.abs(light(0.5, -1, 1, 15000, rgb) - light(0.5, -1, 1, 0, rgb)) < 0.001, 'Uniform cover is unchanged')
    }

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
             ${eclipseFunctions}
             ${eclipseHostFunctions}
             ${sceneCloudMapGLSL}`,
            {
              footprint: { value: footprint },
              longitude: { value: longitude },
              sceneCloudEncoding: { value: 0 },
              sceneCloudShadowHeightMeters: { value: 0 },
              sceneCloudLongitudeOffset: { value: 0.23 },
              sceneCloudFarEnabled: { value: true },
              sceneCloudFarOpacity: { value: 1 },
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
    bank.dispose()
    white.dispose()
    mips.dispose()
    gpu.dispose()
  }
}
