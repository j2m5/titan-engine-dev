import { afterEach, describe, expect, it } from 'vitest'
import { Texture } from 'three'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { TerrainBoulderMaterial } from '@/core/materials/TerrainBoulderMaterial'
import { Actor } from '@/core/models/Actor'
import { ResourceType } from '@/core/models/types'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { CLIFF_MATERIAL_PATHS, STEEP_DETAIL_PATHS } from '@/core/terrain/steepDetailPaths'

function seedTexture(name: string, width: number = 4, height: number = 2): void {
  const texture = new Texture()
  texture.name = name
  texture.image = { width, height }
  resourceStorage.addTexture(texture)
}

/**
 * Конструктор шейдера поверхности ходит через getTextureOrMake за 'default.png',
 * 'night.jpg' и '' (заглушка кольца) — промах строит PlaceholderTexture на
 * канвасе, которого в jsdom нет (тот же приём, что в остальных спеках материала).
 */
function seedPlaceholderKeys(): void {
  for (const name of ['', 'default.png', 'night.jpg']) seedTexture(name)
}

function seedSteepTextures(paths: { diffuse: string; normal: string; arm: string } = STEEP_DETAIL_PATHS): void {
  for (const path of Object.values(paths)) seedTexture(path)
}

// Энцелад (actorId 25) — ледяное тело, родной набор detailDiffuse = ice_diff (не steep)
function enceladus(): Actor {
  return Actor.find(25)!
}

// Луна (actorId 19) — грунт rocky_trail, обнажённые склоны имеют отдельный набор.
function moon(): Actor {
  return Actor.find(19)!
}

function pathOf(actor: Actor, kind: ResourceType): string {
  return actor.resources.where('resourceType', kind).first()!.getAttribute('path') as string
}

/**
 * Стаб-актор с невалидными ручками steep-зон (steepFull <= steepStart) —
 * образец stubActor других спеков материала (PlanetMaterialProcedural.spec.ts,
 * PlanetCavity.spec.ts): подменяем геттеры-связи плоским объектом.
 */
function stubActorWithInvalidSteepHandles(): Actor {
  return {
    getAttribute: (key: string, fallback?: unknown): unknown => {
      if (key === 'id') return 999
      if (key === 'name') return 'Stub Invalid Steep'
      return fallback
    },
    renderingObject: {
      getAttribute: (key: string): unknown =>
        key === 'data' ? { emission: 1, steepStart: 0.6, steepFull: 0.5 } : undefined
    },
    physicalObject: { getAttribute: (key: string): unknown => (key === 'radius' ? 1000 : undefined) },
    children: { where: () => ({ first: () => undefined, isNotEmpty: () => false }) },
    resources: {
      where: () => ({ first: () => undefined })
    }
  } as unknown as Actor
}

describe('TerrainMaterial: steep-зоны материала (гейт и юниформы, Task 3)', () => {
  afterEach(() => resourceStorage.deleteAllTextures())

  it.each([
    ['Moon', 'volcanic'], ['Mars', 'cliff_side'], ['Io', 'dark_rock'], ['Europa', 'cliff_side']
  ])('%s binds the complete %s scan to cliffs and their detached rocks', (body, scan) => {
    const actor = Actor.query().where({ name: body }).first()!
    const path = (kind: string) => `terrain/${scan}_${kind}.webp`
    seedPlaceholderKeys()
    seedTexture(pathOf(actor, 'diffuse'))
    seedTexture(path('diff'))
    seedTexture(path('nor'))
    const material = new TerrainMaterial(actor)
    const rock = new TerrainBoulderMaterial(material)
    try {
      material.updateMaterial()
      expect(material.uniforms.uSteepGate.value).toBe(0)
      seedTexture(path('arm'))
      material.updateMaterial()
      expect(material.uniforms.uSteepGate.value).toBe(1)
      expect(material.uniforms.uSteepDiffMap.value.name).toBe(path('diff'))
      expect(material.uniforms.uSteepNorMap.value.name).toBe(path('nor'))
      expect(material.uniforms.uSteepArmMap.value.name).toBe(path('arm'))
      expect(rock.uniforms.uSteepNorMap).toBe(material.uniforms.uSteepNorMap)
      resourceStorage.deleteTexture(path('nor'))
      material.updateMaterial()
      expect(rock.uniforms.uSteepGate.value).toBe(0)
    } finally {
      rock.dispose()
      material.dispose()
    }
  })

  it('гейт=1 у Энцелада при всех трёх steep-текстурах в resourceStorage — маска дефолтная', () => {
    seedPlaceholderKeys()
    seedTexture(pathOf(enceladus(), 'diffuse'))
    seedSteepTextures()

    const material = new TerrainMaterial(enceladus())
    material.updateMaterial()

    expect(material.uniforms.uSteepGate.value).toBe(1)
    expect((material.uniforms.uSteepMask.value as { x: number; y: number; z: number }).x).toBeCloseTo(0.35)
    expect((material.uniforms.uSteepMask.value as { x: number; y: number; z: number }).y).toBeCloseTo(0.55)
    expect((material.uniforms.uSteepMask.value as { x: number; y: number; z: number }).z).toBeCloseTo(0.15)
  })

  it('скалы Луны используют отдельный набор, сохраняя rocky_trail на грунте', () => {
    seedPlaceholderKeys()
    seedTexture(pathOf(moon(), 'diffuse'))
    seedSteepTextures(CLIFF_MATERIAL_PATHS.fractured)

    const material = new TerrainMaterial(moon())
    material.updateMaterial()

    expect(pathOf(moon(), 'detailDiffuse')).toBe('terrain/rocky_trail_diff.webp')
    expect(material.uniforms.uSteepDiffMap.value.name).not.toBe(pathOf(moon(), 'detailDiffuse'))
    expect(material.uniforms.uSteepGate.value).toBe(1)
  })

  it('без одной из трёх steep-текстур у Энцелада — гейт 0', () => {
    seedPlaceholderKeys()
    seedTexture(pathOf(enceladus(), 'diffuse'))
    seedTexture(STEEP_DETAIL_PATHS.diffuse)
    seedTexture(STEEP_DETAIL_PATHS.normal)
    // STEEP_DETAIL_PATHS.arm намеренно не сеется — набор неполный

    const material = new TerrainMaterial(enceladus())
    material.updateMaterial()

    expect(material.uniforms.uSteepGate.value).toBe(0)
  })

  it('невалидные ручки (steepFull <= steepStart) — updateMaterial бросает громко, с полем steepFull', () => {
    seedPlaceholderKeys()

    const material = new TerrainMaterial(stubActorWithInvalidSteepHandles())

    expect(() => material.updateMaterial()).toThrow(/steepFull/)
  })

  it('resetMaterial обнуляет гейт и сэмплеры steep-зоны', () => {
    seedPlaceholderKeys()
    seedTexture(pathOf(enceladus(), 'diffuse'))
    seedSteepTextures()

    const material = new TerrainMaterial(enceladus())
    material.updateMaterial()
    expect(material.uniforms.uSteepGate.value).toBe(1)

    material.resetMaterial()

    expect(material.uniforms.uSteepGate.value).toBe(0)
    expect(material.uniforms.uSteepNorMap.value).toBeNull()
    expect(material.uniforms.uSteepArmMap.value).toBeNull()
    expect(material.uniforms.uSteepDiffMap.value).toBeNull()
  })
})
