import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, Vector3 } from 'three'
import { AU } from '@/core/constants'
import { eclipseLightCpu } from '@/core/eclipse/eclipseMath'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { Scenarios } from '@/config/scenarios'
import { Actor } from '@/core/models/Actor'
import { midbandParamsOf } from '@/core/terrain/midbandParams'
import { basinBands, sampleBasins } from '@/core/terrain/proceduralBasins'
import { terrainClassOf } from '@/core/terrain/terrainClass'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { atmospherePose, atmosphereViews, coursePose, flightSurface, routes } from './flightCourse'

const meter = toThreeJSUnits(0.001)
const ground = (dir: Vector3) => (1735970 + 500 * dir.y - 20 * dir.x) * meter
const altitude = (p: Vector3) => (p.length() - ground(p.clone().normalize())) / meter

describe('Interactive terrain flight', () => {
  it('frames both haze crescents and the four Galilean auroras in Jupiter’s shadow', () => {
    expect(atmosphereViews.map(view => view.id)).toEqual([
      'pluto/haze', 'triton/haze', 'io/aurora', 'europa/aurora', 'ganymede/aurora', 'callisto/aurora'
    ])
    const jupiter = Actor.find(10)!
    const sun = Actor.find(4)!
    for (const view of atmosphereViews) {
      const body = Actor.query().where({ name: view.body }).first()!
      const radius = body.physicalObject!.getAttribute('radius')!
      const center = new Vector3(1100, 3, 900)
      for (const aspect of [0.55, 1.6]) {
        const camera = new PerspectiveCamera(50, aspect)
        const { eye, up } = atmospherePose(view, center, radius, camera)
        const offset = eye.sub(center)
        const phase = offset.angleTo(center.clone().negate()) * 180 / Math.PI
        expect(phase).toBeCloseTo(view.phase, 6)
        expect(up.dot(offset)).toBeCloseTo(0, 6)
        const extent = Math.asin(toThreeJSUnits(radius) / offset.length())
        expect(extent).toBeLessThan(Math.atan(Math.tan(25 * Math.PI / 180) * Math.min(aspect, 1)))
      }
      if (view.id.endsWith('/haze')) {
        expect(view.phase).toBeGreaterThan(145)
        continue
      }
      const position = (model: Actor) => new KeplerianModel(model).getStateByEpoch(view.epoch).position.multiplyScalar(AU)
      const moon = position(body)
      const star = position(sun).sub(position(jupiter)).sub(moon)
      // Уменьшаем диск Юпитера на радиус спутника, чтобы проверить запас по краю тени.
      expect(eclipseLightCpu([0, 0, 0], star.toArray(), sun.physicalObject!.getAttribute('radius')!, [{
        center: moon.negate().toArray(), radius: jupiter.physicalObject!.getAttribute('radius')! - radius
      }]), view.id).toEqual([0, 0, 0])
    }
  })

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
          const bands = basinBands(params.basinSeed!, params.landform, params.surfaceAge)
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
    ['europa/conamara', 9.7, 87.3],
    ['mercury/pit', -77.89, -71.52],
    ['mercury/north', 87.74, 34.26],
    ['venus/maxwell', 64.8, -179.2],
    ['earth/everest', 27.98, -93.08],
    ['ceres/ahuna', -10.42, -43.9],
    ['ceres/occator', 19.82, -120.68],
    ['io/peak', -38.34, -94.42],
    ['mimas/peak', -1.2, 62.97],
    ['enceladus/meridian', 62.09, 0.044],
    ['callisto/asgard', 31, 40.5],
    ['triton/terrain', -19.4, -81.67]
  ] as const)('aims %s at the landmark in the local map\'s east-positive coordinates', (id, lat, lon) => {
    const route = routes.find((r) => r.id === id)!
    expect(route).toBeDefined()
    const { target } = coursePose(route, ground)
    const n = target.normalize()
    expect(Math.asin(n.y) * 180 / Math.PI).toBeCloseTo(lat, 6)
    expect(Math.atan2(n.z, -n.x) * 180 / Math.PI).toBeCloseTo(lon, 6)
  })

  it.each([
    ['earth/pass', 1100, 9],
    ['venus/low', 650, 14],
    ['venus/ground', 11, 12],
    ['venus/cliff', 65, 15],
    ['ceres/low', 475, 10],
    ['ceres/ground', 13, 12],
    ['ceres/cliff', 100, 30]
  ] as const)('replays the audit framing on %s', (id, height, pitch) => {
    const view = routes.find(r => r.id === id)!
    expect(view, id).toBeDefined()
    expect(view.pitch).toBe(pitch)
    expect(altitude(coursePose(view, ground).eye)).toBeCloseTo(height, 4)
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

  it.each(['mars', 'moon', 'io', 'mercury', 'venus', 'ceres'])('descends smoothly on %s and stays above the ground', (key) => {
    for (const site of ['low', 'ground', 'cliff']) {
      const id = key + '/' + site
      expect(routes.find(r => r.id === id)?.body.toLowerCase(), id).toBe(key)
    }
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
