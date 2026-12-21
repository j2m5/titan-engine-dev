import { Vector3, type Vector4, type WebGLRenderer } from 'three'
import { Actor } from '@/core/models/Actor'
import { Star } from '@/core/renderables/Star'
import { StarOuterLayer } from '@/core/renderables/utils/StarOuterLayer'
import { PROMINENCE_SEGMENTS_PER_RIBBON } from '@/core/renderables/utils/prominenceGeometry'

const renderer = { domElement: { height: 1080 } } as WebGLRenderer

describe('звёздные области активности', () => {
  it('петли сохраняют основания при повторной загрузке системы и различаются у разных звёзд', () => {
    const first = new StarOuterLayer(Actor.find(4)!, renderer)
    const second = new StarOuterLayer(Actor.find(4)!, renderer)
    const other = new StarOuterLayer(Actor.find(81)!, renderer)
    try {
      for (const key of ['aFootA', 'aFootB', 'aRibbonRandom']) {
        const a = first.geometry.getAttribute(key).array
        const b = second.geometry.getAttribute(key).array
        const c = other.geometry.getAttribute(key).array
        expect(a.length).toBeGreaterThan(0)
        expect(a.every((v, i) => v === b[i]), key).toBe(true)
        expect(a.some((v, i) => v !== c[i]), key).toBe(true)
      }
    } finally {
      for (const layer of [first, second, other]) {
        layer.geometry.dispose()
        layer.material.dispose()
      }
    }
  })

  it('у каждой ленты оба конца лежат в активных областях фотосферы', () => {
    const actor = Actor.find(4)!
    const sun = new Star(actor)
    const layer = new StarOuterLayer(actor, renderer)
    try {
      const spots: Vector4[] = sun.material.uniforms.uStarSpots?.value
      expect(spots?.length ?? 0).toBeGreaterThan(1)
      const foot = new Vector3()
      for (const key of ['aFootA', 'aFootB']) {
        const attr = layer.geometry.getAttribute(key)
        for (let i = 0; i < attr.count; i += PROMINENCE_SEGMENTS_PER_RIBBON * 2) {
          foot.fromBufferAttribute(attr, i)
          const anchored = spots.some(({ x, y, z, w }) =>
            Math.hypot(foot.x - x, foot.y - y, foot.z - z) < 3 * w)
          expect(anchored, key + ' ' + i).toBe(true)
        }
      }
    } finally {
      sun.geometry.dispose()
      sun.material.dispose()
      layer.geometry.dispose()
      layer.material.dispose()
    }
  })
})
