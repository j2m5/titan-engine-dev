import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Texture } from 'three'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { TerrainBoulderMaterial } from '@/core/materials/TerrainBoulderMaterial'
import { Actor } from '@/core/models/Actor'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { heightFieldStorage } from '@/core/services/HeightFieldStorage'

beforeEach(() => {
  vi.spyOn(heightFieldStorage, 'get').mockReturnValue({
    width: 4,
    height: 2,
    minMeters: 0,
    maxMeters: 1,
    data: new Uint16Array(8)
  })
  const diffusePaths = [8, 21].map(
    (id) => Actor.find(id)!.resources.where('resourceType', 'diffuse').first()!.getAttribute('path')!
  )
  for (const name of ['', 'default.png', 'night.jpg', ...diffusePaths]) {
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

it('retains shared shadow uniforms through streaming and resets their active state', () => {
  const mars = new TerrainMaterial(Actor.find(8)!),
    rocks = new TerrainBoulderMaterial(mars)
  try {
    const map = mars.uniforms.uBoulderShadowMap,
      strength = mars.uniforms.uBoulderShadowStrength
    for (let i = 0; i < 2; i++) {
      mars.updateMaterial()
      rocks.sync(mars)
      expect(mars.defines.USE_BOULDER_SHADOW).toBe('1')
      expect(rocks.defines.USE_BOULDER_SHADOW).toBe('1')
      expect(rocks.uniforms.uBoulderShadowMap).toBe(map)
      map.value = new Texture()
      strength.value = 1
      mars.resetMaterial()
      expect(strength.value).toBe(0)
      expect(map.value).toBeNull()
    }
  } finally {
    rocks.dispose()
    mars.dispose()
  }
})

it('softens grain normals on regolith alone without changing the streamed terrain or ledge scale', () => {
  const parent = new TerrainMaterial(Actor.find(8)!)
  const rocks = new TerrainBoulderMaterial(parent)
  try {
    const original = parent.uniforms.uDetailNormalScale.value
    const scale = rocks.uniforms.uDetailScale.value
    const normal = rocks.uniforms.uDetailNormalScale
    const initial = normal.value
    parent.defines = { USE_REGOLITH: true, USE_ROCK_DETAIL: true }
    rocks.sync(parent)
    expect(normal.value).toBeGreaterThan(0.25)
    expect(normal.value).toBeLessThan(0.42)
    expect(parent.uniforms.uDetailNormalScale.value).toBe(original)
    expect(rocks.uniforms.uDetailScale.value).toBe(scale)
    for (const defines of [{ USE_REGOLITH: true }, { USE_ROCK_DETAIL: true }]) {
      parent.defines = defines
      rocks.sync(parent)
      expect(normal.value).toBe(initial)
    }
  } finally {
    rocks.dispose()
    parent.dispose()
  }
})

it('lets polished ice blocks glint and returns to a matte surface when the parent resets', () => {
  const parent = new TerrainMaterial(Actor.find(21)!)
  const blocks = new TerrainBoulderMaterial(parent)
  try {
    parent.defines = { USE_TERRAIN_ICE: '1', TERRAIN_ICE_PROFILE: '5', USE_TERRAIN_DETAIL: '1', USE_TERRAIN_GLINT: '1' }
    blocks.sync(parent)
    expect(blocks.defines.USE_TERRAIN_GLINT).toBe('1')
    expect(blocks.defines.TERRAIN_ICE_PROFILE).toBeUndefined()
    expect(blocks.uniforms.uIceGlintStrength).toBe(parent.uniforms.uIceGlintStrength)
    parent.defines = { USE_TERRAIN_DETAIL: '1', USE_TERRAIN_GLINT: '1' }
    blocks.sync(parent)
    expect(blocks.defines.USE_TERRAIN_GLINT).toBeUndefined()
    parent.defines = {}
    blocks.sync(parent)
    expect(blocks.defines.USE_TERRAIN_ICE).toBeUndefined()
  } finally {
    blocks.dispose()
    parent.dispose()
  }
})

it('reserves the shadow sampler on ice and waits for a resident layer before darkening it', () => {
  const moon = new TerrainMaterial(Actor.find(21)!)
  try {
    moon.updateMaterial()
    expect(moon.defines.USE_BOULDER_SHADOW).toBe('1')
    expect(moon.uniforms.uBoulderShadowStrength.value).toBe(0)
    expect(moon.uniforms.uBoulderShadowMap.value).toBeNull()
    moon.resetMaterial()
    expect(moon.defines.USE_BOULDER_SHADOW).toBeUndefined()
  } finally {
    moon.dispose()
  }
})
