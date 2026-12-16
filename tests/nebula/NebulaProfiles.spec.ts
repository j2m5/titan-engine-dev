import { RenderingObjects } from '@storage/database'
import { nebulaParamsFromData, type NebulaRenderingData } from '@/core/renderables/Nebula/NebulaRenderingData'

const profile = (id: number) => nebulaParamsFromData(RenderingObjects.find(row => row.id === id)!.data as NebulaRenderingData)

it.each([
  [70, 5.2, 2.6], [72, 4.8, 3.7], [74, 4, 2.3],
  [91, 4.6, 3.2], [108, 4.8, 3.2], [114, 6.4, 2.7]
])('keeps the selected gas and dust scales for nebula %i, with finer independent filaments', (id, gas, dust) => {
  const params = profile(id)
  expect(params.noise.frequency).toBe(gas)
  expect(params.dust.frequency).toBe(dust)
  expect(params.noise.filamentFrequency).toBeGreaterThan(gas)
  expect(params.noise.filamentStrength).toBeGreaterThan(0)
  expect(params.quality.adaptive).toBe(true)
  expect(params.quality.deferBelowPx).toBe(0)
})

it('prepares Alkaid immediately and defers only its small flanking clouds', () => {
  for (const id of [109, 110]) expect(profile(id).quality.deferBelowPx).toBeGreaterThan(1)
  expect(profile(109).noise.filamentFrequency).not.toBe(profile(110).noise.filamentFrequency)
  expect(profile(117).noise.filamentStrength).toBe(0)
})
