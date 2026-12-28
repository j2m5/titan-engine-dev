import { deflateRawSync, gzipSync } from 'node:zlib'
import { SphereSurfaceMaterial } from '@/core/materials/SphereSurfaceMaterial'
import { Actor } from '@/core/models/Actor'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { DataTexture, NoColorSpace, RedFormat, RepeatWrapping, SRGBColorSpace, Texture } from 'three'
import { createSurfacePreview, surfacePreviewColor } from '@/core/textures/surfacePreview'
import { decodeSurfacePreview } from '@/core/textures/decodeSurfacePreview'
import surfacePreviews from '@/core/textures/surfacePreviews.json?raw'
import { encodeSurfacePreview } from '../../scripts/lib/encodeSurfacePreview'
import { Resources } from '../../storage/database/resources'
import { ActorResource } from '../../storage/database/actorResource'

it('keeps the synchronous surface catalog below 130 kB over gzip', () => {
  expect(gzipSync(surfacePreviews).byteLength).toBeLessThan(130_000)
})

it('round-trips RGB extremes across row boundaries without mutating the source for meanColor', () => {
  const pixels = Buffer.alloc(64 * 32 * 3)
  for (let i = 0; i < pixels.length; i++) pixels[i] = [255, 0, 1, 0, 255, 254, 127][i % 7]
  const original = Buffer.from(pixels)
  const decoded = decodeSurfacePreview(encodeSurfacePreview(pixels))
  expect(pixels.equals(original)).toBe(true)
  expect(original.equals(decoded)).toBe(true)
})

it.each([-1, 1, 4096])('rejects RGB data with a size difference of %i bytes', difference => {
  const invalid = Buffer.alloc(64 * 32 * 3 + difference)
  expect(() => encodeSurfacePreview(invalid)).toThrow(/RGB/)
  expect(() => decodeSurfacePreview(deflateRawSync(invalid).toString('base64'))).toThrow(/RGB/)
})

it('rejects an empty compressed preview instead of returning the blank output buffer', () => {
  expect(() => decodeSurfacePreview('')).toThrow(/RGB/)
})

describe('surface streaming preview', () => {
  beforeEach(() => {
    resourceStorage.deleteAllTextures()
    for (const name of ['', 'default.png', 'night.jpg']) {
      const texture = new Texture()
      texture.name = name
      resourceStorage.addTexture(texture)
    }
    Actor.find(13)!.children.where('categoryId', 6).each(child => {
      const texture = new Texture()
      texture.name = child.resources.first()!.getAttribute('path')!
      resourceStorage.addTexture(texture)
    })
  })
  afterEach(() => resourceStorage.deleteAllTextures())

  it('сохраняет океан Явина IV на первом кадре, при загрузке карт вразнобой и при выгрузке', () => {
    const actor = Actor.find(83)!
    const material = new SphereSurfaceMaterial(actor)
    const preview = material.uniforms.specularMap.value as DataTexture
    expect(preview).toBeInstanceOf(DataTexture)
    expect(preview.format).toBe(RedFormat)
    expect(preview.colorSpace).toBe(NoColorSpace)
    expect(preview.flipY).toBe(true)
    expect(preview.wrapS).toBe(RepeatWrapping)
    expect(preview.image.data).toHaveLength(64 * 32)
    const coverage = Array.from(preview.image.data! as Uint8Array)
    expect(Math.max(...coverage)).toBeGreaterThan(240)
    expect(Math.min(...coverage)).toBeLessThan(12)
    const disposed = vi.fn()
    preview.addEventListener('dispose', disposed)
    const checkPreview = () => {
      expect(material.uniforms.specularMap.value).toBe(preview)
      expect(material.defines.USE_SPECULAR).toBeTruthy()
      expect(material.defines.USE_DISC_OCEAN).toBeTruthy()
      expect(material.defines.USE_OCEAN_DEPTH_MASK).toBeUndefined()
    }
    checkPreview()
    const diffuse = new Texture()
    diffuse.name = actor.resources.where('resourceType', 'diffuse').first()!.getAttribute('path')!
    resourceStorage.addTexture(diffuse)
    material.updateMaterial()
    checkPreview()
    const slope = new Texture()
    slope.name = actor.resources.where('resourceType', 'slope').first()!.getAttribute('path')!
    resourceStorage.addTexture(slope)
    material.updateMaterial()
    expect(material.uniforms.specularMap.value).toBe(slope)
    expect(material.defines.USE_OCEAN_DEPTH_MASK).toBeTruthy()
    resourceStorage.deleteTexture(slope.name)
    material.updateMaterial()
    checkPreview()
    material.resetMaterial()
    checkPreview()
    expect(disposed).not.toHaveBeenCalled()
    material.dispose()
    expect(disposed).toHaveBeenCalledOnce()
  })

  it('uses the body preview from construction through update, eviction and reset', () => {
    const actor = Actor.find(13)!
    const key = actor.resources.where('resourceType', 'diffuse').first()!.getAttribute('path')!
    const material = new SphereSurfaceMaterial(actor)
    const preview = material.uniforms.diffuseMap.value as DataTexture
    expect(preview.name).toBe(`preview:${key}`)
    expect(preview.colorSpace).toBe(SRGBColorSpace)
    expect(preview.image.width).toBe(64)
    expect(preview.image.height).toBe(32)
    material.updateMaterial()
    expect(material.uniforms.diffuseMap.value).toBe(preview)
    const loaded = new Texture()
    loaded.name = key
    resourceStorage.addTexture(loaded)
    material.updateMaterial()
    expect(material.uniforms.diffuseMap.value).toBe(loaded)
    resourceStorage.deleteTexture(key)
    material.updateMaterial()
    expect(material.uniforms.diffuseMap.value).toBe(preview)
    material.resetMaterial()
    expect(material.uniforms.diffuseMap.value).toBe(preview)
    const disposed = vi.fn()
    preview.addEventListener('dispose', disposed)
    material.dispose()
    expect(disposed).toHaveBeenCalledOnce()
  })

  it('при смене карты сбрасывает старую миниатюру и освобождает её ровно один раз', () => {
    const actor = Actor.find(13)!
    let path = actor.resources.where('resourceType', 'diffuse').first()!.getAttribute('path')!
    class EditableSurface extends SphereSurfaceMaterial {
      protected override diffuseKey(): string { return path }
    }
    const material = new EditableSurface(actor)
    const previous = material.uniforms.diffuseMap.value as Texture
    const disposed = vi.fn()
    previous.addEventListener('dispose', disposed)
    path = Actor.find(12)!.resources.where('resourceType', 'diffuse').first()!.getAttribute('path')!
    material.updateMaterial()
    expect(material.uniforms.diffuseMap.value.name).toBe(`preview:${path}`)
    expect(disposed).toHaveBeenCalledOnce()
    path = ''
    material.resetMaterial()
    expect(material.uniforms.diffuseMap.value.image.width).toBe(1)
    material.dispose()
    expect(disposed).toHaveBeenCalledOnce()
  })

  it('covers every streamable diffuse map with opaque, correctly oriented sRGB pixels', () => {
    for (const resource of Resources.filter(r => r.resourceType === 'diffuse' && r.lifecycle === 'streamable')) {
      const preview = createSurfacePreview(resource.path!)
      expect(preview.image.width, resource.path).toBe(64)
      expect(preview.image.height).toBe(32)
      expect(preview.image.data!.length).toBe(64 * 32 * 4)
      const pixels = preview.image.data!
      let peak = 0
      let alpha = 255
      for (let i = 0; i < pixels.length; i += 4) {
        peak = Math.max(peak, pixels[i], pixels[i + 1], pixels[i + 2])
        alpha = Math.min(alpha, pixels[i + 3])
      }
      expect(peak, resource.path).toBeGreaterThan(16)
      expect(alpha).toBe(255)
      expect(surfacePreviewColor(resource.path!), resource.path).toMatch(/^#(?!000000)[a-f0-9]{6}$/)
      expect(preview.colorSpace).toBe(SRGBColorSpace)
      expect(preview.flipY).toBe(true)
      if (resource.wrapS !== undefined) expect(preview.wrapS).toBe(resource.wrapS)
      preview.dispose()
    }
  })

  it('provides a neutral opaque pixel for unavailable maps', () => {
    expect(surfacePreviewColor('toString')).toBeUndefined()
    const preview = createSurfacePreview('missing-map.jpg')
    expect(preview.image.width).toBe(1)
    expect(Array.from(preview.image.data!)).toEqual([128, 128, 128, 255])
    preview.dispose()
  })

  it('covers all 46 audited textured bodies, including bodies sharing a diffuse', () => {
    const ids = [...Array.from({ length: 34 }, (_, index) => index + 5),
      44, 57, 62, 63, 64, 73, 82, 83, 88, 90, 120, 130]
    for (const id of ids) {
      const links = ActorResource.filter(link => link.actorId === id)
      const diffuse = Resources.find(resource => resource.resourceType === 'diffuse'
        && links.some(link => link.resourceId === resource.id))!
      expect(diffuse, `actor ${id}`).toBeDefined()
      const preview = createSurfacePreview(diffuse.path!)
      expect(preview.image.width, `actor ${id}: ${diffuse.path}`).toBe(64)
      preview.dispose()
    }
  })
})
