import { ShaderMaterial, WebGLRenderTarget, type WebGLRenderer, type Texture } from 'three'
import { ShaderPass } from 'postprocessing'

// Use Vite's normal imports for the driver too. Importing an optimizer file
// by path can give the lab and its fixture two different DataTexture classes.
export * as THREE from 'three'
export { ShaderPass }

/** Read the real premultiplied overlay in the foreground of the 'above' view.
 * Measure contrast before the planet and tone mapping can hide an empty layer. */
export function readJupiterOverlay(renderer: WebGLRenderer, map: Texture) {
  const width = 1280,
    height = 800
  const target = new WebGLRenderTarget(width, height, { depthBuffer: false })
  const pass = new ShaderPass(
    new ShaderMaterial({
      uniforms: { map: { value: map } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: `
      uniform sampler2D map;
      varying vec2 vUv;
      void main() {
        vec4 c = texture2D(map, vUv);
        float y = dot(c.rgb, vec3(.2126, .7152, .0722));
        gl_FragColor = vec4(c.a, y / (.1 + y), 0., 1.);
      }`,
      depthTest: false,
      depthWrite: false
    })
  )
  const previous = renderer.getRenderTarget()
  const bytes = new Uint8Array(width * height * 4)
  try {
    pass.render(renderer, null, target)
    renderer.readRenderTargetPixels(target, 0, 0, width, height, bytes)
  } finally {
    renderer.setRenderTarget(previous)
    pass.dispose()
    target.dispose()
  }
  let count = 0,
    sum = 0,
    squares = 0,
    opaque = 0,
    empty = 0,
    light = 0,
    lightSquares = 0
  for (let y = 500; y < 740; ++y) {
    for (let x = 160; x < 1120; ++x) {
      const i = ((height - 1 - y) * width + x) * 4
      const a = bytes[i] / 255,
        l = bytes[i + 1] / 255
      ++count
      sum += a
      squares += a * a
      light += l
      lightSquares += l * l
      opaque += Number(a > 0.99)
      empty += Number(a < 0.01)
    }
  }
  const deviation = (total: number, totalSquares: number) =>
    Math.sqrt(Math.max(0, totalSquares / count - (total / count) ** 2))
  return {
    mean: sum / count,
    std: deviation(sum, squares),
    opaqueFraction: opaque / count,
    emptyFraction: empty / count,
    contrast: deviation(light, lightSquares)
  }
}
