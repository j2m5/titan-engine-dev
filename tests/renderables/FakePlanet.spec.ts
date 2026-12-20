import { describe, expect, it } from 'vitest'
import { AdditiveBlending, Color, Object3D, PerspectiveCamera } from 'three'
import { FakePlanet } from '@/core/renderables/utils/FakePlanet'
import { IMPOSTOR_MAX_CHANNEL, impostorColorFromActor, lambertPhase, lommelSeeligerPhase } from '@/core/renderables/utils/planetImpostorMath'
import { config } from '@/core/framework/config'
import { apparentSizeAtDistance, distanceForApparentSize } from '@/core/helpers/apparentSize'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { Actor } from '@/core/models/Actor'
import { UpdateContext } from '@/core/UpdateContext'
import '@/core/framework/TitanThree'

// По умолчанию — тело с атмосферой: прежняя ламбертова фаза, прежние ожидания тестов ниже
function stubActor(color?: string, opts: { atmosphere?: boolean; data?: Record<string, unknown> } = {}): Actor {
  const atmosphere = opts.atmosphere ?? true
  return {
    getAttribute: (key: string, def?: unknown): unknown => (key === 'color' && color !== undefined ? color : def),
    renderingObject: { getAttribute: () => opts.data ?? {} },
    children: { where: () => ({ first: () => undefined, isNotEmpty: () => atmosphere }) },
    resources: { where: () => ({ first: () => undefined }) }
  } as unknown as Actor
}

function contextAt(x: number, y = 0): UpdateContext {
  const camera = new PerspectiveCamera()
  camera.position.set(x, y, 0)
  camera.updateMatrixWorld(true)
  return { delta: 0, epoch: 0, elapsed: 0, camera }
}

/** Точка в узле тела на (10, 0, 0) — звезда в нуле сцены. */
function planetAt10(color?: string, opts: { atmosphere?: boolean; data?: Record<string, unknown> } = {}): FakePlanet {
  const node = new Object3D()
  node.position.set(10, 0, 0)
  const sprite = new FakePlanet(stubActor(color, opts))
  node.add(sprite)
  node.updateMatrixWorld(true)
  return sprite
}

describe('FakePlanet: цвет тела и фаза', () => {
  it('сохраняет явно заданный масштаб точки в сценах без размеров экрана', () => {
    const sprite = new FakePlanet(Actor.find(10)!, 0.006)
    sprite.updateView(new PerspectiveCamera(35))
    expect(sprite.scale.toArray()).toEqual([0.006, 0.006, 0.006])
    sprite.material.dispose()
  })

  it('кремовый Юпитер сохраняет размер точки на стыке с диском при смене FOV и высоты буфера', () => {
    const canvas = { height: 900 }
    const actor = Actor.find(10)!
    const sprite = new FakePlanet(actor, canvas)
    const camera = new PerspectiveCamera()
    const { r, g, b } = sprite.baseColor
    expect(r).toBeGreaterThan(g)
    expect(g).toBeGreaterThan(b)
    expect(r / g).toBeLessThan(1.3)
    for (const [height, fov] of [[900, 50], [2160, 50], [1080, 28]]) {
      canvas.height = height
      camera.fov = fov
      camera.updateProjectionMatrix()
      sprite.updateView(camera)
      const pixels = apparentSizeAtDistance(sprite.scale.x, 1, fov, canvas.height)
      expect(pixels).toBeCloseTo(config('planetImpostor.lodPixels'), 5)
      expect(sprite.scale.x).toBe(sprite.scale.y)
    }
    sprite.material.dispose()
  })

  it('сближает яркость Умбриэля с цветом карты перед переходом к диску', () => {
    const body = Actor.find(33)!
    const sprite = new FakePlanet(body, { height: 900 })
    const camera = new PerspectiveCamera(50)
    const diameter = toThreeJSUnits(body.physicalObject!.getAttribute('radius')! * 2)
    function green(pixels: number): number {
      sprite.position.x = distanceForApparentSize(diameter, pixels, camera.fov, 900)
      sprite.updateView(camera)
      return sprite.material.color.g
    }
    const dim = green(3.82)
    const middle = green(2.6)
    expect(dim).toBeLessThan(0.06)
    expect(middle).toBeGreaterThan(dim)
    expect(green(0.5)).toBeGreaterThan(middle)
    expect(green(3.82)).toBeCloseTo(dim, 8)
  })

  it('не перекрашивает процедурные миры', () => {
    const body = stubActor('#ee5243', { data: { proceduralSurface: { seed: 1 } } })
    const sprite = new FakePlanet(body, { height: 2160 })
    sprite.updateView(new PerspectiveCamera())
    expect(sprite.scale.x).toBe(0.003)
    expect(sprite.baseColor.equals(impostorColorFromActor('#ee5243', config('planetImpostor.saturation')))).toBe(true)
  })

  it('поздний перенос камеры меняет фазу точки в текущем кадре', () => {
    const sprite = planetAt10('#6495ed')
    const ctx = contextAt(20)
    sprite.updateObject(ctx)
    sprite.updateView?.(ctx.camera)
    expect(sprite.material.color.g / sprite.baseColor.g).toBeCloseTo(config('planetImpostor.phaseFloor'), 9)

    // Камера после follow/коллизии оказалась между звездой и телом: полная фаза.
    ctx.camera.position.x = 5
    sprite.updateView?.(ctx.camera)

    expect(sprite.material.color.g / sprite.baseColor.g).toBeCloseTo(1, 9)
  })

  it('материал прежний: аддитив, без масштабирования по дистанции, без записи глубины', () => {
    const sprite = planetAt10('#6495ed')
    expect(sprite.material.blending).toBe(AdditiveBlending)
    expect(sprite.material.sizeAttenuation).toBe(false)
    expect(sprite.material.depthWrite).toBe(false)
  })

  it('базовый цвет — из Actor.color через impostorColorFromActor', () => {
    const sprite = planetAt10('#6495ed')
    expect(sprite.baseColor.equals(impostorColorFromActor('#6495ed', config('planetImpostor.saturation')))).toBe(true)
  })

  it('камера между звездой и телом (α = 0) — полный базовый цвет', () => {
    const sprite = planetAt10('#6495ed')
    sprite.updateView(contextAt(5).camera)
    const c = sprite.material.color
    expect(c.r).toBeCloseTo(sprite.baseColor.r, 9)
    expect(c.g).toBeCloseTo(sprite.baseColor.g, 9)
    expect(c.b).toBeCloseTo(sprite.baseColor.b, 9)
  })

  it('камера за телом (α = π) — базовый цвет × пол фазы', () => {
    const sprite = planetAt10('#6495ed')
    sprite.updateView(contextAt(20).camera)
    const expected = sprite.baseColor.clone().multiplyScalar(config('planetImpostor.phaseFloor'))
    expect(sprite.material.color.r).toBeCloseTo(expected.r, 9)
    expect(sprite.material.color.b).toBeCloseTo(expected.b, 9)
  })

  it('квадратура — 1/π базового, повторный вызов не накапливает множитель', () => {
    const sprite = planetAt10('#6495ed')
    sprite.updateView(contextAt(10, 7).camera)
    sprite.updateView(contextAt(10, 7).camera)
    expect(sprite.material.color.g).toBeCloseTo(sprite.baseColor.g / Math.PI, 9)
  })

  it('актор без цвета — опорный серый #b6b6b6, как до фичи', () => {
    const sprite = planetAt10()
    expect(sprite.baseColor.equals(new Color('#b6b6b6'))).toBe(true)
  })
})

describe('FakePlanet: фаза реголита у безатмосферного тела', () => {
  it('квадратура — фаза Ломмеля–Зелигера (ярче ламберта)', () => {
    const sprite = planetAt10('#a8a6a6', { atmosphere: false })
    sprite.updateView(contextAt(10, 7).camera)
    const g = sprite.material.color.g / sprite.baseColor.g
    // остаток всплеска в квадратуре ≈ 1.7e-8 — допуск 6 знаков
    expect(g).toBeCloseTo(lommelSeeligerPhase(Math.PI / 2), 6)
    expect(g).toBeGreaterThan(lambertPhase(Math.PI / 2))
  })

  it('противостояние — всплеск, но ни один канал не выше 0.99, оттенок сохранён', () => {
    const sprite = planetAt10('#c9cfd2', { atmosphere: false, data: { oppositionSurge: 3 } })
    sprite.updateView(contextAt(5).camera)
    const c = sprite.material.color
    expect(Math.max(c.r, c.g, c.b)).toBeCloseTo(IMPOSTOR_MAX_CHANNEL, 12)
    expect(c.r / c.b).toBeCloseTo(sprite.baseColor.r / sprite.baseColor.b, 9)
  })

  it('тело с атмосферой, но с regolithMix в данных — закон и всплеск включаются', () => {
    const sprite = planetAt10('#a8a6a6', { atmosphere: true, data: { regolithMix: 1 } })
    sprite.updateView(contextAt(10, 7).camera)
    expect(sprite.material.color.g / sprite.baseColor.g).toBeCloseTo(lommelSeeligerPhase(Math.PI / 2), 6)
  })
})
