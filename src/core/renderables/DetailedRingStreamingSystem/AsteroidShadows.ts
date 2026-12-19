import {
  type Camera, DepthTexture, DoubleSide, InstancedMesh, MathUtils, NearestFilter, RedFormat,
  ShaderMaterial, UnsignedShortType, type WebGLRenderer, WebGLRenderTarget
} from 'three'
import type { InstancePool } from './InstancePool'

const SIZE = 1024
const TILES = 4

interface Caster {
  mesh: InstancedMesh
  index: number
  size: number
}

/**
 * Четыре крупнейших видимых обломка получают по четверти общей карты.
 * Проекция в локальных координатах самой формы не зависит от расстояния
 * до начала пояса. Карта содержит только собственную тень каждого тела.
 */
export class AsteroidShadows {
  private target?: WebGLRenderTarget
  private depth?: ShaderMaterial
  private readonly casters: Caster[] = []

  public constructor(private readonly renderer: WebGLRenderer, private readonly pool: InstancePool) {}

  public update(camera: Camera): void {
    const { renderer, pool, casters } = this
    const receiver = pool.geometryMaterial
    const map = receiver.uniforms.uRockShadowMap
    map.value = null
    casters.length = 0
    for (const near of pool.nearMeshes) {
      for (const mesh of near.children) {
        if (!(mesh instanceof InstancedMesh) || !mesh.visible) continue
        const attr = mesh.geometry.getAttribute('instanceRelief')
        if (!attr) continue
        for (let index = 0; index < mesh.count; index++) {
          const weight = attr.getX(index)
          if (weight > 0.18) casters.push({ mesh, index, size: attr.getW(index) })
        }
      }
    }
    if (!casters.length || renderer.xr.isPresenting || renderer.getContext().isContextLost()) return
    casters.sort((a, b) => b.size - a.size)
    const threshold = casters[TILES]?.size ?? 0
    const count = Math.min(casters.length, TILES)
    for (let i = 0; i < count; i++) {
      const { mesh, index, size } = casters[i]
      const attr = mesh.geometry.getAttribute('instanceRelief')
      const weight = attr.getX(index)
      const strength = MathUtils.smoothstep(weight, 0.18, 0.7) *
        MathUtils.smoothstep(size, threshold, threshold + 0.04)
      attr.setXYZ(index, weight, i + 1, strength)
      attr.needsUpdate = true
    }

    if (!this.target) {
      this.target = new WebGLRenderTarget(SIZE, SIZE, {
        format: RedFormat, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false
      })
      this.target.depthTexture = new DepthTexture(SIZE, SIZE, UnsignedShortType)
    }
    this.depth ??= new ShaderMaterial({
      name: 'Asteroid local shadow depth',
      uniforms: receiver.uniforms,
      defines: { ...receiver.defines, ASTEROID_CAST_SHADOW: 1 },
      vertexShader: receiver.vertexShader,
      fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
      side: DoubleSide,
      colorWrite: false
    })

    const previous = renderer.getRenderTarget()
    const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel()
    const autoClear = renderer.autoClear, reset = renderer.info.autoReset
    const shadows = renderer.shadowMap.autoUpdate
    try {
      renderer.autoClear = false
      renderer.info.autoReset = false
      renderer.shadowMap.autoUpdate = false
      renderer.setRenderTarget(this.target)
      renderer.clearDepth()
      for (let i = 0; i < count; i++) {
        const { mesh } = casters[i]
        // Один вызов для всех инстансов одной формы, в том числе при
        // нескольких выбранных камнях одного архетипа.
        if (mesh.material === this.depth) continue
        mesh.material = this.depth
        renderer.render(mesh, camera)
      }
      map.value = this.target.depthTexture
    } finally {
      for (let i = 0; i < count; i++) casters[i].mesh.material = receiver
      renderer.setRenderTarget(previous, face, mip)
      renderer.autoClear = autoClear
      renderer.info.autoReset = reset
      renderer.shadowMap.autoUpdate = shadows
    }
  }

  public dispose(): void {
    this.pool.geometryMaterial.uniforms.uRockShadowMap.value = null
    this.target?.dispose()
    this.target = undefined
    this.depth?.dispose()
    this.depth = undefined
    this.casters.length = 0
  }
}
