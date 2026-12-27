import { Color } from 'three'
import { RingDustVolume } from '@/core/renderables/DetailedRingStreamingSystem/dust/RingDustVolume'
import { installRingDustDebug } from '@/core/renderables/DetailedRingStreamingSystem/dust/RingDustDebug'

const makeVolume = () =>
  new RingDustVolume({
    innerRadius: 70,
    outerRadius: 140,
    dustScaleHeight: 0.5,
    dustDensity: 0.01,
    dustColor: new Color(0x9b968c),
    anglePower: 2,
    nearFade: 20,
    maxSteps: 16,
    planetRadius: 0
  })

// Минимальный стаб uniforms материала камней
const makeRockUniforms = () => ({ uDustDensity: { value: 0.02 } })

describe('installRingDustDebug', () => {
  let remove: () => void
  afterEach(() => {
    remove()
    expect(window.__titanRingDust).toBeUndefined()
  })

  it('вешает хендл на window и переключает debug-режим объёма', () => {
    const volume = makeVolume()
    remove = installRingDustDebug({ volume, rockUniforms: [makeRockUniforms()] })
    window.__titanRingDust!.setDebugMode(3)
    expect(volume.dustMaterial.uniforms.uDustDebugMode.value).toBe(3)
  })

  it('kill-switch объёма скрывает mesh, не трогая камни', () => {
    const volume = makeVolume()
    const rocks = makeRockUniforms()
    remove = installRingDustDebug({ volume, rockUniforms: [rocks] })
    window.__titanRingDust!.setVolumeEnabled(false)
    expect(volume.visible).toBe(false)
    expect(rocks.uDustDensity.value).toBe(0.02)
  })

  it('kill-switch фога камней зануляет и восстанавливает плотность', () => {
    const volume = makeVolume()
    const rocks = makeRockUniforms()
    remove = installRingDustDebug({ volume, rockUniforms: [rocks] })
    window.__titanRingDust!.setRockFogEnabled(false)
    expect(rocks.uDustDensity.value).toBe(0)
    window.__titanRingDust!.setRockFogEnabled(true)
    expect(rocks.uDustDensity.value).toBe(0.02)
  })

  it('подстройка плотности при выключенном тумане применяется к камням только при его включении', () => {
    const volume = makeVolume()
    const rocks = makeRockUniforms()
    remove = installRingDustDebug({ volume, rockUniforms: [rocks] })
    const debug = window.__titanRingDust!
    debug.setRockFogEnabled(false)
    debug.set({ density: 0.05 })
    expect(volume.dustMaterial.uniforms.uDustDensity.value).toBe(0.05)
    expect(rocks.uDustDensity.value).toBe(0)
    debug.setRockFogEnabled(true)
    expect(rocks.uDustDensity.value).toBe(0.05)
  })
})
