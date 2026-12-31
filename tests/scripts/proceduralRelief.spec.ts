import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { Actor } from '@/core/models/Actor'
import { basinBands, basinCentres } from '@/core/terrain/proceduralBasins'
import { midbandParamsOf } from '@/core/terrain/midbandParams'
import { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { proceduralLuminance } from '../../scripts/lib/proceduralHeightInput'
import { buildProceduralRelief } from '../../scripts/lib/proceduralRelief'
import { breakScarps } from '../../scripts/lib/basinTerrain'
import { assembleSlope } from '../../scripts/lib/synthesizeSlope'
import { proceduralSites } from '../terrain/proceduralSites'
import { ActorResource, RenderingObjects, Resources } from '@storage/database'

function bake(actorId: number) {
  const actor = Actor.find(actorId)!
  const width = 512, height = width / 2
  const radiusKm = actor.physicalObject!.getAttribute('radius')!
  const radiusMeters = radiusKm * 1000
  const options = { actorId, width, height, radiusMeters, peakMeters: 0.007 * radiusMeters }
  const { heights, minMeters, maxMeters } = buildProceduralRelief(proceduralLuminance(actorId, width, height), options)
  const { map } = assembleSlope(heights, minMeters, maxMeters, width, height, radiusMeters, { cavity: false })
  return new TerrainHeightField(map, radiusKm, midbandParamsOf(actor))
}

describe('Процедурный рельеф', () => {
  it('карты высот и уклонов принадлежат только своему миру, включая спутники Darkness', () => {
    const worlds = RenderingObjects.filter(row => row.data?.proceduralSurface)
    const paths = new Map<number, string[]>()
    for (const link of ActorResource) {
      const resource = Resources.find(row => row.id === link.resourceId)
      if (resource?.resourceType !== 'height' && resource?.resourceType !== 'slope') continue
      const files = paths.get(link.actorId) ?? []
      files.push(resource.path)
      paths.set(link.actorId, files)
    }

    expect(worlds.filter(row => row.actorId >= 150 && row.actorId <= 161)).toHaveLength(12)
    for (const { actorId } of worlds) {
      const files = paths.get(actorId) ?? []
      expect(files, String(actorId)).toHaveLength(2)
      const height = files.find(file => file.endsWith('_height.raw'))
      expect(height).toBeDefined()
      expect(files).toContain(height!.replace('_height.raw', '_slope.webp'))
      for (const file of files) {
        const owners = [...paths].filter(([, list]) => list.includes(file)).map(([owner]) => owner)
        expect.soft(owners, file).toEqual([actorId])
      }
    }
  })

  it('обходит каждый центр один раз, включая перекрывающие полюс и шов чаши Nadir', () => {
    const { basinSeed, landform } = midbandParamsOf(Actor.find(161)!)
    const band = basinBands(basinSeed!, landform)[0]
    const centres = [...basinCentres(band, new Vector3())]
    expect(new Set(centres.map(c => [c.x, c.y, c.z].join(','))).size).toBe(95)
    expect(centres).toHaveLength(95)
    expect(centres.some(c => Math.hypot(c.x, c.z) < c.radius)).toBe(true)
    expect(centres.some(c => c.x < 0 && Math.abs(c.z) < c.radius)).toBe(true)
  })

  it('крупный удар на Sable разрывает старый уступ и сохраняет среднюю высоту блоков', () => {
    const { basinSeed, landform } = midbandParamsOf(Actor.find(158)!)
    const bands = basinBands(basinSeed!, landform)
    const width = 512, height = width / 2
    const [lat, lon] = proceduralSites.Sable.basin
    const x = Math.round(((lon + 360) % 360) * width / 360)
    const y = Math.floor((90 - lat) * height / 180)
    const steps = Float32Array.from({ length: width * height }, (_, i) => i % width < x ? 0 : 1000)
    const original = steps.slice()
    breakScarps(steps, width, height, bands[0])

    const edge = y * width + x
    expect(steps[edge] - steps[edge - 1]).toBeLessThan(150)
    expect(steps[edge - 12]).toBe(0)
    expect(steps[edge + 12]).toBe(1000)
    let balance = 0, moved = 0
    for (let i = 0; i < steps.length; ++i) {
      const area = Math.sin((Math.floor(i / width) + 0.5) * Math.PI / height)
      const delta = area * (steps[i] - original[i])
      balance += delta
      moved += Math.abs(delta)
    }
    expect(Math.abs(balance)).toBeLessThan(moved * 1e-6)
  })

  it.each([66, 74])('наносы на %i заполняют низины, сохраняя выступающие скалы', actorId => {
    const width = 256, height = width / 2
    const radiusMeters = Actor.find(actorId)!.physicalObject!.getAttribute('radius')! * 1000
    const peakMeters = 0.007 * radiusMeters
    const ramp = Float64Array.from({ length: width * height }, (_, i) =>
      0.5 + 0.5 * Math.cos(Math.PI * (Math.floor(i / width) + 0.5) / height)
    )
    const { heights } = buildProceduralRelief(ramp, { actorId, width, height, radiusMeters, peakMeters })
    const mean = (row: number) => heights.subarray(row * width, (row + 1) * width).reduce((a, b) => a + b) / width
    expect(mean(6)).toBeGreaterThan(0.65 * peakMeters)
    expect(mean(height - 7)).toBeGreaterThan(-0.49 * peakMeters)
  })

  it('у V и VI лун Korriban разные поколения мелких ударных форм', () => {
    const bands = (id: number) => {
      const p = midbandParamsOf(Actor.find(id)!)
      return basinBands(p.basinSeed!, p.landform, p.surfaceAge)
    }
    const a = bands(97), b = bands(98)
    expect(a[3].density).toBeLessThan(0.67 * b[3].density)
  })

  it('на ровной подложке Kharos оставляет широкие лавовые поля с отдельными уступами', () => {
    const width = 256, height = width / 2
    const radiusMeters = 410000
    const { heights, minMeters, maxMeters } = buildProceduralRelief(new Float64Array(width * height).fill(0.5), {
      actorId: 152, width, height, radiusMeters, peakMeters: 0.007 * radiusMeters
    })
    expect(maxMeters - minMeters).toBeGreaterThan(300)
    const flat = heights.filter((v, i) => i > 0 && Math.abs(v - heights[i - 1]) < 3)
    expect(flat.length / heights.length).toBeGreaterThan(0.4)
    expect(flat.length / heights.length).toBeLessThan(0.92)
  })

  it('смыкает ледяную кору у полюсов, оставляет протяжённые уступы и спокойные равнины', () => {
    const width = 512, height = width / 2
    const radiusMeters = 577900
    const { heights } = buildProceduralRelief(proceduralLuminance(159, width, height), {
      actorId: 159, width, height, radiusMeters, peakMeters: 0.007 * radiusMeters
    })
    for (const y of [0, height - 1]) {
      const row = heights.subarray(y * width, (y + 1) * width)
      expect(Math.max(...row) - Math.min(...row)).toBe(0)
    }
    const slopes = []
    for (let i = width; i < heights.length - width; i++) {
      slopes.push(Math.abs(heights[i] - heights[i - width]) * height / (Math.PI * radiusMeters))
    }
    slopes.sort((a, b) => a - b)
    expect(slopes[Math.floor(slopes.length * 0.5)]).toBeLessThan(0.06)
    expect(slopes[Math.floor(slopes.length * 0.995)]).toBeGreaterThan(0.18)
  })

  it.each([
    [71, 'Adriana I'], [72, 'Adriana II'], [95, 'Korriban III'], [96, 'Korriban IV'],
    [158, 'Sable'], [93, 'Korriban I'], [161, 'Nadir'], [155, 'Orphne'], [160, 'Morrow']
  ] as const)('на маршруте %i (%s) вал выше дна с учётом всех слоёв', (id, name) => {
    const field = bake(id)
    const { basin, basinRadius, radiusKm } = proceduralSites[name]
    const [lat, lon] = basin.map(degrees => degrees * Math.PI / 180)
    const up = new Vector3(-Math.cos(lon) * Math.cos(lat), Math.sin(lat), Math.sin(lon) * Math.cos(lat))
    const east = new Vector3(Math.sin(lon), 0, Math.cos(lon))
    const north = new Vector3().crossVectors(up, east)
    const ring = (fraction: number) => {
      const arc = fraction * basinRadius / (radiusKm * 1000)
      let total = 0
      for (let i = 0; i < 36; i++) {
        const a = i * Math.PI / 18
        const point = up.clone().multiplyScalar(Math.cos(arc))
        point.addScaledVector(east, Math.sin(arc) * Math.cos(a))
        point.addScaledVector(north, Math.sin(arc) * Math.sin(a))
        total += field.heightMeters(point)
      }
      return total / 36
    }
    // Не включаем центральную горку и застывшие выбросы за валом.
    const floor = (ring(0.32) + ring(0.48) + ring(0.64)) / 3
    const rim = (ring(0.89) + ring(0.98) + ring(1.07)) / 3
    expect(rim - floor).toBeGreaterThan((id === 161 ? 0.029 : 0.002) * basinRadius)
    const core = (ring(0) + ring(0.10) + ring(0.18)) / 3
    expect(core - rim).toBeLessThan(0.006 * basinRadius)
  })
})
