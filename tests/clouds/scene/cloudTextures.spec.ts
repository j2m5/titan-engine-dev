import { describe, it, expect } from 'vitest'
import { LinearFilter, NearestFilter, RedFormat, RepeatWrapping, UnsignedByteType, type Mesh } from 'three'
import { createCloudTextures } from '@/core/clouds/takram/cloudTextures'

describe('owned pinned procedural cloud textures', () => {
  it('suppresses low-frequency jitter in space, consecutive frames and 16-frame Bayer revisits', () => {
    const textures = createCloudTextures()
    try {
      const { noise } = textures
      expect(noise.minFilter).toBe(NearestFilter)
      expect(noise.magFilter).toBe(NearestFilter)
      expect([noise.wrapS, noise.wrapT, noise.wrapR]).toEqual(Array(3).fill(RepeatWrapping))
      const { width, height, depth, data } = noise.image
      const bytes = data as Uint8Array
      const area = width * height
      const histogram = new Uint32Array(16)
      let spatial = 0,
        temporal = 0,
        sparse = 0
      for (let t = 0; t < depth; t++) {
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const pixel = y * width + x
            histogram[bytes[t * area + pixel] >> 4]++
            let tile = 0,
              consecutive = 0,
              revisits = 0
            for (let i = 0; i < 4; i++) {
              const row = (y + i) % height
              for (let j = 0; j < 4; j++) tile += bytes[t * area + row * width + ((x + j) % width)]
              consecutive += bytes[((t + i) % depth) * area + pixel]
              revisits += bytes[((t + 16 * i) % depth) * area + pixel]
            }
            spatial += (tile / (16 * 255) - 0.5) ** 2
            temporal += (consecutive / (4 * 255) - 0.5) ** 2
            sparse += (revisits / (4 * 255) - 0.5) ** 2
          }
        }
      }
      // Uniform white jitter has RMS errors of 0.072 and 0.144 for 16 and 4 samples.
      for (const count of histogram) expect(Math.abs((count * 16) / bytes.length - 1)).toBeLessThan(0.03)
      expect(Math.sqrt(spatial / bytes.length)).toBeLessThan(0.05)
      expect(Math.sqrt(temporal / bytes.length)).toBeLessThan(0.1)
      expect(Math.sqrt(sparse / bytes.length)).toBeLessThan(0.08)
    } finally {
      textures.dispose()
    }
  })

  it('keeps the single-level density sampling contract for both owned volumes', () => {
    const textures = createCloudTextures()
    try {
      for (const texture of [textures.shape.texture, textures.detail.texture]) {
        expect(texture.minFilter).toBe(LinearFilter)
        expect(texture.magFilter).toBe(LinearFilter)
        expect(texture.generateMipmaps).toBe(false)
        // Zero coarse density stays empty only with normalized, nonnegative erosion.
        expect(texture.format).toBe(RedFormat)
        expect(texture.type).toBe(UnsignedByteType)
      }
    } finally {
      textures.dispose()
    }
  })
  it('disposes both distinct instance geometries and noise exactly once', () => {
    const textures = createCloudTextures()
    const shapeGeometry = (textures.shape as unknown as { mesh: Mesh }).mesh.geometry
    const detailGeometry = (textures.detail as unknown as { mesh: Mesh }).mesh.geometry
    expect(shapeGeometry).not.toBe(detailGeometry)
    const counts = [0, 0, 0]
    ;[shapeGeometry, detailGeometry, textures.noise].forEach((resource, index) => {
      resource.addEventListener('dispose', () => counts[index]++)
    })
    textures.dispose()
    textures.dispose()
    expect(counts).toEqual([1, 1, 1])
  })
  it('continues releasing owned resources when a public upstream dispose throws', () => {
    const textures = createCloudTextures()
    const shapeGeometry = (textures.shape as unknown as { mesh: Mesh }).mesh.geometry
    const detailGeometry = (textures.detail as unknown as { mesh: Mesh }).mesh.geometry
    const counts = [0, 0, 0]
    ;[shapeGeometry, detailGeometry, textures.noise].forEach((resource, index) => {
      resource.addEventListener('dispose', () => counts[index]++)
    })
    const upstream = textures.shape.dispose.bind(textures.shape)
    textures.shape.dispose = () => {
      upstream()
      throw Error('fixture public dispose failure')
    }
    expect(() => textures.dispose()).toThrow(/dispose failure/)
    expect(counts).toEqual([1, 1, 1])
    textures.dispose()
    expect(counts).toEqual([1, 1, 1])
  })
})
