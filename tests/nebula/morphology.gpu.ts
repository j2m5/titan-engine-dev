import {
  Camera, Data3DTexture, DataUtils, GLSL3, HalfFloatType, Mesh, NoBlending, PerspectiveCamera, PlaneGeometry, RGFormat, Scene,
  ShaderMaterial, Uniform, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { DEPTH_VOLUME_LAYER } from '@/core/graphic/passes/DepthVolume'
import { NebulaVolume } from '@/core/renderables/Nebula/volume/NebulaVolume'
import { RenderingObjects } from '@storage/database'
import { nebulaParamsFromData } from '@/core/renderables/Nebula/NebulaRenderingData'
import { mergeNebulaParams, type NebulaParams } from '@/core/renderables/Nebula/NebulaParams'
import { NebulaRaymarchMaterial } from '@/core/renderables/Nebula/material/NebulaRaymarchMaterial'
import { nebulaNoiseChunk } from '@/core/renderables/Nebula/material/shader/chunks/NebulaNoise'
import { nebulaDensityChunk } from '@/core/renderables/Nebula/material/shader/chunks/NebulaDensity'
import { nebulaColorChunk } from '@/core/renderables/Nebula/material/shader/chunks/NebulaColor'
import { noiseFunctions } from '@/core/materials/shaders/lib/chunks/Noise'

const SIZE = 128
const profile = (actor: number) => nebulaParamsFromData(RenderingObjects.find(row => row.actorId === actor)!.data)

function difference(a: Float32Array, b: Float32Array, channel: number): number {
  let total = 0, delta = 0
  for (let i = channel; i < a.length; i += 4) {
    total += a[i]
    delta += Math.abs(a[i] - b[i])
  }
  return delta / Math.max(1, total)
}

// Hold both RG channels constant so changing the filament seed can only
// affect the close-range light, never the projected silhouette or alpha.
function checkFineDetail(renderer: WebGLRenderer, target: WebGLRenderTarget): number {
  const params = profile(112)
  const volume = new NebulaVolume(params)
  const data = new Uint8Array([105, 80])
  const texture = new Data3DTexture(data, 1, 1, 1)
  texture.format = RGFormat
  texture.needsUpdate = true
  const scene = new Scene(), camera = new PerspectiveCamera(50, 1, 0.01, 100)
  camera.layers.enable(DEPTH_VOLUME_LAYER)
  scene.add(volume)
  volume.material.setBakedDensityTexture(texture)
  const render = (z: number, filamentSeed: number) => {
    camera.position.z = z
    volume.material.setUniformsFromParams(mergeNebulaParams({ noise: { filamentSeed } }, params))
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    const raw = new Uint16Array(SIZE * SIZE * 4)
    renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, raw)
    return Float32Array.from(raw, value => DataUtils.fromHalfFloat(value))
  }
  try {
    renderer.setClearColor(0, 0)
    const a = render(0.6, 51), b = render(0.6, 99)
    const near = difference(a, b, 0)
    const alpha = difference(a, b, 3)
    const far = difference(render(5, 51), render(5, 99), 0)
    params.dust.strength = 0
    const noDust = render(0.6, 51)
    data[1] = 0
    texture.needsUpdate = true
    if (difference(noDust, render(0.6, 51), 0) !== 0) throw new Error('Disabled dust affected gas detail')
    if (!Number.isFinite(near) || near < 0.01 || alpha !== 0 || far !== 0 || renderer.getContext().getError()) {
      throw new Error(`Near filaments: ${JSON.stringify({ near, alpha, far })}`)
    }
    return near
  } finally {
    renderer.setRenderTarget(null)
    volume.dispose()
    volume.geometry.dispose()
    volume.material.dispose()
    texture.dispose()
  }
}

/** A slice through the actual seed, plus the red/blue response at fixed gas density. */
export function checkNebulaMorphology(): Record<string, number> {
  const renderer = new WebGLRenderer()
  const scene = new Scene(), camera = new Camera()
  const target = new WebGLRenderTarget(SIZE, SIZE, { type: HalfFloatType })
  const volume = new NebulaRaymarchMaterial(profile(109))
  const material = new ShaderMaterial({
    glslVersion: GLSL3, blending: NoBlending,
    uniforms: { ...volume.uniforms, uPlane: new Uniform(0) },
    vertexShader: 'void main() { gl_Position = vec4(position, 1.0); }',
    fragmentShader: `
      precision highp float;
      out vec4 result;
      ${noiseFunctions}
      ${nebulaNoiseChunk}
      ${nebulaDensityChunk}
      ${nebulaColorChunk}
      uniform float uPlane;
      void main() {
        vec2 uv = gl_FragCoord.xy / ${SIZE}.0 * 2.0 - 1.0;
        vec3 p = vec3(uv, uPlane);
        vec3 equator = transpose(uShapeRotation) * (vec3(uv.x, 0.0, 0.0) / uInvAxis);
        float dust = uv.y > 0.0 ? uDustStrength : 0.0;
        result = vec4(nebulaMedium(p), nebulaGasColor(0.45, equator, 0.0, dust).rb);
      }`
  })
  const mesh = new Mesh(new PlaneGeometry(2, 2), material)
  scene.add(mesh)
  const slice = (p: NebulaParams, plane = 0.1) => {
    volume.setUniformsFromParams(p)
    material.uniforms.uPlane.value = plane
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    const raw = new Uint16Array(SIZE * SIZE * 4)
    renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, raw)
    const values = Float32Array.from(raw, value => DataUtils.fromHalfFloat(value))
    if (renderer.getContext().getError() || values.some((value, i) => !Number.isFinite(value) || value < 0 ||
      (i % 4 < 2 && value > 1))) throw new Error('Invalid nebula slice')
    return values
  }
  const metrics: Record<string, number> = {}
  try {
    for (const actor of [109, 112, 115, 143, 146, 100, 118, 136, 137, 138]) {
      const p = profile(actor)
      const current = slice(p)
      const legacy = slice(mergeNebulaParams({ morphology: 'diffuse' }, p))
      metrics[`gas${actor}`] = difference(current, legacy, 0)
      if (p.morphology === 'filamentary') metrics[`dust${actor}`] = difference(current, legacy, 1)
      if (actor === 109 || actor === 112) {
        const inner = Math.floor((actor === 109 ? 1.68 : 1.56) * SIZE / 2) * 4
        const outer = Math.floor(1.88 * SIZE / 2) * 4
        metrics[`blue${actor}`] = current[inner + 3] - current[inner + 2]
        metrics[`red${actor}`] = current[outer + 2] - current[outer + 3]
        metrics[`shield${actor}`] = current[inner + 3] - current[inner + 3 + SIZE * (SIZE - 1) * 4]
      }
    }
    for (const actor of [109, 143, 118]) {
      const p = profile(actor)
      const off = slice(mergeNebulaParams({ noise: { filamentStrength: 0 } }, p))
      const tiny = slice(mergeNebulaParams({ noise: { filamentStrength: 0.00001 } }, p))
      if (difference(off, tiny, 0) > 0.001) throw new Error(`Filament discontinuity on ${actor}`)
      if (difference(slice(p), slice(mergeNebulaParams({ noise: { ridged: 0 } }, p)), 0) < 0.03) {
        throw new Error(`Ineffective ridge control on ${actor}`)
      }
    }
    const p = profile(118), cloud = slice(p)
    const reseeded = slice(mergeNebulaParams({ dust: { seed: 777 } }, p))
    metrics.dustSeed = difference(cloud, reseeded, 1)
    if (difference(cloud, reseeded, 0) > 0.001 || difference(cloud, slice(p), 0) > 0.001 ||
      Object.values(metrics).some(v => v < 0.08)) throw new Error(`Nebula structures: ${JSON.stringify(metrics)}`)
    metrics.near = checkFineDetail(renderer, target)
    return metrics
  } finally {
    renderer.setRenderTarget(null)
    mesh.geometry.dispose()
    material.dispose()
    volume.dispose()
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
