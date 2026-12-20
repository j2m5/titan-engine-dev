import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Texture } from 'three'
import { SphereSurfaceShaderTemplate } from '@/core/materials/shaders/lib/SphereSurfaceShaderTemplate'
import { TerrainShaderTemplate } from '@/core/materials/shaders/lib/TerrainShaderTemplate'
import { SphereSurfaceShader } from '@/core/materials/shaders/SphereSurfaceShader'
import { SphereSurfaceMaterial } from '@/core/materials/SphereSurfaceMaterial'
import { WaterShader } from '@/core/materials/shaders/WaterShader'
import { WATER_FAR_ALPHA2, farGlintAlpha2 } from '@/core/materials/shaders/lib/chunks/waterOctavesMath'
import { Actor } from '@/core/models/Actor'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { proceduralDiffuseKey } from '@/core/services/ProceduralSurfaceGenerator'

const frag: string = SphereSurfaceShaderTemplate.fragmentShader

function specularBlock(): string {
  const main = frag.indexOf('void main()')
  const open = frag.indexOf('#ifdef USE_SPECULAR', main)
  expect(open).toBeGreaterThan(-1)
  return frag.slice(open, frag.indexOf('#endif', open))
}

describe('SphereSurfaceShaderTemplate: блик воды на сфере тем же законом, что водная оболочка', () => {
  it('USE_SPECULAR — waterGlintGlsl по дальней шероховатости × gain, без pow64 и uSpecularStrength', () => {
    const block = specularBlock()
    expect(block).toContain('waterGlintGlsl(normal, lightDirection, viewDir, uWaterFarAlpha2)')
    expect(block).toContain('* uWaterGlintGain')
    expect(block).toContain('smoothstep(0.0, 0.15, NdotLraw) * ringShadowFactor * terrainShadow')
    expect(block).toContain('* sunTintMix')
    expect(block).not.toContain('blinnPhongGlint')
    expect(frag).not.toContain('uSpecularStrength')
  })

  it('чанк блика включён под USE_SPECULAR, юниформы объявлены', () => {
    const decl = frag.slice(0, frag.indexOf('void main()'))
    const open = decl.indexOf('#ifdef USE_SPECULAR')
    expect(open).toBeGreaterThan(-1)
    const block = decl.slice(open, decl.indexOf('#endif', open))
    expect(block).toContain('#include <waterGlintFunctions>')
    expect(block).toContain('uniform float uWaterFarAlpha2;')
    expect(block).toContain('uniform float uWaterGlintGain;')
  })

  it('блик после клампа 0.99 и до потолка 4.0', () => {
    const clampIdx = frag.indexOf('clamp(finalColor, 0.0, 0.99)')
    const specIdx = frag.indexOf('waterGlintGlsl(normal, lightDirection, viewDir, uWaterFarAlpha2)')
    const ceilIdx = frag.indexOf('min(finalColor, vec3(4.0))')
    expect(specIdx).toBeGreaterThan(clampIdx)
    expect(ceilIdx).toBeGreaterThan(specIdx)
  })

  it('дефолты юниформов шаблона', () => {
    expect(SphereSurfaceShaderTemplate.uniforms.uWaterFarAlpha2.value).toBe(WATER_FAR_ALPHA2)
    expect(SphereSurfaceShaderTemplate.uniforms.uWaterGlintGain.value).toBe(1)
    expect(SphereSurfaceShaderTemplate.uniforms.uSpecularStrength).toBeUndefined()
  })

  it('рельеф блика воды не рисует: блик даёт водная оболочка', () => {
    const terrainFrag: string = TerrainShaderTemplate.fragmentShader
    expect(terrainFrag).not.toContain('USE_SPECULAR')
    expect(terrainFrag).not.toContain('waterGlintGlsl(')
    expect(TerrainShaderTemplate.uniforms.uWaterFarAlpha2).toBeUndefined()
  })
})

// Конструктор SphereSurfaceShader ходит в getTextureOrMake('' | 'default.png' | 'night.jpg') —
// промах строит PlaceholderTexture на canvas, которого в jsdom нет (как в TerrainLambert.spec.ts)
function seedPlaceholderKeys(): void {
  for (const name of ['', 'default.png', 'night.jpg', proceduralDiffuseKey(9999)]) {
    const texture = new Texture()
    texture.name = name
    texture.image = { width: 4, height: 2 }
    resourceStorage.addTexture(texture)
  }
}

// Только то, что читают оба конструктора: data, дети (атмосферы нет), ресурсы (нет)
function stubBodyActor(data: Record<string, unknown>, mask?: string): Actor {
  return {
    getAttribute: (key: string, fallback: unknown) => key === 'id' ? 9999 : fallback,
    renderingObject: { getAttribute: () => data },
    children: { where: () => ({ first: () => undefined, isNotEmpty: () => false }) },
    resources: { where: (_: string, type: string) => ({
      first: () => type === 'specular' && mask ? { getAttribute: () => mask } : undefined
    }) }
  } as unknown as Actor
}

describe('паритет дальней шероховатости на гейте карты высот', () => {
  beforeEach(() => seedPlaceholderKeys())
  afterEach(() => resourceStorage.deleteAllTextures())

  it('Явин IV использует запечённую глубину глобального океана до загрузки рельефа', () => {
    const body = Actor.find(83)!
    const planet = new SphereSurfaceMaterial(body)
    const depth = new Texture()
    depth.name = body.resources.where('resourceType', 'slope').first()!.getAttribute('path')!
    resourceStorage.addTexture(depth)
    planet.updateMaterial()
    expect(planet.uniforms.specularMap.value).toBe(depth)
    expect(planet.defines.USE_SPECULAR).toBe('1')
    expect(planet.defines.USE_DISC_OCEAN).toBe('1')
    expect(planet.defines.USE_OCEAN_DEPTH_MASK).toBe('1')
    expect(frag).toMatch(/#ifdef USE_OCEAN_DEPTH_MASK\s+return [a-zA-Z]+\.a;/)
    planet.resetMaterial()
    expect(planet.uniforms.specularMap.value).not.toBe(depth)
    expect(planet.defines.USE_OCEAN_DEPTH_MASK).toBeUndefined()
    planet.dispose()
  })

  it.each([7, 29, 19])('маска глубины не заменяет авторскую карту Земли, локальные озёра или сухую поверхность (%i)', id => {
    const body = Actor.find(id)!
    const planet = new SphereSurfaceMaterial(body)
    const depth = new Texture()
    depth.name = body.resources.where('resourceType', 'slope').first()!.getAttribute('path')!
    resourceStorage.addTexture(depth)
    planet.updateMaterial()
    expect(planet.defines.USE_OCEAN_DEPTH_MASK).toBeUndefined()
    expect(planet.defines.USE_DISC_OCEAN).toBeUndefined()
    expect(planet.defines.USE_SPECULAR).toBeUndefined()
    planet.dispose()
  })

  it.each(['ocean', 'tropical'])('глубокая вода на сфере совпадает с оболочкой профиля %s', waterProfile => {
    const actor = stubBodyActor({ waterProfile, waterLevelMeters: 0, waterFresnelTint: 0x456789, waterNightFloor: 0.06 })
    const planet = new SphereSurfaceShader(actor)
    const water = new WaterShader(actor)
    expect(planet.uniforms.uWaterColor.value).toEqual(water.uniforms.uWaterColor.value)
    expect(planet.uniforms.uWaterFresnelTint.value).toEqual(water.uniforms.uWaterFresnelTint.value)
    expect(planet.uniforms.uWaterNightFloor.value).toEqual(water.uniforms.uWaterNightFloor.value)
  })

  it.each([
    { data: { waterLevelMeters: 3, waterProfile: 'tropical' }, ocean: true },
    { data: { waterLevelMeters: 0, waterProfile: 'methane', waterRegions: [] }, ocean: false },
    { data: { waterLevelMeters: 0, proceduralSurface: { seed: 1 } }, ocean: false },
    { data: {}, ocean: false }
  ])('карта блика задаёт покрытие только глобального океана ($data)', ({ data, ocean }) => {
    const mask = new Texture()
    mask.name = 'test/coverage.png'
    resourceStorage.addTexture(mask)
    const material = new SphereSurfaceMaterial(stubBodyActor(data, mask.name))
    material.updateMaterial()
    expect(material.defines.USE_SPECULAR).toBe('1')
    expect(Boolean(material.defines.USE_DISC_OCEAN)).toBe(ocean)
    material.dispose()
  })

  it('маска Земли смешивает цвет океана и суши до блика и композитинга облаков', () => {
    const earth = Actor.find(7)!
    const planet = new SphereSurfaceMaterial(earth)
    const mask = new Texture()
    mask.name = earth.resources.where('resourceType', 'specular').first()!.getAttribute('path')!
    planet.updateMaterial()
    expect(planet.defines.USE_DISC_OCEAN).toBeUndefined()
    resourceStorage.addTexture(mask)
    planet.updateMaterial()
    expect(planet.defines.USE_DISC_OCEAN).toBe('1')
    const merge = frag.indexOf('mix(finalColor, ocean, specularIntensity)')
    expect(merge).toBeGreaterThan(frag.indexOf('texture2D(specularMap, uv)'))
    expect(merge).toBeLessThan(frag.indexOf('finalColor += glint'))
    expect(merge).toBeLessThan(frag.lastIndexOf('sceneCloudFarComposite'))
    planet.resetMaterial()
    expect(planet.defines.USE_DISC_OCEAN).toBeUndefined()
    planet.dispose()
  })

  it('тело с заданной waterRoughness: uWaterFarAlpha2 и gain у SphereSurfaceShader и WaterShader совпадают', () => {
    const data = {
      emission: 1,
      bumpScale: 1,
      waterLevelMeters: 0,
      waterRoughness: 0.08,
      waterRippleStrength: 0.6,
      waterGlintGain: 2
    }
    const actor = stubBodyActor(data)
    const planet = new SphereSurfaceShader(actor)
    const water = new WaterShader(actor)
    expect(planet.uniforms.uWaterFarAlpha2.value).toBe(farGlintAlpha2(0.08, 0.6))
    expect(water.uniforms.uWaterFarAlpha2.value).toBe(planet.uniforms.uWaterFarAlpha2.value)
    expect(water.uniforms.uWaterGlintGain.value).toBe(2)
    expect(planet.uniforms.uWaterGlintGain.value).toBe(2)
  })
})
