import { describe, expect, it } from 'vitest'
import '@/core/framework/TitanThree'
import { Data3DTexture, DataTexture, Points, Texture } from 'three'
import { Actor } from '@/core/models/Actor'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { AsteroidBelt } from '@/core/renderables/AsteroidBelt'
import { RingDustVolume } from '@/core/renderables/DetailedRingStreamingSystem/dust/RingDustVolume'

describe('Пояса вокруг звезды', () => {
  it.each([127, 135])('освобождает один небольшой объём шума и единственный буфер точек при смене сцены (%i)', id => {
    const belt = new AsteroidBelt(Actor.find(id)!)
    const dust = belt.getObjectByName('RingDustVolume')
    const points = belt.getObjectByName('BeltPointLayer')
    if (!(dust instanceof RingDustVolume) || !(points instanceof Points)) throw Error('Нет слоёв пояса')
    const textures = Object.values(dust.dustMaterial.uniforms).map(u => u.value)
      .filter((t): t is DataTexture | Data3DTexture => t instanceof Texture)
    let releases = 0, buffers = 0
    for (const texture of textures) texture.addEventListener('dispose', () => ++releases)
    points.geometry.addEventListener('dispose', () => ++buffers)
    disposeSceneTree(belt)
    belt.dispose()
    expect(releases).toBe(textures.length)
    expect(buffers).toBe(1)
    // Бюджет на один пояс, вместе с профилями. Не оставлять прежнюю таблицу градиентов в памяти.
    expect(textures.reduce((sum, t) => sum + (t.image.data?.byteLength ?? 0), 0)).toBeLessThan(300_000)
    expect(textures.filter(t => t instanceof Data3DTexture)).toHaveLength(1)
  })

  it.each([139, 140])('у троянского роя %i точки остаются распределены по всей области, без дымки', id => {
    const swarm = new AsteroidBelt(Actor.find(id)!)
    try {
      expect(swarm.getObjectByName('RingDustVolume')).toBeUndefined()
      const layer = swarm.getObjectByName('BeltPointLayer')
      if (!(layer instanceof Points)) throw Error('Нет точек роя')
      const positions = layer.geometry.getAttribute('position')
      expect(positions.count).toBe(20_000)
      layer.geometry.computeBoundingBox()
      const box = layer.geometry.boundingBox!
      expect(box.min.x).toBeLessThan(-10_000)
      expect(box.max.x).toBeGreaterThan(10_000)
    } finally {
      disposeSceneTree(swarm)
    }
  })
})
