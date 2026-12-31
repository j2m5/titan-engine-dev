import { PerspectiveCamera, Texture, Vector3 } from 'three'
import { Planet } from '@/core/renderables/Planet'
import { Ring } from '@/core/renderables/Ring'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { Actor } from '@/core/models/Actor'
import { discMaterialFor } from '@/core/materials/discMaterial'
import { SphereSurfaceMaterial } from '@/core/materials/SphereSurfaceMaterial'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { ActorResource, RenderingObjects, Resources } from '@storage/database'

const maps = new Set(Resources.filter(r => r.lifecycle === 'streamable' && r.resourceType === 'diffuse').map(r => r.id))
const textured = ActorResource.filter(r => maps.has(r.resourceId)).map(r => r.actorId)
const giants = [10, 11, 12, 13, 44, 57, 63, 64, 82, 90, 120, 130]

describe('Дальние материалы тел с картами', () => {
  it('покрывают всю поставляемую географию и разделяют свойства диска и облаков', () => {
    expect(textured).toHaveLength(46)
    for (const id of textured) {
      const m = discMaterialFor(id)!
      expect(m, String(id)).toBeDefined()
      expect(Boolean(m.bands)).toBe(giants.includes(id))
      expect(m.pivot).toBeGreaterThan(0)
      expect(m.pivot).toBeLessThan(1)
      expect(m.detail).toBeGreaterThan(0)
      expect(m.diffuse).toBeGreaterThanOrEqual(0)
      expect(m.diffuse).toBeLessThanOrEqual(1)
      expect(m.brightness).toBeGreaterThan(0)
    }
    expect(discMaterialFor(-1)).toBeUndefined()
    for (const r of RenderingObjects.filter(r => r.data.proceduralSurface)) {
      expect(discMaterialFor(r.actorId)).toBeUndefined()
    }
  })

  it('использует лесной покров только у Явина IV на сфере и на рельефе', () => {
    expect(textured.filter(id => discMaterialFor(id)?.landCover === 'rainforest')).toEqual([83])
    for (const id of [83, 7, 25]) {
      const actor = Actor.find(id)!
      for (const mat of [new SphereSurfaceMaterial(actor), new TerrainMaterial(actor)]) {
        mat.updateMaterial()
        expect(!!mat.defines.USE_RAINFOREST).toBe(id === 83)
        mat.resetMaterial()
        expect(!!mat.defines.USE_RAINFOREST).toBe(id === 83)
        mat.dispose()
      }
    }
  })

  it('различает заиндевевшие равнины Эриды и тёмные участки Дисномии только откликом материала', () => {
    const eris = discMaterialFor(17)!, dysnomia = discMaterialFor(38)!
    expect(eris.frost).toBeGreaterThan(dysnomia.frost)
    expect(eris.gloss).toBeLessThan(dysnomia.gloss)
    expect(eris).not.toEqual(discMaterialFor(14))
    expect(dysnomia).not.toEqual(discMaterialFor(37))
    for (const m of [eris, dysnomia]) expect(m.bands).toBeUndefined()
  })

  beforeEach(() => {
    resourceStorage.deleteAllTextures()
    for (const name of ['', 'default.png', 'night.jpg']) {
      const texture = new Texture()
      texture.name = name
      resourceStorage.addTexture(texture)
    }
  })
  afterEach(() => resourceStorage.deleteAllTextures())

  it('передаёт те же оси тени в плоском кольце Сатурна с поправкой на плоскость XY', () => {
    const actor = Actor.find(39)!
    const map = new Texture()
    map.name = actor.resources.first()!.getAttribute('path')!
    resourceStorage.addTexture(map)
    const ring = new Ring(actor)
    const camera = new PerspectiveCamera()
    camera.position.z = 4 * ring.material.uniforms.planetRadius.value
    ring.updateView(camera)
    const axes = ring.material.uniforms.uPlanetAxes.value as Vector3
    expect(axes.x / axes.y).toBeCloseTo(60268 / 54364, 6)
    expect(ring.material.fragmentShader).toContain('planetShadowAt(vPosition, -vLightDirectionL, planetRadius, uPlanetAxes.xzy)')
    ring.geometry.dispose()
    ring.material.dispose()
  })

  it('Хаумеа сохраняет фигуру на стыке сферы и патчей без изменения радиуса модели', () => {
    const actor = Actor.find(15)!
    const radius = actor.physicalObject!.getAttribute('radius')!
    const camera = new PerspectiveCamera()
    const planet = new Planet(actor)
    const terrain = new TerrainMaterial(actor)
    const scale = new Vector3()
    for (const distance of [4, 1.8, 1.01, 3]) {
      camera.position.z = toThreeJSUnits(radius * distance)
      planet.updateView(camera)
      terrain.syncFigure(scale, camera.position.z)
      expect(planet.scale).toEqual(scale)
      expect(planet.material.uniforms.uBodyAxes.value).toEqual(scale)
      expect(terrain.uniforms.uBodyAxes.value).toEqual(scale)
      if (distance > 2.5) expect(scale.x / scale.y).toBeCloseTo(1161 / 513)
      if (distance < 1.1) expect(scale.toArray()).toEqual([1, 1, 1])
    }
    expect(actor.physicalObject!.getAttribute('radius')).toBe(radius)
    terrain.dispose()
    planet.geometry.dispose()
    planet.material.dispose()
  })

  it.each(giants)('облачный рисунок %s привязан к планете и переживает смену карты', id => {
    const actor = Actor.find(id)!
    actor.children.where('categoryId', 6).each(ring => {
      const texture = new Texture()
      texture.name = ring.resources.first()!.getAttribute('path')!
      resourceStorage.addTexture(texture)
    })
    const sphere = new SphereSurfaceMaterial(actor)
    sphere.updateMaterial()
    sphere.resetMaterial()
    expect(sphere.defines.USE_DISC_BANDS).toBeTruthy()
    const bands = discMaterialFor(id)!.bands!
    expect(sphere.uniforms.uDiscBands.value.x).toBe(bands.strength)
    expect(sphere.uniforms.uDiscStorm.value.z).toBe(id === 10 ? 1 : id === 13 ? -1 : 0)
    if (bands.vortex) {
      expect(sphere.uniforms.uDiscVortex.value.toArray()).toEqual(bands.vortex)
    } else {
      expect(sphere.uniforms.uDiscVortex.value.z).toBe(0)
    }
    const alternate = [44, 120, 130].includes(id)
    expect(Boolean(sphere.defines.USE_ZONAL_FLOW)).toBe(alternate)
    if (alternate) {
      expect(sphere.uniforms.uZonalFlow.value.toArray()).toEqual(bands.zonalFlow)
      expect(sphere.fragmentShader).toContain('uv = zonalMapUv(uv)')
    }
    const frag = sphere.fragmentShader
    const call = frag.indexOf('discBands(diffuseSample, discDir, uv, discPixel, discWeight);')
    expect(call).toBeGreaterThan(frag.indexOf('discAlbedo(diffuseSample, diffuseUv,'))
    expect(call).toBeLessThan(frag.indexOf('applyGiantDetail(albedoMul'))
    sphere.dispose()
  })

  it.each([[44, 57], [63, 120], [64, 130]])('различает облачную динамику %s и %s с общей картой', (a, b) => {
    const first = discMaterialFor(a)!.bands!, second = discMaterialFor(b)!.bands!
    expect(first.seed).not.toBe(second.seed)
    expect(first.vortex?.slice(0, 2)).not.toEqual(second.vortex?.slice(0, 2))
    for (const storm of [first.vortex, second.vortex]) {
      if (!storm) continue
      expect(storm[2]).toBeGreaterThan(0)
      expect(storm[2]).toBeLessThan(0.35)
      expect(Math.abs(storm[3])).toBeLessThan(1)
    }
  })

  it.each([5, 17, 25, 38])('сохраняет материал %s при смене геометрии и выгрузке карт', id => {
    const actor = Actor.find(id)!
    const sphere = new SphereSurfaceMaterial(actor)
    const terrain = new TerrainMaterial(actor)
    for (const m of [sphere, terrain]) {
      m.resetMaterial()
      expect(m.defines.USE_DISC_MATERIAL).toBeTruthy()
      expect(m.defines.USE_DISC_BANDS).toBeUndefined()
      expect(m.uniforms.uDiscTone.value.x).toBe(discMaterialFor(id)!.pivot)
      expect(m.uniforms.uDiscResponse.value).toEqual(sphere.uniforms.uDiscResponse.value)
      expect(m.fragmentShader).toContain('discAlbedo(diffuseSample, diffuseUv,')
      expect(m.fragmentShader.indexOf('directWeight = discReflectance(')).toBeGreaterThan(
        m.fragmentShader.indexOf('directWeight = asteroidRegolithDiffuse('))
      m.dispose()
    }
  })

  it('выключает обработку для процедурного источника, даже если его назначили известному телу', () => {
    const actor = Actor.find(17)!
    const source = RenderingObjects.find(r => r.data.proceduralSurface)!
    const spy = vi.spyOn(actor, 'renderingObject', 'get').mockReturnValue(Actor.find(source.actorId)!.renderingObject)
    try {
      const mat = new SphereSurfaceMaterial(actor)
      expect(mat.defines.USE_DISC_MATERIAL).toBeUndefined()
      mat.dispose()
    } finally {
      spy.mockRestore()
    }
  })
})
