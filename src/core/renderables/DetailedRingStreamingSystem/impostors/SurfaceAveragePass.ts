import {
  BufferGeometry, Camera, Float32BufferAttribute, FloatType, GLSL3, Mesh, NearestFilter, NoBlending, NoColorSpace,
  RawShaderMaterial, RGBAFormat, Scene, SRGBColorSpace, Vector2, WebGLRenderTarget,
  type Texture, type Vector3, type WebGLRenderer
} from 'three'
import type { ImpostorBudget } from './impostorBudget'
import { forgetImpostorContext, rememberImpostorContext } from './impostorContext'
import { saveRenderTarget } from './impostorRenderState'
import { readSurfacePixel } from './readSurfacePixel'

function reduction(texture: Texture, width: number, height: number) {
  const mipmaps = texture.mipmaps ?? []
  const last = mipmaps.at(-1) as { width: number; height: number } | undefined
  const useLastMip = texture.generateMipmaps || (last?.width === 1 && last.height === 1)
  const level = useLastMip ? (mipmaps.length ? mipmaps.length - 1 : Math.floor(Math.log2(Math.max(width, height)))) : 0
  const sizes: [number, number][] = []
  let w = useLastMip ? 1 : width, h = useLastMip ? 1 : height
  do {
    w = Math.ceil(w / 8)
    h = Math.ceil(h / 8)
    sizes.push([w, h])
  } while (w > 1 || h > 1)
  return { sizes, level, useLastMip }
}

function createMaterial(): RawShaderMaterial {
  return new RawShaderMaterial({
    glslVersion: GLSL3, depthWrite: false, depthTest: false, blending: NoBlending, toneMapped: false,
    uniforms: {
      source: { value: null }, sourceSize: { value: new Vector2() }, sourceMip: { value: 0 },
      weighted: { value: false }, undoSrgb: { value: false }
    },
    vertexShader: 'precision highp float; in vec3 position; void main() { gl_Position = vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      precision highp float;
      uniform sampler2D source;
      uniform ivec2 sourceSize;
      uniform int sourceMip;
      uniform bool weighted;
      uniform bool undoSrgb;
      out vec4 result;
      void main() {
        vec3 sum = vec3(0.0); float count = 0.0;
        ivec2 first = ivec2(gl_FragCoord.xy) * 8;
        for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) {
          ivec2 p = first + ivec2(x, y);
          if (all(lessThan(p, sourceSize))) {
            vec4 value = texelFetch(source, p, sourceMip);
            if (undoSrgb) value.rgb = mix(12.92 * value.rgb, 1.055 * pow(max(value.rgb, 0.0), vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), value.rgb));
            float weight = weighted ? value.a : 1.0;
            sum += value.rgb * weight; count += weight;
          }
        }
        result = vec4(sum / max(count, 1.0), count);
      }`
  })
}

/** Программа нужна до завершения чтения. Один проход обслуживает все карты сцены. */
export class SurfaceAveragePass {
  private readonly scene = new Scene()
  private readonly camera = new Camera()
  private readonly geometry = new BufferGeometry()
  private readonly material = createMaterial()
  private readonly reads = new AbortController()

  constructor(private readonly renderer: WebGLRenderer, private readonly budget: ImpostorBudget,
    private readonly releaseGpu: (action: () => void) => void) {
    const position = new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)
    if (!budget.reserve(this.geometry, position.array.byteLength)) throw new Error('Бюджет средних карт исчерпан')
    this.geometry.setAttribute('position', position)
    const mesh = new Mesh(this.geometry, this.material)
    mesh.frustumCulled = false
    this.scene.add(mesh)
    rememberImpostorContext(this.geometry, this.material)
    budget.commit(this.geometry)
  }

  read(texture: Texture, width: number, height: number, decode: boolean): Promise<Vector3> {
    const r = this.renderer, gl = r.getContext() as WebGL2RenderingContext
    if (gl.isContextLost()) throw new Error('Контекст WebGL потерян')
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('Нет float readback для средних карт')
    const { level, useLastMip, sizes } = reduction(texture, width, height)
    const targets: WebGLRenderTarget[] = []
    const bytes = sizes.reduce((n, [w, h]) => n + w * h * 16, 0)
    const restoreTarget = saveRenderTarget(r, gl), autoClear = r.autoClear
    if (!this.budget.reserve(targets, bytes)) throw new Error('Бюджет средних карт исчерпан')
    const u = this.material.uniforms
    try {
      this.budget.commit(targets)
      r.autoClear = false
      r.initTexture(texture)
      u.source.value = texture
      u.sourceSize.value.set(useLastMip ? 1 : width, useLastMip ? 1 : height)
      u.sourceMip.value = level
      u.weighted.value = false
      u.undoSrgb.value = !decode && texture.colorSpace === SRGBColorSpace
      for (const [w, h] of sizes) {
        if (gl.isContextLost()) throw new Error('Контекст WebGL потерян')
        const next = new WebGLRenderTarget(w, h, { type: FloatType, format: RGBAFormat, internalFormat: 'RGBA32F',
          depthBuffer: false, stencilBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter, colorSpace: NoColorSpace })
        targets.push(next)
        rememberImpostorContext(next, next.texture)
        r.setRenderTarget(next)
        r.render(this.scene, this.camera)
        u.source.value = next.texture
        u.sourceSize.value.set(w, h)
        u.sourceMip.value = 0
        u.weighted.value = true
        u.undoSrgb.value = false
      }
      if (gl.isContextLost()) throw new Error('Контекст WebGL потерян')
      return readSurfacePixel(gl, this.budget, this.reads.signal)
    } finally {
      u.source.value = null
      r.autoClear = autoClear
      if (!gl.isContextLost()) restoreTarget()
      else for (const item of targets) forgetImpostorContext(item, item.texture)
      this.releaseGpu(() => { for (const item of targets) item.dispose() })
      this.budget.release(targets)
    }
  }

  dispose(): void {
    this.reads.abort()
    if (this.renderer.getContext().isContextLost()) forgetImpostorContext(this.geometry, this.material)
    this.releaseGpu(() => { this.geometry.dispose(); this.material.dispose() })
    this.budget.release(this.geometry)
  }
}
