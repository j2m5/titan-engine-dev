import {
  BufferGeometry, Color, Float32BufferAttribute, Points, ShaderChunk, ShaderMaterial,
  Vector3, Vector4, type WebGLRenderer
} from 'three'
import { ownsSceneSubtree } from '@/core/lifecycle/Disposable'
import { SeededRandom } from '@/core/renderables/DetailedRingStreamingSystem/SeededRandom'
import type { BeltPointLayerParams } from '@/core/renderables/DetailedRingStreamingSystem/BeltPointLayer'
import { PIXEL_RAD } from '@/core/renderables/DetailedRingStreamingSystem/cascadeScale'

interface SystemBeltPointParams extends BeltPointLayerParams {
  iceFraction: number
  iceColor: Color
}

// Единица расстояния — внешний порог L1 крупнейших тел. На грани куба
// вклад уже нулевой, поэтому перенос через грань не даёт скачка.
const CELL_SIZE = 8

const vertexShader = /* glsl */ `
  ${ShaderChunk.common}
  ${ShaderChunk.logdepthbuf_pars_vertex}
  attribute vec2 sizeIce;
  uniform vec3 uCell;
  uniform vec3 uOffset;
  uniform vec3 uCameraLocal;
  uniform float uCellSize;
  uniform float uLimit;
  uniform float uHalfThickness;
  uniform float uDensity;
  uniform float uScale;
  uniform vec3 uRock;
  uniform vec3 uIce;
  varying vec3 vColor;
  varying float vWeight;
  varying float vDiameter;

  // Разные копии одного образца в соседних ячейках не должны повторять рисунок.
  // Хеш привязан к индексу ячейки в поясе и не зависит от движения камеры.
  vec3 scatter(ivec3 cell) {
    uvec3 xyz = uvec3(cell);
    uint h = xyz.x * 73856093u ^ xyz.y * 19349663u ^ xyz.z * 83492791u ^ uint(gl_VertexID);
    h = (h ^ (h >> 16u)) * 0x7feb352du;
    h = (h ^ (h >> 15u)) * 0x846ca68bu;
    h ^= h >> 16u;
    vec3 bits = vec3(uvec3(h, h >> 10u, h >> 20u) & 1023u);
    return (bits / 1023.0 - 0.5) * 0.075;
  }

  void main() {
    vec3 local = position - uOffset;
    vec3 wrap = floor(local + 0.5);
    vec3 delta = (local - wrap + scatter(ivec3(uCell - wrap))) * uCellSize;
    float dist = length(delta);
    float d = dist / uLimit;
    float height = abs(uCameraLocal.y + delta.y) / uHalfThickness;
    // До грани 4 радиуса. Даже при максимальном сдвиге 0.3 точка успевает исчезнуть.
    float weight = smoothstep(0.6, 1.0, d) * (1.0 - smoothstep(2.5, 3.65, d));
    vec4 mvPosition = vec4(mat3(modelViewMatrix) * delta, 1.0);
    if (weight <= 0.0 || height >= 1.0 || mvPosition.z >= 0.0) {
      gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
      gl_PointSize = 1.0;
      return;
    }
    gl_Position = projectionMatrix * mvPosition;
    ${ShaderChunk.logdepthbuf_vertex}

    // Видимая освещённая доля сферы. В сторону звезды остаётся тёмный силуэт.
    float lit = clamp(0.5 + 0.5 * dot(delta / dist, normalize(uCameraLocal)), 0.0, 1.0);
    vColor = mix(uRock, uIce, sizeIce.y) * (0.03 + 0.97 * lit * sqrt(lit));
    vDiameter = clamp(sizeIce.x * uScale * projectionMatrix[1][1] / -mvPosition.z, 0.0, 4.0);
    vWeight = weight * min(1.0, uDensity * (1.0 - height));
    gl_PointSize = max(2.0, ceil(vDiameter) + 1.0);
  }
`

const fragmentShader = /* glsl */ `
  ${ShaderChunk.logdepthbuf_pars_fragment}
  varying vec3 vColor;
  varying float vWeight;
  varying float vDiameter;
  void main() {
    vec2 p = abs(gl_PointCoord - 0.5) * max(2.0, ceil(vDiameter) + 1.0);
    vec2 tent = max(vec2(0.0), 1.0 - p);
    float unresolved = tent.x * tent.y * min(1.0, vDiameter * vDiameter);
    float radius = 0.5 * vDiameter;
    float resolved = 1.0 - smoothstep(radius - 0.5, radius + 0.5, length(p));
    float alpha = vWeight * mix(unresolved, resolved, smoothstep(1.0, 1.5, vDiameter));
    if (alpha <= 0.0) discard;
    ${ShaderChunk.logdepthbuf_fragment}
    gl_FragColor = vec4(vColor, alpha);
  }
`

/**
 * Общий бюджет точек сосредоточен вокруг камеры. На CPU отделяем целый номер
 * ячейки от дробного смещения, чтобы сохранить точность на десятках а.е.
 */
export class SystemBeltPoints extends Points<BufferGeometry, ShaderMaterial> {
  public readonly [ownsSceneSubtree] = true
  private disposed = false
  private readonly viewport = new Vector4()
  private readonly cellSize: number

  public constructor(private readonly params: SystemBeltPointParams) {
    const { count, maxDistance, lightTint } = params
    const rng = new SeededRandom(params.seed)
    const positions = new Float32Array(count * 3)
    const sizeIce = new Float32Array(count * 2)
    for (let i = 0; i < count; ++i) {
      positions[3 * i] = rng.next()
      positions[3 * i + 1] = rng.next()
      positions[3 * i + 2] = rng.next()
      sizeIce[2 * i] = rng.range(0.6, 1.4)
      sizeIce[2 * i + 1] = rng.next() < params.iceFraction ? 1 : 0
    }

    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    geometry.setAttribute('sizeIce', new Float32BufferAttribute(sizeIce, 2))
    const cellSize = maxDistance * CELL_SIZE
    const material = new ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false,
      uniforms: {
        uCell: { value: new Vector3() },
        uOffset: { value: new Vector3() },
        uCameraLocal: { value: new Vector3() },
        uHalfThickness: { value: params.halfThickness },
        uCellSize: { value: cellSize },
        uLimit: { value: maxDistance },
        uDensity: { value: 0 },
        uScale: { value: 0 },
        uRock: { value: params.color.clone().multiply(lightTint.color) },
        uIce: { value: params.iceColor.clone().multiply(lightTint.color) }
      }
    })
    super(geometry, material)
    this.cellSize = cellSize
    this.name = 'BeltPointLayer'
    this.frustumCulled = false
  }

  public override onBeforeRender(renderer: WebGLRenderer): void {
    const height = renderer.getCurrentViewport(this.viewport).w
    this.material.uniforms.uScale.value = this.params.pointScale * PIXEL_RAD * 0.5 * height
  }

  public setObserver(local: Vector3, distance: number): void {
    this.visible = distance < this.cellSize * 0.5 && this.params.count > 0
    if (!this.visible) return
    const { innerR, outerR, profile, angularProfile } = this.params
    const u = this.material.uniforms
    u.uCameraLocal.value.copy(local)
    const offset: Vector3 = u.uOffset.value.copy(local).divideScalar(this.cellSize)
    const cell: Vector3 = u.uCell.value.copy(offset).floor()
    offset.sub(cell)

    // Размер окрестности много меньше шага профилей. Для всей ячейки
    // интерполируем один вес по центрам бинов, как при фильтрации текстуры.
    const r = (Math.hypot(local.x, local.z) - innerR) / (outerR - innerR)
    const x = Math.max(0, Math.min(profile.length - 1, r * profile.length - 0.5))
    const i = Math.floor(x)
    let weight = profile[i] + (profile[Math.ceil(x)] - profile[i]) * (x - i)
    if (angularProfile) {
      const n = angularProfile.length
      const a = (1 + Math.atan2(local.z, local.x) / (2 * Math.PI)) * n - 0.5
      const j = Math.floor(a)
      const left = angularProfile[j % n]
      weight *= left + (angularProfile[(j + 1) % n] - left) * (a - j)
    }
    u.uDensity.value = weight
  }

  public dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.geometry.dispose()
    this.material.dispose()
  }
}
