import { describe, expect, it, vi } from 'vitest'
import {
  BoxGeometry,
  Camera,
  Group,
  InstancedMesh,
  Matrix4,
  Object3D,
  Scene,
  ShaderMaterial,
  Vector3,
  Vector4,
  UnsignedShortType,
  WebGLRenderer,
  WebGLRenderTarget
} from 'three'
import { TerrainBoulderShadows } from '@/core/terrain/TerrainBoulderShadows'
import { createBinarySunUniforms, createEclipseUniforms } from '@/core/eclipse/eclipseUniforms'
import { toThreeJSUnits } from '@/core/helpers/scaling'

function fixture(maxTextureSize?: number, binary = false) {
  let target: WebGLRenderTarget | null = new WebGLRenderTarget(8, 8),
    face = 3,
    mip = 2,
    scissorTest = true
  const viewport = new Vector4(2, 3, 5, 6),
    scissor = new Vector4(1, 2, 3, 4)
  const renderer = {
    capabilities: { maxTextureSize: maxTextureSize ?? 4096 },
    autoClear: false,
    autoClearColor: false,
    autoClearDepth: false,
    autoClearStencil: true,
    xr: { enabled: true },
    shadowMap: { autoUpdate: true },
    info: { autoReset: true },
    getContext: () => ({
      SCISSOR_BOX: 1,
      SCISSOR_TEST: 2,
      getParameter: (): number[] | null => scissor.toArray(),
      isEnabled: () => scissorTest
    }),
    getCurrentViewport: (out: Vector4) => out.copy(viewport),
    state: {
      viewport: (v: Vector4) => viewport.copy(v),
      scissor: (v: Vector4) => scissor.copy(v),
      setScissorTest: (value: boolean) => {
        scissorTest = value
      }
    },
    getRenderTarget: () => target,
    getActiveCubeFace: () => face,
    getActiveMipmapLevel: () => mip,
    setRenderTarget: (value: WebGLRenderTarget | null, f = 0, m = 0) => {
      target = value
      face = f
      mip = m
      if (value) {
        viewport.copy(value.viewport)
        scissor.copy(value.scissor)
        scissorTest = value.scissorTest
      }
    },
    getViewport: (out: Vector4) => out.copy(viewport),
    setViewport: (v: Vector4) => viewport.copy(v),
    getScissor: (out: Vector4) => out.copy(scissor),
    setScissor: (v: Vector4) => scissor.copy(v),
    getScissorTest: () => scissorTest,
    setScissorTest: (value: boolean) => {
      scissorTest = value
    },
    render: vi.fn((_scene: Scene, _camera: Camera) => {})
  }
  const host = new Object3D(),
    geometry = new BoxGeometry(),
    material = new ShaderMaterial()
  const mesh = new InstancedMesh(geometry, material, 2)
  mesh.count = 1
  if (binary) Object.assign(material.uniforms, createEclipseUniforms(), createBinarySunUniforms())
  const shadows = new TerrainBoulderShadows(host, renderer as unknown as WebGLRenderer, [mesh], 1, !!maxTextureSize, binary)
  shadows.bind(material)
  const camera = new Camera(),
    local = new Vector3(0, 0, toThreeJSUnits(3390)),
    sun = new Vector3(0, 0, 1)
  camera.position.copy(local)
  camera.updateMatrixWorld()
  const prepare = () => shadows.update(local, sun, local)
  const draw = () =>
    material.onBeforeRender(renderer as unknown as WebGLRenderer, new Scene(), camera, geometry, mesh, new Group())
  const state = () => ({
    target,
    face,
    mip,
    viewport: viewport.toArray(),
    scissor: scissor.toArray(),
    scissorTest,
    autoClear: renderer.autoClear,
    color: renderer.autoClearColor,
    depth: renderer.autoClearDepth,
    stencil: renderer.autoClearStencil,
    xr: renderer.xr.enabled,
    shadow: renderer.shadowMap.autoUpdate,
    reset: renderer.info.autoReset
  })
  return { host, geometry, material, mesh, shadows, renderer, camera, local, sun, prepare, draw, state }
}

describe('local boulder shadow lifecycle', () => {
  it.each([2048, 4096])('uses current stellar positions, two rows and one sampler at a %i limit', (limit) => {
    const f = fixture(limit, true)
    const u = f.material.uniforms
    const passes: number[][] = []
    const original = f.state()
    f.renderer.render.mockImplementation(() => {
      const { target, viewport, scissor } = f.state()
      expect(viewport).toEqual(scissor)
      expect(target!.width * target!.height * 3).toBeLessThanOrEqual(2048 * 2048 * 5)
      expect(Math.max(target!.width, target!.height)).toBeLessThanOrEqual(limit)
      passes.push(viewport)
    })
    try {
      const prepare = () => f.shadows.update(f.local, f.sun, f.local, toThreeJSUnits(0.01))
      prepare()
      // The ephemeris is committed after traversal, before the first receiver draw.
      u.uEclipseStarRadius.value = 3
      u.uSecondaryStarRadius.value = 2
      u.uEclipseStar.value.set(100, 0, 100)
      u.uSecondaryStar.value.set(-100, 0, 100)
      f.draw()
      f.draw()
      expect(f.state()).toEqual(original)
      expect(passes).toHaveLength(4)
      const map = u.uBoulderShadowMap.value
      const half = map.image.height / 2
      expect(passes.map(p => p[1])).toEqual([0, 0, half, half])
      expect(u.uBoulderShadowMatrix.value.equals(u.uSecondaryBoulderMatrix.value)).toBe(false)
      expect(u.uSecondaryBoulderStrength.value).toBe(1)
      prepare()
      u.uEclipseStar.value.negate()
      f.draw()
      expect(u.uBoulderShadowMap.value).toBe(map)
      expect(u.uBoulderShadowStrength.value).toBe(0)
      expect(u.uSecondaryBoulderStrength.value).toBe(1)
      expect(passes).toHaveLength(6)
      prepare()
      u.uSecondaryStar.value.negate()
      f.draw()
      expect(u.uSecondaryBoulderStrength.value).toBe(0)
      expect(u.uBoulderShadowMap.value).toBeNull()
      expect(passes).toHaveLength(6)
    } finally {
      f.shadows.dispose()
    }
  })

  it('shares a bounded atlas and draws the inset only for nearby deposits', () => {
    const f = fixture(4096),
      original = f.state()
    const passes: number[][] = []
    try {
      f.renderer.render.mockImplementation(() => {
        const { target, viewport, scissor, scissorTest } = f.state()
        expect(scissorTest).toBe(true)
        expect(viewport).toEqual(scissor)
        expect(target!.depthTexture!.type).toBe(UnsignedShortType)
        expect(target!.width * target!.height * 3).toBeLessThanOrEqual(2048 * 2048 * 5)
        passes.push(viewport)
      })
      const sample = (metres: number) => {
        f.shadows.update(f.local, f.sun, f.local, toThreeJSUnits(metres / 1000))
        f.draw()
        f.draw()
        expect(f.state()).toEqual(original)
        return f.material.uniforms.uBoulderShadowAtlas.value.y
      }
      expect(sample(55)).toBe(1)
      const texture = f.material.uniforms.uBoulderShadowMap.value
      expect(passes).toEqual([[0, 0, 2048, 2048], [2048, 0, 1024, 1024]])
      const transition = sample(180)
      expect(transition).toBeGreaterThan(0)
      expect(transition).toBeLessThan(1)
      expect(sample(350)).toBe(0)
      expect(passes).toHaveLength(5)
      expect(f.material.uniforms.uBoulderShadowMap.value).toBe(texture)
    } finally {
      f.shadows.dispose()
    }
  })

  it('retains the single map when a device can only allocate 2048 texels', () => {
    const f = fixture(2048)
    try {
      f.shadows.update(f.local, f.sun, f.local, toThreeJSUnits(0.01))
      f.draw()
      expect(f.renderer.render).toHaveBeenCalledTimes(1)
      expect(f.material.uniforms.uBoulderShadowMap.value.image.width).toBe(2048)
      expect(f.material.uniforms.uBoulderShadowAtlas.value.toArray()).toEqual([0, 0])
    } finally {
      f.shadows.dispose()
    }
  })

  it('renders lazily once per prepared frame and shares the real instance buffers', () => {
    const f = fixture(),
      original = f.mesh.matrixWorld.clone()
    try {
      f.prepare()
      expect(f.renderer.render).not.toHaveBeenCalled()
      f.draw()
      f.draw()
      expect(f.renderer.render).toHaveBeenCalledTimes(1)
      const proxy = f.renderer.render.mock.calls[0][0].children[0] as InstancedMesh
      expect(proxy.geometry).toBe(f.geometry)
      expect(proxy.instanceMatrix).toBe(f.mesh.instanceMatrix)
      expect(proxy.count).toBe(1)
      expect(f.mesh.matrixWorld.equals(original)).toBe(true)
      expect(f.material.uniforms.uBoulderShadowStrength.value).toBe(1)
      f.prepare()
      f.draw()
      expect(f.renderer.render).toHaveBeenCalledTimes(2)
    } finally {
      f.shadows.dispose()
    }
  })

  it('restores the enclosing render state and counts the nested draw in the frame', () => {
    const f = fixture(),
      before = f.state()
    try {
      f.renderer.render.mockImplementation(() => {
        expect(f.renderer.info.autoReset).toBe(false)
        expect(f.renderer.xr.enabled).toBe(false)
        expect(f.renderer.autoClearDepth).toBe(true)
        expect(f.renderer.getRenderTarget()).not.toBe(before.target)
      })
      f.prepare()
      f.draw()
      expect(f.state()).toEqual(before)
    } finally {
      f.shadows.dispose()
    }
  })

  it('restores state and disables stale shadows when the depth render throws', () => {
    const f = fixture(),
      before = f.state()
    try {
      f.renderer.render.mockImplementation(() => {
        throw new Error('depth failed')
      })
      f.prepare()
      expect(f.draw).toThrow('depth failed')
      expect(f.state()).toEqual(before)
      expect(f.material.uniforms.uBoulderShadowStrength.value).toBe(0)
      expect(f.material.uniforms.uBoulderShadowMap.value).toBeNull()
    } finally {
      f.shadows.dispose()
    }
  })

  it('drops the previous depth if GL state vanishes before the context loss event', () => {
    const f = fixture()
    try {
      f.prepare()
      f.draw()
      const before = f.state()
      const gl = f.renderer.getContext()
      vi.spyOn(f.renderer, 'getContext').mockReturnValueOnce({ ...gl, getParameter: () => null })
      f.prepare()
      f.draw()
      f.draw()
      expect(f.state()).toEqual(before)
      expect(f.renderer.render).toHaveBeenCalledTimes(1)
      expect(f.material.uniforms.uBoulderShadowMap.value).toBeNull()
      expect(f.material.uniforms.uBoulderShadowStrength.value).toBe(0)
    } finally {
      f.shadows.dispose()
    }
  })

  it('uses the actual receiver camera without rebuilding the shadow depth', () => {
    const f = fixture()
    try {
      f.prepare()
      f.draw()
      const point = new Vector3(0, 0, -toThreeJSUnits(0.02)),
        matrix = f.material.uniforms.uBoulderShadowMatrix.value as Matrix4
      const expected = point.clone().applyMatrix4(matrix)
      const world = point.clone().applyMatrix4(f.camera.matrixWorld)
      f.camera.position.x += toThreeJSUnits(0.1)
      f.camera.rotateY(0.3)
      f.camera.updateMatrixWorld()
      f.draw()
      expect(world.applyMatrix4(f.camera.matrixWorldInverse).applyMatrix4(matrix).distanceTo(expected)).toBeLessThan(
        1e-9
      )
      expect(f.renderer.render).toHaveBeenCalledTimes(1)
    } finally {
      f.shadows.dispose()
    }
  })

  it('releases hidden maps, recreates on return, and skips night or empty deposits', () => {
    const f = fixture()
    try {
      f.prepare()
      f.draw()
      const first = f.material.uniforms.uBoulderShadowMap.value
      f.shadows.hide()
      expect(f.material.uniforms.uBoulderShadowMap.value).toBeNull()
      expect(f.material.uniforms.uBoulderShadowStrength.value).toBe(0)
      f.draw()
      expect(f.renderer.render).toHaveBeenCalledTimes(1)
      f.prepare()
      f.draw()
      expect(f.material.uniforms.uBoulderShadowMap.value).not.toBe(first)
      f.sun.negate()
      f.prepare()
      // Single-star terrain already knows it is night during traversal.
      // A receiver looking away from the ground may never draw this frame.
      expect(f.material.uniforms.uBoulderShadowMap.value).toBeNull()
      f.draw()
      expect(f.material.uniforms.uBoulderShadowStrength.value).toBe(0)
      f.sun.negate()
      f.mesh.count = 0
      f.prepare()
      f.draw()
      expect(f.renderer.render).toHaveBeenCalledTimes(2)
    } finally {
      f.shadows.dispose()
    }
  })

  it('chains and restores receiver callbacks without disposing shared geometry', () => {
    const f = fixture(),
      second = new ShaderMaterial(),
      previous = vi.fn(),
      geometryDisposed = vi.fn()
    second.onBeforeRender = previous
    f.shadows.bind(second)
    f.geometry.addEventListener('dispose', geometryDisposed)
    f.prepare()
    second.onBeforeRender(
      f.renderer as unknown as WebGLRenderer,
      new Scene(),
      f.camera,
      f.geometry,
      f.mesh,
      new Group()
    )
    expect(previous).toHaveBeenCalledTimes(1)
    expect(second.uniforms.uBoulderShadowMap).toBe(f.material.uniforms.uBoulderShadowMap)
    f.shadows.dispose()
    f.shadows.dispose()
    expect(second.onBeforeRender).toBe(previous)
    expect(geometryDisposed).not.toHaveBeenCalled()
    expect(second.uniforms.uBoulderShadowMap.value).toBeNull()
  })
})
