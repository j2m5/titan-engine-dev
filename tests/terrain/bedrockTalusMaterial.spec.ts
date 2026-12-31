import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { Texture } from 'three'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { Actor } from '@/core/models/Actor'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { heightFieldStorage } from '@/core/services/HeightFieldStorage'
import { TALUS_DETAIL_PATHS } from '@/core/terrain/steepDetailPaths'
import { talusDetailFor } from '@/core/terrain/talusDetail'
import { landformAxis } from '@/core/terrain/landformField'
import { midbandParamsOf } from '@/core/terrain/midbandParams'
import { toThreeJSUnits } from '@/core/helpers/scaling'

beforeEach(() => {
  for (const name of ['', 'default.png', 'night.jpg']) {
    const texture = new Texture()
    texture.name = name
    texture.image = { width: 4, height: 2 }
    resourceStorage.addTexture(texture)
  }
})
afterEach(() => {
  vi.restoreAllMocks()
  heightFieldStorage.clear()
  resourceStorage.deleteAllTextures()
})

describe('bedrock talus material controls', () => {
  it.each([
    [19, 1, 0],
    [5, 0, 1],
    [8, 0, 0],
    [21, 0, 0]
  ])('selects ejecta rays and bright hollow deposits from the mapped surface on body %i', (id, rays, hollows) => {
    const material = new TerrainMaterial(Actor.find(id)!)
    try {
      expect(material.uniforms.uImpactMinerals?.value.toArray()).toEqual([rays, hollows])
    } finally {
      material.dispose()
    }
  })

  it.each([
    [19, 1],
    [8, 2],
    [20, 3],
    [7, 4],
    [21, 5],
    [156, 5],
    [14, 6],
    [17, 6],
    [25, 7],
    [153, 7],
    [23, 8],
    [22, 9],
    [36, 10]
  ])('binds the physical direction and surface profile on body %i', (id, profile) => {
    const body = Actor.find(id)!
    const material = new TerrainMaterial(body)
    try {
      const axis = material.uniforms.uLandformAxis?.value
      expect(axis?.w).toBe(profile)
      const wind = landformAxis(midbandParamsOf(body).landformSeed)
      expect(wind.length()).toBeCloseTo(1)
      expect(axis.toArray().slice(0, 3)).toEqual(wind.toArray())
      // The mesh uses signed, 32-bit band keys. Passing them as floats to
      // the orbital material would move the craters on the way down.
      const owner = midbandParamsOf(body).landformSeed
      const keys = [0, 1, 7].map((band) => Math.imul(owner + 1, 0x45d9f3b) ^ Math.imul(band + 1, 0x119de1f3))
      if (profile === 1 || profile >= 5) {
        expect(material.uniforms.uImpactSeeds?.value).toEqual(new Int32Array(keys))
        const iceStrength = id === 14 ? 0.21 : 0.25
        expect(material.uniforms.uImpactGain?.value).toBeCloseTo(profile === 1 ? 1 : iceStrength / 0.28)
      } else {
        expect(material.uniforms.uImpactSeeds).toBeUndefined()
      }
      if (profile >= 5) {
        const region = [17, 153, 156].includes(id) ? 0 : id
        expect(material.uniforms.uIceAxis.value.toArray()).toEqual([...landformAxis(owner, 1).toArray(), region])
        const periods = material.uniforms.uIcePeriods.value
        expect(periods.x).toBeGreaterThan(periods.y)
        expect(periods.y).toBeGreaterThan(1)
      } else {
        expect(material.uniforms.uIceAxis).toBeUndefined()
      }
      expect(material.uniforms.uLandformMeters.value * toThreeJSUnits(0.001)).toBeCloseTo(1)
    } finally {
      material.dispose()
    }
  })

  it.each([
    [7, true],
    [19, true],
    [8, false],
    [14, false],
    [21, false],
    [23, false]
  ])('shares identical samplers on body %i throughout streaming', (id, shared) => {
    vi.spyOn(heightFieldStorage, 'get').mockReturnValue({
      width: 4,
      height: 2,
      minMeters: 0,
      maxMeters: 1,
      data: new Uint16Array(8)
    })
    const body = Actor.find(id as number)!,
      material = new TerrainMaterial(body)
    for (const name of new Set([
      ...body.resources
        .all()
        .filter((resource) => resource.getAttribute('resourceType') !== 'height')
        .map((resource) => resource.getAttribute('path')!),
      ...Object.values(TALUS_DETAIL_PATHS)
    ])) {
      const texture = new Texture()
      texture.name = name
      texture.image = { width: 4, height: 2 }
      resourceStorage.addTexture(texture)
    }
    try {
      material.updateMaterial()
      expect(material.defines.USE_SHARED_DETAIL_NORMAL).toBe(shared ? '1' : undefined)
      expect(material.defines.USE_SHARED_TALUS_DIFFUSE).toBe(shared ? '1' : undefined)
      const ice = [14, 21, 23].includes(id as number)
      expect(material.defines.USE_TERRAIN_CLOUD_JITTER).toBe(ice ? undefined : '1')
      expect(material.defines.USE_TERRAIN_IMPACTS).toBe(id === 19 ? '1' : undefined)
      expect(material.defines.USE_TERRAIN_ICE).toBe(ice ? '1' : undefined)
      expect(material.defines.TERRAIN_ICE_PROFILE).toBe(ice ? String(material.uniforms.uLandformAxis.value.w) : undefined)
      if (ice) {
        expect(material.defines.USE_TERRAIN_TALUS).toBeUndefined()
        expect(material.defines.USE_TERRAIN_GLINT).toBe('1')
        expect(material.defines.USE_TERRAIN_MACRO_DETAIL).toBe('1')
      }
      resourceStorage.deleteTexture(TALUS_DETAIL_PATHS.diffuse)
      material.updateMaterial()
      expect(material.defines.USE_SHARED_TALUS_DIFFUSE).toBe(shared ? '1' : undefined)
      expect(material.uniforms.uTalusGate.value).toBe(0)
      material.resetMaterial()
      expect(material.defines.USE_SHARED_DETAIL_NORMAL).toBeUndefined()
      expect(material.defines.USE_TERRAIN_CLOUD_JITTER).toBeUndefined()
      expect(material.defines.USE_TERRAIN_IMPACTS).toBeUndefined()
      expect(material.defines.USE_TERRAIN_ICE).toBeUndefined()
      expect(material.defines.TERRAIN_ICE_PROFILE).toBeUndefined()
    } finally {
      material.dispose()
    }
  })

  it('binds gravel color with the matching grain normal and clears both on reset', () => {
    const mars = Actor.find(8)!,
      material = new TerrainMaterial(mars)
    const add = (name: string) => {
      const texture = new Texture()
      texture.name = name
      texture.image = { width: 4, height: 2 }
      resourceStorage.addTexture(texture)
      return texture
    }
    try {
      add(mars.resources.where('resourceType', 'diffuse').first()!.getAttribute('path')!)
      const color = add('terrain/rocky_trail_diff.webp')
      material.updateMaterial()
      expect(material.uniforms.uTalusGate?.value).toBe(0)
      add('terrain/rocky_trail_nor.webp')
      material.updateMaterial()
      expect(material.uniforms.uTalusGate?.value).toBe(1)
      expect(material.uniforms.uTalusDiffMap?.value).toBe(color)
      expect(material.uniforms.uTalusTintNorm?.value).toBeCloseTo(1 / 0.233, 5)
      material.resetMaterial()
      expect(material.uniforms.uTalusGate?.value).toBe(0)
      expect(material.uniforms.uTalusDiffMap?.value).toBeNull()
    } finally {
      material.dispose()
    }
  })

  it('follows the physical Mars field and uses the granular normal detail', () => {
    const mars = Actor.find(8)!
    const material = new TerrainMaterial(mars)
    try {
      expect(material.uniforms.uBedrockShape?.value.toArray()).toEqual([0.45, 800, 1, 3390000])
      expect(material.uniforms.uBedrockWater?.value.toArray()).toEqual([0, 0])
      expect(mars.resources.where('resourceType', 'detailNormal2').first()?.getAttribute('path')).toBe(
        'terrain/rocky_trail_nor.webp'
      )
    } finally {
      material.dispose()
    }
  })

  it('keeps the relief of Europa without replacing its second normal with rocky gravel', () => {
    const material = new TerrainMaterial(Actor.find(21)!)
    try {
      expect(material.uniforms.uBedrockShape?.value.x).toBeGreaterThan(0)
      expect(talusDetailFor(Actor.find(21)!)).toBeNull()
    } finally {
      material.dispose()
    }
  })
})
