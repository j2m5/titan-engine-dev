import { afterEach, describe, expect, it } from 'vitest'
import { Texture, Vector2 } from 'three'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { terrainDetailFunctions, terrainDetailUniforms } from '@/core/materials/shaders/lib/chunks/TerrainDetail'
import { Actor } from '@/core/models/Actor'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { CLIFF_MATERIAL_PATHS, STEEP_DETAIL_PATHS } from '@/core/terrain/steepDetailPaths'
import { seedCliffTextures } from '../helpers/planetSeeds'
import { DETAIL_TEXTURE_STATS } from '@/core/terrain/detailTextureStats'

/**
 * Нормировка детального слоя к средним файлов: без неё тело темнело по мере
 * вхождения детали (fade по дистанции камеры) — альбедо умножалось на среднюю
 * яркость diff (rocky 0.23) и на средний AO (0.63).
 */
describe('TerrainDetail: нормировка diff/AO к средним набора', () => {
  const fn: string = terrainDetailFunctions

  it('юниформы нормировки объявлены, helper принимает norm и применяет его ДО насыщенности/яркости', () => {
    expect(terrainDetailUniforms).toContain('uniform vec2 uDetailTintNorm;')
    expect(terrainDetailUniforms).toContain('uniform vec2 uSteepTintNorm;')
    const helper = fn.slice(fn.indexOf('void sampleDetailSet('), fn.indexOf('void applyTerrainDetail('))
    expect(helper).toContain('sampler2D diff, vec2 norm,')
    const ao = helper.indexOf('clamp(armSample.r * norm.y, 0.0, 2.0)')
    const diff = helper.indexOf('clamp(triplanarAlbedoDetiled(diff, t, w, l) * norm.x, 0.0, 2.0)')
    const sat = helper.indexOf('uDetailSaturation) * uDetailBrightness')
    expect(ao).toBeGreaterThan(-1)
    expect(diff).toBeGreaterThan(-1)
    expect(diff).toBeLessThan(sat)
  })

  it('родной набор читается со своей нормировкой, steep — со своей', () => {
    expect(fn).toContain('uDetailDiffMap, uDetailTintNorm, uvBig')
    expect(fn).toContain('uSteepDiffMap, uSteepTintNorm, uvBig')
    // все четыре вызова helper'а несут норму — без параметра ни одного не осталось
    expect(fn).not.toMatch(/uDetailDiffMap, uvBig/)
    expect(fn).not.toMatch(/uSteepDiffMap, uvBig/)
  })
})

function seedTexture(name: string, width: number = 4, height: number = 2): void {
  const texture = new Texture()
  texture.name = name
  texture.image = { width, height }
  resourceStorage.addTexture(texture)
}

/** Все ключи, по которым материал ходит через getTextureOrMake (плейсхолдер в jsdom падает на canvas). */
function seedFor(actor: Actor): void {
  for (const name of ['', 'default.png', 'night.jpg']) seedTexture(name)
  for (const resource of actor.resources.all()) seedTexture(resource.getAttribute('path') as string)
  seedCliffTextures(actor)
}

describe('TerrainMaterial: uDetailTintNorm/uSteepTintNorm из путей ресурсов', () => {
  afterEach(() => resourceStorage.deleteAllTextures())

  it('Луна: грунт и скала нормируются по средним собственных файлов', () => {
    const moon = Actor.find(19)!
    seedFor(moon)
    const material = new TerrainMaterial(moon)
    material.updateMaterial()
    const native = material.uniforms.uDetailTintNorm.value as Vector2
    const steep = material.uniforms.uSteepTintNorm.value as Vector2
    expect(native.x).toBeCloseTo(1 / DETAIL_TEXTURE_STATS['terrain/rocky_trail_diff.webp']!.meanLum!, 9)
    expect(native.y).toBeCloseTo(1 / DETAIL_TEXTURE_STATS['terrain/rocky_trail_arm.webp']!.meanAo!, 9)
    expect(steep.x).toBeCloseTo(1 / DETAIL_TEXTURE_STATS[CLIFF_MATERIAL_PATHS.fractured.diffuse]!.meanLum!, 9)
    expect(steep.y).toBeCloseTo(1 / DETAIL_TEXTURE_STATS[CLIFF_MATERIAL_PATHS.fractured.arm]!.meanAo!, 9)
  })

  it('Энцелад: родная норма — ice, steep — cliff; resetMaterial возвращает 1', () => {
    const enceladus = Actor.find(25)!
    seedFor(enceladus)
    const material = new TerrainMaterial(enceladus)
    material.updateMaterial()
    const native = material.uniforms.uDetailTintNorm.value as Vector2
    const steep = material.uniforms.uSteepTintNorm.value as Vector2
    expect(native.x).toBeCloseTo(1 / DETAIL_TEXTURE_STATS['terrain/ice_diff.webp']!.meanLum!, 9)
    expect(native.y).toBeCloseTo(1 / DETAIL_TEXTURE_STATS['terrain/ice_arm.webp']!.meanAo!, 9)
    expect(steep.x).toBeCloseTo(1 / DETAIL_TEXTURE_STATS[STEEP_DETAIL_PATHS.diffuse]!.meanLum!, 9)
    material.resetMaterial()
    expect(native.x).toBe(1)
    expect(native.y).toBe(1)
    expect(steep.x).toBe(1)
  })
})
