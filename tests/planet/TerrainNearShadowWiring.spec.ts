import { updateTerrainFrame } from '../helpers/updateTerrainFrame'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DataTexture, Group, LinearFilter, NearestFilter, PerspectiveCamera, Texture, Vector2, Vector3, type WebGLRenderer } from 'three'
import '@/core/framework/TitanThree'
import { config } from '@/core/framework/config'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { TerrainShaderTemplate } from '@/core/materials/shaders/lib/TerrainShaderTemplate'
import { terrainShadowMarchUniforms } from '@/core/materials/shaders/lib/chunks/TerrainShadowMarch'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { Actor } from '@/core/models/Actor'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { heightFieldStorage } from '@/core/services/HeightFieldStorage'
import { disposeTerrainShadowMaps } from '@/core/terrain/terrainShadowMap'
import { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { NearShadowTile, type NearTileState } from '@/core/terrain/NearShadowTile'
import { TerrainSphere } from '@/core/renderables/TerrainSphere'
import { SyncTerrainPatchBuilder, type TerrainPatchBuilder } from '@/core/terrain/terrainPatchBuilder'
import type { NearTileParams } from '@/core/terrain/nearTileBake'
import type { UpdateContext } from '@/core/UpdateContext'

// ORM отдаёт новый экземпляр связи на каждое обращение — подмена на уровне резолвера (см. TerrainShadowWiring.spec)
const lightOverride = vi.hoisted(() => ({ near: undefined as number | undefined }))

vi.mock('@/core/terrain/terrainLightParams', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/core/terrain/terrainLightParams')>()

  return {
    ...actual,
    resolveTerrainLightParams: (data: Parameters<typeof actual.resolveTerrainLightParams>[0], context: string) => {
      const params = actual.resolveTerrainLightParams(data, context)

      return lightOverride.near === undefined ? params : { ...params, nearShadowStrength: lightOverride.near }
    }
  }
})

const MOON_ID = 19
const MOON_HEIGHT_PATH = 'planets/moon/moon_height.raw'
const RADIUS_KM = 1737.4

function moon(): Actor {
  return Actor.find(MOON_ID)!
}

function seedTexture(name: string): void {
  const texture = new Texture()
  texture.name = name
  texture.image = { width: 4, height: 2 }
  resourceStorage.addTexture(texture)
}

function seedPlaceholderKeys(): void {
  seedTexture('')
  seedTexture('default.png')
  seedTexture('night.jpg')
  seedTexture(moon().resources.where('resourceType', 'diffuse').first()!.getAttribute('path') as string)
}

function seedHeightMap(): void {
  ;(heightFieldStorage as unknown as { maps: Map<string, unknown> }).maps.set(MOON_HEIGHT_PATH, {
    width: 4,
    height: 2,
    minMeters: 0,
    maxMeters: 1000,
    data: new Uint16Array(8)
  })
}

/** Синхронный строитель, притворяющийся воркерным: плитка бейкается внутри запроса. */
class OffThreadBuilder extends SyncTerrainPatchBuilder {
  public override get offThread(): boolean {
    return true
  }
}

/** Воркерный строитель с отложенным ответом плитки: onDone копится в pending. */
class DeferredNearBuilder extends OffThreadBuilder {
  public readonly pending: Array<(heights: Float32Array) => void> = []

  public override requestNearTile(_field: TerrainHeightField, _params: NearTileParams, onDone: (heights: Float32Array) => void): void {
    this.pending.push(onDone)
  }
}

function makeState(): NearTileState {
  return {
    texture: new DataTexture(new Float32Array(4), 2, 2),
    center: [1, 0, 0],
    east: [0, 0, -1],
    north: [0, 1, 0],
    texelMeters: 64,
    texels: 512,
    altitudeWeight: 0.8,
    cameraXY: [1200, -340]
  }
}

/** Камера на altKm над датумом; eastMeters — дуга к востоку от +X (−Z). */
function makeCtx(altKm: number, eastMeters: number = 0): UpdateContext {
  const camera = new PerspectiveCamera(50, 1, 1e-6, 1e9)
  const angle = eastMeters / (RADIUS_KM * 1000)
  camera.position.set(Math.cos(angle), 0, -Math.sin(angle)).multiplyScalar(toThreeJSUnits(RADIUS_KM + altKm))
  camera.updateMatrixWorld(true)

  return { delta: 0.016, epoch: 0, elapsed: 0, camera } as UpdateContext
}

const NEAR_UNIFORMS: Array<[string, string]> = [
  ['sampler2D', 'uNearTile'],
  ['bool', 'uNearTileManualFilter'],
  ['vec3', 'uNearTileCenter'],
  ['vec3', 'uNearTileEast'],
  ['vec3', 'uNearTileNorth'],
  ['float', 'uNearTileTexelMeters'],
  ['float', 'uNearTileTexels'],
  ['float', 'uNearTileWeight'],
  ['float', 'uNearShadowMaxDistMeters'],
  ['float', 'uBodyRadiusMeters'],
  ['vec2', 'uNearCameraXY'],
  ['vec2', 'uNearCameraFadeMeters']
]

describe('TerrainShaderTemplate: юниформы ближней тени', () => {
  it('объявлены в чанке юниформ марша — он включён только под USE_TERRAIN_SHADOW', () => {
    for (const [type, name] of NEAR_UNIFORMS) expect(terrainShadowMarchUniforms).toContain(`uniform ${type} ${name};`)
    const frag: string = TerrainShaderTemplate.fragmentShader
    const start = frag.indexOf('#ifdef USE_TERRAIN_SHADOW')
    expect(frag.slice(start, frag.indexOf('#endif', start))).toContain('#include <terrainShadowMarchUniforms>')
  })

  it('дефолты шаблона: плитки нет, вес 0', () => {
    const u = TerrainShaderTemplate.uniforms!
    expect(u.uNearTile.value).toBeNull()
    expect(u.uNearTileWeight.value).toBe(0)
    for (const [, name] of NEAR_UNIFORMS) expect(u[name]).toBeDefined()
  })
})

describe('TerrainMaterial.setNearTile', () => {
  beforeEach(() => {
    seedPlaceholderKeys()
    seedHeightMap()
  })

  afterEach(() => {
    lightOverride.near = undefined
    resourceStorage.deleteAllTextures()
    heightFieldStorage.clear()
    disposeTerrainShadowMaps()
  })

  it('дефолты материала: вес 0, текстуры нет, дальность и радиус из конфига и тела', () => {
    const material = new TerrainMaterial(moon())
    for (const [, name] of NEAR_UNIFORMS) expect(material.uniforms[name]).toBeDefined()
    expect(material.uniforms.uNearTileWeight.value).toBe(0)
    expect(material.uniforms.uNearTile.value).toBeNull()
    expect(material.uniforms.uNearShadowMaxDistMeters.value).toBe(config('terrain.nearShadow').maxDistanceMeters)
    const { fadeStartMeters, fadeEndMeters } = config('terrain.nearShadow')
    expect((material.uniforms.uNearCameraFadeMeters.value as Vector2).toArray()).toEqual([fadeStartMeters, fadeEndMeters])
    expect((material.uniforms.uNearCameraXY.value as Vector2).toArray()).toEqual([0, 0])
    const radiusKm = moon().physicalObject!.getAttribute('radius') as number
    expect(material.uniforms.uBodyRadiusMeters.value).toBe(radiusKm * 1000)
  })

  it('со state — все юниформы, вес = altitudeWeight · nearShadowStrength; null — вес 0 и текстура null', () => {
    lightOverride.near = 0.5
    const material = new TerrainMaterial(moon())
    material.updateMaterial()
    const state = makeState()
    material.setNearTile(state)
    const u = material.uniforms
    expect(u.uNearTile.value).toBe(state.texture)
    expect((u.uNearTileCenter.value as Vector3).toArray()).toEqual(state.center)
    expect((u.uNearTileEast.value as Vector3).toArray()).toEqual(state.east)
    expect((u.uNearTileNorth.value as Vector3).toArray()).toEqual(state.north)
    expect(u.uNearTileTexelMeters.value).toBe(64)
    expect(u.uNearTileTexels.value).toBe(512)
    expect(u.uNearTileWeight.value).toBeCloseTo(0.4, 12)
    expect((u.uNearCameraXY.value as Vector2).toArray()).toEqual([1200, -340])

    material.setNearTile(null)
    expect(u.uNearTileWeight.value).toBe(0)
    expect((u.uNearCameraXY.value as Vector2).toArray()).toEqual([0, 0])
    expect(u.uNearTile.value).toBeNull()
  })

  it('nearShadowActive — только при USE_TERRAIN_SHADOW и nearShadowStrength > 0', () => {
    const material = new TerrainMaterial(moon())
    expect(material.nearShadowActive).toBe(false)
    material.updateMaterial()
    expect(material.nearShadowActive).toBe(true)
    lightOverride.near = 0
    material.updateMaterial()
    expect(material.nearShadowActive).toBe(false)
  })

  it('resetMaterial снимает плитку', () => {
    const material = new TerrainMaterial(moon())
    material.updateMaterial()
    material.setNearTile(makeState())
    material.resetMaterial()
    expect(material.uniforms.uNearTileWeight.value).toBe(0)
    expect(material.uniforms.uNearTile.value).toBeNull()
  })
})

describe('TerrainSphere: кадр ведёт плитку ближней тени', { timeout: 30000 }, () => {
  beforeEach(() => {
    seedPlaceholderKeys()
    seedHeightMap()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    resourceStorage.deleteAllTextures()
    heightFieldStorage.clear()
    disposeTerrainShadowMaps()
  })

  function makeSphere(builder: TerrainPatchBuilder = new OffThreadBuilder(), floatLinear: boolean = true): TerrainSphere {
    const map = heightFieldStorage.get(MOON_HEIGHT_PATH)!
    const sphere = new TerrainSphere(
      moon(),
      new TerrainHeightField(map, RADIUS_KM),
      {
        domElement: { height: 1080 },
        extensions: { has: (name: string) => name === 'OES_texture_float_linear' && floatLinear }
      } as unknown as WebGLRenderer,
      undefined,
      undefined,
      undefined,
      builder
    )
    sphere.material.updateMaterial()

    return sphere
  }

  it.each([false, true])('uses the renderer capability for both texture and shader filtering (%s)', (floatLinear) => {
    const sphere = makeSphere(new OffThreadBuilder(), floatLinear)
    try {
      updateTerrainFrame(sphere, makeCtx(2))
      const texture = sphere.material.uniforms.uNearTile.value as DataTexture

      expect(texture.minFilter).toBe(floatLinear ? LinearFilter : NearestFilter)
      expect(texture.magFilter).toBe(floatLinear ? LinearFilter : NearestFilter)
      expect(sphere.material.uniforms.uNearTileManualFilter?.value).toBe(!floatLinear)
      expect(sphere.material.uniforms.uNearTileWeight.value).toBe(1)
    } finally {
      sphere.dispose()
    }
  })

  it('fades in a late shadow tile after outrunning its footprint, without pulsing at overlapping swaps', () => {
    const builder = new DeferredNearBuilder()
    const sphere = makeSphere(builder)
    const begin = makeCtx(40)
    const end = makeCtx(0.3, 55000)
    const frame = (ctx: UpdateContext) => {
      updateTerrainFrame(sphere, ctx)
      return sphere.material.uniforms.uNearTileWeight.value as number
    }
    const finish = () => builder.pending.shift()!(new Float32Array(512 * 512))

    try {
      expect(frame(begin)).toBe(0)
      finish()
      // The first worker reply describes a patch 55 km behind the camera.
      expect(frame(end)).toBe(0)
      expect(builder.pending).toHaveLength(1)
      finish()
      // Even if the renderer stalls during the upload, a frame cannot consume the whole fade.
      const first = frame({ ...end, delta: 0.6 })
      expect(first).toBeLessThan(0.05)
      const weights = Array.from({ length: 24 }, () => frame(end))
      expect(weights[6]).toBeGreaterThan(first)
      expect(weights[6]).toBeLessThan(0.9)
      expect(weights.at(-1)).toBe(1)
      for (let i = 1; i < weights.length; ++i) {
        expect(weights[i]).toBeGreaterThanOrEqual(weights[i - 1])
        expect(weights[i] - weights[i - 1]).toBeLessThan(0.1)
      }

      const next = makeCtx(0.3, 59000)
      expect(frame(next)).toBe(1)
      finish()
      expect(frame(next)).toBe(1)
    } finally {
      sphere.dispose()
    }
  })

  it('starts a new fade after an uncovered interval, independent of previous visibility', () => {
    const builder = new DeferredNearBuilder()
    const sphere = makeSphere(builder)
    const view = makeCtx(2)
    const weight = () => sphere.material.uniforms.uNearTileWeight.value as number
    try {
      for (let pass = 0; pass < 2; pass++) {
        updateTerrainFrame(sphere, view)
        expect(weight()).toBe(0)
        builder.pending.shift()!(new Float32Array(512 * 512))
        updateTerrainFrame(sphere, view)
        expect(weight()).toBeLessThan(0.05)
        for (let i = 0; i < 24; ++i) updateTerrainFrame(sphere, view)
        expect(weight()).toBe(1)
        updateTerrainFrame(sphere, makeCtx(60))
        expect(weight()).toBe(0)
      }
    } finally {
      sphere.dispose()
    }
  })

  it('onVisibleUpdate зовёт update плитки и setNearTile; у поверхности плитка в материале', () => {
    const sphere = makeSphere()
    const update = vi.spyOn(NearShadowTile.prototype, 'update')
    const setNearTile = vi.spyOn(TerrainMaterial.prototype, 'setNearTile')
    updateTerrainFrame(sphere, makeCtx(2))
    expect(update).toHaveBeenCalledTimes(1)
    const local = update.mock.calls[0][0]
    expect(local.x).toBeCloseTo(toThreeJSUnits(RADIUS_KM + 2), 9)
    expect(setNearTile).toHaveBeenCalledTimes(1)
    expect(sphere.material.uniforms.uNearTile.value).toBeInstanceOf(DataTexture)
    expect(sphere.material.uniforms.uNearTileWeight.value).toBe(1)
    sphere.dispose()
  })

  it('uNearCameraXY пишется каждый кадр: камера сдвинулась — юниформ сменился без перепечки; освобождение — сброс', () => {
    const builder = new OffThreadBuilder()
    const request = vi.spyOn(builder, 'requestNearTile')
    const sphere = makeSphere(builder)
    updateTerrainFrame(sphere, makeCtx(2))
    const xy = sphere.material.uniforms.uNearCameraXY.value as Vector2
    expect(xy.x).toBeCloseTo(0, 3)
    expect(xy.y).toBeCloseTo(0, 3)
    updateTerrainFrame(sphere, makeCtx(2, 1500))
    expect(request).toHaveBeenCalledTimes(1)
    // восток от +X — ось E плитки; гномоническая проекция чуть длиннее дуги
    expect(xy.x).toBeGreaterThan(1499)
    expect(xy.x).toBeLessThan(1501)
    expect(xy.y).toBeCloseTo(0, 3)
    updateTerrainFrame(sphere, makeCtx(500))
    expect(xy.toArray()).toEqual([0, 0])
    sphere.dispose()
  })

  it('камера в системе тела: поворот тела поворачивает подспутниковую точку', () => {
    const sphere = makeSphere()
    sphere.rotation.y = Math.PI / 2
    sphere.updateMatrixWorld(true)
    const update = vi.spyOn(NearShadowTile.prototype, 'update')
    updateTerrainFrame(sphere, makeCtx(2))
    const local = update.mock.calls[0][0]
    expect(local.x).toBeCloseTo(0, 9)
    expect(Math.abs(local.z)).toBeCloseTo(toThreeJSUnits(RADIUS_KM + 2), 9)
    sphere.dispose()
  })

  it('высоко — плитки нет, вес 0', () => {
    const sphere = makeSphere()
    updateTerrainFrame(sphere, makeCtx(500))
    expect(sphere.material.uniforms.uNearTile.value).toBeNull()
    expect(sphere.material.uniforms.uNearTileWeight.value).toBe(0)
    sphere.dispose()
  })

  it('слой выключен (nearShadowStrength 0) — плитка не печётся', () => {
    lightOverride.near = 0
    try {
      const sphere = makeSphere()
      const update = vi.spyOn(NearShadowTile.prototype, 'update')
      updateTerrainFrame(sphere, makeCtx(2))
      expect(update).not.toHaveBeenCalled()
      expect(sphere.material.uniforms.uNearTileWeight.value).toBe(0)
      sphere.dispose()
    } finally {
      lightOverride.near = undefined
    }
  })

  it('строитель без воркера (offThread=false) — плитка не запрашивается и не создаётся', () => {
    const builder = new SyncTerrainPatchBuilder()
    const request = vi.spyOn(builder, 'requestNearTile')
    const sphere = makeSphere(builder)
    updateTerrainFrame(sphere, makeCtx(2))
    expect(request).not.toHaveBeenCalled()
    expect(sphere.material.uniforms.uNearTile.value).toBeNull()
    expect(sphere.material.uniforms.uNearTileWeight.value).toBe(0)
    sphere.dispose()
  })

  it('строитель с воркером (offThread=true) — плитка запрашивается и приходит', () => {
    const builder = new OffThreadBuilder()
    const request = vi.spyOn(builder, 'requestNearTile')
    const sphere = makeSphere(builder)
    updateTerrainFrame(sphere, makeCtx(2))
    expect(request).toHaveBeenCalledTimes(1)
    expect(sphere.material.uniforms.uNearTile.value).toBeInstanceOf(DataTexture)
    sphere.dispose()
  })

  it('слой выключен в живую (strength → 0) — текстура плитки освобождена, материал её не держит', () => {
    const sphere = makeSphere()
    updateTerrainFrame(sphere, makeCtx(2))
    const texture = sphere.material.uniforms.uNearTile.value as DataTexture
    let disposed = 0
    texture.addEventListener('dispose', () => disposed++)
    lightOverride.near = 0
    try {
      sphere.material.updateMaterial()
      updateTerrainFrame(sphere, makeCtx(2))
    } finally {
      lightOverride.near = undefined
    }
    expect(disposed).toBe(1)
    expect(sphere.material.uniforms.uNearTile.value).toBeNull()
    sphere.dispose()
  })

  it.each(['сама сфера', 'родитель'])('скрытое тело (%s) освобождает плитку', (who) => {
    const sphere = makeSphere()
    const parent = new Group()
    parent.add(sphere)
    updateTerrainFrame(sphere, makeCtx(2))
    const texture = sphere.material.uniforms.uNearTile.value as DataTexture
    let disposed = 0
    texture.addEventListener('dispose', () => disposed++)
    if (who === 'сама сфера') sphere.visible = false
    else parent.visible = false
    updateTerrainFrame(sphere, makeCtx(2))
    expect(disposed).toBe(1)
    expect(sphere.material.uniforms.uNearTile.value).toBeNull()
    // повторный скрытый кадр — без повторного dispose
    updateTerrainFrame(sphere, makeCtx(2))
    expect(disposed).toBe(1)
    sphere.dispose()
  })

  it('ответ плитки в полёте после скрытия не создаёт текстуру', () => {
    const builder = new DeferredNearBuilder()
    const sphere = makeSphere(builder)
    updateTerrainFrame(sphere, makeCtx(2))
    expect(builder.pending).toHaveLength(1)
    sphere.visible = false
    updateTerrainFrame(sphere, makeCtx(2))
    const textureDispose = vi.spyOn(DataTexture.prototype, 'dispose')
    builder.pending[0](new Float32Array(512 * 512))
    expect((sphere as unknown as { nearTile: { state: unknown } }).nearTile.state).toBeNull()
    expect(sphere.material.uniforms.uNearTile.value).toBeNull()
    expect(textureDispose).not.toHaveBeenCalled()
    sphere.dispose()
  })

  it('dispose сферы диспозит текстуру плитки и снимает её с материала', () => {
    const sphere = makeSphere()
    updateTerrainFrame(sphere, makeCtx(2))
    const texture = sphere.material.uniforms.uNearTile.value as DataTexture
    let disposed = 0
    texture.addEventListener('dispose', () => disposed++)
    sphere.dispose()
    expect(disposed).toBe(1)
    expect(sphere.material.uniforms.uNearTile.value).toBeNull()
  })
})
