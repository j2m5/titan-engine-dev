import { Vector3, Vector4 } from 'three'
import { noiseFunctions } from '@/core/materials/shaders/lib/chunks/Noise'
import { terrainLandformFunctions } from '@/core/materials/shaders/lib/chunks/TerrainLandforms'
import { LANDFORM_ID } from '@/core/terrain/landformProfiles'
import { createGpuReadback } from '../clouds/earth/gpuTestHarness'

/** On a flat plate isolate the basalt tint. Rotating the seed must rotate
 * the flow, and otherwise identical low ground should collect more basalt. */
export function checkVolcanicSurface() {
  const size = 128
  const gpu = createGpuReadback()
  try {
    const sample = (axis: number, height: number) => {
      const field = axis === 0 ? new Vector3(0, 0, 17) : new Vector3(17, 0, 0)
      const pixels = gpu.run(`
        vViewPosition = vec3((gl_FragCoord.xy - 64.0) * 96.0, 17000.0);
        vec3 up = normalize(vec3(vViewPosition.xy, uBodyRadiusUnits));
        vec3 normal = up, color = vec3(0.55);
        float ao = 1.0, rock = 0.0;
        applyTerrainLandforms(normal, color, ao, rock, up, 0.0, 17000.0, vec3(0.0));
        gl_FragColor = vec4(color, ao);
      `, `
        #define USE_BASIN_RELIEF
        ${noiseFunctions}
        uniform vec3 uFieldOffset;
        uniform float vHeightMeters;
        const float uBodyRadiusUnits = 410000.0;
        const vec2 vMidShade = vec2(0.0);
        vec3 vViewPosition;
        ${terrainLandformFunctions}
      `, {
        uFieldOffset: { value: field },
        vHeightMeters: { value: height },
        uLandformMeters: { value: 1 },
        uLandformAxis: { value: new Vector4(0.6, 0, 0.8, LANDFORM_ID.volcanic) }
      }, size, size)
      let mean = 0, dx = 0, dy = 0
      const step = 5
      for (let y = 0; y < size - step; ++y) {
        for (let x = 0; x < size - step; ++x) {
          const i = 4 * (y * size + x) + 1
          mean += pixels[i]
          dx += Math.abs(pixels[i] - pixels[i + 4 * step])
          dy += Math.abs(pixels[i] - pixels[i + 4 * size * step])
        }
      }
      return { light: mean / (size - step) ** 2, ratio: axis === 0 ? dy / dx : dx / dy }
    }
    const checks = [0, 1].map(axis => ({ low: sample(axis, -910), high: sample(axis, 910) }))
    for (const { low, high } of checks) {
      if (!(low.ratio > 1.25 && low.ratio < 6 && low.light > 0.16 && high.light > 1.12 * low.light))
        throw new Error('Volcanic flow direction or elevation response ' + JSON.stringify(checks))
    }
    return checks
  } finally {
    gpu.dispose()
  }
}
