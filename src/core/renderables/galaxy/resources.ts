import {
  AddEquation, BufferGeometry, CustomBlending, Data3DTexture, GLSL3, HalfFloatType,
  LinearFilter, LinearMipmapLinearFilter, Mesh, NoBlending, OneFactor, Points, RawShaderMaterial,
  RedFormat, RepeatWrapping, Sphere, UnsignedByteType, WebGLRenderTarget, type IUniform
} from 'three'
import { screenVertex } from './shaders/composite'
import type { profile } from './quality'

/** One repeatable, tileable R8 lattice shared by disk synthesis and the two 3D passes. */
export function noiseTexture(): Data3DTexture {
  const size = 128
  const data = new Uint8Array(size ** 3)
  let state = 41364373
  for (let i = 0; i < data.length; i++) {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    data[i] = state & 255
  }
  const texture = new Data3DTexture(data, size, size, size)
  texture.format = RedFormat
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping
  texture.magFilter = texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

function hdr(count = 1): WebGLRenderTarget {
  return new WebGLRenderTarget(1, 1, { count, type: HalfFloatType, depthBuffer: false })
}

export class GalaxyTargets {
  readonly field: WebGLRenderTarget
  readonly volume = hdr(3)
  readonly light = hdr()
  readonly bloom = Array.from({ length: 6 }, () => hdr())

  constructor(size: number) {
    this.field = new WebGLRenderTarget(size, size, {
      depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter
    })
    // Only the radiance needs HDR. Two RGBA8 attachments store the eight optical depths.
    this.volume.textures[1].type = this.volume.textures[2].type = UnsignedByteType
  }

  resize({ width, height, volumeWidth, volumeHeight }: ReturnType<typeof profile>): void {
    this.volume.setSize(volumeWidth, volumeHeight)
    this.light.setSize(width, height)
    for (const target of this.bloom) {
      width = Math.max(1, width >> 1)
      height = Math.max(1, height >> 1)
      target.setSize(width, height)
    }
  }

  dispose(): void {
    this.field.dispose()
    this.volume.dispose()
    this.light.dispose()
    for (const target of this.bloom) target.dispose()
  }
}

/** All passes use gl_VertexID, including the point populations. No vertex buffers. */
export function pass(
  name: string, uniforms: Record<string, IUniform>, fragmentShader: string, additive = false, vertexShader = screenVertex
) {
  const material = new RawShaderMaterial({
    name, uniforms, vertexShader, fragmentShader, glslVersion: GLSL3,
    depthWrite: false, depthTest: false, toneMapped: false,
    transparent: additive, blending: additive ? CustomBlending : NoBlending,
    blendSrc: OneFactor, blendDst: OneFactor, blendEquation: AddEquation
  })
  const geometry = new BufferGeometry()
  geometry.boundingSphere = new Sphere()
  geometry.setDrawRange(0, 3)
  const object = vertexShader === screenVertex ? new Mesh(geometry, material) : new Points(geometry, material)
  object.frustumCulled = false
  return object
}
