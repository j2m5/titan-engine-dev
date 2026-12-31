import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Actor } from '@/core/models/Actor'
import { parseHeightMap, rowMeanRaw, type HeightMapData } from '@/core/terrain/heightMapFormat'
import { terrainDataOf } from '@/core/terrain/terrainClassPresets'
import { sampleTerrainGrid } from '@/core/terrain/terrainMapSampling'

const radians = Math.PI / 180

// Measure from a nearby floor, independent of the vertical datum of the map.
// The annulus excludes the central slopes as well as the outer crater rim.
function prominence(map: HeightMapData, radiusKm: number, site: readonly number[]) {
  const [latitude, longitude, inner, from, to] = site
  const phi = latitude * radians
  const height = (km: number, bearing: number) => {
    const arc = km / radiusKm
    const lat = Math.asin(Math.sin(phi) * Math.cos(arc) + Math.cos(phi) * Math.sin(arc) * Math.cos(bearing))
    const offset = Math.atan2(
      Math.sin(bearing) * Math.sin(arc) * Math.cos(phi),
      Math.cos(arc) - Math.sin(phi) * Math.sin(lat)
    )
    return sampleTerrainGrid(map.data, map.width, map.height, longitude / 360 + offset / (2 * Math.PI), 0.5 - lat / Math.PI)
  }
  const floor = []
  let peak = height(0, 0)
  for (let i = 0; i < 2048; ++i) {
    const f = (i + 0.5) / 2048
    const bearing = i * Math.PI * (3 - Math.sqrt(5))
    peak = Math.max(peak, height(inner * Math.sqrt(f), bearing))
    floor.push(height(Math.sqrt(from * from + f * (to * to - from * from)), bearing))
  }
  return (peak - floor.sort((a, b) => a - b)[1024]) * (map.maxMeters - map.minMeters) / 65535
}

describe('solar terrain calibration', () => {
  it('uses the same radius for Sedna’s synthesis and the orbiting body', () => {
    expect(Actor.find(18)!.physicalObject!.getAttribute('radius')).toBe(497.5)
  })

  it('distinguishes fine lunar dust, coarser rock, and fractured ice', () => {
    const [dust, rock, ice] = [19, 5, 24].map((id) => terrainDataOf(Actor.find(id)!))
    expect(dust.detailScale2Meters).toBeLessThan(ice.detailScale2Meters!)
    expect(ice.detailScale2Meters).toBeLessThan(rock.detailScale2Meters!)
    expect(dust.bedrockWeathering).toBeLessThan(rock.bedrockWeathering!)
    expect(dust.macroTerraceStrength).toBeLessThan(0.15)
  })

  // Optional real-resource checks. Ranges for relative reconstructions are visual
  // regression bounds on project sites, not absolute altimetry of named peaks.
  for (const { body, actor, site, range } of [
    { body: 'moon', actor: 19, site: [-43.3, -11.22, 7, 10, 21], range: [2050, 2490] },
    { body: 'ceres', actor: 9, site: [-10.415, 316.099, 5, 12, 20], range: [4300, 4900] },
    { body: 'mimas', actor: 24, site: [-1.19, 62.97, 5, 26, 38], range: [5500, 6500] },
    { body: 'io', actor: 20, site: [-38.3423, 265.5835, 10, 25, 48], range: [12500, 15500] },
    { body: 'ganymede', actor: 22, site: [-50.3394, 302.981, 7, 18, 37], range: [850, 1500] },
    { body: 'triton', actor: 36, site: [-19.4019, 278.3276, 8, 23, 37], range: [550, 1050] }
  ]) {
    const path = `storage/images/textures/planets/${body}/${body}_height.raw`
    it.runIf(existsSync(path))(`preserves the local prominence on ${body}`, () => {
      const buf = readFileSync(path)
      const map = parseHeightMap(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
      const radius = Actor.find(actor)!.physicalObject!.getAttribute('radius')!
      const meters = prominence(map, radius, site)
      expect(meters).toBeGreaterThan(range[0])
      expect(meters).toBeLessThan(range[1])
      if (body === 'ceres') {
        const step = rowMeanRaw(map, map.height - 1) - rowMeanRaw(map, map.height - 2)
        expect(Math.abs(step) * (map.maxMeters - map.minMeters) / 65535).toBeLessThan(80)
      }
      if (body === 'mimas') {
        let clipped = 0
        for (const h of map.data) if (h === 0) ++clipped
        expect(clipped).toBeLessThan(16)
        // A plausible central peak can coexist with an implausibly shallow bowl.
        // Subtracting these measurements cancels the shared peak elevation.
        const aboveRim = prominence(map, radius, [-1.19, 62.97, 5, 68, 82])
        expect(meters - aboveRim).toBeGreaterThan(9000)
        expect(meters - aboveRim).toBeLessThan(11000)
      }
    })
  }
})
