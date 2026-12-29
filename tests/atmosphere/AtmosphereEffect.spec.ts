import { Object3D, PerspectiveCamera, Texture, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three'
import { EffectAttribute } from 'postprocessing'
import { AtmosphereEffect } from '@/core/graphic/effects/atmosphere/AtmosphereEffect'
import { ATMOSPHERE_SLOTS, slotUniformName } from '@/core/graphic/effects/atmosphere/atmosphereSlotShader'
import { AtmosphereRegistry, AtmosphereEntry } from '@/core/services/AtmosphereRegistry'
import { AtmosphereConfig, EMPTY_LAYER, expLayer } from '@/core/renderables/Atmosphere/AtmosphereConfig'
import { SpaceScale } from '@/core/constants'
import { captureAtmosphereFrame } from '@/core/graphic/effects/atmosphere/atmosphereFrame'
import type { SceneCloudOutput } from '@/core/clouds/takram/SceneCloudBackend'

function config(bottom: number, top: number): AtmosphereConfig {
  return {
    solarIrradiance: [1.474, 1.8504, 1.91198],
    sunAngularRadius: 0.004,
    bottomRadius: bottom,
    topRadius: top,
    rayleighDensity: [EMPTY_LAYER, expLayer(8)],
    rayleighScattering: [0.005802, 0.013558, 0.0331],
    mieDensity: [EMPTY_LAYER, expLayer(1.2)],
    mieScattering: [0.003996, 0.003996, 0.003996],
    mieExtinction: [0.00444, 0.00444, 0.00444],
    miePhaseFunctionG: 0.8,
    absorptionDensity: [EMPTY_LAYER, EMPTY_LAYER],
    absorptionExtinction: [0, 0, 0],
    groundAlbedo: [0.1, 0.1, 0.1],
    muSMin: -0.2,
    exposure: 1.4,
    hdrKnee: 0.5
  }
}

function entry(actorId: number, positionKm: Vector3, bottom: number, top: number): AtmosphereEntry {
  const object = new Object3D()
  object.position.copy(positionKm).multiplyScalar(SpaceScale)
  object.updateMatrixWorld(true)
  return {
    actorId,
    generation: 0,
    ready: true,
    name: `A${actorId}`,
    object,
    config: config(bottom, top),
    lut: { transmittance: new Texture(), scattering: new Texture(), irradiance: new Texture() }
  }
}

function cameraAtOrigin(): PerspectiveCamera {
  const camera = new PerspectiveCamera(50, 1, 1e-6, 1e12)
  camera.updateMatrixWorld(true)
  camera.updateProjectionMatrix()
  return camera
}

const renderer = {} as WebGLRenderer
const buffer = {} as WebGLRenderTarget

describe('AtmosphereEffect', () => {
  it('привязывает слои к датуму Плутона и убирает их при смене атмосферы', () => {
    const registry = new AtmosphereRegistry()
    const ice = entry(169, new Vector3(0, 0, -4000), 1179, 1528)
    ice.config.terrainFloorMeters = -9300
    ice.config.hazeLayerSpacingKm = 12
    registry.register(ice)
    const effect = new AtmosphereEffect(cameraAtOrigin(), registry)
    effect.update(renderer, buffer)
    const layers = () => effect.uniforms.get(slotUniformName(0, 'hazeLayers'))?.value.toArray()
    expect(layers()).toEqual([1188.3, 12])
    registry.unregister(ice.actorId)
    registry.register(entry(170, new Vector3(0, 0, -5000), 1352, 1492))
    effect.update(renderer, buffer)
    expect(layers()).toEqual([0, 0])
    effect.dispose()
  })

  it('меняет градиент дымки при смене сезона в системе полюса тела', () => {
    const registry = new AtmosphereRegistry()
    const body = entry(53, new Vector3(0, 0, -18000), 2575, 2875)
    body.config.seasonalHaze = 0.2
    registry.register(body)
    const effect = new AtmosphereEffect(cameraAtOrigin(), registry)
    const season = (tilt: number): number => {
      body.object.rotation.x = tilt
      body.object.updateMatrixWorld(true)
      effect.update(renderer, buffer)
      return effect.uniforms.get(slotUniformName(0, 'hazePole'))!.value.w
    }
    expect(season(0)).toEqual(0)
    expect(season(0.5)).toBeCloseTo(-season(-0.5))
    const frame = captureAtmosphereFrame(cameraAtOrigin(), registry, 1)
    expect(frame.slots[0].hazePole).toBeDefined()
    expect(Object.isFrozen(frame.slots[0].hazePole)).toBe(true)
    expect(Math.abs(season(0.5))).toBeCloseTo(0.2)
    body.config.seasonalHaze = undefined
    expect(season(0.5)).toEqual(0)
    effect.dispose()
  })

  it('передаёт наклонённый полюс эллипсоида и сбрасывает его при переиспользовании слота', () => {
    const registry = new AtmosphereRegistry()
    const giant = entry(17, new Vector3(0, 0, -180000), 58000, 59500)
    giant.figure = { x: 0.035, y: -0.07, z: 0.035 }
    giant.object.rotation.z = Math.PI / 2
    giant.object.updateMatrixWorld(true)
    registry.register(giant)
    const effect = new AtmosphereEffect(cameraAtOrigin(), registry)
    effect.update(renderer, buffer)
    const axes = effect.uniforms.get(slotUniformName(0, 'figure'))!.value
    expect(axes.x ** 2 + axes.w).toBeCloseTo(Math.exp(0.07))
    expect(axes.y).toBeCloseTo(0)
    expect(axes.w).toBeCloseTo(Math.exp(-0.035))
    registry.unregister(giant.actorId)
    registry.register(entry(14, new Vector3(0, 0, -30000), 6371, 6471))
    effect.update(renderer, buffer)
    expect(axes.toArray()).toEqual([0, 0, 0, 1])
    effect.dispose()
  })

  it('behind-camera atmospheres cannot displace the visible shell from the limited slots', () => {
    const registry = new AtmosphereRegistry()
    for (let i = 0; i < ATMOSPHERE_SLOTS; i++) {
      registry.register(entry(i, new Vector3(0, 0, 10000 + i * 1000), 6000, 6100))
    }
    const visible = entry(10, new Vector3(0, 0, -50000), 6000, 6100)
    registry.register(visible)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const effect = new AtmosphereEffect(cameraAtOrigin(), registry)
      effect.update(renderer, buffer)
      expect(effect.slotCount).toBe(1)
      expect(effect.uniforms.get(slotUniformName(0, 'transmittance'))!.value).toBe(visible.lut.transmittance)
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('keeps a sphere intersecting the screen edge, discards a fully offscreen sphere', () => {
    const registry = new AtmosphereRegistry()
    const edge = entry(1, new Vector3(5000, 0, -10000), 900, 1000)
    registry.register(edge)
    registry.register(entry(2, new Vector3(8000, 0, -10000), 900, 1000))
    const effect = new AtmosphereEffect(cameraAtOrigin(), registry)
    effect.update(renderer, buffer)
    expect(effect.slotCount).toBe(1)
    expect(effect.uniforms.get(slotUniformName(0, 'transmittance'))!.value).toBe(edge.lut.transmittance)
  })

  it('retains a containing shell even if its center is behind the camera and its near plane is outside', () => {
    const registry = new AtmosphereRegistry()
    registry.register(entry(1, new Vector3(0, 0, 5000), 6000, 6420))
    const camera = cameraAtOrigin()
    camera.near = 20000 * SpaceScale
    camera.updateProjectionMatrix()
    const effect = new AtmosphereEffect(camera, registry)
    effect.update(renderer, buffer)
    expect(effect.slotCount).toBe(1)
  })

  it('releases slot LUT references when camera rotation moves a shell out of view', () => {
    const registry = new AtmosphereRegistry()
    registry.register(entry(1, new Vector3(0, 0, -50000), 6000, 6100))
    const camera = cameraAtOrigin()
    const effect = new AtmosphereEffect(camera, registry)
    effect.update(renderer, buffer)
    expect(effect.slotCount).toBe(1)
    camera.rotation.y = Math.PI
    camera.updateMatrixWorld(true)
    effect.update(renderer, buffer)
    expect(effect.slotCount).toBe(0)
    expect(effect.uniforms.get(slotUniformName(0, 'transmittance'))!.value).toBeNull()
  })

  it('binds an overlay only to the captured ready slot and rejects serial, generation and removal changes', () => {
    const registry = new AtmosphereRegistry()
    const atmosphere = entry(1, new Vector3(0, 0, -10000), 6360, 6420)
    registry.register(atmosphere)
    const camera = cameraAtOrigin(),
      effect = new AtmosphereEffect(camera, registry)
    const snapshot = captureAtmosphereFrame(camera, registry, 42)
    const overlay = new Texture()
    const output = {
      frame: { serial: 42 },
      atmosphereActorId: 1,
      atmosphereGeneration: atmosphere.generation,
      overlay
    } as SceneCloudOutput
    effect.setFrame(snapshot)
    effect.setCloudOverlay(output)
    effect.update(renderer, buffer)
    expect(effect.uniforms.get('sceneCloudSlot')!.value).toBe(0)
    expect(effect.uniforms.get('sceneCloudOverlay')!.value).toBe(overlay)
    effect.setCloudOverlay({ ...output, frame: { ...output.frame, serial: 41 } })
    effect.update(renderer, buffer)
    expect(effect.uniforms.get('sceneCloudSlot')!.value).toBe(-1)
    effect.setCloudOverlay(output)
    registry.markPending(1)
    effect.update(renderer, buffer)
    expect(effect.uniforms.get('sceneCloudSlot')!.value).toBe(-1)
    expect(effect.uniforms.get('uCount')!.value).toBe(0)
    registry.markReady(1)
    effect.setFrame(captureAtmosphereFrame(camera, registry, 42))
    effect.update(renderer, buffer)
    expect(effect.uniforms.get('sceneCloudSlot')!.value).toBe(-1)
    effect.setCloudOverlay({ ...output, atmosphereGeneration: atmosphere.generation })
    effect.update(renderer, buffer)
    expect(effect.uniforms.get('sceneCloudSlot')!.value).toBe(0)
    registry.unregister(1)
    effect.update(renderer, buffer)
    expect(effect.uniforms.get('sceneCloudSlot')!.value).toBe(-1)
    expect(effect.uniforms.get(slotUniformName(0, 'transmittance'))!.value).toBeNull()
    effect.dispose()
    overlay.dispose()
  })
  it('suppresses cloud overlay in atmosphere debug views with a diagnostic reason', () => {
    const registry = new AtmosphereRegistry(),
      camera = cameraAtOrigin()
    const atmosphere = entry(1, new Vector3(0, 0, -10000), 6360, 6420)
    registry.register(atmosphere)
    const effect = new AtmosphereEffect(camera, registry, { debugView: 1 })
    effect.setFrame(captureAtmosphereFrame(camera, registry, 7))
    effect.setCloudOverlay({
      frame: { serial: 7 },
      atmosphereActorId: 1,
      atmosphereGeneration: atmosphere.generation,
      overlay: new Texture()
    } as SceneCloudOutput)
    effect.update(renderer, buffer)
    expect(effect.uniforms.get('sceneCloudSlot')!.value).toBe(-1)
    expect(effect.cloudFallbackReason).toBe('atmosphere-debug-view')
    effect.dispose()
  })
  it('атрибут DEPTH и K троек сэмплеров в юниформах', () => {
    const effect = new AtmosphereEffect(cameraAtOrigin(), new AtmosphereRegistry())
    expect(effect.getAttributes() & EffectAttribute.DEPTH).toBeTruthy()
    for (let i = 0; i < ATMOSPHERE_SLOTS; i++) {
      expect(effect.uniforms.has(slotUniformName(i, 'transmittance'))).toBe(true)
      expect(effect.uniforms.has(slotUniformName(i, 'scattering'))).toBe(true)
      expect(effect.uniforms.has(slotUniformName(i, 'irradiance'))).toBe(true)
    }
  })

  it('пустой реестр → uCount = 0', () => {
    const effect = new AtmosphereEffect(cameraAtOrigin(), new AtmosphereRegistry())
    effect.update(renderer, buffer)
    expect(effect.uniforms.get('uCount')!.value).toBe(0)
    expect(effect.slotCount).toBe(0)
  })

  it('одна атмосфера: центр в км относительно камеры, sunDir к нулю, LUT в слоте 0', () => {
    const registry = new AtmosphereRegistry()
    const e = entry(1, new Vector3(0, 0, -50000), 6360, 6420)
    registry.register(e)
    const effect = new AtmosphereEffect(cameraAtOrigin(), registry)
    effect.update(renderer, buffer)

    expect(effect.uniforms.get('uCount')!.value).toBe(1)
    const center = effect.uniforms.get(slotUniformName(0, 'center'))!.value as Vector3
    expect(center.z).toBeCloseTo(-50000, 3)
    const sunDir = effect.uniforms.get(slotUniformName(0, 'sunDir'))!.value as Vector3
    expect(sunDir.z).toBeCloseTo(1, 9) // от центра (0,0,−50000) к нулю
    expect(effect.uniforms.get(slotUniformName(0, 'transmittance'))!.value).toBe(e.lut.transmittance)
    expect(effect.uniforms.get(slotUniformName(0, 'top_radius'))!.value).toBe(6420)
    expect(effect.uniforms.get(slotUniformName(0, 'exposure'))!.value).toBe(1.4)
    expect(effect.uniforms.get(slotUniformName(0, 'hdrKnee'))!.value).toBe(0.5)
  })

  // Аналитический диск снят: импостор звезды уже проходит через T эффекта
  it('юниформа размера диска солнца нет ни в одном слоте', () => {
    const effect = new AtmosphereEffect(cameraAtOrigin(), new AtmosphereRegistry())
    for (let i = 0; i < ATMOSPHERE_SLOTS; i++) {
      expect(effect.uniforms.has(slotUniformName(i, 'sunSize'))).toBe(false)
    }
  })

  it('камера вне нуля: sunDir считается от МИРОВОГО центра, center — относительно камеры', () => {
    const registry = new AtmosphereRegistry()
    registry.register(entry(1, new Vector3(0, 0, -50000), 6360, 6420))
    const camera = new PerspectiveCamera(50, 1, 1e-6, 1e12)
    camera.position.set(10000 * SpaceScale, 0, 0)
    camera.updateMatrixWorld(true)
    camera.updateProjectionMatrix()
    const effect = new AtmosphereEffect(camera, registry)
    effect.update(renderer, buffer)

    // Звезда в мировом нуле: от центра (0,0,−50000) на неё смотрит (0,0,1)
    const sunDir = effect.uniforms.get(slotUniformName(0, 'sunDir'))!.value as Vector3
    expect(sunDir.x).toBeCloseTo(0, 9)
    expect(sunDir.z).toBeCloseTo(1, 9)
    // Центр оболочки остаётся в осях камеры
    const center = effect.uniforms.get(slotUniformName(0, 'center'))!.value as Vector3
    expect(center.x).toBeCloseTo(-10000, 3)
    expect(center.z).toBeCloseTo(-50000, 3)
  })

  it('две атмосферы: дальняя в слоте 0, ближняя в слоте 1', () => {
    const registry = new AtmosphereRegistry()
    registry.register(entry(1, new Vector3(0, 0, -10000), 2575, 2875))
    registry.register(entry(2, new Vector3(0, 0, -90000), 58232, 58632))
    const effect = new AtmosphereEffect(cameraAtOrigin(), registry)
    effect.update(renderer, buffer)
    expect(effect.uniforms.get('uCount')!.value).toBe(2)
    expect(effect.uniforms.get(slotUniformName(0, 'top_radius'))!.value).toBe(58632)
    expect(effect.uniforms.get(slotUniformName(1, 'top_radius'))!.value).toBe(2875)
  })

  it('сверх K — предупреждение один раз, uCount = K', () => {
    const registry = new AtmosphereRegistry()
    for (let i = 0; i < ATMOSPHERE_SLOTS + 1; i++) {
      registry.register(entry(i, new Vector3(0, 0, -10000 * (i + 1)), 6000, 6100))
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const effect = new AtmosphereEffect(cameraAtOrigin(), registry)
    effect.update(renderer, buffer)
    effect.update(renderer, buffer)
    expect(effect.uniforms.get('uCount')!.value).toBe(ATMOSPHERE_SLOTS)
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('с орбиты Тритона далёкие оболочки меньше полупикселя не занимают слоты до увеличения', () => {
    const registry = new AtmosphereRegistry()
    registry.register(entry(170, new Vector3(0, 0, -4500), 1352, 1492))
    registry.register(entry(52, new Vector3(0, 0, -355000), 24622, 25000))
    registry.register(entry(49, new Vector3(0, 0, -4e9), 69911, 70100))
    registry.register(entry(50, new Vector3(0, 0, -4.5e9), 58232, 58632))
    const camera = cameraAtOrigin()
    const frame = () => captureAtmosphereFrame(camera, registry, 1, 0, 800)
    expect(frame().slots.map(slot => slot.entry.actorId)).toEqual([52, 170])
    expect(frame().dropped).toHaveLength(0)
    camera.zoom = 100
    camera.updateProjectionMatrix()
    expect(frame().slots.map(slot => slot.entry.actorId)).toEqual([49, 52, 170])
    expect(frame().dropped.map(body => body.actorId)).toEqual([50])
  })

  it('пустые слоты не держат LUT ушедшего сценария', () => {
    const registry = new AtmosphereRegistry()
    registry.register(entry(1, new Vector3(0, 0, -10000), 2575, 2875))
    registry.register(entry(2, new Vector3(0, 0, -90000), 58232, 58632))
    const effect = new AtmosphereEffect(cameraAtOrigin(), registry)
    effect.update(renderer, buffer)
    expect(effect.uniforms.get(slotUniformName(1, 'transmittance'))!.value).not.toBeNull()

    registry.unregister(1)
    effect.update(renderer, buffer)
    expect(effect.uniforms.get('uCount')!.value).toBe(1)
    expect(effect.uniforms.get(slotUniformName(1, 'transmittance'))!.value).toBeNull()
    expect(effect.uniforms.get(slotUniformName(1, 'scattering'))!.value).toBeNull()
    expect(effect.uniforms.get(slotUniformName(1, 'irradiance'))!.value).toBeNull()
  })

  it('матрицы камеры и лог-фактор обновляются из камеры', () => {
    const camera = cameraAtOrigin()
    const effect = new AtmosphereEffect(camera, new AtmosphereRegistry())
    effect.update(renderer, buffer)
    expect(effect.uniforms.get('uLogFarFactor')!.value).toBeCloseTo(Math.log2(camera.far + 1), 9)
    expect(effect.uniforms.get('uInverseSpaceScale')!.value).toBeCloseTo(1 / SpaceScale, 6)
    expect(effect.uniforms.get('uProjectionInverse')!.value).toBe(camera.projectionMatrixInverse)
    expect(effect.uniforms.get('uCameraWorldMatrix')!.value).toBe(camera.matrixWorld)
  })

  it('корректирует смешанные пиксели горизонта только при рендере с MSAA', () => {
    const effect = new AtmosphereEffect(cameraAtOrigin(), new AtmosphereRegistry())
    const target = new WebGLRenderTarget(1, 1, { samples: 4 })
    try {
      effect.update(renderer, target)
      expect(effect.uniforms.get('uResolveHorizon')?.value).toBe(true)
      target.samples = 0
      effect.update(renderer, target)
      expect(effect.uniforms.get('uResolveHorizon')?.value).toBe(false)
    } finally {
      target.dispose()
      effect.dispose()
    }
  })

  it('dispose эффекта не освобождает LUT — они принадлежат узлу', () => {
    const registry = new AtmosphereRegistry()
    const e = entry(1, new Vector3(0, 0, -50000), 6360, 6420)
    const spy = vi.spyOn(e.lut.transmittance, 'dispose')
    registry.register(e)
    const effect = new AtmosphereEffect(cameraAtOrigin(), registry)
    effect.update(renderer, buffer)
    effect.dispose()
    expect(spy).not.toHaveBeenCalled()
  })

  it('debugView из опций уезжает в uDebugView', () => {
    const effect = new AtmosphereEffect(cameraAtOrigin(), new AtmosphereRegistry(), { debugView: 4 })
    expect(effect.uniforms.get('uDebugView')!.value).toBe(4)
  })
})
