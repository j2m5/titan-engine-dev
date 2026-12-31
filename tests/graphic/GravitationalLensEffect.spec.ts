import { describe, it, expect } from 'vitest'
import { Object3D, PerspectiveCamera, Texture, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three'
import { EffectAttribute, EffectPass } from 'postprocessing'
import { GravitationalLensEffect, createGravitationalLensPass } from '@/core/graphic/effects/lens/GravitationalLensEffect'
import { LENS_SLOTS } from '@/core/graphic/effects/lens/gravitationalLensShader'
import { LensRegistry, LensEntry } from '@/core/services/LensRegistry'
import { farFieldDeflection } from '@/core/renderables/BlackHole/deflectionLut'
import { gaiaSkyUniforms } from '@/core/sky/gaiaSkyUniforms'
import { SkyLayer, type SkyLayerRenderer } from '@/core/graphic/passes/SkyLayer'

const renderer = { capabilities: { maxSamples: 8 } } as WebGLRenderer
const inputBuffer = { samples: 8 } as WebGLRenderTarget

function lensAt(position: Vector3, over: Partial<LensEntry> = {}): LensEntry {
  const object = new Object3D()
  object.position.copy(position)
  object.updateMatrixWorld(true)
  return { object, rsUnits: 1, simulationRadiusUnits: 27, background: () => null, ...over }
}

function cameraAtOrigin(): PerspectiveCamera {
  const camera = new PerspectiveCamera(50, 16 / 9, 1e-6, 1e8)
  camera.position.set(0, 0, 0)
  camera.updateMatrixWorld(true)
  camera.updateProjectionMatrix()
  return camera
}

describe('GravitationalLensEffect: экранный проход дальнего поля', () => {
  it('читает соседей и глубину: CONVOLUTION | DEPTH; свой пасс', () => {
    const effect = new GravitationalLensEffect(cameraAtOrigin(), new LensRegistry())

    expect(effect.getAttributes() & EffectAttribute.CONVOLUTION).toBeTruthy()
    expect(effect.getAttributes() & EffectAttribute.DEPTH).toBeTruthy()
    expect(createGravitationalLensPass(cameraAtOrigin(), new LensRegistry())).toBeInstanceOf(EffectPass)
  })

  it('расширяет выборку на кромке только при четырёх пробах с учётом лимита GPU', () => {
    const effect = new GravitationalLensEffect(cameraAtOrigin(), new LensRegistry())
    const limited = { capabilities: { maxSamples: 4 } } as WebGLRenderer
    const wide = () => effect.uniforms.get('uTerrainMsaa4')?.value
    effect.update(limited, inputBuffer)
    expect(wide()).toBe(true)
    effect.update(renderer, inputBuffer)
    expect(wide()).toBe(false)
    effect.update(renderer, { samples: 4 } as WebGLRenderTarget)
    expect(wide()).toBe(true)
    effect.update(limited, { samples: 0 } as WebGLRenderTarget)
    expect(wide()).toBe(false)
    effect.dispose()
  })

  it('update: центр линзы в пространстве вида относительно камеры, rs и радиус зоны в слоте 0, uCount = 1', () => {
    const registry = new LensRegistry()
    registry.register(lensAt(new Vector3(0, 0, -1000), { rsUnits: 2, simulationRadiusUnits: 54 }))
    const effect = new GravitationalLensEffect(cameraAtOrigin(), registry)

    effect.update(renderer, inputBuffer)

    expect(effect.uniforms.get('uCount')!.value).toBe(1)
    const center = (effect.uniforms.get('uCenterView')!.value as Vector3[])[0]
    expect(center.x).toBeCloseTo(0, 9)
    expect(center.z).toBeCloseTo(-1000, 6)
    expect((effect.uniforms.get('uRs')!.value as number[])[0]).toBe(2)
    expect((effect.uniforms.get('uSimRadius')!.value as number[])[0]).toBe(54)
    expect(effect.lensCount).toBe(1)
  })

  it('невидимый L0 (импостор) и камера внутри сферы линзу выключают', () => {
    const hidden = lensAt(new Vector3(0, 0, -1000))
    hidden.object.visible = false
    const inside = lensAt(new Vector3(0, 0, -10), { simulationRadiusUnits: 27 })
    const registry = new LensRegistry()
    registry.register(hidden)
    registry.register(inside)
    const effect = new GravitationalLensEffect(cameraAtOrigin(), registry)

    effect.update(renderer, inputBuffer)

    expect(effect.uniforms.get('uCount')!.value).toBe(0)
  })

  it('кадр без линз сбрасывает кубмапу: юниформ не держит текстуру разобранного сценария', () => {
    const registry = new LensRegistry()
    const marker = { name: 'bg' } as never
    const lens = lensAt(new Vector3(0, 0, -1000), { background: () => marker })
    registry.register(lens)
    const effect = new GravitationalLensEffect(cameraAtOrigin(), registry)

    effect.update(renderer, inputBuffer)
    expect(effect.uniforms.get('skybox')!.value).toBe(marker)

    registry.unregister(lens)
    effect.update(renderer, inputBuffer)
    expect(effect.uniforms.get('skybox')!.value).toBeNull()
  })

  it('GLSL: сдвинутая выборка, попавшая на объект перед плоскостью сближения, берёт кубмапу, а не копирует объект', () => {
    const frag = new GravitationalLensEffect(cameraAtOrigin(), new LensRegistry()).getFragmentShader()!

    expect(frag).toContain('texture2D(depthBuffer, uv2)')
    expect(frag).toMatch(/sceneT2 < tMid2/)
  })

  it('не больше LENS_SLOTS линз; кубмапа берётся у первой', () => {
    const registry = new LensRegistry()
    const marker = { name: 'bg' } as never
    for (let i = 0; i < LENS_SLOTS + 1; i++) {
      registry.register(lensAt(new Vector3(i * 100, 0, -1000), { background: () => (i === 0 ? marker : null) }))
    }
    const effect = new GravitationalLensEffect(cameraAtOrigin(), registry)

    effect.update(renderer, inputBuffer)

    expect(effect.uniforms.get('uCount')!.value).toBe(LENS_SLOTS)
    expect(effect.uniforms.get('skybox')!.value).toBe(marker)
  })

  it('GLSL: ряд дальнего поля — зеркало farFieldDeflection; пропуски b ≤ R и объекта перед линзой; подстраховка кубмапой', () => {
    const frag = new GravitationalLensEffect(cameraAtOrigin(), new LensRegistry()).getFragmentShader()!

    expect(frag).toContain('2.0 / b + 2.9452431 / b2 + 5.3333333 / (b2 * b)')
    expect(frag).toContain('if (b <= R) continue;')
    expect(frag).toContain('if (sceneT < tMid) continue;')
    expect(frag).toContain('texture2D(inputBuffer, uv2)')
    expect(frag).toContain('sampleSkyLensed(world, dSkyDx, dSkyDy, dPixDx, dPixDy)')
    expect(frag).toContain('exp2(z * uLogFarFactor) - 1.0')
    // Коэффициенты ряда в GLSL совпадают с CPU-зеркалом с точностью литералов
    const glslAt = (b: number) => 2 / b + 2.9452431 / (b * b) + 5.3333333 / (b * b * b)
    for (const b of [8, 27, 100]) expect(Math.abs(glslAt(b) - farFieldDeflection(b))).toBeLessThan(1e-7)
  })

  it('GLSL: поле направления неба непрерывно — без масок b ≤ R и «объект перед», производные после цикла', () => {
    const frag = new GravitationalLensEffect(cameraAtOrigin(), new LensRegistry()).getFragmentShader()!
    const fieldStart = frag.indexOf('vec3 skyDir = d;')
    const derivatives = frag.indexOf('vec3 dSkyDx = dFdx(skyWorld);')
    const masked = frag.indexOf('if (b <= R) continue;')

    expect(fieldStart).toBeGreaterThan(-1)
    expect(derivatives).toBeGreaterThan(fieldStart)
    expect(masked).toBeGreaterThan(derivatives)
    const field = frag.slice(fieldStart, derivatives)
    expect(field).not.toContain('b <= R')
    expect(field).not.toContain('sceneT')
  })

  it('юниформы неба — общие экземпляры: подъём уровня загрузки доходит без раздачи', () => {
    const effect = new GravitationalLensEffect(cameraAtOrigin(), new LensRegistry())

    expect(effect.uniforms.get('uGaiaMinLod')).toBe(gaiaSkyUniforms.uGaiaMinLod)
    expect(effect.uniforms.get('uGaiaGalaxy')).toBe(gaiaSkyUniforms.uGaiaGalaxy)
  })

  it('GLSL: ветка кадра — max(кадр − слой, 0) + слой.a · небо по лучу; производные пикселя — после цикла поля', () => {
    const frag = new GravitationalLensEffect(cameraAtOrigin(), new LensRegistry()).getFragmentShader()!

    expect(frag).toContain('uniform sampler2D uSkyLayer;')
    expect(frag).toContain('vec4 layer = texture2D(uSkyLayer, uv2);')
    expect(frag).toContain(
      'color = max(texture2D(inputBuffer, uv2).rgb - layer.rgb, vec3(0.0)) + layer.a * sampleSkyLensed(world, dSkyDx, dSkyDy, dPixDx, dPixDy);'
    )
    const pixel = frag.indexOf('vec3 dPixDx = dFdx(pixWorld);')
    expect(pixel).toBeGreaterThan(frag.indexOf('vec3 dSkyDx = dFdx(skyWorld);'))
    expect(pixel).toBeLessThan(frag.indexOf('if (b <= R) continue;'))
  })

  it('слой неба — из общего SkyLayer при линзах, null без них', () => {
    const registry = new LensRegistry()
    const skyLayer = new SkyLayer()
    const fake = { getRenderTarget: () => null, setRenderTarget: () => {}, render: () => {} } as unknown as SkyLayerRenderer
    skyLayer.render(fake, cameraAtOrigin(), new Texture(), null)
    const lens = lensAt(new Vector3(0, 0, -1000))
    registry.register(lens)
    const effect = new GravitationalLensEffect(cameraAtOrigin(), registry, skyLayer)

    effect.update(renderer, inputBuffer)
    expect(effect.uniforms.get('uSkyLayer')!.value).toBe(skyLayer.target.texture)

    registry.unregister(lens)
    effect.update(renderer, inputBuffer)
    expect(effect.uniforms.get('uSkyLayer')!.value).toBeNull()
  })
})
