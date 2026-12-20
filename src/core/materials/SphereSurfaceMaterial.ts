import { Actor } from '@/core/models/Actor'
import { globalWaterLevelMeters } from '@/core/terrain/waterLevel'
import { SphereSurfaceShader } from '@/core/materials/shaders/SphereSurfaceShader'
import { PlanetSurfaceMaterial, type SurfaceMaps } from '@/core/materials/PlanetSurfaceMaterial'
import type { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'

/**
 * Материал поверхности на SphereGeometry (Planet): гиганты и каменные тела,
 * пока их карта высот не загружена. Карту высот не спрашивает вовсе —
 * рельефных дефайнов и атрибутов патча у сферы нет, в том числе в окне
 * даунгрейда (см. докблок RenderableFactory.swapSurface).
 */
class SphereSurfaceMaterial extends PlanetSurfaceMaterial {
  public constructor(model: Actor, atmosphereRegistry?: AtmosphereRegistry) {
    super(model, atmosphereRegistry, new SphereSurfaceShader(model))
  }

  protected updatePath({ planetData, specularMap }: SurfaceMaps): Record<string, string> {
    this.uniforms.specularMap.value = specularMap

    return {
      // Маска задаёт блик. Для глобального океана она также заменяет
      // покрытие оболочки до загрузки рельефа. Региональные озёра исключены.
      ...(specularMap && { USE_SPECULAR: '1' }),
      ...(specularMap && !planetData.proceduralSurface && globalWaterLevelMeters(planetData) !== undefined && {
        USE_DISC_OCEAN: '1'
      }),
      // Процедурная деталь облаков гиганта: домен — body-локальный vPosition сферы
      ...(planetData.giantDetail === true && { USE_GIANT_DETAIL: '1' })
    }
  }

  protected resetPath(): void {
    this.uniforms.specularMap.value = null
  }
}

export { SphereSurfaceMaterial }
