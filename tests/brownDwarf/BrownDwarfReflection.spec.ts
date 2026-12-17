import '@/core/framework/TitanThree'
import { type Color, PerspectiveCamera, Scene, Vector3, type WebGLRenderer } from 'three'
import { Scenarios } from '@/config/scenarios'
import { scenarioContext } from '@/core/scenario/ScenarioContext'
import { RenderableFactory } from '@/core/renderables/RenderableFactory'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { SceneManager } from '@/core/services/SceneManager'
import { fromAstronomicalUnits } from '@/core/helpers/scaling'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { Actor } from '@/core/models/Actor'
import { BrownDwarf } from '@/core/renderables/BrownDwarf/BrownDwarf'
import { BrownDwarfImpostor } from '@/core/renderables/BrownDwarf/BrownDwarfImpostor'
import { BrownDwarfMaterial } from '@/core/renderables/BrownDwarf/BrownDwarfMaterial'
import { BROWN_DWARF_DEFAULTS } from '@/core/renderables/BrownDwarf/BrownDwarfParameters'

describe('видимый свет коричневых карликов', () => {
  it('подавляет собственное свечение всех слоёв ниже 1000 K', () => {
    const disks = [102, 163, 165].map(id => new BrownDwarf(Actor.find(id)!))
    try {
      for (const key of ['uColorHot', 'uColorHotDeep', 'uColorCloud', 'uColorCloudHigh']) {
        const [warm, cold, colder] = disks.map(body => (body.material.uniforms[key].value as Color).r)

        expect(warm).toBeGreaterThan(0.01)
        expect(cold).toBeLessThan(warm * 1e-4)
        expect(colder).toBeLessThan(cold * 1e-4)
      }
      for (const disk of disks) expect(disk.material.uniforms.uLightDirection.value.length()).toBe(0)
    } finally {
      disks.forEach(body => body.dispose())
    }
  })

  it('при одной температуре тип меняет толщу и отражение в облаках и просветах', () => {
    const materials = (['L7.5', 'T0.5', 'T8', 'Y0.5'] as const).map(spectralType =>
      new BrownDwarfMaterial({ ...BROWN_DWARF_DEFAULTS, spectralType, temperature: 800 }))
    try {
      const [l, transition, t, y] = materials.map(m => m.uniforms)
      expect(l.uOpticalDepth.value).toBeGreaterThan(t.uOpticalDepth.value)
      expect(transition.uOpticalDepth.value).toBeGreaterThan(t.uOpticalDepth.value)
      expect(l.uCloudAlbedo.value.r).toBeGreaterThan(l.uCloudAlbedo.value.b)
      expect(t.uGapAlbedo.value.b).toBeGreaterThan(t.uGapAlbedo.value.r)
      expect(y.uCloudAlbedo.value.b).toBeGreaterThan(t.uCloudAlbedo.value.b)
      expect(y.uGapAlbedo.value.g).toBeGreaterThan(t.uGapAlbedo.value.g)
    } finally {
      materials.forEach(m => m.dispose())
    }
  })

  it.each([16, 17])('в сцене %i цвет и направление света следуют за звездой на орбите', (id) => {
    const scene = new Scene()
    const camera = new PerspectiveCamera()
    const renderer = { domElement: { width: 1280, height: 720 } } as WebGLRenderer
    const factory = new RenderableFactory(renderer, {} as never, new AtmosphereRegistry(), new DepthVolumeRegistry())
    const manager = new SceneManager({ add() {}, dispose() {} } as never, { showOrbitLines: false } as never, scene, factory)
    const previous = scenarioContext.current
    scenarioContext.set(Scenarios.find(s => s.id === id)!)
    try {
      const { target, light } = manager.initialize()!
      const body = (target as DynamicNode).renderable as BrownDwarf
      const orbit = body.model.orbit!
      const sample = (fraction: number) => {
        const epoch = orbit.getAttribute('epoch', 0) + fraction * orbit.getAttribute('period', 0)
        manager.update({ camera, epoch, elapsed: 0, delta: 0 })
        scene.updateMatrixWorld(true)
        body.onBeforeRender(renderer, scene, camera, body.geometry, body.material, null as never)
        const { uLightDirection, uIrradiance } = body.material.uniforms
        const world = uLightDirection.value.clone().transformDirection(body.matrixWorld)
        const toStar = light!.getWorldPosition(new Vector3()).sub(target.getWorldPosition(new Vector3()))
        expect(world.dot(toStar.normalize())).toBeCloseTo(1)
        return uIrradiance.value.clone() as Color
      }
      const near = sample(0)
      const far = sample(0.5)
      const e = orbit.getAttribute('eccentricity', 0)
      expect(near.r / far.r).toBeCloseTo(((1 + e) / (1 - e)) ** 2)
      if (id === 16) expect(near.r).toBeGreaterThan(near.b)
      else expect(near.b).toBeGreaterThan(near.r)
    } finally {
      manager.dispose()
      scenarioContext.set(previous)
    }
  })

  it('оба уровня детализации учитывают вращение, смещение и удаление светила', () => {
    const camera = new PerspectiveCamera()
    const scene = new Scene()
    const renderer = { domElement: { height: 800 } } as WebGLRenderer
    const body = new BrownDwarf(Actor.find(163)!)
    const star = new DynamicNode(Actor.find(166)!)
    body.setIlluminator(star, 1400)
    body.position.set(1e6, -2e6, 3e6)
    const impostor = new BrownDwarfImpostor(body, renderer)
    try {
      camera.position.x = 5
      scene.add(body, impostor, star)
      impostor.updateView(camera)
      let intensity = 0
      for (const [i, mesh] of [body, impostor].entries()) {
        const direction = new Vector3(i, 0, 1 - i)
        star.position.copy(body.position).addScaledVector(direction, fromAstronomicalUnits(30 * (i + 1)))
        body.rotation.y = (i + 1) * Math.PI / 2
        scene.updateMatrixWorld(true)
        mesh.onBeforeRender(renderer, scene, camera, mesh.geometry, mesh.material, null as never)
        const local: Vector3 = mesh.material.uniforms.uLightDirection.value
        const world = local.clone().applyQuaternion(body.quaternion)
        expect(world.distanceTo(direction)).toBeLessThan(1e-6)
        const flux: Color = mesh.material.uniforms.uIrradiance.value
        expect(flux.r).toBeGreaterThan(flux.b)
        if (i === 0) intensity = flux.r
        else expect(flux.r).toBeCloseTo(intensity / 4, 6)
      }
      star.position.copy(body.position)
      scene.updateMatrixWorld(true)
      body.onBeforeRender(renderer, scene, camera, body.geometry, body.material, null as never)
      expect(body.material.uniforms.uIrradiance.value.r).toBe(0)
    } finally {
      body.dispose()
      impostor.geometry.dispose()
      impostor.material.dispose()
    }
  })
})
