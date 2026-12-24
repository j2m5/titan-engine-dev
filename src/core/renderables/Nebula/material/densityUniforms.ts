import { IUniform, Matrix3, Vector3, Vector4 } from 'three'
import { NEBULA_MAX_LOBES, NEBULA_MORPHOLOGY_IDS, NEBULA_SHAPE_IDS, NebulaParams } from '@/core/renderables/Nebula/NebulaParams'
import { shapeRotationMatrix } from '@/core/renderables/Nebula/fields/NebulaField'
import { hash3 } from '@/core/renderables/Nebula/fields/valueNoise'

function setNoiseOffset(offset: Vector3, seed: number): void {
  // Preserve the original pattern for the default seed.
  if ((seed | 0) === 1337) offset.set(0, 0, 0)
  else offset.set(hash3(1, 0, 0, seed) * 128, hash3(0, 1, 0, seed) * 128, hash3(0, 0, 1, seed) * 128)
}

/**
 * Set the density-FIELD uniforms (boundary / noise / lobes / cavities / Worley) on a
 * uniforms record. Shared by the live raymarch material and the 3D-bake material so
 * the baked field is byte-for-byte the same function as the live one. Excludes
 * march-only uniforms (steps, colours/light, optical coefficients, opacity, time).
 */
export function applyDensityUniforms(u: Record<string, IUniform>, params: NebulaParams): void {
  // Hash on the CPU to keep arbitrary integer seeds out of float32 GLSL math.
  setNoiseOffset(u.uNoiseOffset.value, params.seed)
  setNoiseOffset(u.uDustNoiseOffset.value, params.dust.seed ?? params.seed)
  setNoiseOffset(u.uFilamentOffset.value, (params.noise.filamentSeed ?? params.seed) + 911)
  u.uFilamentFrequency.value = params.noise.filamentFrequency
  u.uFilamentStrength.value = params.noise.filamentStrength
  u.uDustFrequency.value = params.dust.frequency
  u.uDustThreshold.value = params.dust.threshold
  u.uDustContrast.value = params.dust.contrast
  u.uStructureDirection.value.copy(params.structure.direction)
  u.uStructureStretch.value = params.structure.stretch

  // Код берётся из единой таблицы, а не из цепочки тернарников: с пятью формами
  // забытая ветка молча означала бы «эллипсоид»
  u.uShape.value = NEBULA_SHAPE_IDS[params.shape] ?? NEBULA_SHAPE_IDS.ellipsoid
  u.uMorphology.value = NEBULA_MORPHOLOGY_IDS[params.morphology]
  u.uShapeThickness.value = params.shapeThickness
  // Строится тем же выражением, что и в CPU-зеркале: одна функция на обоих
  ;(u.uShapeRotation.value as Matrix3).copy(shapeRotationMatrix(params.shapeRotation))
  u.uInvAxis.value.set(
    1 / Math.max(1e-4, params.axisRatios.x),
    1 / Math.max(1e-4, params.axisRatios.y),
    1 / Math.max(1e-4, params.axisRatios.z)
  )
  u.uEdgeFalloff.value = params.edgeFalloff
  u.uOctaves.value = params.noise.octaves
  u.uFrequency.value = params.noise.frequency
  u.uLacunarity.value = params.noise.lacunarity
  u.uGain.value = params.noise.gain
  u.uWarpStrength.value = params.noise.warpStrength
  u.uBoundaryWarp.value = params.noise.boundaryWarp
  u.uRidged.value = params.noise.ridged
  u.uContrast.value = params.noise.contrast
  u.uWorleyStrength.value = params.noise.worleyStrength

  const lobeData = u.uLobeData.value as Vector4[]
  const lobeWeight = u.uLobeWeight.value as number[]
  const cavData = u.uCavityData.value as Vector4[]
  const cavStrength = u.uCavityStrength.value as number[]

  const { lobes, cavities } = params
  u.uLobeCount.value = Math.min(lobes.length, NEBULA_MAX_LOBES)
  u.uCavityCount.value = Math.min(cavities.length, NEBULA_MAX_LOBES)

  for (let i = 0; i < NEBULA_MAX_LOBES; i++) {
    const lobe = lobes[i]
    if (lobe) {
      lobeData[i].set(lobe.center.x, lobe.center.y, lobe.center.z, lobe.radius)
      lobeWeight[i] = lobe.weight
    } else {
      lobeData[i].set(0, 0, 0, 1)
      lobeWeight[i] = 0
    }

    const cav = cavities[i]
    if (cav) {
      cavData[i].set(cav.center.x, cav.center.y, cav.center.z, cav.radius)
      cavStrength[i] = cav.strength
    } else {
      cavData[i].set(0, 0, 0, 1)
      cavStrength[i] = 0
    }
  }
}
