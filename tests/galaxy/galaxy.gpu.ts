import { WebGLRenderer, WebGLRenderTarget } from 'three'
import { GalaxyFlight } from '@/core/renderables/galaxy/GalaxyFlight'
import { GalaxyRenderer } from '@/core/renderables/galaxy/GalaxyRenderer'

function difference(a: Uint8Array, b: Uint8Array): number {
  let total = 0
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i])
  return total / a.length
}

export function checkGalaxy() {
  const renderer = new WebGLRenderer({ alpha: true, logarithmicDepthBuffer: true })
  const width = 320, height = 180
  renderer.setSize(width, height)
  const gl = renderer.getContext()
  const flight = new GalaxyFlight()
  const galaxy = new GalaxyRenderer(renderer)
  const previous = new WebGLRenderTarget(12, 12)
  renderer.setRenderTarget(previous)
  const textures = renderer.info.memory.textures
  const shot = (): Uint8Array => {
    galaxy.render(flight.view, flight.settings, false)
    if (renderer.getRenderTarget() !== previous || !renderer.autoClear) throw new Error('Renderer state leaked')
    renderer.setRenderTarget(null)
    const pixels = new Uint8Array(width * height * 4)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL error reading galaxy frame')
    renderer.setRenderTarget(previous)
    return pixels
  }

  try {
    const disk = shot()
    const repeat = difference(disk, shot())
    flight.seek(50)
    const sun = shot()
    // At x=0 the observer crosses a cell boundary in all three local grids.
    // A 0.0002 pc displacement must not reroll the stellar population.
    flight.view.eye.x = -1e-7
    const before = shot()
    flight.view.eye.x = 1e-7
    const boundary = difference(before, shot())
    flight.view.eye.x = 0.001
    const parallax = difference(sun, shot())
    flight.seek(50)
    flight.configure({ stars: false })
    const diffuse = shot()
    flight.configure({ dust: false })
    const clear = shot()
    const stars = difference(sun, diffuse)
    const absorption = difference(diffuse, clear)
    const travel = difference(disk, sun)
    const results = { travel, repeat, stars, absorption, boundary, parallax }
    if (travel < 2 || repeat !== 0 || stars < 0.02 || absorption < 1 || boundary > 0.05 || parallax <= boundary) {
      throw new Error(JSON.stringify(results))
    }
    galaxy.dispose()
    if (renderer.info.memory.textures !== textures || renderer.info.memory.geometries !== 0) {
      throw new Error(`Galaxy leaked GPU resources: ${JSON.stringify(renderer.info.memory)}`)
    }
    return results
  } finally {
    galaxy.dispose()
    renderer.setRenderTarget(null)
    previous.dispose()
    renderer.dispose()
  }
}
