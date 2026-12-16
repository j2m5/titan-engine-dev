import { afterEach, describe, expect, it } from 'vitest'
import { HalfFloatType, RedFormat, Scene, type WebGLRenderer } from 'three'
import { WebGLProperties } from 'three/src/renderers/webgl/WebGLProperties.js'
import { WebGLTextures } from 'three/src/renderers/webgl/WebGLTextures.js'
import { HeightFieldGate } from '@/core/services/HeightFieldGate'
import { SceneObserver } from '@/core/services/SceneObserver'
import { SyncTerrainPatchBuilder } from '@/core/terrain/terrainPatchBuilder'
import type { HeightMapData } from '@/core/terrain/heightMapFormat'
import {
  disposeTerrainShadowMap, disposeTerrainShadowMaps, installTerrainShadowBits, terrainShadowMapFor
} from '@/core/terrain/terrainShadowMap'

afterEach(() => disposeTerrainShadowMaps())

describe('HeightFieldGate cached shadow texture ownership', () => {
  it.each(['ready', 'pending'] as const)('retires %s shadow GPU callbacks before restore, preserving its CPU cache', (status) => {
    let generation = 0
    const deletions: Array<{ created: number; deleted: number }> = []
    const gl = {
      TEXTURE_2D: 3553, TEXTURE0: 33984, RED: 6403, HALF_FLOAT: 5131, R16F: 33325,
      createTexture: () => ({ generation }),
      deleteTexture: (texture: { generation: number }) => { deletions.push({ created: texture.generation, deleted: generation }) },
      pixelStorei: () => {}, texParameteri: () => {}
    }
    // Keep Three's actual per-generation WebGLProperties and texture disposal
    // listeners. Only the GL entry points and upload state are test doubles.
    const createTextures = (): WebGLTextures => Reflect.construct(WebGLTextures, [
      gl, { has: () => false, get: () => null },
      { bindTexture: () => {}, activeTexture: () => {}, texStorage2D: () => {}, texSubImage2D: () => {} },
      new WebGLProperties(), { maxTextureSize: 4096 },
      { convert: (value: number) => value === RedFormat ? gl.RED : value === HalfFloatType ? gl.HALF_FLOAT : value },
      { memory: { textures: 0 } }
    ]) as WebGLTextures
    const map: HeightMapData = { width: 4, height: 2, minMeters: 0, maxMeters: 1000, data: new Uint16Array(8) }
    const bits = { bits: new Uint16Array(8), width: 4, height: 2 }
    const shadow = terrainShadowMapFor(map)
    if (status === 'ready') installTerrainShadowBits(map, bits)
    const texture = shadow.texture
    const source = texture.image.data
    createTextures().setTexture2D(texture, 0)

    const canvas = Object.assign(new EventTarget(), { height: 1080 })
    canvas.addEventListener('webglcontextrestored', () => { generation++ })
    const gate = new HeightFieldGate(new SceneObserver(), new Scene(), {
      clearPendingUpgrades: () => {}
    } as never, { domElement: canvas } as unknown as WebGLRenderer, new SyncTerrainPatchBuilder())

    canvas.dispatchEvent(new Event('webglcontextlost'))
    canvas.dispatchEvent(new Event('webglcontextrestored'))
    expect(terrainShadowMapFor(map)).toBe(shadow)
    expect(shadow.texture).toBe(texture)
    expect(shadow.texture.image.data).toBe(source)
    expect(shadow.ready).toBe(status === 'ready')

    if (status === 'pending') {
      // A deferred worker replaces the uploaded placeholder after restoration.
      expect(installTerrainShadowBits(map, bits)).toBe(true)
    }
    // Re-uploading the same retained DataTexture alone does not remove its old
    // disposal listener; final teardown must only touch this new generation.
    createTextures().setTexture2D(shadow.texture, 0)
    disposeTerrainShadowMap(map)

    expect(deletions.filter((entry) => entry.created !== entry.deleted)).toEqual([])
    expect(deletions).toEqual([{ created: 0, deleted: 0 }, { created: 1, deleted: 1 }])
    gate.dispose()
  })
})
