import { Vector3, Vector4 } from 'three'
import { SpaceScale } from '@/core/constants'
import { noiseFunctions } from '@/core/materials/shaders/lib/chunks/Noise'
import { terrainCoastFunctions } from '@/core/materials/shaders/lib/chunks/TerrainCoast'
import { createGpuReadback } from '../clouds/earth/gpuTestHarness'

/** A cloud-free patch above the sand. The coarse albedo is constant here. */
export function checkTropicalCoast() {
  const gpu = createGpuReadback()
  try {
    const sample = (forest: boolean, height: number, distance: number) => gpu.run(
      `
        vec3 up = normalize(vec3(1., (gl_FragCoord.xy - 16.) * (18. / 6100000.)));
        vec3 rgb = terrainCoast(vec3(.061, .113, .034), up, altitude, .08, dist, 1.);
        gl_FragColor = vec4(3. * rgb, 1.);
      `,
      `
        ${forest ? '#define USE_RAINFOREST' : ''}
        uniform float altitude, dist;
        const float uBodyRadiusUnits = ${6100 * SpaceScale};
        ${noiseFunctions}
        ${terrainCoastFunctions}
      `,
      {
        uWaterBankColor: { value: new Vector4(.064, .12, .036, 1) },
        uWaterSediment: { value: new Vector4(.24, .20, .14, 1) },
        uWaterAbsorption: { value: new Vector3(.1, .07, .04) },
        altitude: { value: height },
        dist: { value: distance * SpaceScale / 1000 }
      }, 32, 32
    )
    for (const [height, distance] of [[-5, 600], [5100, 600], [70, 80000]]) {
      const current = sample(true, height, distance)
      const control = sample(false, height, distance)
      if (current.some((v, i) => Math.abs(v - control[i]) > 1 / 255))
        throw new Error('Canopy tint reached seabed, highlands or orbit')
    }
    const rgb = sample(true, 70, 600)
    const green = rgb.filter((_, i) => i % 4 === 1).sort((a, b) => a - b)
    const spread = green[920] - green[102]
    if (!(spread > 0.06 && green[0] > 0.04 && green.at(-1)! < 0.85))
      throw new Error(`Lowland canopy contrast ${spread}`)
    return { spread }
  } finally {
    gpu.dispose()
  }
}
