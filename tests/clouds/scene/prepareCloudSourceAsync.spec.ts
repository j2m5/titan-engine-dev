import { deepStrictEqual } from 'node:assert'
import { describe, expect, it, vi } from 'vitest'
import { DataTexture, RedFormat, RGBAFormat, SRGBColorSpace, Texture } from 'three'
import { createEarthCloudProfile } from '@/core/clouds/profiles/earthCloudProfile'
import { createJupiterCloudProfile } from '@/core/clouds/profiles/jupiterCloudProfile'
import { prepareCloudSource } from '@/core/clouds/appearance/prepareCloudSource'
import { prepareCloudSourceAsync } from '@/core/clouds/appearance/prepareCloudSourceAsync'
import { createCloudReduction } from '@/core/clouds/appearance/cloudPreparationSteps'
import * as cloudPixels from '@/core/clouds/appearance/cloudImagePixels'
import * as cloudTiles from '@/core/clouds/appearance/cloudImageTiles'
import { createCloudImageTileReader } from '@/core/clouds/appearance/cloudImageTiles'
import { compileCloudByteCoverage } from '@/core/clouds/appearance/cloudByteCoverage'
import { streamCloudCoverage } from '@/core/clouds/appearance/streamCloudCoverage'

describe('resumable cloud preparation', () => {
  it('continues CPU slices when GPU frames are delayed and cancels outstanding callbacks', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 42)
    )
    const cancel = vi.fn()
    vi.stubGlobal('cancelAnimationFrame', cancel)
    const source = new DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1)
    const controller = new AbortController()
    try {
      const job = prepareCloudSourceAsync(createEarthCloudProfile(), () => source, {
        signal: controller.signal,
        budgetMs: 0
      })
      const rejected = expect(job).rejects.toMatchObject({ name: 'AbortError' })
      await vi.advanceTimersByTimeAsync(35)
      controller.abort()
      await rejected
      expect(cancel.mock.calls.length).toBeGreaterThan(1)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      source.dispose()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })
  it('prepares the jitter mask in cancellable slices only on the first cold start', async () => {
    vi.resetModules()
    const { prepareCloudSourceAsync: prepareCold } = await import('@/core/clouds/appearance/prepareCloudSourceAsync')
    const source = new DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1)
    const prepare = async (control?: AbortController) => {
      let slices = 0
      let reduced = false
      const prepared = await prepareCold(createEarthCloudProfile(), () => source, {
        signal: control?.signal,
        measured(stage) {
          if (stage === 'reduce') reduced = true
        },
        yield: async () => {
          if (reduced && ++slices === 2) control?.abort()
        },
        budgetMs: 0
      })
      prepared.dispose()
      return slices
    }
    try {
      await expect(prepare(new AbortController())).rejects.toMatchObject({ name: 'AbortError' })
      const cold = await prepare()
      const warm = await prepare()
      expect(cold).toBeGreaterThan(warm + 1)
    } finally {
      source.dispose()
    }
  })

  // Canvas itself is unavailable in jsdom. This boundary double preserves native
  // source coordinates, and refuses the full-image staging this regression covers.
  const nativeImage = (width: number, height: number) => {
    const image = document.createElement('img')
    Object.defineProperties(image, {
      naturalWidth: { value: width },
      naturalHeight: { value: height },
      complete: { value: true }
    })
    let readX = 0,
      readY = 0,
      bounded = true
    const native = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          clearRect() {},
          drawImage(_image: unknown, ...args: number[]) {
            readX = args.length === 8 ? args[0] : 0
            readY = args.length === 8 ? args[1] : 0
          },
          getImageData(_x: number, _y: number, w: number, h: number) {
            if (bounded && (w > 1024 || h > 16)) throw Error('unbounded native read')
            const data = new Uint8ClampedArray(w * h * 4)
            for (let y = 0; y < h; y++)
              for (let x = 0; x < w; x++) {
                const at = (y * w + x) * 4
                data[at] = ((readX + x) * 37 + (readY + y) * 53) % 256
                data[at + 1] = ((readX + x) * 13 + (readY + y) * 71) % 256
                data[at + 2] = ((readX + x) * 97 + (readY + y) * 19) % 256
                data[at + 3] = 255
              }
            return { data }
          }
        }) as never
    )
    return {
      texture: new Texture(image),
      native,
      setBounded(value: boolean) {
        bounded = value
      }
    }
  }
  it.each([
    [createEarthCloudProfile, 4, 4, true],
    [createJupiterCloudProfile, 8, 8, false],
    [createJupiterCloudProfile, 3, 5, true],
    [createEarthCloudProfile, 1, 1, false]
  ] as const)('uses bounded tiles for aligned map reduction, case %#', (profile, sx, sy, flip) => {
    const dw = Math.floor(1024 / sx) + 3,
      dh = Math.floor(16 / sy) + 1
    const width = dw * sx,
      height = dh * sy
    const bytes = Uint8Array.from({ length: width * height * 4 }, (_, i) => (i * 53 + (i >>> 4)) & 255)
    const source = new DataTexture(bytes, width, height)
    source.colorSpace = SRGBColorSpace
    source.flipY = flip
    const reader = createCloudImageTileReader(source)
    try {
      const pattern = profile().layers[0].pattern
      if (pattern.kind !== 'appearance' && pattern.kind !== 'mask') throw Error('Expected mapped layer')
      const pixels = cloudPixels.readCloudImagePixels(source)
      const oracle = cloudPixels.reduceCloudPixels(
        width,
        height,
        dw,
        dh,
        compileCloudByteCoverage(pixels.bytes, pattern, pixels.space),
        1
      )
      const job = streamCloudCoverage(reader, dw, dh, pattern)
      let count = 0,
        step = job.next()
      while (!step.done) {
        count++
        step = job.next()
      }
      // Compare the entire typed arrays without enumerating each byte as an object key.
      deepStrictEqual(step.value, oracle)
      // Four native reads including both partial edges. Keep cancellation
      // between tiles without suspending the generator per pixel block.
      expect(count).toBeGreaterThanOrEqual(4)
      expect(count).toBeLessThanOrEqual(8)
    } finally {
      reader.dispose()
      source.dispose()
    }
  })

  it('streams an 8K HTML image with measured bounded transient RGBA memory', async () => {
    const { texture, native } = nativeImage(8192, 4096)
    const allocations: number[] = []
    try {
      const prepared = await prepareCloudSourceAsync(createEarthCloudProfile(), () => texture, {
        yield: async () => {},
        transientRgbaBytes: (bytes: number) => allocations.push(bytes)
      })
      expect(prepared.textures.weather.image.width).toBe(2048)
      expect(prepared.textures.weather.image.height).toBe(1024)
      expect(allocations.length).toBeGreaterThan(0)
      expect(Math.max(...allocations)).toBeLessThanOrEqual(2 * 1024 * 16 * 4)
      prepared.dispose()
    } finally {
      native.mockRestore()
      texture.dispose()
    }
  })
  it.each([false, true])('matches the sync oracle across fractional HTML tile boundaries, flipY=%s', async (flipY) => {
    const { texture, native, setBounded } = nativeImage(2051, 35)
    texture.flipY = flipY
    texture.colorSpace = SRGBColorSpace
    try {
      for (const config of [createEarthCloudProfile(), createJupiterCloudProfile()]) {
        setBounded(false)
        const oracle = prepareCloudSource(config, () => texture)
        setBounded(true)
        const prepared = await prepareCloudSourceAsync(config, () => texture, { yield: async () => {}, budgetMs: 0 })
        deepStrictEqual(prepared.textures.weather.image.data, oracle.textures.weather.image.data)
        expect([prepared.textures.weather.image.width, prepared.textures.weather.image.height]).toEqual(
          config.layers[0].pattern.kind === 'appearance' ? [1024, 17] : [2048, 34]
        )
        prepared.dispose()
        oracle.dispose()
      }
    } finally {
      native.mockRestore()
      texture.dispose()
    }
  })
  it('keeps already oriented ImageBitmap rows independent of texture.flipY', async () => {
    class OrientedBitmap {
      width = 2051
      height = 35
    }
    vi.stubGlobal('ImageBitmap', OrientedBitmap)
    const { texture, native, setBounded } = nativeImage(2051, 35)
    ;(texture as Texture).image = new OrientedBitmap()
    texture.colorSpace = SRGBColorSpace
    try {
      const outputs: Uint8Array[] = []
      for (const flipY of [false, true]) {
        texture.flipY = flipY
        setBounded(false)
        const oracle = prepareCloudSource(createEarthCloudProfile(), () => texture)
        setBounded(true)
        const prepared = await prepareCloudSourceAsync(createEarthCloudProfile(), () => texture, {
          yield: async () => {}
        })
        deepStrictEqual(prepared.textures.weather.image.data, oracle.textures.weather.image.data)
        outputs.push(prepared.textures.weather.image.data as Uint8Array)
        prepared.dispose()
        oracle.dispose()
      }
      deepStrictEqual(outputs[0], outputs[1])
    } finally {
      native.mockRestore()
      texture.dispose()
      vi.unstubAllGlobals()
    }
  })
  it.each([
    [2053, 3, 1, 1],
    [7, 39, 3, 1]
  ])('preserves fractional sample order when one output texel exceeds a native tile (%sx%s)', (sw, sh, dw, dh) => {
    const bytes = Uint8Array.from({ length: sw * sh * 4 }, (_, i) => (i * 37) % 256)
    const texture = new DataTexture(bytes, sw, sh)
    texture.flipY = true
    const reader = createCloudImageTileReader(texture)
    const config = createJupiterCloudProfile(),
      pattern = config.layers[0].pattern
    if (pattern.kind !== 'appearance') throw Error('expected scalar profile')
    const pixels = cloudPixels.readCloudImagePixels(texture)
    const decode = (offset: number) => {
      const value = pixels.bytes[offset] / 255
      // This fixture uses the public scalar decoder through the sync oracle below.
      return [value]
    }
    // Override to a hand-computable scalar map: the reduction remains fractional.
    pattern.decode = { channel: 'r', inputRange: [0, 1], exponent: 1, invert: false, sampleSpace: 'linear' }
    pattern.coverageRange = [0, 1]
    const expected = cloudPixels.reduceCloudPixels(sw, sh, dw, dh, decode, 1)
    const steps = streamCloudCoverage(reader, dw, dh, pattern)
    let next = steps.next()
    while (!next.done) next = steps.next()
    expect(next.value).toEqual(expected)
    reader.dispose()
    texture.dispose()
  })
  it('validates a distinct borrowed HTML color map in bounded tiles without retaining RGBA pixels', async () => {
    const source = new DataTexture(new Uint8Array([64, 64, 64, 255]), 1, 1)
    const { texture: color, native } = nativeImage(4097, 33)
    const config = createEarthCloudProfile()
    config.layers[0].color = { kind: 'map', map: { resourceId: 99 }, strength: 0.7 }
    const memory: number[] = []
    try {
      const prepared = await prepareCloudSourceAsync(config, (id) => (id === 99 ? color : source), {
        yield: async () => {},
        budgetMs: 0,
        transientRgbaBytes: (bytes) => memory.push(bytes)
      })
      expect(prepared.textures.color!.image).toBe(color.image)
      expect(prepared.textures.color!.source).not.toBe(color.source)
      expect(Math.max(...memory)).toBeLessThanOrEqual(2 * 1024 * 16 * 4)
      expect(memory.at(-1)).toBe(0)
      prepared.dispose()
    } finally {
      native.mockRestore()
      color.dispose()
      source.dispose()
    }
  })
  it.each([createJupiterCloudProfile, createEarthCloudProfile])(
    'reads each distinct image once during synchronous preparation',
    (profile) => {
      const config = profile()
      for (const layer of config.layers) layer.color = { kind: 'map', map: { resourceId: 99 }, strength: 1 }
      const pattern = new DataTexture(new Uint8Array([32, 53, 96, 255]), 1, 1)
      const color = new DataTexture(new Uint8Array([96, 53, 32, 255]), 1, 1)
      const read = vi.spyOn(cloudTiles, 'createCloudImageTileReader')
      try {
        for (const colorSource of [pattern, color]) {
          read.mockClear()
          const prepared = prepareCloudSource(config, (id) => (id === 99 ? colorSource : pattern))
          try {
            expect(read.mock.calls.map(([texture]) => texture)).toEqual(
              colorSource === pattern ? [pattern] : [pattern, color]
            )
            expect((prepared.textures.color as DataTexture).image.data).toBe(colorSource.image.data)
          } finally {
            prepared.dispose()
          }
        }
      } finally {
        read.mockRestore()
        pattern.dispose()
        color.dispose()
      }
    }
  )
  it('integrates fractional source pixel weights without quantizing before reduction', () => {
    const job = createCloudReduction(7, 1, 3, 1, (i) => [i / 4 >= 3 ? 1 : 0], 1)
    while (!job.step(1)) {
      /* advance one bounded source sample */
    }
    expect(Array.from(job.output)).toEqual([0, 182, 255])
  })
  it.each([false, true])('matches canonical asymmetric nonlinear scalar/RGB preparation, flipY=%s', async (flipY) => {
    const bytes = Uint8Array.from({ length: 7 * 5 * 4 }, (_, i) => (i * 37) % 256)
    const source = new DataTexture(bytes, 7, 5)
    source.flipY = flipY
    source.colorSpace = SRGBColorSpace
    const color = new DataTexture(new Uint8Array([255, 0, 64, 255]), 1, 1)
    const dispose = vi.spyOn(source, 'dispose')
    const version = [source.version, source.source.version]
    const profiles = [createEarthCloudProfile(), createJupiterCloudProfile()]
    for (const config of [...profiles, ...profiles.map((p) => ({ ...p, layers: p.layers.slice(0, 1) }))]) {
      for (const layer of config.layers) layer.color = { kind: 'map', map: { resourceId: 99 }, strength: 0.7 }
      const resolver = (id: number) => (id === 99 ? color : source)
      const sync = prepareCloudSource(config, resolver)
      let yields = 0
      const async = await prepareCloudSourceAsync(config, resolver, {
        yield: async () => {
          yields++
        },
        budgetMs: 0
      })
      expect(async.config).toEqual(sync.config)
      for (const { textures } of [sync, async]) {
        const single = config.layers.length === 1
        expect(textures.weather.format).toBe(single ? RedFormat : RGBAFormat)
        expect(textures.weather.image.data).toHaveLength(7 * 5 * (single ? 1 : 4))
        expect(textures.weather.unpackAlignment).toBe(1)
        expect(textures.color?.format).toBe(RGBAFormat)
      }
      deepStrictEqual(async.textures.weather.image.data, sync.textures.weather.image.data)
      expect(async.textures.color!.source).not.toBe(color.source)
      expect((async.textures.color as DataTexture).image.data).toBe(color.image.data)
      expect(async.textures.colorStrength).toBe(0.7)
      expect(yields).toBeGreaterThan(1)
      for (const key of ['flipY', 'wrapS', 'wrapT', 'minFilter', 'magFilter', 'colorSpace', 'generateMipmaps'] as const)
        expect(async.textures.weather[key]).toEqual(sync.textures.weather[key])
      async.dispose()
      async.dispose()
      sync.dispose()
    }
    expect([source.version, source.source.version]).toEqual(version)
    expect(dispose).not.toHaveBeenCalled()
  })
  it('preserves exact decoded sample order across slices inside one fractional output pixel', () => {
    const step = createCloudReduction(300, 3, 1, 1, (i) => [i % 8 ? 1 : 0], 1)
    expect(step.step(1)).toBe(false)
    while (!step.step(7)) {
      /* bounded source sample work */
    }
    expect(step.output[0]).toBe(128)
  })
  it('matches the untouched sync oracle at the Earth cap with asymmetric fractional source areas', async () => {
    const source = new DataTexture(
      Uint8Array.from({ length: 2049 * 3 * 4 }, (_, i) => (i * 53) % 256),
      2049,
      3
    )
    source.colorSpace = SRGBColorSpace
    const config = createEarthCloudProfile(),
      before = structuredClone(config),
      version = source.version
    const dispose = vi.spyOn(source, 'dispose')
    const sync = prepareCloudSource(config, () => source)
    const result = await prepareCloudSourceAsync(config, () => source, { yield: async () => {}, budgetMs: 0 })
    expect(result.textures.weather.image.width).toBe(2048)
    expect(result.textures.weather.image.height).toBe(2)
    deepStrictEqual(result.textures.weather.image.data, sync.textures.weather.image.data)
    expect(config).toEqual(before)
    result.dispose()
    sync.dispose()
    expect(source.version).toBe(version)
    expect(dispose).not.toHaveBeenCalled()
  })
  it.each([
    ['abort', 2049, 3],
    ['replace-image', 2049, 3],
    ['abort', 4096, 4],
    ['replace-image', 4096, 4]
  ] as const)(
    'cancels during bounded reduction without publishing derivatives (%s, %sx%s)',
    async (mode, width, height) => {
      const source = new DataTexture(new Uint8Array(width * height * 4), width, height)
      const dispose = vi.spyOn(source, 'dispose'),
        control = new AbortController()
      let reducing = false,
        reducedYield = false
      await expect(
        prepareCloudSourceAsync(createEarthCloudProfile(), () => source, {
          signal: control.signal,
          budgetMs: 0,
          measured: (stage) => {
            if (stage === 'read') reducing = true
          },
          yield: async () => {
            if (reducing) {
              reducedYield = true
              if (mode === 'abort') control.abort()
              else source.image = { ...source.image }
            }
          }
        })
      ).rejects.toMatchObject({ name: 'AbortError' })
      expect(reducedYield).toBe(true)
      expect(dispose).not.toHaveBeenCalled()
    }
  )
  it('releases native tiles when the scheduler rejects during a multilayer read', async () => {
    const { texture, native } = nativeImage(2048, 32)
    const memory: number[] = []
    try {
      await expect(
        prepareCloudSourceAsync(createEarthCloudProfile(), () => texture, {
          budgetMs: 0,
          transientRgbaBytes: (n) => memory.push(n),
          yield: async () => {
            if (memory.length > 1) throw new DOMException('cancelled', 'AbortError')
          }
        })
      ).rejects.toMatchObject({ name: 'AbortError' })
      expect(Math.max(...memory)).toBeGreaterThan(0)
      expect(memory.at(-1)).toBe(0)
    } finally {
      native.mockRestore()
      texture.dispose()
    }
  })
  it('rejects promptly on cancellation during a yield and leaves borrowed textures intact', async () => {
    const source = new DataTexture(new Uint8Array(1024 * 4), 1024, 1)
    const dispose = vi.spyOn(source, 'dispose')
    const control = new AbortController()
    await expect(
      prepareCloudSourceAsync(createEarthCloudProfile(), () => source, {
        signal: control.signal,
        yield: async () => {
          control.abort()
        },
        budgetMs: 0
      })
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(dispose).not.toHaveBeenCalled()
  })
  it('captures independent color resources before the first yield', async () => {
    const source = new DataTexture(new Uint8Array([64, 64, 64, 255]), 1, 1)
    const color = new DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1)
    const config = createEarthCloudProfile()
    config.layers = config.layers.slice(0, 1)
    config.layers[0].color = { kind: 'map', map: { resourceId: 37 }, strength: 1 }
    let captured = true
    const result = await prepareCloudSourceAsync(
      config,
      (id) => {
        expect(captured).toBe(true)
        return id === 37 ? color : source
      },
      {
        yield: async () => {
          captured = false
        }
      }
    )
    expect((result.textures.weather.image.data as Uint8Array)[0]).toBe(128)
    result.dispose()
  })
})
