import { Actor } from '@/core/models/Actor'
import { globalWaterLevelMeters } from '@/core/terrain/waterLevel'
import { terrainDataOf } from '@/core/terrain/terrainClassPresets'
import { createMaskPreview } from '@/core/textures/surfacePreview'
import type { Texture } from 'three'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { SphereSurfaceShader } from '@/core/materials/shaders/SphereSurfaceShader'
import { PlanetSurfaceMaterial } from '@/core/materials/PlanetSurfaceMaterial'
import type { IPlanetRenderingObject } from '@/core/models/types'
import type { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'

/**
 * Материал поверхности на SphereGeometry (Planet): гиганты и каменные тела,
 * пока их карта высот не загружена. Карту высот не спрашивает вовсе —
 * рельефных дефайнов и атрибутов патча у сферы нет, в том числе в окне
 * даунгрейда (см. докблок RenderableFactory.swapSurface).
 */
class SphereSurfaceMaterial extends PlanetSurfaceMaterial {
  private oceanPreview?: Texture

  public constructor(model: Actor, atmosphereRegistry?: AtmosphereRegistry) {
    super(model, atmosphereRegistry, new SphereSurfaceShader(model))
    Object.assign(this.defines, this.waterMask(terrainDataOf(model), false))
  }

  private waterMask(planetData: IPlanetRenderingObject, streamed: boolean): Record<string, string> {
    const ocean = !planetData.proceduralSurface && globalWaterLevelMeters(planetData) !== undefined
    this.uniforms.specularMap.value = null
    if (!streamed && !ocean) return {}
    const specularPath = this.model.resources.where('resourceType', 'specular').first()?.getAttribute('path')
    // У глобального океана без отдельной маски берём глубину из A карты
    // склонов. У локальных озёр альфа не задаёт границы водной области.
    const useDepth = ocean && !specularPath
    const path = useDepth ? this.model.resources.where('resourceType', 'slope').first()?.getAttribute('path') : specularPath
    if (!path) return {}
    const loaded = streamed ? resourceStorage.getTexture(path) : undefined
    if (!loaded && useDepth && this.oceanPreview?.name !== `preview:${path}`) {
      this.oceanPreview?.dispose()
      this.oceanPreview = createMaskPreview(path, 'alpha')
    }
    const mask = loaded ?? (useDepth ? this.oceanPreview : undefined)
    if (!mask) return {}
    this.uniforms.specularMap.value = mask

    return {
      USE_SPECULAR: '1',
      ...(ocean && { USE_DISC_OCEAN: '1' }),
      ...(useDepth && loaded && { USE_OCEAN_DEPTH_MASK: '1' })
    }
  }

  protected updatePath(planetData: IPlanetRenderingObject): Record<string, string> {
    return {
      ...this.waterMask(planetData, true),
      // Процедурная деталь облаков гиганта: домен — body-локальный vPosition сферы
      ...(planetData.giantDetail === true && { USE_GIANT_DETAIL: '1' })
    }
  }

  protected resetPath(): Record<string, string> {
    return this.waterMask(terrainDataOf(this.model), false)
  }

  public override dispose(): void {
    this.oceanPreview?.dispose()
    this.oceanPreview = undefined
    super.dispose()
  }
}

export { SphereSurfaceMaterial }
