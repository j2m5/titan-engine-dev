import { updateTerrainFrame } from '../helpers/updateTerrainFrame'
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { Frustum, Matrix4, Mesh, PerspectiveCamera, Texture, type Mesh as ThreeMesh, type WebGLRenderer } from 'three'
import { degToRad } from 'three/src/math/MathUtils'
import { config } from '@/core/framework/config'
import {
  TerrainPatchGroup,
  nextValveScale,
  VALVE_EMERGENCY_SCALE,
  VALVE_FALL,
  VALVE_HIGH,
  VALVE_LOW,
  VALVE_MAX_SCALE,
  VALVE_RISE
} from '@/core/terrain/TerrainPatchGroup'
import {
  SyncTerrainPatchBuilder,
  type PatchBuildJob,
  type PatchBuildResult,
  type TerrainPatchBuilder
} from '@/core/terrain/terrainPatchBuilder'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { midbandParamsOf } from '@/core/terrain/midbandParams'
import { cubeFaceDirection } from '@/core/terrain/cubeSphere'
import { Actor } from '@/core/models/Actor'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import type { UpdateContext } from '@/core/UpdateContext'
import type { HeightMapData } from '@/core/terrain/heightMapFormat'
import {
  selectTerrainNodes,
  byBuildPriority,
  terrainNodeKey,
  TERRAIN_QUADTREE_MIN_LEVEL,
  type TerrainNodeAddress
} from '@/core/terrain/terrainQuadtreeSelect'
import { addressOf, fullyCovered, patchMeshes, unbackedHiddenAddresses } from './coverageHelpers'
import { makeFrameClock } from './frameClock'
import * as quadtree from '@/core/terrain/terrainQuadtreeSelect'

// TerrainPatchGroup абстрактен — минимальный конкретный подкласс без
// специализации (материал/хуки TerrainSphere/WaterSphere здесь не нужны),
// открывает protected-конструктор и инъекцию nowMs наружу для теста.
class TestPatchGroup extends TerrainPatchGroup {
  public constructor(
    field: TerrainHeightField,
    material: TerrainMaterial,
    renderer: WebGLRenderer,
    maxLivePatches?: number,
    nowMs?: () => number,
    builder?: TerrainPatchBuilder,
    morph = false
  ) {
    super(field, material, renderer, maxLivePatches, undefined, undefined, nowMs, builder, morph)
  }
}

// Луна (actorId 19) — тело с height-ресурсом (см. TerrainPatchPool.spec.ts)
function moon(): Actor {
  return Actor.find(19)!
}

function seedTexture(name: string): void {
  const texture = new Texture()
  texture.name = name
  texture.image = { width: 4, height: 2 }
  resourceStorage.addTexture(texture)
}

// TerrainMaterial в конструкторе ходит за плейсхолдерами (см. TerrainPatchPool.spec.ts)
function seedPlaceholderKeys(): void {
  seedTexture('')
  seedTexture('default.png')
  seedTexture('night.jpg')
  seedTexture(moon().resources.where('resourceType', 'diffuse').first()!.getAttribute('path') as string)
}

// 64×32, не константа — набор растёт при приближении, а не остаётся
// минимальным на любой дистанции (см. TerrainSphere.spec.ts makeField)
function makeField(): TerrainHeightField {
  const width = 64
  const height = 32
  const data = new Uint16Array(width * height)
  for (let k = 0; k < data.length; k++) data[k] = (k * 4001) % 65535

  const map: HeightMapData = { width, height, minMeters: 0, maxMeters: 1000, data }
  return new TerrainHeightField(map, 1737.4)
}

function makeRenderer(height = 1080): WebGLRenderer {
  return { domElement: { height } } as unknown as WebGLRenderer
}

// камера у поверхности — первый же updateObject уже хочет листья глубже
// начального минимального набора (24 патча), buildQueue заведомо не пуст
function makeCtx(altKm: number): UpdateContext {
  const camera = new PerspectiveCamera(50, 1, 1e-6, 1e9)
  camera.position.set(toThreeJSUnits(1737.4 + altKm), 0, 0)
  camera.updateMatrixWorld(true)
  return { delta: 0.016, epoch: 0, elapsed: 0, camera } as UpdateContext
}

// детерминированные часы теста — зажимаются на последнем значении, чтобы
// вызовы cверх длины массива (пропуски уже живых узлов и т.п.) не читали undefined
function sequence(values: number[]): () => number {
  let i = 0
  return () => values[Math.min(i++, values.length - 1)]
}

function makeGroup(nowMs?: () => number, maxLivePatches?: number): TestPatchGroup {
  return new TestPatchGroup(makeField(), new TerrainMaterial(moon()), makeRenderer(), maxLivePatches, nowMs)
}

/** Отказывает первому узлу глубже L1 — детерминированный сбой постройки. */
class FailingBuilder extends SyncTerrainPatchBuilder {
  public failedKey = -1
  public readonly requestsByKey = new Map<number, number>()

  public override request(
    job: PatchBuildJob,
    onDone: (result: PatchBuildResult) => void,
    onError: (error: unknown) => void
  ): void {
    const key = terrainNodeKey({ face: job.face, i: job.i, j: job.j, level: job.level })
    this.requestsByKey.set(key, (this.requestsByKey.get(key) ?? 0) + 1)
    if (this.failedKey === -1 && job.level > TERRAIN_QUADTREE_MIN_LEVEL) this.failedKey = key
    if (key === this.failedKey) {
      onError(new Error('сбой постройки'))
      return
    }
    super.request(job, onDone, onError)
  }
}

/** Синхронный строитель со счётчиком запросов — мерило пересборок. */
class CountingBuilder extends SyncTerrainPatchBuilder {
  public requests = 0

  public override request(
    job: PatchBuildJob,
    onDone: (result: PatchBuildResult) => void,
    onError: (error: unknown) => void
  ): void {
    this.requests++
    super.request(job, onDone, onError)
  }
}

function meshCount(group: TestPatchGroup): number {
  return group.children.filter((c) => c instanceof Mesh).length
}

describe('TerrainPatchGroup: бюджет построек патчей по времени кадра', () => {
  beforeEach(() => seedPlaceholderKeys())
  afterEach(() => resourceStorage.deleteAllTextures())

  it('конфиг: patchBuildBudgetMs === 6 (дефолт)', () => {
    expect(config('terrain.lod.patchBuildBudgetMs')).toBe(6)
  })

  it('первая постройка укладывается в бюджет, вторая уже вне него — построен ровно 1 патч за кадр', () => {
    const group = makeGroup(sequence([0, 0, 7, 7]))
    const before = meshCount(group)

    updateTerrainFrame(group, makeCtx(2))

    expect(meshCount(group) - before).toBe(1)
  })

  it('бюджет не исчерпан за пределами первой постройки — построено не менее 4 патчей', () => {
    const group = makeGroup(sequence([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]))
    const before = meshCount(group)

    updateTerrainFrame(group, makeCtx(2))

    expect(meshCount(group) - before).toBeGreaterThanOrEqual(4)
  })

  it('при бюджете «одна постройка» первым строится видимый узел с наибольшей SSE, не грубый за спиной', () => {
    const field = makeField()
    const group = new TestPatchGroup(field, new TerrainMaterial(moon()), makeRenderer(), undefined, sequence([0, 0, 7, 7]))
    const ctx = makeCtx(2)
    const before = new Set(group.children.map((c) => (c as ThreeMesh).userData.terrainAddress).filter(Boolean).map(terrainNodeKey))

    updateTerrainFrame(group, ctx)

    const added = group.children
      .map((c) => (c as ThreeMesh).userData.terrainAddress as TerrainNodeAddress | undefined)
      .filter((a): a is TerrainNodeAddress => Boolean(a) && !before.has(terrainNodeKey(a!)))
    expect(added).toHaveLength(1)

    // ожидаемый первый — по тому же отбору, что сделала группа (группа в начале координат: frustum = камера)
    const frustum = new Frustum().setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(ctx.camera.projectionMatrix, ctx.camera.matrixWorldInverse)
    )
    const { leaves } = selectTerrainNodes({
      field, cameraLocal: ctx.camera.position.clone(), frustumLocal: frustum, screenHeight: 1080,
      fovYRadians: degToRad(ctx.camera.fov), splitPixels: config('terrain.sseSplitPixels'),
      mergeFactor: config('terrain.sseMergeFactor'), currentlySplit: new Set(), waterLevelMeters: undefined
    })
    const expected = [...leaves].sort(byBuildPriority).find((l) => l.level > TERRAIN_QUADTREE_MIN_LEVEL)!
    expect(expected.visible).toBe(true)
    expect(terrainNodeKey(added[0])).toBe(terrainNodeKey(expected))
  })

  /**
   * Исчерпание пула — режим, в котором своп ЗАСТРЕВАЕТ: замена построена
   * частично (слотов на всех желаемых листьев не хватило), поэтому
   * coverageReady не пускает освобождение родителя, а построенные дети
   * остаются скрытыми сколько угодно кадров. Инвариант обязан держаться и
   * тут: скрытый патч не создаёт дыры, пока над ним жив видимый родитель.
   *
   * Пул 30 = 24 стартовых патча уровня 1 + 6 слотов: на высоте 2 км отбор
   * хочет заметно больше, поэтому режим достигается с первого же кадра.
   */
  it('исчерпанный пул: замена застревает недостроенной, но скрытые патчи всегда перекрыты видимым родителем', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const clock = makeFrameClock()
    const group = makeGroup(clock.nowMs, 30)
    const ctx = makeCtx(2)

    let exhaustedAtFrame = -1
    let maxHidden = 0
    for (let f = 0; f < 200; f++) {
      clock.startFrame()
      updateTerrainFrame(group, ctx)

      if (exhaustedAtFrame === -1 && warnSpy.mock.calls.some((c) => String(c[0]).includes('пул патчей исчерпан'))) {
        exhaustedAtFrame = f
      }

      maxHidden = Math.max(maxHidden, patchMeshes(group).filter((m) => !m.visible).length)
      expect(unbackedHiddenAddresses(group)).toEqual([])
      expect(fullyCovered(group)).toBe(true)
    }
    warnSpy.mockRestore()

    expect(exhaustedAtFrame).toBeGreaterThanOrEqual(0) // пул действительно исчерпан — режим достигнут
    expect(maxHidden).toBeGreaterThan(0) // и скрытые (недопоказанные) патчи действительно были
    expect(meshCount(group)).toBe(30) // все слоты заняты, дерево застыло
  })
})

describe('сбой постройки патча', () => {
  beforeEach(() => seedPlaceholderKeys())
  afterEach(() => resourceStorage.deleteAllTextures())

  it('слот возвращается, узел больше не запрашивается, покрытие без дыр, ошибка в логе один раз', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const clock = makeFrameClock()
    const builder = new FailingBuilder()
    const group = new TestPatchGroup(makeField(), new TerrainMaterial(moon()), makeRenderer(), undefined, clock.nowMs, builder)
    for (let f = 0; f < 60; f++) {
      clock.startFrame()
      updateTerrainFrame(group, makeCtx(600))
      expect(unbackedHiddenAddresses(group)).toEqual([])
      expect(fullyCovered(group)).toBe(true)
    }
    const internals = group as unknown as { pending: Map<number, unknown>; pool: { liveCount: number } }
    expect(builder.failedKey).not.toBe(-1)
    expect(builder.requestsByKey.get(builder.failedKey)).toBe(1)
    expect(internals.pending.has(builder.failedKey)).toBe(false)
    expect(internals.pool.liveCount).toBe(meshCount(group) + internals.pending.size)
    expect(error).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})

function childLeaves(a: TerrainNodeAddress, sse: number): quadtree.TerrainLeaf[] {
  return [0, 1, 2, 3].map((q) => ({
    face: a.face,
    level: a.level + 1,
    i: 2 * a.i + (q % 2),
    j: 2 * a.j + (q >> 1),
    visible: true,
    sse
  }))
}

describe('TerrainPatchGroup при смене области детализации', () => {
  beforeEach(() => seedPlaceholderKeys())
  afterEach(() => resourceStorage.deleteAllTextures())

  it('only settles after queued, hidden and morphing replacements have finished', () => {
    let now = 0
    const group = new TestPatchGroup(makeField(), new TerrainMaterial(moon()), makeRenderer(), 64, () => (now += 10), undefined, true)
    const [root, ...others] = patchMeshes(group).map(addressOf)
    const leaves = others.map((a) => ({ ...a, visible: true, sse: 1 })).concat(childLeaves(root, 10))
    const select = vi.spyOn(quadtree, 'selectTerrainNodes').mockReturnValue({ leaves, split: new Set() })
    const ctx = makeCtx(0.3)
    try {
      expect(group.ready).toBe(true)
      expect(group.settled).toBe(false)
      for (let frame = 0; frame < 4; ++frame) {
        updateTerrainFrame(group, ctx)
        // The synchronous builder has no pending jobs even with unfinished siblings.
        expect(group.pendingCount).toBe(0)
        expect(group.settled).toBe(false)
      }
      expect(group.stats()).toMatchObject({ live: leaves.length, visible: leaves.length })
      updateTerrainFrame(group, { ...ctx, delta: config('terrain.lod.morphSeconds') + 0.1 })
      expect(group.settled).toBe(true)
    } finally {
      select.mockRestore()
      group.dispose()
    }
    expect(group.settled).toBe(false)
  })

  it('prefetches a nearby face across the cube seam ahead of distant high-error nodes', () => {
    const field = new TerrainHeightField(
      { width: 16, height: 8, minMeters: 0, maxMeters: 0, data: new Uint16Array(128) },
      1737.4,
      midbandParamsOf(moon())
    )
    let now = 0
    const group = new TestPatchGroup(field, new TerrainMaterial(moon()), makeRenderer(), 64, () => (now += 10))
    const ctx = makeCtx(0.3)
    // Just inside +X, approaching -Y. Both sides use quadrant (1, 0).
    cubeFaceDirection(0, 0.74, -0.995, ctx.camera.position).setLength(toThreeJSUnits(1737.7))
    const leaves = patchMeshes(group).map(addressOf).flatMap((a) => {
      if (a.i === 1 && a.j === 0 && (a.face === 0 || a.face === 3)) return childLeaves(a, 10)
      if (a.face === 1 && !a.i && !a.j) return childLeaves(a, 200)
      return [{ ...a, visible: true, sse: 1 }]
    })
    const select = vi.spyOn(quadtree, 'selectTerrainNodes').mockReturnValue({ leaves, split: new Set() })
    try {
      const advance = () => {
        for (let i = 0; i < 4; ++i) updateTerrainFrame(group, ctx)
        expect(fullyCovered(group)).toBe(true)
        return patchMeshes(group)
          .filter((mesh) => mesh.visible && addressOf(mesh).level === 2)
          .map((mesh) => addressOf(mesh).face)
          .sort()
      }
      expect(advance()).toEqual([0, 0, 0, 0])
      expect(advance()).toEqual([0, 0, 0, 0, 3, 3, 3, 3])
    } finally {
      select.mockRestore()
      group.dispose()
    }
  })

  it('finishes the region under the camera and prepares the closest boundary before distant refinements', () => {
    const field = new TerrainHeightField(
      { width: 16, height: 8, minMeters: 0, maxMeters: 0, data: new Uint16Array(128) },
      1737.4,
      midbandParamsOf(moon())
    )
    let now = 0,
      cost = 0
    const group = new TestPatchGroup(field, new TerrainMaterial(moon()), makeRenderer(), 1024, () => (now += cost))
    const ctx = makeCtx(0.3)
    // Five percent of a patch width from the eastern edge of (64, 64).
    cubeFaceDirection(0, 0.95 / 64, 0.5 / 64, ctx.camera.position).setLength(toThreeJSUnits(1737.7))
    const select = vi.spyOn(quadtree, 'selectTerrainNodes')
    try {
      let coarse: quadtree.TerrainLeaf[] = patchMeshes(group).map((mesh) => ({
        ...addressOf(mesh),
        visible: true,
        sse: 1
      }))
      // Refine only the central branch of face +X down to the four L7 neighbours.
      for (let level = 1; level < 7; level++) {
        const center = 2 ** (level - 1)
        coarse = coarse.flatMap((a) =>
          a.face === 0 && a.level === level && a.i === center && a.j === center ? childLeaves(a, 10) : [a]
        )
      }
      select.mockReturnValue({ leaves: coarse, split: new Set() })
      updateTerrainFrame(group, ctx)
      expect(group.stats().visible).toBe(coarse.length)

      const leaves = coarse.flatMap((a) => {
        if (a.level !== 7 || a.face !== 0) return [a]
        const sse = a.j === 65 ? 80 : a.i === 65 ? 20 : 10
        return childLeaves(a, sse)
      })
      select.mockReturnValue({ leaves, split: new Set() })
      cost = 10
      const next = () => {
        for (let frame = 0; frame < 4; ++frame) updateTerrainFrame(group, ctx)
        expect(fullyCovered(group)).toBe(true)
        return patchMeshes(group)
          .filter((mesh) => mesh.visible && addressOf(mesh).level === 8)
          .map((mesh) => addressOf(mesh).i)
          .sort()
      }
      expect(next()).toEqual([128, 128, 129, 129])
      expect(next()).toEqual([128, 128, 129, 129, 130, 130, 131, 131])
      next()
      next()
      expect(group.stats()).toMatchObject({ live: leaves.length, visible: leaves.length })
    } finally {
      select.mockRestore()
      group.dispose()
    }
  })

  it.each(['split', 'merge'])(
    'never reveals a hidden quadrant on %s while its visible root awaits siblings',
    (mode) => {
      // Exactly one build per frame. The camera changes its mind about a
      // quadrant before the three neighbours replacing the root are ready.
      let now = 0
      const group = makeGroup(() => (now += 10))
      const roots = patchMeshes(group).map(addressOf)
      const [root, ...others] = roots
      const select = vi.spyOn(quadtree, 'selectTerrainNodes')
      const ctx = makeCtx(0.3)
      const [first, ...siblings] = childLeaves(root, 10)
      const rest = [...siblings, ...others.map((a) => ({ ...a, visible: false, sse: 1 }))]
      const coarse = [{ ...first, sse: 20 }, ...rest]
      const fine = [...childLeaves(first, 30), ...rest]
      const start = mode === 'split' ? coarse : fine
      const finish = mode === 'split' ? fine : coarse
      try {
        select.mockReturnValue({ leaves: start, split: new Set() })
        updateTerrainFrame(group, ctx)
        expect(group.stats()).toMatchObject({ live: 25, visible: 24 })
        select.mockReturnValue({ leaves: finish, split: new Set() })
        for (let frame = 0; frame < 8; frame++) {
          updateTerrainFrame(group, ctx)
          expect(fullyCovered(group)).toBe(true)
          const visible = patchMeshes(group).filter((mesh) => mesh.visible)
          const area = visible.reduce((sum, mesh) => sum + 4 ** -addressOf(mesh).level, 0)
          expect(area).toBe(6)
        }
        expect(group.stats()).toMatchObject({ live: finish.length, visible: finish.length })
      } finally {
        select.mockRestore()
        group.dispose()
      }
    }
  )

  it('finishes a low-altitude relocation even if the old and new detailed sets cannot coexist', () => {
    // Both destinations use 27 slots. Only one is free during the turn.
    // Requesting a visible child first would block the off-screen parent forever.
    const group = makeGroup(() => 0, 28)
    const roots = patchMeshes(group).map(addressOf)
    const select = vi.spyOn(quadtree, 'selectTerrainNodes')
    const ctx = makeCtx(0.3)
    try {
      for (const root of [roots[0], roots[4], roots[9], roots[0]]) {
        const leaves = roots.filter((r) => r !== root).map((r) => ({ ...r, visible: false, sse: 1 }))
        leaves.push(...childLeaves(root, 40))
        select.mockReturnValue({ leaves, split: new Set([terrainNodeKey(root)]) })
        for (let frame = 0; frame < 6; frame++) {
          updateTerrainFrame(group, ctx)
          expect(fullyCovered(group)).toBe(true)
        }
        expect(group.stats()).toMatchObject({ live: 27, visible: 27, pending: 0 })
        const actual = patchMeshes(group).map((mesh) => terrainNodeKey(addressOf(mesh)))
        expect(new Set(actual)).toEqual(new Set(leaves.map(terrainNodeKey)))
      }
    } finally {
      select.mockRestore()
      group.dispose()
    }
  })
})

describe('клапан пула', () => {

  beforeEach(() => seedPlaceholderKeys())
  afterEach(() => resourceStorage.deleteAllTextures())

  it('регулятор: выше верхней границы масштаб растёт, ниже нижней — падает, в мёртвой зоне стоит', () => {
    const max = 1000
    expect(nextValveScale(1, VALVE_HIGH * max + 1, max)).toBeCloseTo(VALVE_RISE, 12)
    expect(nextValveScale(2, VALVE_LOW * max - 1, max)).toBeCloseTo(2 / VALVE_FALL, 12)
    expect(nextValveScale(2, ((VALVE_LOW + VALVE_HIGH) / 2) * max, max)).toBe(2)
    // зона держит устойчивость: шаг вниз мельче шага вверх
    expect(VALVE_FALL).toBeLessThan(VALVE_RISE)
  })

  it('аварийный пол: при спросе выше зоны почти полный пул поднимает масштаб сразу; в зоне пола нет', () => {
    const max = 1000
    expect(nextValveScale(1, 1200, max, max)).toBe(VALVE_EMERGENCY_SCALE)
    expect(nextValveScale(1, 1200, max, VALVE_LOW * max)).toBeCloseTo(VALVE_RISE, 12)
    // спрос в зоне — живые слоты масштаб не держат, падения нет, роста нет
    expect(nextValveScale(3, 800, max, max)).toBe(3)
    expect(nextValveScale(3, 700, max, max)).toBeCloseTo(3 / VALVE_FALL, 12)
  })

  it('регулятор: масштаб зажат в [1, VALVE_MAX_SCALE]', () => {
    expect(nextValveScale(1, 0, 1000)).toBe(1)
    expect(nextValveScale(VALVE_MAX_SCALE, 5000, 1000)).toBe(VALVE_MAX_SCALE)
  })

  // Высота 600 км: желаемый набор пробивает потолок пула, и клапан коарсит его
  // обратно. У поверхности (2 км) порог не влияет — там ε держит сагитта, не
  // карта. Потолок 32 — первый, на котором пул не касается потолка (30/31 ещё
  // бьют «исчерпан»). Часы кадровые: одна постройка за кадр, иначе фаза
  // предельного цикла клапана зависит от скорости машины.
  it('малый пул (32 слота, 600 км): при давлении набор реально коарсится, «пул исчерпан» не печатается, слоты не замерзают', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const clock = makeFrameClock()
    const group = new TestPatchGroup(makeField(), new TerrainMaterial(moon()), makeRenderer(), 32, clock.nowMs)
    const tail: number[] = []
    for (let f = 0; f < 300; f++) {
      clock.startFrame()
      updateTerrainFrame(group, makeCtx(600))
      // покадровый пин «без дыр» в режиме давления: под клапаном своп
      // застревает недостроенным (видимым остаётся базовый набор L1), поэтому
      // пин ловит прежде всего преждевременное освобождение узла
      expect(unbackedHiddenAddresses(group)).toEqual([])
      expect(fullyCovered(group)).toBe(true)
      if (f >= 280) tail.push(meshCount(group))
    }
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('пул патчей исчерпан'))
    expect(Math.max(...tail)).toBeLessThanOrEqual(32)
    // после отлёта набор возвращается к 24 — слоты освобождены, не заморожены
    for (let f = 0; f < 200; f++) {
      clock.startFrame()
      updateTerrainFrame(group, makeCtx(500000))
      expect(unbackedHiddenAddresses(group)).toEqual([])
      expect(fullyCovered(group)).toBe(true)
    }
    expect(meshCount(group)).toBe(24)
    warn.mockRestore()
  })

  // Неподвижная камера под давлением: регулятор обязан сойтись, а не выйти на
  // предельный цикл — иначе пул крутит пересборки вечно, а видимый набор мигает
  it('неподвижная камера под давлением: набор сходится, пересборки прекращаются', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const clock = makeFrameClock()
    const builder = new CountingBuilder()
    const group = new TestPatchGroup(makeField(), new TerrainMaterial(moon()), makeRenderer(), 32, clock.nowMs, builder)
    for (let f = 0; f < 400; f++) {
      clock.startFrame()
      updateTerrainFrame(group, makeCtx(600))
    }
    const buildsBefore = builder.requests
    const counts: number[] = []
    for (let f = 0; f < 200; f++) {
      clock.startFrame()
      updateTerrainFrame(group, makeCtx(600))
      expect(unbackedHiddenAddresses(group)).toEqual([])
      expect(fullyCovered(group)).toBe(true)
      counts.push(meshCount(group))
    }
    expect(builder.requests - buildsBefore).toBe(0)
    expect(Math.min(...counts)).toBe(Math.max(...counts))
    warn.mockRestore()
  })

  // Доказательство подключения клапана к updateObject: сравнение с потолком
  // САМО ПО СЕБЕ не дискриминирует (acquire() и без клапана держит meshCount
  // <= cap тривиально). Дискриминирует ОТКАТ ПОСЛЕ ПИКА: без клапана набор
  // растёт до потолка и застывает там, с клапаном давление поднимает порог и
  // набор откатывается — минимум ПОСЛЕ пика строго меньше самого пика.
  it('клапан подключён к updateObject: набор откатывается вниз после пика, не застывает на потолке', () => {
    const clock = makeFrameClock()
    const group = new TestPatchGroup(makeField(), new TerrainMaterial(moon()), makeRenderer(), 32, clock.nowMs)
    const counts: number[] = []
    for (let f = 0; f < 300; f++) {
      clock.startFrame()
      updateTerrainFrame(group, makeCtx(600))
      expect(unbackedHiddenAddresses(group)).toEqual([])
      expect(fullyCovered(group)).toBe(true)
      counts.push(meshCount(group))
    }
    const peak = Math.max(...counts)
    const peakIndex = counts.indexOf(peak)
    const minAfterPeak = Math.min(...counts.slice(peakIndex))
    expect(minAfterPeak).toBeLessThan(peak)
  })

  // Пул 44 и качающаяся высота: давление доходит до 1.0, а сплиты ДОВОДЯТСЯ
  // до показа (видимая глубина L2) — клапан и атомарный своп работают
  // одновременно, чего стенд 32/600 км не даёт
  it('клапан × атомарный своп: под давлением с завершёнными сплитами «без дыр» держится каждый кадр', () => {
    const clock = makeFrameClock()
    const group = new TestPatchGroup(makeField(), new TerrainMaterial(moon()), makeRenderer(), 44, clock.nowMs)
    for (let f = 0; f < 800; f++) {
      clock.startFrame()
      updateTerrainFrame(group, makeCtx(2 + 1500 * (0.5 + 0.5 * Math.sin(f / 41))))
      expect(unbackedHiddenAddresses(group)).toEqual([])
      expect(fullyCovered(group)).toBe(true)
    }
  })
})
