import {
  AdditiveBlending, BackSide, type BufferGeometry, type Camera, Mesh, ShaderMaterial,
  type Texture, Uniform, Vector2, Vector3, type WebGLRenderer, type Scene
} from 'three'
import { SpaceScale } from '@/core/constants'
import { observerUniforms } from '@/core/graphic/effects/atmosphere/refractionShader'
import { DEPTH_VOLUME_LAYER, type DepthVolume } from '@/core/graphic/passes/DepthVolume'
import type { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'

/** Газ, добавляющий свет вдоль луча до непрозрачной глубины сцены. */
export abstract class AdditiveVolume extends Mesh<BufferGeometry, ShaderMaterial> implements DepthVolume {
  public readonly supportsDepthVolumeBatch = true
  private readonly center = new Vector3()
  private readonly eye = new Vector3()

  protected constructor(geometry: BufferGeometry, material: ShaderMaterial, private readonly registry: DepthVolumeRegistry) {
    super(geometry, material)
    material.uniforms = {
      ...observerUniforms,
      uEye: new Uniform(new Vector3()),
      uPixel: new Uniform(0),
      uSceneDepth: new Uniform(null),
      uResolution: new Uniform(new Vector2(1, 1)),
      uLogFarFactor: new Uniform(0),
      ...material.uniforms
    }
    material.side = BackSide
    material.blending = AdditiveBlending
    material.premultipliedAlpha = true
    material.transparent = true
    material.depthWrite = false
    material.depthTest = false
    this.name = material.name
    this.layers.set(DEPTH_VOLUME_LAYER)
    // Размер прокси задаётся в вершинном шейдере.
    this.frustumCulled = false
    registry.register(this)
  }

  public get boundingRadius(): number {
    return this.material.uniforms.uExtent.value * SpaceScale
  }

  public override onBeforeRender(_renderer: WebGLRenderer, _scene: Scene, camera: Camera): void {
    this.eye.setFromMatrixPosition(camera.matrixWorld)
    this.center.setFromMatrixPosition(this.matrixWorld)
    const u = this.material.uniforms
    u.uEye.value.subVectors(this.eye, this.center).divideScalar(SpaceScale)
    u.uPixel.value = 2 / (u.uResolution.value.y * camera.projectionMatrix.elements[5])
  }

  public bindSceneDepth(sceneDepth: Texture, resolution: Vector2, logFarFactor: number): void {
    const u = this.material.uniforms
    u.uSceneDepth.value = sceneDepth
    u.uResolution.value.copy(resolution)
    u.uLogFarFactor.value = logFarFactor
  }

  public unbindSceneDepth(): void {
    const u = this.material.uniforms
    u.uSceneDepth.value = null
    u.uLogFarFactor.value = 0
  }

  public dispose(): void {
    this.registry.unregister(this)
  }
}
