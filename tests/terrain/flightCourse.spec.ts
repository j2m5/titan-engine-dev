import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { Scenarios } from '@/config/scenarios'
import { Actor } from '@/core/models/Actor'
import { midbandParamsOf } from '@/core/terrain/midbandParams'
import { basinBands, sampleBasins } from '@/core/terrain/proceduralBasins'
import { terrainClassOf } from '@/core/terrain/terrainClass'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { coursePose, flightSurface, routes } from './flightCourse'

const meter = toThreeJSUnits(0.001)
const ground = (dir: Vector3) => (1735970 + 500 * dir.y - 20 * dir.x) * meter
const altitude = (p: Vector3) => (p.length() - ground(p.clone().normalize())) / meter

describe('Interactive terrain flight', () => {
  it.each([
    ['Earth', 'earth', 1], ['Yavin IV', 'yavin-iv', 80], ['Titan', 'titan', 1]
  ] as const)('starts %s flights above the liquid surface in the correct system', (body, key, rootId) => {
    const actor = Actor.query().where({ name: body }).first()!
    const radiusKm = actor.physicalObject!.getAttribute('radius')!
    const params = midbandParamsOf(actor)
    const water = toThreeJSUnits(radiusKm + params.waterLevelMeters! / 1000)
    const surface = (n: Vector3) => flightSurface({ radiusKm, midbandParams: params, surfaceRadiusUnits: () => water - 400 * meter }, n)
    for (const id of ['low', 'shore', 'descent']) {
      const route = routes.find(r => r.id === key + '/' + id)!
      expect(route, key + '/' + id).toBeDefined()
      expect(route.rootId ?? 1).toBe(rootId)
      expect(route.body).toBe(body)
      const { eye } = coursePose(route, surface, 1)
      if (id === 'descent') expect(route.duration).toBeGreaterThan(10)
      expect((eye.length() - water) / meter).toBeCloseTo(id === 'descent' ? 50 : route.height, 4)
    }
    const equator = new Vector3(1, 0, 0)
    const land = { radiusKm, midbandParams: params, surfaceRadiusUnits: () => water + 300 * meter }
    expect(flightSurface(land, equator)).toBe(land.surfaceRadiusUnits())
    if (body === 'Titan') expect(surface(equator)).toBeLessThan(water)
  })

  it('visits the procedural worlds from orbit to ground and aims the basin views at real depressions', () => {
    const roots = new Set(Scenarios.map((scenario) => scenario.rootId))
    const actors = Actor.all().filter((actor) => midbandParamsOf(actor).basinSeed !== undefined).all()
    expect(actors).toHaveLength(33)
    for (const actor of actors) {
      const body = actor.getAttribute('name')!
      const key = body.toLowerCase().replaceAll(' ', '-')
      let root = actor
      while (root.parent && !roots.has(root.getAttribute('id')!)) root = root.parent
      const params = midbandParamsOf(actor)
      const landmark = params.landform.startsWith('ice-') && params.landform !== 'ice-craters' ? 'rift' : 'basin'
      for (const view of ['orbit', landmark, 'descent', 'low', 'ground', 'cliff']) {
        const path = key + '/' + view
        const r = routes.find((r) => r.id === path)!
        expect(r, path).toBeDefined()
        expect(r.body).toBe(body)
        expect(r.rootId).toBe(root.getAttribute('id'))
        if (view === 'basin') {
          const d = coursePose(r, ground).target.normalize()
          const bands = basinBands(params.basinSeed!, params.landform)
          expect(sampleBasins(bands, d, 0, new Vector3(), new Vector3()), path).toBeLessThan(0)
        }
      }
    }
  })

  it('covers the entire icy catalog with addressable low flights and descents in their own systems', () => {
    const roots = new Set(Scenarios.map((scenario) => scenario.rootId))
    const ice = Actor.all().filter((actor) => terrainClassOf(actor)?.startsWith('ice-') === true).all()
    expect(ice).toHaveLength(31)
    for (const actor of ice) {
      const body = actor.getAttribute('name')!
      const entries = routes.filter((route) => route.body === body)
      expect(entries.length, body).toBeGreaterThanOrEqual(4)
      const slug = body.toLowerCase().replaceAll(' ', '-')
      // Resolve the real scenario through the catalog, including barycentres.
      let root = actor
      while (root.parent && !roots.has(root.getAttribute('id')!)) root = root.parent
      const system = root.getAttribute('id')!
      expect(roots.has(system), body).toBe(true)
      for (const key of ['low', 'ground', 'cliff', 'descent']) {
        const route = entries.find((r) => r.id === slug + '/' + key)!
        expect(route, body + ' ' + key).toBeDefined()
        expect(route.rootId ?? 1).toBe(system)
        expect(route.site.every(Number.isFinite)).toBe(true)
        if (key === 'descent') {
          expect(route.duration).toBeGreaterThan(10)
          expect(altitude(coursePose(route, ground, 1).eye)).toBeLessThan(80)
        }
      }
    }
  })

  it.each([
    ['pluto/sputnik', 19.51, 178.69],
    ['mimas/herschel', -1.38, 68.24],
    ['umbriel/ring', 4.43, -92.78],
    ['europa/conamara', 9.7, 87.3]
  ] as const)('aims %s at the landmark in the local map\'s east-positive coordinates', (id, lat, lon) => {
    const route = routes.find((r) => r.id === id)!
    expect(route).toBeDefined()
    const { target } = coursePose(route, ground)
    const n = target.normalize()
    expect(Math.asin(n.y) * 180 / Math.PI).toBeCloseTo(lat, 6)
    expect(Math.atan2(n.z, -n.x) * 180 / Math.PI).toBeCloseTo(lon, 6)
  })

  it('uses the same east-positive convention as the DEM transects', () => {
    const view = routes.find((r) => r.id === 'moon/tycho')!
    const { target } = coursePose(view, ground)
    const direction = target.clone().normalize()
    expect(altitude(target)).toBeCloseTo(0, 5)
    expect(Math.asin(direction.y) * 180 / Math.PI).toBeCloseTo(-43.3, 5)
    expect(Math.atan2(direction.z, -direction.x) * 180 / Math.PI).toBeCloseTo(-11.22, 5)
  })

  it('offers distinct deep links and finite, upright poses above the surface', () => {
    expect(new Set(routes.map((r) => r.id)).size).toBe(routes.length)
    for (const route of routes) {
      const { eye, target, up } = coursePose(route, ground)
      const aim = target.sub(eye).normalize()
      expect(altitude(eye)).toBeGreaterThan(5)
      expect(up.length()).toBeCloseTo(1, 9)
      expect(up.dot(eye.clone().normalize())).toBeGreaterThan(0.85)
      expect(aim.dot(up)).toBeLessThan(0)
      expect(aim.dot(up)).toBeGreaterThan(-0.99)
    }
  })

  it.each(['mars', 'moon', 'io', 'mercury'])('descends smoothly on %s and stays above the ground', (key) => {
    const orbit = routes.find((r) => r.id === key + '/descent')!
    let previous = 85001
    for (let frame = 0; frame <= 600; frame++) {
      const { eye } = coursePose(orbit, ground, frame / 600)
      const height = altitude(eye)
      expect(height).toBeGreaterThan(previous * 0.97)
      expect(height).toBeLessThan(previous)
      previous = height
    }
    expect(previous).toBeCloseTo(40, 4)
  })

  it.each([
    ['mars/olympus-descent', 400000, 18.03, 226.52],
    ['moon/tycho-descent', 60000, -43.63038, -11.09083]
  ] as const)('follows a great circle and brakes at the landmark on %s', (key, high, lat, lon) => {
    const route = routes.find((r) => r.id === key)!
    expect(route).toBeDefined()
    const start = coursePose(route, ground)
    const end = coursePose(route, ground, 1)
    const normal = new Vector3().crossVectors(start.up, end.up).normalize()
    expect(altitude(start.eye)).toBeGreaterThan(high)
    expect(altitude(end.eye)).toBeCloseTo(50, 5)
    expect(Math.asin(end.up.y) * 180 / Math.PI).toBeCloseTo(lat, 4)
    expect(Math.atan2(end.up.z, -end.up.x) * 180 / Math.PI).toBeCloseTo(lon > 180 ? lon - 360 : lon, 4)
    let previous = start.eye
    for (let frame = 1; frame <= 900; ++frame) {
      const { eye, up } = coursePose(route, ground, frame / 900)
      expect(up.dot(normal)).toBeCloseTo(0, 9)
      expect(eye.distanceTo(end.eye)).toBeLessThan(previous.distanceTo(end.eye))
      expect(altitude(eye)).toBeGreaterThan(49)
      if (frame === 900) expect(eye.distanceTo(previous) / meter).toBeLessThan(0.3)
      previous = eye
    }
  })
})
