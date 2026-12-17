import { expect, it, vi } from 'vitest'
import {
  BufferGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Material,
  Mesh,
  Object3D,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector4
} from 'three'
import type { Actor } from '@/core/models/Actor'
import type { CloudFrame } from '@/core/clouds/scene/CloudFrame'
import { SceneCloudDepth } from '@/core/graphic/clouds/SceneCloudDepth'
import { WaterMaterial } from '@/core/renderables/Water/WaterMaterial'

function fixture() {
  const empty = { first: () => undefined, isNotEmpty: () => false }
  const actor = {
    children: { where: () => empty },
    resources: { where: () => empty },
    renderingObject: { getAttribute: () => ({}) }
  } as unknown as Actor
  const scene = new Scene()
  const frame = { sceneCamera: new PerspectiveCamera(), viewport: new Vector2(8, 8) } as CloudFrame
  const program = {
    program: {},
    vertexShader: {},
    fragmentShader: {},
    isReady: () => true,
    getUniforms: () => ({})
  }
  const renderer = {
    capabilities: { maxSamples: 0 },
    extensions: { has: () => true },
    properties: { get: () => ({ currentProgram: program }) },
    getContext: () => ({
      getContextAttributes: () => ({ antialias: false }),
      getShaderParameter: () => true,
      getProgramParameter: () => true
    }),
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getViewport: (value: Vector4) => value.set(0, 0, 8, 8),
    getScissor: (value: Vector4) => value.set(0, 0, 8, 8),
    getScissorTest: () => false,
    setRenderTarget: vi.fn(),
    setViewport: vi.fn(),
    setScissor: vi.fn(),
    setScissorTest: vi.fn(),
    compile: vi.fn((object: Object3D) => {
      const materials = new Set<Material>()
      object.traverse((child) => {
        if (child instanceof Mesh)
          for (const material of Array.isArray(child.material) ? child.material : [child.material])
            materials.add(material)
      })
      return materials
    })
  }
  const owners: WaterMaterial[] = []
  const owner = () => {
    const water = new WaterMaterial(actor)
    owners.push(water)
    return water
  }
  const depth = new SceneCloudDepth(renderer as never, scene)
  const waterCompiles = () =>
    renderer.compile.mock.calls
      .map(([object]) => object)
      .filter(
        (object) => object instanceof Mesh && (object.material as WaterMaterial).defines?.SCENE_CLOUD_WATER_DEPTH === 1
      ) as Mesh[]
  const dispose = () => {
    depth.dispose()
    for (const water of owners) water.dispose()
    scene.traverse((object) => {
      if (object instanceof Mesh) object.geometry.dispose()
    })
  }
  return { scene, frame, renderer, depth, owner, waterCompiles, dispose }
}

it('synchronizes and compiles one representative for 60 equivalent patches in each preparation cycle', () => {
  const f = fixture(),
    water = f.owner()
  const synchronize = vi.spyOn(water, 'getSceneCloudDepthMaterial')
  for (let i = 0; i < 60; i++) {
    const geometry = new BufferGeometry().setAttribute(
      'position',
      new Float32BufferAttribute(new Float32Array(3 * (i + 3)), 3)
    )
    f.scene.add(new Mesh(geometry, water))
  }
  try {
    expect(f.depth.prepare(f.frame)).toBe(true)
    expect(synchronize).toHaveBeenCalledTimes(1)
    expect(f.waterCompiles()).toHaveLength(1)
    expect(f.depth.prepare(f.frame)).toBe(true)
    expect(synchronize).toHaveBeenCalledTimes(1)
    f.depth.resetPreparation()
    water.defines.USE_WATER_DEPTH = 1
    expect(f.depth.prepare(f.frame)).toBe(true)
    expect(synchronize).toHaveBeenCalledTimes(2)
    expect(f.waterCompiles()).toHaveLength(2)
    expect((f.waterCompiles()[1].material as WaterMaterial).defines.USE_WATER_DEPTH).toBe(1)
  } finally {
    f.dispose()
  }
})

it('prepares separate owners and geometry/program variants while retaining specialized mesh properties', () => {
  const f = fixture(),
    water = f.owner(),
    other = f.owner()
  const syncWater = vi.spyOn(water, 'getSceneCloudDepthMaterial')
  const syncOther = vi.spyOn(other, 'getSceneCloudDepthMaterial')
  const plain = new Mesh(new BufferGeometry(), water)
  const colored = new Mesh(
    new BufferGeometry().setAttribute('color', new Float32BufferAttribute([1, 1, 1, 1], 4)),
    water
  )
  const morphed = new Mesh(new BufferGeometry(), water)
  morphed.geometry.morphAttributes.position = [new Float32BufferAttribute([0, 0, 0], 3)]
  const instanced = new InstancedMesh(new BufferGeometry(), water, 2)
  instanced.instanceColor = new InstancedBufferAttribute(new Float32Array([1, 1, 1, 1, 1, 1]), 3)
  const duplicateInstance = new InstancedMesh(new BufferGeometry(), water, 3)
  duplicateInstance.instanceColor = new InstancedBufferAttribute(new Float32Array(9), 3)
  const uncoloredInstance = new InstancedMesh(new BufferGeometry(), water, 2)
  // A representative must not pull this child's color material into compile().
  instanced.add(new Mesh(new BufferGeometry(), other))
  f.scene.add(
    plain,
    new Mesh(new BufferGeometry(), [other, other]),
    colored,
    morphed,
    instanced,
    duplicateInstance,
    uncoloredInstance
  )
  try {
    f.depth.prepare(f.frame)
    expect(f.waterCompiles()).toHaveLength(6)
    expect(syncWater).toHaveBeenCalledTimes(1)
    expect(syncOther).toHaveBeenCalledTimes(1)
    expect(new Set(f.waterCompiles().map((mesh) => mesh.material))).toEqual(
      new Set([syncWater.mock.results[0].value, syncOther.mock.results[0].value])
    )
    for (const result of f.renderer.compile.mock.results.slice(3)) expect(result.value.size).toBe(1)
    const preparedInstance = f.waterCompiles().find((mesh) => (mesh as InstancedMesh).isInstancedMesh) as InstancedMesh
    expect(preparedInstance).toBeDefined()
    expect(preparedInstance.instanceColor).toBe(instanced.instanceColor)
    expect(preparedInstance.instanceMatrix).toBe(instanced.instanceMatrix)
    expect(instanced.material).toBe(water)
    expect(plain.parent).toBe(f.scene)
  } finally {
    f.dispose()
  }
})

it('prepares the same owner again for a replacement depth service after context recreation', () => {
  const f = fixture(),
    water = f.owner()
  f.scene.add(new Mesh(new BufferGeometry(), water))
  const synchronize = vi.spyOn(water, 'getSceneCloudDepthMaterial')
  const replacement = new SceneCloudDepth(f.renderer as never, f.scene)
  try {
    f.depth.prepare(f.frame)
    replacement.prepare(f.frame)
    expect(synchronize).toHaveBeenCalledTimes(2)
    expect(f.waterCompiles()).toHaveLength(2)
  } finally {
    replacement.dispose()
    f.dispose()
  }
})
