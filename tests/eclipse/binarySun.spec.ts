import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Color, Group, LOD, Mesh, PerspectiveCamera, Texture, Vector3 } from 'three'
import { EclipseSystem, type EclipseBodyNode } from '@/core/eclipse/EclipseSystem'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { captureAtmosphereFrame } from '@/core/graphic/effects/atmosphere/atmosphereFrame'
import { AtmosphereEffect } from '@/core/graphic/effects/atmosphere/AtmosphereEffect'
import { Actor } from '@/core/models/Actor'
import { fromAstronomicalUnits, toThreeJSUnits as km } from '@/core/helpers/scaling'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { readRenderingData } from '@/core/helpers/renderingData'
import { SphereSurfaceMaterial } from '@/core/materials/SphereSurfaceMaterial'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { FakePlanet } from '@/core/renderables/utils/FakePlanet'
import { PlaceholderTexture } from '@/core/textures/PlaceholderTexture'
import type { AtmosphereConfig } from '@/core/renderables/Atmosphere/AtmosphereConfig'

// The placeholder swatch requires a 2D context, which jsdom cannot create.
beforeEach(() => {
  vi.spyOn(PlaceholderTexture, 'get').mockReturnValue(new Texture())
})
afterEach(() => { vi.restoreAllMocks() })

function node(id: number) {
  return Object.assign(new Group(), { model: Actor.find(id)!, renderable: null })
}

function setup() {
  const registry = new AtmosphereRegistry()
  const system = new EclipseSystem(registry)
  const first = node(60), second = node(61)
  const model = Actor.find(62)!
  const material = new SphereSurfaceMaterial(model)
  const surface = new Mesh(undefined, material)
  const sprite = new FakePlanet(model, { height: 900 })
  const planet: EclipseBodyNode = Object.assign(new Group(), { model, renderable: surface })
  planet.add(new LOD().addLevel(surface).addLevel(sprite, 1))
  const center = planet.position.set(km(200000000), 0, 0)
  first.position.copy(center).add(new Vector3(0, km(200000000), 0))
  second.position.copy(center).add(new Vector3(km(200000000), 0, 0))
  registry.register({
    actorId: 75, bodyActorId: 62, name: 'Tatooine', object: surface, ready: true, generation: 0,
    config: readRenderingData<AtmosphereConfig>(Actor.find(75)!)!, lut: {} as never
  })
  system.register(planet)
  system.setBinaryStars(first, second)
  system.update()
  return { system, planet, sprite, registry, first, second, surface, u: material.uniforms }
}

const luma = (c: Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b

describe('Tatooine illumination from the two moving stars', () => {
  it('resolves both eclipse orders along the catalogue orbits and preserves the unobscured flux', () => {
    const { planet, first, second, sprite, u, system } = setup()
    const move = (days: number) => {
      for (const body of [planet, first, second]) {
        const orbit = new KeplerianModel(body.model)
        body.position.copy(orbit.getStateByEpoch(2451545 + days).position).multiplyScalar(fromAstronomicalUnits(1))
      }
      system.update()
      return sprite.binarySun!
    }
    const separated = move(13.115)
    const separation = separated.primaryDirection.angleTo(separated.secondaryDirection) * 180 / Math.PI
    expect(separation).toBeCloseTo(12.798, 3)
    expect(sprite.eclipseLight.equals(separated.primaryLight)).toBe(true)
    expect(separated.secondaryEclipse.equals(separated.secondaryLight)).toBe(true)
    // Both conjunctions are well within the inner contact, including the parallax across the planet.
    const total = move(201.554645)
    expect(u.uSecondaryCount.value).toBe(1)
    expect(luma(total.secondaryEclipse)).toBe(0)
    expect(sprite.eclipseLight.equals(total.primaryLight)).toBe(true)
    const annular = move(1200.622988)
    expect(u.uEclipseCount.value).toBe(1)
    expect(luma(sprite.eclipseLight) / luma(annular.primaryLight)).toBeCloseTo(0.292, 3)
    expect(annular.secondaryEclipse.equals(annular.secondaryLight)).toBe(true)
    move(13.115)
    expect(u.uSecondaryCount.value + u.uEclipseCount.value).toBe(0)
  })

  it('leaves the other planets of the same system on their existing single-light materials', () => {
    const { system } = setup()
    for (const id of [63, 64]) {
      const other = node(id)
      const material = new SphereSurfaceMaterial(other.model)
      const mesh = new Mesh(undefined, material)
      other.add(mesh)
      other.position.set(km(200000000), 0, km(id * 1e6))
      system.register(Object.assign(other, { renderable: mesh }))
      system.update()
      expect(material.defines.USE_BINARY_SUN).toBeUndefined()
      expect(material.uniforms.uSecondaryStar).toBeUndefined()
      expect(material.uniforms.uEclipseStar.value.equals(other.position.clone().negate())).toBe(true)
    }
  })

  it('uses the star nodes, keeps local axes through rotation, and refreshes a replacement surface', () => {
    const { u, first, second, planet, surface, system } = setup()
    expect(u.lightPosition.value.toArray()).toEqual(first.position.toArray())
    expect(u.uEclipseStar.value.toArray()).toEqual([0, km(200000000), 0])
    expect(u.uSecondaryStar.value.toArray()).toEqual([km(200000000), 0, 0])
    expect(u.uSecondaryStarRadius.value).toBeCloseTo(km(556800), 8)
    const replacement = new Mesh(undefined, new TerrainMaterial(planet.model))
    planet.remove(surface.parent!)
    planet.add(replacement)
    planet.renderable = replacement
    replacement.rotation.z = Math.PI / 2
    second.position.x += km(20000000)
    system.update()
    const v = replacement.material.uniforms
    expect(v.uEclipseStar.value.x).toBeCloseTo(km(200000000), 7)
    expect(v.uSecondaryStar.value.y).toBeCloseTo(-km(220000000), 7)
  })

  it('uses distinct spectra and inverse-square relative power with stable combined daylight', () => {
    const { u, second, system } = setup()
    const a = u.uPrimaryLight?.value as Color, b = u.uSecondaryLight?.value as Color
    expect(a).toBeDefined()
    expect(b.r / b.b).toBeGreaterThan(2 * a.r / a.b)
    expect(luma(a)).toBeGreaterThan(luma(b))
    expect(luma(a) + luma(b)).toBeCloseTo(1, 6)
    const ratio = luma(b) / luma(a)
    second.position.x += km(200000000)
    system.update()
    expect(luma(b) / luma(a)).toBeCloseTo(ratio / 4, 7)
  })

  it('eclipses each star independently and never treats the far star as the foreground disc', () => {
    const { system, planet, first, second, u, registry } = setup()
    const moon = node(65)
    moon.position.copy(planet.position)
    moon.position.y += km(80000)
    system.register(moon)
    system.update()
    expect(u.uEclipseCount.value).toBe(1)
    expect(u.uSecondaryCount.value).toBe(0)
    moon.position.y = -km(80000)
    second.position.copy(first.position)
    second.position.y *= 0.8
    system.update()
    expect(u.uSecondaryCount.value).toBe(0)
    expect(u.uEclipseCount.value).toBe(1)
    expect(u.uEclipseOccluders.value[0].w).toBeCloseTo(km(556800), 7)
    second.position.y = km(245000000)
    system.update()
    expect(u.uEclipseCount.value).toBe(0)
    expect(u.uSecondaryCount.value).toBe(1)
    expect(u.uSecondaryOccluders.value[0].w).toBeCloseTo(km(835200), 7)
    expect(registry.get(75)!.eclipse!.binary!.secondary.occluders[0].w).toBeCloseTo(835200, 6)
  })

  it('distinguishes the two phases on the distant point, including total occultation of the faint star', () => {
    const { system, first, second, sprite, planet } = setup()
    const camera = new PerspectiveCamera()
    // View the companion at 45° and the primary at 135°. At 90° the
    // primary would still supply over half the light even from this side.
    camera.position.copy(planet.position).add(new Vector3(1000, -1000, 0))
    sprite.updateView(camera)
    const warm = sprite.material.color.clone()
    camera.position.copy(planet.position).add(new Vector3(-1000, 1000, 0))
    sprite.updateView(camera)
    const bright = sprite.material.color.clone()
    expect(warm.r / warm.b).toBeGreaterThan(1.5 * bright.r / bright.b)
    expect(luma(warm)).toBeLessThan(luma(bright))
    second.position.copy(planet.position)
    second.position.y = km(300000000)
    camera.position.copy(first.position)
    system.update()
    sprite.updateView(camera)
    const covered = sprite.material.color.clone()
    expect(covered.r / covered.b).toBeLessThan(bright.r / bright.b)
  })

  it('clears both illumination and secondary occluders when the scene is released', () => {
    const { system, planet, first, second, u, registry } = setup()
    second.position.copy(first.position)
    second.position.y += km(30000000)
    system.update()
    expect(u.uSecondaryCount?.value).toBe(1)
    system.clear()
    system.register(planet)
    system.update()
    expect(u.lightPosition.value.length()).toBe(0)
    expect(u.uSecondaryCount.value).toBe(0)
    expect(u.uSecondaryStarRadius.value).toBe(0)
    expect(u.uPrimaryLight.value.toArray()).toEqual([1, 1, 1])
    expect(u.uSecondaryLight.value.toArray()).toEqual([0, 0, 0])
    expect(registry.get(75)!.eclipse!.binary).toBeUndefined()
  })

  it('keeps the air and ground in sync in world kilometres without rotating the sky with the ground', () => {
    const { system, surface, registry, planet, u } = setup()
    surface.rotation.x = Math.PI / 3
    surface.updateWorldMatrix(true, false)
    system.update()
    const camera = new PerspectiveCamera()
    camera.position.copy(planet.position)
    camera.updateMatrixWorld()
    const shot = captureAtmosphereFrame(camera, registry, 1)
    expect(shot.slots[0].sunDirection.toArray()).toEqual([0, 1, 0])
    const effect = new AtmosphereEffect(camera, registry)
    effect.update({} as never, {} as never)
    const value = (key: string) => effect.uniforms.get('uSlot0_' + key)!.value
    expect(value('secondaryStar').x).toBeCloseTo(200000000, 4)
    expect(value('secondaryStarRadius')).toBeCloseTo(556800, 6)
    expect(value('primaryLight').toArray()).toEqual(u.uPrimaryLight.value.toArray())
    expect(value('secondaryLight').toArray()).toEqual(u.uSecondaryLight.value.toArray())
    system.clear()
    system.register(planet)
    system.update()
    effect.update({} as never, {} as never)
    expect(value('secondaryStarRadius')).toBe(0)
    effect.dispose()
  })
})
