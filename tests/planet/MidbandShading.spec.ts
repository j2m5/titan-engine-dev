import { afterEach, describe, expect, it } from 'vitest'
import { Texture } from 'three'
import { SphereSurfaceShaderTemplate } from '@/core/materials/shaders/lib/SphereSurfaceShaderTemplate'
import { TerrainShaderTemplate } from '@/core/materials/shaders/lib/TerrainShaderTemplate'
import { slopeNormalFunctions } from '@/core/materials/shaders/lib/chunks/SlopeNormal'
import { terrainMacroDetailFunctions, terrainMacroDetailUniforms } from '@/core/materials/shaders/lib/chunks/TerrainMacroDetail'
import { SphereSurfaceMaterial } from '@/core/materials/SphereSurfaceMaterial'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { Actor } from '@/core/models/Actor'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { STEEP_DETAIL_PATHS } from '@/core/terrain/steepDetailPaths'

const frag: string = TerrainShaderTemplate.fragmentShader
const vert: string = TerrainShaderTemplate.vertexShader

describe('Полоса B в затенении: наклон по вершинам, без шума в пикселе', () => {
  it('атрибут и varying под USE_SLOPE в обоих стадиях', () => {
    const gateV = vert.indexOf('#ifdef USE_SLOPE')
    expect(gateV).toBeGreaterThan(-1)
    expect(vert.indexOf('attribute vec3 midTilt;')).toBeGreaterThan(gateV)
    expect(vert).toContain('vMidTilt = mix(midTilt, midTiltParent, morphT);')
    expect(frag).toContain('varying vec3 vMidTilt;')
  })

  it('перегрузка SlopeNormal складывает добавку с декодированным вектором до наклона нормали', () => {
    expect(slopeNormalFunctions).toContain('vec3 perturbNormalFromSlope(vec3 surfNormal, vec3 east, vec2 uv, vec3 extraSlope, out vec2 mapSlopeOut)')
    const body = slopeNormalFunctions.slice(slopeNormalFunctions.indexOf('vec3 extraSlope, out vec2 mapSlopeOut)'))
    expect(body).toContain('+ extraSlope')
    expect(frag).toContain('perturbNormalFromSlope(nLocal, eastLocal, uv, vMidTilt, terrainMapSlopeVec)')
  })

  it('macroSlope средней полосы несёт наклон полосы B, а гейт форм склона — только уклон карты', () => {
    expect(frag).toContain('vec2 macroMapSlope = (macroSlopeSample.xy * 255.0 - 128.0) * (uSlopeRange / 127.0);')
    expect(frag).toContain('vec2 macroSlope = macroMapSlope * (1.0 + vMidTilt.z) + vMidTilt.xy;')
    // приёмка 3.png: с суммой в гейте террасы читались горизонталями топокарты на
    // холмистых равнинах (на Луне гейт открывался на 10–47 % точек с уклоном карты 0.05–0.2)
    expect(frag).toContain('applyTerrainMacroDetail(nLocal, albedoMul, occlusion, terraceShadow, dirLocal, eastLocal, sunLocal, macroSlope, length(macroMapSlope), macroCavity, uv, length(vViewPosition));')
    const gateFn = terrainMacroDetailFunctions
    expect(gateFn).toContain('float gate = smoothstep(uMacroStructureSlope.x, uMacroStructureSlope.y, gateSlopeLen);')
    expect(gateFn).not.toContain('smoothstep(uMacroStructureSlope.x, uMacroStructureSlope.y, slopeLen)')
  })

  it('альбедо и наклон fbm взвешены долей октав уровня; альбедо полосы — от midShade.x; uMacroTiltGate снят', () => {
    expect(terrainMacroDetailUniforms).not.toContain('uMacroTiltGate')
    expect(terrainMacroDetailUniforms).toContain('uniform float uMidbandShade;')
    expect(terrainMacroDetailFunctions).toContain('float fbmWeight = 1.0 - vMidShade.y;')
    expect(terrainMacroDetailFunctions).toContain('fbmWeight += 0.78 * vMidShade.y * missing;')
    expect(terrainMacroDetailFunctions).toContain('fbmWeight * uMacroNormalScale * MACRO_RELIEF_ASPECT * contrast * gradTangent')
    expect(terrainMacroDetailFunctions).toContain('albedoMul *= clamp(1.0 + uMacroStrength * contrast * h * fbmWeight, 0.0, 2.0);')
    expect(terrainMacroDetailFunctions).toContain('albedoMul *= clamp(1.0 + uMidbandShade * distFade * vMidShade.x, 0.0, 2.0);')
    // счётчик вызовов snoiseGrad в исходнике чанка не вырос против арки A:
    // 1 в macroFbm (цикл по октавам) + 1 в streakPlane (вызывается трижды на
    // плоскости трипланара, но тело одно) = 2 текстовых вхождения
    expect((terrainMacroDetailFunctions.match(/snoiseGrad\(/g) ?? []).length).toBe(2)
    // vMidTilt никуда не подаётся как аргумент шума
    expect(frag).not.toMatch(/snoise\w*\([^;]*vMidTilt/)
  })

  it('вершинник и фрагментник: midShade под USE_TERRAIN_MACRO_DETAIL', () => {
    expect(vert).toContain('attribute vec2 midShade;')
    expect(vert).toContain('vMidShade = mix(midShade, midShadeParent, morphT);')
    expect(frag).toContain('varying vec2 vMidShade;')
    const decl = vert.indexOf('attribute vec2 midShade;')
    const gate = vert.lastIndexOf('#ifdef USE_TERRAIN_MACRO_DETAIL', decl)
    expect(gate).toBeGreaterThan(-1)
    expect(vert.indexOf('#endif', gate)).toBeGreaterThan(decl)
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
  for (const path of Object.values(STEEP_DETAIL_PATHS)) seedTexture(path)
}

/** Стаб тела: ручки в renderingObject.data, без ресурсов/атмосферы/колец. */
function stubActor(data: Record<string, unknown>): Actor {
  return {
    renderingObject: { getAttribute: () => ({ emission: 1, ...data }) },
    physicalObject: { getAttribute: () => 0 },
    children: { where: () => ({ first: () => undefined, isNotEmpty: () => false }) },
    resources: {
      where: () => ({ first: () => undefined }),
      all: () => []
    }
  } as unknown as Actor
}

describe('TerrainMaterial: uMidbandShade из midbandParamsOf; дефолты атрибутов патча', () => {
  afterEach(() => resourceStorage.deleteAllTextures())

  it('Луна: uMidbandShade = 0.5 (дефолт); стаб с midbandShade 0 — 0', () => {
    const moon = Actor.find(19)!
    seedFor(moon)
    const material = new TerrainMaterial(moon)
    expect(material.uniforms.uMidbandShade.value).toBe(0.5)
    expect(material.defaultAttributeValues.patchCenter).toEqual([0, 0, 0])
    expect(material.defaultAttributeValues.midShade).toEqual([0, 0])
    // морф-атрибуты рельефа: без дефолта читается общий generic-слот GL
    expect(material.defaultAttributeValues.morphDelta).toEqual([0, 0, 0])
    expect(material.defaultAttributeValues.patchMorph).toEqual([0])
    expect(material.defaultAttributeValues.midShadeParent).toEqual([0, 0])
    expect(material.defaultAttributeValues.midTiltParent).toEqual([0, 0, 0])
    seedTexture('', 4, 2)
    seedTexture('default.png', 4, 2)
    seedTexture('night.jpg', 4, 2)
    expect(new TerrainMaterial(stubActor({ midbandShade: 0 })).uniforms.uMidbandShade.value).toBe(0)
  })

  it('у SphereSurfaceMaterial нет атрибутов патча в defaultAttributeValues и нет uMidbandShade', () => {
    const moon = Actor.find(19)!
    seedFor(moon)
    const material = new SphereSurfaceMaterial(moon)
    for (const name of ['patchCenter', 'midShade', 'morphDelta', 'patchMorph', 'midShadeParent', 'midTiltParent']) {
      expect(material.defaultAttributeValues, name).not.toHaveProperty(name)
    }
    expect(material.uniforms.uMidbandShade).toBeUndefined()
  })

  it('сферический вершинник не объявляет атрибутов полосы и морфа', () => {
    const sphereVert: string = SphereSurfaceShaderTemplate.vertexShader
    for (const name of ['midShade', 'midTilt', 'morphDelta', 'patchMorph']) expect(sphereVert, name).not.toContain(name)
  })
})
