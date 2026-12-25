import {
  BufferGeometry,
  Mesh,
  NormalBlending,
  PerspectiveCamera,
  PlaneGeometry,
  ShaderMaterial,
  UniformsUtils,
  Vector3,
  type WebGLRenderer
} from 'three'
import { AbstractShader } from '@/core/materials/shaders/AbstractShader'
import { frameHeightAt, WHITE_DWARF_IMPOSTOR_PIXELS } from '@/core/helpers/apparentSize'
import { WhiteDwarf } from '@/core/renderables/WhiteDwarf/WhiteDwarf'
import { WhiteDwarfImpostorShaderTemplate } from '@/core/renderables/WhiteDwarf/WhiteDwarfImpostorShaderTemplate'

/** Излучение звезды общее для точки и разрешённого диска. */
const SHARED_UNIFORMS = ['uColorBase', 'uPlanckX', 'uCoreIntensity'] as const

class WhiteDwarfImpostor extends Mesh {
  declare public geometry: BufferGeometry
  declare public material: ShaderMaterial

  private readonly worldPosition: Vector3 = new Vector3()
  private readonly cameraPosition: Vector3 = new Vector3()

  public constructor(
    body: WhiteDwarf,
    private readonly renderer: WebGLRenderer
  ) {
    super()

    this.geometry = new PlaneGeometry(1, 1)

    // NormalBlending и depthWrite: false — как у импостора звезды: квад
    // перекрывает фон непрозрачным диском, но не режет объекты позади.
    // prepareSource обязателен: без него `#include <whiteDwarfSurface>` уедет
    // в компилятор как есть, и шейдер не соберётся
    this.material = new ShaderMaterial({
      vertexShader: AbstractShader.prepareSource(WhiteDwarfImpostorShaderTemplate.vertexShader),
      fragmentShader: AbstractShader.prepareSource(WhiteDwarfImpostorShaderTemplate.fragmentShader),
      uniforms: UniformsUtils.clone(WhiteDwarfImpostorShaderTemplate.uniforms),
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: NormalBlending
    })

    for (const key of SHARED_UNIFORMS) {
      this.material.uniforms[key] = body.material.uniforms[key]
    }

    // При скачке камеры диск может скрыться до следующего onBeforeRender.
    // Для точки карлика всегда нужна дальняя экспозиция 1. Пульсар сохраняет общую.
    if (body.isPulsar) {
      this.material.uniforms.uProximityExposure = body.material.uniforms.uProximityExposure
    }
  }

  public updateView(camera: PerspectiveCamera): void {
    const cameraPosition: Vector3 = camera.getWorldPosition(this.cameraPosition)

    this.lookAt(cameraPosition)

    // Позиция мировая, а не локальная: билборд висит в нуле родительского узла.
    // Ту же величину меряет LOD.update, выбирая между диском и билбордом
    const distance: number = this.getWorldPosition(this.worldPosition).distanceTo(cameraPosition)
    const viewportHeight: number = this.renderer.domElement.height
    const worldSize: number = (WHITE_DWARF_IMPOSTOR_PIXELS / viewportHeight) * frameHeightAt(distance, camera.fov)

    this.scale.setScalar(worldSize)
  }

  public dispose(): void {
    this.geometry.dispose()
    this.material.dispose()
  }
}

export { WhiteDwarfImpostor, SHARED_UNIFORMS }
