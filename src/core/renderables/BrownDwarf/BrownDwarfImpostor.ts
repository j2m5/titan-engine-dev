import {
  BufferGeometry,
  Matrix4,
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
import { BROWN_DWARF_IMPOSTOR_PIXELS, worldSizeForPixels } from '@/core/helpers/apparentSize'
import { surfaceUniforms } from './BrownDwarfSurfaceUniforms'
import { BrownDwarf } from '@/core/renderables/BrownDwarf/BrownDwarf'
import { BrownDwarfImpostorShaderTemplate } from '@/core/renderables/BrownDwarf/BrownDwarfImpostorShaderTemplate'

/**
 * Билборд-импостор карлика: дальний уровень LOD.
 *
 * Общие Uniform связывают палитру, облака и время с материалом сферы.
 * SceneManager обновляет тело и на скрытом уровне LOD.
 */
class BrownDwarfImpostor extends Mesh {
  declare public geometry: BufferGeometry
  declare public material: ShaderMaterial

  private readonly worldPosition: Vector3 = new Vector3()
  private readonly cameraPosition: Vector3 = new Vector3()
  private readonly bodyRotation: Matrix4 = new Matrix4()
  private readonly billboardRotation: Matrix4 = new Matrix4()

  public constructor(
    private readonly body: BrownDwarf,
    private readonly renderer: WebGLRenderer
  ) {
    super()

    this.geometry = new PlaneGeometry(1, 1)

    // NormalBlending и depthWrite: false — как у импостора звезды: квад
    // перекрывает фон непрозрачным диском, но не режет объекты позади
    // prepareSource обязателен: без него `#include <brownDwarfSurface>` уедет
    // в компилятор как есть, и шейдер не соберётся. Диск делает то же в
    // BrownDwarfMaterial
    this.material = new ShaderMaterial({
      vertexShader: AbstractShader.prepareSource(BrownDwarfImpostorShaderTemplate.vertexShader),
      fragmentShader: AbstractShader.prepareSource(BrownDwarfImpostorShaderTemplate.fragmentShader),
      uniforms: UniformsUtils.clone(BrownDwarfImpostorShaderTemplate.uniforms),
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: NormalBlending
    })

    for (const key of Object.keys(surfaceUniforms)) {
      this.material.uniforms[key] = body.material.uniforms[key]
    }

    // Поворот считается в onBeforeRender по той же причине, что у диска:
    // lookAt в updateView меняет НАШУ матрицу, а пересчитывает её
    // scene.updateMatrixWorld() уже внутри рендера.
    //
    // Ключевое: нормаль псевдосферы живёт в системе САМОГО БИЛБОРДА (её задают
    // координаты внутри квада), а не камеры. Ориентация билборда идёт от
    // lookAt — то есть от направления НА камеру, — и совпадает с ориентацией
    // камеры только когда тело точно на оси взгляда. Взять матрицу камеры
    // значило бы крутить узор при панорамировании: диск такого не делает,
    // и на переключении LOD это был бы видимый скачок.
    this.onBeforeRender = (): void => {
      this.bodyRotation.extractRotation(this.body.matrixWorld).invert()
      this.body.updateLightDirection(this.bodyRotation)
      this.billboardRotation.extractRotation(this.matrixWorld)

      this.material.uniforms.uBodyRotation.value.setFromMatrix4(this.bodyRotation.multiply(this.billboardRotation))
    }
  }

  public updateView(camera: PerspectiveCamera): void {
    // После слежения и коллизий, до отсечения: те же финальные координаты, что у LOD.
    const cameraPosition: Vector3 = camera.getWorldPosition(this.cameraPosition)

    this.lookAt(cameraPosition)

    // Позиция мировая, а не локальная: билборд висит в нуле родительского узла.
    // Ту же величину меряет LOD.update, выбирая между диском и билбордом
    const distance: number = this.getWorldPosition(this.worldPosition).distanceTo(cameraPosition)
    const viewportHeight: number = this.renderer.domElement.height
    const worldSize: number = worldSizeForPixels(BROWN_DWARF_IMPOSTOR_PIXELS, distance, camera.fov, viewportHeight)

    this.scale.setScalar(worldSize)
  }
}

export { BrownDwarfImpostor }
