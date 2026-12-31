import { existsSync, readFileSync } from 'node:fs'
import { Vector2, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { Actor } from '@/core/models/Actor'
import { heightPathOf } from '@/core/terrain/heightPath'
import { isIceLandform } from '@/core/terrain/landformProfiles'
import { parseHeightMap } from '@/core/terrain/heightMapFormat'
import { midbandParamsOf } from '@/core/terrain/midbandParams'
import { parseTerrainAux } from '@/core/terrain/terrainAuxFormat'
import { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { coursePose, flightSurface, routes } from './flightCourse'

const read = (file: string): ArrayBuffer => {
  const b = readFileSync(file)
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

const landmarks = [
  {
    actor: 8,
    body: 'mars',
    profiles: [
      { name: 'Olympus Mons', lat: 18.4, lon: 226.0, halfWidth: 3.5, relief: 10000 },
      { name: 'Candor Chasma', lat: -6.53, lon: 289.22, halfWidth: 2.5, relief: 7400 }
    ]
  },
  {
    actor: 19,
    body: 'moon',
    profiles: [
      // LDEM at the two crater meridians spans 4.58 and 3.80 km before the detail pass.
      { name: 'Tycho', lat: -43.3, lon: -11.22, halfWidth: 1.8, relief: 4400, maxRelief: 4850 },
      { name: 'Copernicus', lat: 9.62, lon: -20.08, halfWidth: 1.8, relief: 3600, maxRelief: 4050 }
    ]
  },
  {
    actor: 14,
    body: 'pluto',
    profiles: [
      // The USGS New Horizons profile here spans 1.79 km before filtering the ice floor.
      { name: 'Sputnik Planitia', lat: 19.51, lon: 178.69, halfWidth: 28, relief: 1500, maxRelief: 2050, peakMeters: 60 },
      // The neighbouring meridian crosses the mountains, with a measured 8.01 km range.
      { name: 'Pluto at 163.06° E', lat: 0, lon: 163.06, halfWidth: 28, relief: 7800, maxRelief: 8200, peakMeters: 60 }
    ]
  },
  {
    actor: 17,
    body: 'eris',
    profiles: [
      // Artistic control site, not an observed elevation. The old 20 km profile spanned 5.77 km.
      { name: 'Eris ice hills', lat: -10, lon: 237, halfWidth: 0.5, relief: 1500, maxRelief: 2700, peakMeters: 60 }
    ]
  },
  {
    actor: 21,
    body: 'europa',
    profiles: [
      { name: 'Conamara Chaos', lat: 9.7, lon: 87.3, halfWidth: 6.5, relief: 1400, peakMeters: 140 }
    ]
  }
]

function readMap(path: string) {
  const map = parseHeightMap(read(path + '.raw'))
  if (existsSync(path + '.aux')) map.aux = parseTerrainAux(read(path + '.aux'))
  return map
}

// The real maps are optional in a clean checkout. Use the resource registry
// also for fictional ice worlds that borrow a different body's map.
for (const route of routes.filter((route) => route.approach)) {
  const model = Actor.query().where({ name: route.body }).first()!
  const path = 'storage/images/textures/' + heightPathOf(model)!.replace(/\.raw$/, '')
  it.skipIf(!existsSync(path + '.raw'))(route.id + ' clears the local terrain throughout the descent', () => {
    const current = new TerrainHeightField(
      readMap(path), model.physicalObject!.getAttribute('radius')!, midbandParamsOf(model)
    )
    const meter = toThreeJSUnits(0.001)
    const ground = (dir: Vector3) => flightSurface(current, dir)
    const clearance = (p: Vector3) => (p.length() - ground(p.clone().normalize())) / meter
    const start = coursePose(route, ground).eye
    const longDescent = route.body === 'Mars' || route.body === 'Moon'
    expect(clearance(start)).toBeGreaterThan(longDescent ? 60000 : 15000)
    let minimum = Infinity, previous = start
    for (let i = 1; i <= 1024; ++i) {
      const { eye } = coursePose(route, ground, i / 1024)
      // Also check the chord between frames, where a sharp ridge might
      // penetrate the camera's path even when both endpoints are clear.
      minimum = Math.min(minimum, clearance(eye), clearance(previous.lerp(eye, 0.5)))
      previous = eye
    }
    expect(minimum).toBeGreaterThan(40)
    expect(clearance(previous)).toBeCloseTo(50, 4)
  }, 30000)
}

// Optional 8K maps. IAU centers, east-positive longitudes from the prime meridian.
for (const { actor, body, profiles } of landmarks) {
  const path = `storage/images/textures/planets/${body}/${body}_height`
  describe.skipIf(!existsSync(path + '.raw'))(body + ' geographic landmarks', () => {
    const field = () => {
      const map = readMap(path)
      const model = Actor.find(actor)!
      const radius = model.physicalObject!.getAttribute('radius')!
      const params = midbandParamsOf(model)
      const ice = isIceLandform(params.landform)
      const original = ice ? { ...params, bedrockStrength: 0 } : params
      return {
        current: new TerrainHeightField(map, radius, params),
        reference: new TerrainHeightField(map, radius, { ...original, landform: 'none' })
      }
    }

    it('retains the orbital transects and keeps local relief small compared to each landmark', () => {
      const { current, reference } = field()
      const d = new Vector3(),
        uv = new Vector2()
      const band = { heightMeters: 0, tiltE: 0, tiltN: 0, envelope: 0, octaveWeightSum: 0 }
      for (const profile of profiles) {
        const { name, lat, lon, halfWidth, relief } = profile
        // Absolute limits on these shallow ice plains keep narrow ridges
        // independent of the DEM's regional peak-to-peak elevation range.
        const peakMeters = 'peakMeters' in profile ? profile.peakMeters : undefined
        const lambda = (lon * Math.PI) / 180
        let min = Infinity,
          max = -Infinity,
          sum = 0,
          maxCoarse = 0,
          worst = 0
        const n = isIceLandform(current.midbandParams.landform) ? 4097 : 1025
        for (let i = 0; i < n; ++i) {
          const phi = ((lat + halfWidth * ((2 * i) / (n - 1) - 1)) * Math.PI) / 180
          d.set(-Math.cos(phi) * Math.cos(lambda), Math.sin(phi), Math.cos(phi) * Math.sin(lambda))
          current.dirToUv(d, uv)
          const base = reference.mapHeightMeters(d)
          min = Math.min(min, base)
          max = Math.max(max, base)
          const diff = current.heightMeters(d) - reference.heightMeters(d)
          sum += diff * diff
          worst = Math.max(worst, Math.abs(diff))
          const coarse = (field: TerrainHeightField) =>
            field.midbandSample(d, uv.x, uv.y, base, band, field.vertexStepMeters(4), false).heightMeters
          maxCoarse = Math.max(maxCoarse, Math.abs(coarse(current) - coarse(reference)))
        }
        expect(max - min, name).toBeGreaterThan(relief)
        if ('maxRelief' in profile && profile.maxRelief !== undefined) {
          expect(max - min, name).toBeLessThan(profile.maxRelief)
        }
        expect(maxCoarse, name).toBe(0)
        expect(worst, name).toBeGreaterThan(5)
        expect(worst, name).toBeLessThan(peakMeters ?? 0.06 * (max - min))
        expect(Math.sqrt(sum / n), name).toBeLessThan(0.015 * (max - min))
      }
    }, 30000)
  })
}
