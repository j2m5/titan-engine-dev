import {
  AdditiveBlending, BackSide, type BufferGeometry, type Camera, Mesh, ShaderMaterial,
  type Texture, Uniform, Vector2, Vector3, type WebGLRenderer, type Scene
} from 'three'
import { SpaceScale } from '@/core/constants'
import { observerUniforms } from '@/core/graphic/effects/atmosphere/refractionShader'
import { DEPTH_VOLUME_LAYER, type DepthVolume } from '@/core/graphic/passes/DepthVolume'
import type { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { comaFragment, comaVertex } from './comaShader'
import { CometStreams } from './CometStreams'
import { tailFragment, tailVertex } from './tailShader'

/** Оболочка или набор потоков. Оба прохода читают одну и ту же непрозрачную глубину. */
export class CometVolume extends Mesh<BufferGeometry, ShaderMaterial> implements DepthVolume {
  public readonly supportsDepthVolumeBatch = true
  public boundingRadius = 0
  private readonly center = new Vector3()
  private readonly eye = new Vector3()

  constructor(geometry: BufferGeometry, radiusKm: number, private readonly registry: DepthVolumeRegistry) {
    const streams = geometry instanceof CometStreams
    super(geometry, new ShaderMaterial({
      name: streams ? 'CometStreams' : 'Coma',
      vertexShader: streams ? tailVertex : comaVertex,
      fragmentShader: streams ? tailFragment : comaFragment,
      uniforms: {
        ...observerUniforms,
        uEye: new Uniform(new Vector3()),
        uPixel: new Uniform(0),
        uRadius: new Uniform(radiusKm),
        uExtent: new Uniform(0),
        uActivity: new Uniform(0),
        uSun: new Uniform(new Vector3()),
        uPole: new Uniform(new Vector3()),
        uSceneDepth: new Uniform(null),
        uResolution: new Uniform(new Vector2(1, 1)),
        uLogFarFactor: new Uniform(0)
      },
      side: BackSide,
      blending: AdditiveBlending,
      premultipliedAlpha: true,
      transparent: true,
      depthWrite: false,
      depthTest: false
    }))
    this.name = this.material.name
    this.layers.set(DEPTH_VOLUME_LAYER)
    // Размер прокси и кривизна потоков задаются в вершинном шейдере.
    this.frustumCulled = false
    this.visible = false
    registry.register(this)
  }

  public setActivity(activity: number, extent: number, antiSun: Vector3, normal: Vector3): void {
    this.visible = activity > 0
    this.boundingRadius = extent * SpaceScale
    const u = this.material.uniforms
    u.uActivity.value = activity
    u.uExtent.value = extent
    u.uSun.value.copy(antiSun).negate()
    u.uPole.value.copy(normal)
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
