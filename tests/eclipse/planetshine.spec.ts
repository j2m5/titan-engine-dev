import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Color, Group, LOD, Mesh, PerspectiveCamera, Texture, Vector4 } from 'three'
import { EclipseSystem } from '@/core/eclipse/EclipseSystem'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { SphereSurfaceMaterial } from '@/core/materials/SphereSurfaceMaterial'
import { Actor } from '@/core/models/Actor'
import { FakePlanet } from '@/core/renderables/utils/FakePlanet'
import { PlaceholderTexture } from '@/core/textures/PlaceholderTexture'

// jsdom has no 2D context for the shared missing-texture swatch.
beforeEach(() => {
  vi.spyOn(PlaceholderTexture, 'get').mockReturnValue(new Texture())
})
afterEach(() => { vi.restoreAllMocks() })

// A full primary lies beyond the moon as seen from the star at the origin.
function pair(planet: number, moon: number) {
  const system = new EclipseSystem()
  const primary = Object.assign(new Group(), { model: Actor.find(planet)!, renderable: null })
  const model = Actor.find(moon)!
  const material = new SphereSurfaceMaterial(model)
  const surface = new Mesh(undefined, material)
  const receiver = Object.assign(new Group(), { model, renderable: surface })
  receiver.add(surface)
  primary.position.x = toThreeJSUnits(1e9)
  const distance = toThreeJSUnits(400000)
  receiver.position.x = primary.position.x - distance
  // Receiver first, so registering a child cannot depend on scene traversal order.
  system.register(receiver)
  system.register(primary)
  system.update()
  return {
    system, primary, receiver, surface, distance, material,
    light: material.uniforms.uPlanetshineLight?.value as Color,
    source: material.uniforms.uPlanetshineSource?.value as Vector4
  }
}

function luma(c: Color): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
}

describe('reflected light of the orbital primary', () => {
  it('lights the correct moon even when the primary is not a solar occluder', () => {
    const { material, source, light, distance } = pair(11, 25)
    expect(material.uniforms.uEclipseCount.value).toBe(0)
    expect(source).toBeDefined()
    expect(source.x).toBeCloseTo(distance, 8)
    expect(source.w).toBeCloseTo(toThreeJSUnits(58232), 8)
    expect(light.r).toBeGreaterThan(light.g)
    expect(light.g).toBeGreaterThan(light.b)
    expect(luma(light)).toBeCloseTo(0.47 * (58232 / 400000) ** 2, 8)
  })

  it('follows Lambert phase, projected area and the current body rotation each frame', () => {
    const { primary, receiver, surface, system, light, source, distance } = pair(10, 21)
    expect(light).toBeDefined()
    const full = luma(light)
    receiver.position.x -= distance
    system.update()
    expect(luma(light) / full).toBeCloseTo(0.25, 6)
    receiver.position.copy(primary.position)
    receiver.position.y -= distance
    surface.rotation.z = Math.PI / 2
    system.update()
    expect(source.x).toBeCloseTo(distance, 8)
    expect(source.y).toBeCloseTo(0, 8)
    expect(luma(light) / full).toBeCloseTo(1 / Math.PI, 6)
    receiver.position.copy(primary.position)
    receiver.position.x += distance
    system.update()
    expect(luma(light)).toBe(0)
  })

  it.each([[7, 19], [14, 37], [13, 36], [88, 93], [90, 150], [120, 121]])(
    'resolves primary %i for moon %i across barycentres and procedural systems',
    (planet, moon) => {
      const { light } = pair(planet, moon)
      expect(light).toBeDefined()
      expect(luma(light)).toBeGreaterThan(0)
      if (planet === 7 || planet === 13) expect(light.b).toBeGreaterThan(light.r)
    }
  )

  it('clears light on scene change and ignores a different nearby planet', () => {
    const { system, receiver, light, source } = pair(11, 25)
    expect(light).toBeDefined()
    system.clear()
    system.register(receiver)
    const other = Object.assign(new Group(), { model: Actor.find(10)!, renderable: null })
    other.position.copy(receiver.position)
    other.position.x += toThreeJSUnits(150000)
    system.register(other)
    system.update()
    expect(source.w).toBe(0)
    expect(luma(light)).toBe(0)
  })

  it('keeps the planetary tint on the distant sprite, independent of surface rotation and other moons', () => {
    const { system, receiver, surface, primary, distance } = pair(11, 25)
    const sprite = new FakePlanet(receiver.model, { height: 900 })
    receiver.add(new LOD().addLevel(surface).addLevel(sprite, 1))
    const camera = new PerspectiveCamera(50)
    const view = (side: number) => {
      camera.position.copy(receiver.position)
      camera.position.x += side * distance
      sprite.updateView(camera)
      return sprite.material.color.clone()
    }
    const night = view(1)
    const day = view(-1)
    surface.rotation.y = Math.PI
    // Sample a second moon in the shadow of Saturn before the late camera update.
    const other = pair(11, 26).receiver
    other.position.x = primary.position.x + distance
    system.register(other)
    system.update()
    const lit = view(1)
    expect(lit.r / lit.b).toBeGreaterThan(night.r / night.b)
    expect(view(-1).equals(day)).toBe(true)
    system.clear()
    system.register(receiver)
    system.update()
    expect(view(1).equals(night)).toBe(true)
    sprite.material.dispose()
  })

  it('does not light a moon from the dark face of a giant during an off-axis total eclipse', () => {
    const { primary, receiver, system, light, distance } = pair(11, 25)
    receiver.position.copy(primary.position)
    receiver.position.x += distance
    // Inside Saturn's shadow cylinder but well away from its central axis.
    receiver.position.y = toThreeJSUnits(45000)
    system.update()
    expect(luma(light)).toBe(0)
    receiver.position.y = toThreeJSUnits(90000)
    system.update()
    expect(luma(light)).toBeGreaterThan(0)
  })

  it('keeps faint earthshine above the black toe without clipping nearby bright ice', () => {
    // Representative linear diffuse samples of lunar soil and Enceladus ice.
    for (const [planet, moon, albedo] of [[7, 19, 0.17], [11, 25, 0.85]]) {
      const { light, material, primary, receiver, system, distance } = pair(planet, moon)
      const signal = () => luma(light) * albedo * (material.uniforms.uPlanetshineExposure?.value ?? 1)
      const near = signal()
      expect(near).toBeGreaterThan(0.004)
      expect(near).toBeLessThan(0.08)
      receiver.position.x = primary.position.x - distance * 100
      system.update()
      expect(signal()).toBeLessThan(near * 0.1)
      receiver.position.copy(primary.position)
      system.update()
      expect(signal()).toBe(0)
    }
  })

  it('retains the dark lunar maria under a gibbous Earth', () => {
    const { primary, receiver, system, light, material, distance } = pair(7, 19)
    receiver.position.copy(primary.position)
    receiver.position.x -= 0.8 * distance
    receiver.position.y += 0.6 * distance
    system.update()
    // At default grading, the first visible contrasts in dark soil need about 0.006 linear.
    const signal = 0.12 * luma(light) * material.uniforms.uPlanetshineExposure.value
    expect(signal).toBeGreaterThan(0.006)
    expect(signal).toBeLessThan(0.018)
  })

  it('uses the same bounded reflected colour for the ground and the live Yavin IV cloud frame', () => {
    const { material, light, receiver, system, primary } = pair(82, 83)
    const settings = material.sceneCloudReceiver.getLightSettings!()
    const old = settings.planetshine
    expect(old).toBeDefined()
    expect(light.r).toBeGreaterThan(light.g)
    expect(light.r).toBeLessThan(1.8 * luma(light))
    const expected = light.r * material.uniforms.uPlanetshineExposure.value
    receiver.position.copy(primary.position)
    system.update()
    expect(old!.light.r).toBeCloseTo(expected, 7)
    expect(material.sceneCloudReceiver.getLightSettings!().planetshine).toBeUndefined()
  })
})
