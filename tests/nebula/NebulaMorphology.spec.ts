import { RenderingObjects } from '@storage/database'
import { mergeNebulaParams } from '@/core/renderables/Nebula/NebulaParams'
import { nebulaDataProblems } from '@/core/renderables/Nebula/nebulaDataProblems'
import { nebulaParamsFromData, type NebulaRenderingData } from '@/core/renderables/Nebula/NebulaRenderingData'
import { applyDensityUniforms } from '@/core/renderables/Nebula/material/densityUniforms'
import { createNebulaUniforms } from '@/core/renderables/Nebula/material/shader/raymarch.template'
import { NebulaRaymarchMaterial } from '@/core/renderables/Nebula/material/NebulaRaymarchMaterial'

it('preserves the original diffuse field for existing data and carries overrides across partial merges', () => {
  const legacy = nebulaParamsFromData({ preset: 'emission', shape: 'shell' })
  expect(legacy.morphology).toBe('diffuse')
  const shock = mergeNebulaParams({ morphology: 'shock' }, legacy)
  expect(mergeNebulaParams({ density: 0.1 }, shock).morphology).toBe('shock')
  expect(legacy.morphology).toBe('diffuse')
  for (const morphology of ['unknown', 'constructor', null, 2]) {
    expect(nebulaDataProblems({ size: 10, morphology })).toEqual([expect.stringContaining('morphology')])
  }
})

it('selects the same distinct morphology for the volume and the density bake in each scene', () => {
  const profiles = new Map<string, number>()
  const actors = [
    [100, 'filamentary'], [109, 'ionized'], [112, 'ionized'], [115, 'ionized'], [118, 'filamentary'],
    [136, 'filamentary'], [137, 'filamentary'], [138, 'filamentary'], [143, 'shock'], [146, 'synchrotron']
  ] as const
  for (const [actorId, profile] of actors) {
    const data = RenderingObjects.find(row => row.actorId === actorId)!.data
    expect(nebulaDataProblems(data)).toEqual([])
    const params = nebulaParamsFromData(data as NebulaRenderingData)
    expect(params.morphology, String(actorId)).toBe(profile)
    const uniforms = createNebulaUniforms()
    applyDensityUniforms(uniforms, params)
    const volume = new NebulaRaymarchMaterial(params)
    try {
      const code = uniforms.uMorphology.value
      expect(code).toBeGreaterThan(0)
      expect(code).toBe(profiles.get(profile) ?? code)
      expect(volume.uniforms.uMorphology.value).toBe(code)
      profiles.set(profile, code)
    } finally { volume.dispose() }
  }
  expect(new Set(profiles.values()).size).toBe(4)
})
