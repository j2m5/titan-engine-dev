import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, Raycaster, Scene, Vector3, type WebGLRenderer } from 'three'
import '@/core/framework/TitanThree'
import { SpaceScale } from '@/core/constants'
import { Actor } from '@/core/models/Actor'
import { RenderableFactory } from '@/core/renderables/RenderableFactory'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { buildArchetypeGeometry } from '@/core/renderables/DetailedRingStreamingSystem/archetypes/ArchetypeGeometry'
import { Comet } from '@/core/renderables/Comet/Comet'
import { nucleusShape } from '@/core/renderables/Comet/nucleus'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import type { ResourceObserver } from '@/core/services/ResourceObserver'
import { SceneObserver } from '@/core/services/SceneObserver'
import { collectColliders } from '@/core/services/CameraCollision'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { makeCollision } from '../services/cameraCollisionStubs'

const halley = Actor.find(168)!

describe('Halley nucleus', () => {
  it('builds a reproducible elongated body with a broad and a narrow end', () => {
    const shape = nucleusShape(1986)
    const geometry = buildArchetypeGeometry(shape, 20, 7.5)
    geometry.computeBoundingBox()
    const size = geometry.boundingBox!.getSize(new Vector3())
    expect(size.x).toBeGreaterThan(14)
    expect(size.x).toBeLessThan(16)
    for (const width of [size.y, size.z]) {
      expect(size.x / width).toBeGreaterThan(1.55)
      expect(size.x / width).toBeLessThan(2.35)
      expect(width).toBeGreaterThan(7.5)
      expect(width).toBeLessThan(9.8)
    }
    const a = shape.radiusAt(0.8, 0.6, 0)
    expect(Math.abs(a - shape.radiusAt(-0.8, 0.6, 0))).toBeGreaterThan(0.025)
    expect(nucleusShape(1986).radiusAt(0.8, 0.6, 0)).toBe(a)
    expect(nucleusShape(12).radiusAt(0.8, 0.6, 0)).not.toBe(a)
    expect([...geometry.getAttribute('normal').array].every(Number.isFinite)).toBe(true)
    geometry.dispose()
  })

  it('offers one clickable surface with orbital motion and spin independent from its parent', () => {
    const registry = new DepthVolumeRegistry()
    const factory = new RenderableFactory({} as WebGLRenderer, {} as ResourceObserver, new AtmosphereRegistry(), registry)
    const node = factory.make(halley) as DynamicNode
    const scene = new Scene()
    scene.add(node)
    const observer = new SceneObserver()
    observer.scene = scene

    expect(node).toBeInstanceOf(DynamicNode)
    expect(node.renderable).toBeInstanceOf(Comet)
    expect(node.renderable!.userData.clickable).toBe(true)
    expect(observer.objects).toEqual([node.renderable])
    expect(collectColliders(observer.objects)).toHaveLength(1)
    const ctx = { epoch: 2446470.958961021, camera: new PerspectiveCamera(), delta: 0, elapsed: 0 }
    node.updateObject(ctx)
    const first = node.renderable!.quaternion.clone()
    node.updateObject({ ...ctx, epoch: ctx.epoch + 53 / 48 })
    expect(first.angleTo(node.renderable!.quaternion)).toBeCloseTo(Math.PI, 5)
    expect(node.quaternion.w).toBe(1)
    disposeSceneTree(scene)
  })

  it('pushes to the actual rotating mesh at each end and at the short axis', () => {
    const body = new Comet(halley, new DepthVolumeRegistry())
    body.rotation.set(0.54, 1.33, 2.9)
    body.position.set(1e6, -2e5, 5e5)
    body.updateMatrixWorld()
    for (const axis of [new Vector3(1, 0, 0), new Vector3(-1, 0, 0), new Vector3(0, 1, 0)]) {
      const dir = axis.applyQuaternion(body.quaternion)
      const outside = body.position.clone().addScaledVector(dir, 15 * SpaceScale)
      const hit = new Raycaster(outside, dir.clone().negate()).intersectObject(body, false)[0]
      expect(hit).toBeDefined()
      const inside = body.position.clone().addScaledVector(dir, 2 * SpaceScale)
      const { camera, collision } = makeCollision([body], inside)
      collision.resolve()
      const gapKm = (camera.position.distanceTo(body.position) - hit.point.distanceTo(body.position)) / SpaceScale
      expect(gapKm).toBeGreaterThan(0)
      expect(gapKm).toBeLessThan(0.05)
      expect(collision.nearestSurface()!.altitude / SpaceScale).toBeCloseTo(gapKm, 4)
    }
    disposeSceneTree(body)
  })

  it('blocks a high speed crossing at the near end, with free flight past the narrow side', () => {
    const body = new Comet(halley, new DepthVolumeRegistry())
    const { camera, collision } = makeCollision([body], new Vector3(12, 0, 0).multiplyScalar(SpaceScale))
    collision.resolve()
    camera.position.x *= -1
    collision.resolve()
    expect(camera.position.x).toBeGreaterThan(4 * SpaceScale)
    collision.reset()
    camera.position.set(12 * SpaceScale, 6 * SpaceScale, 0)
    collision.resolve()
    camera.position.x *= -1
    collision.resolve()
    expect(camera.position.x).toBeCloseTo(-12 * SpaceScale, 9)
    disposeSceneTree(body)
  })
})
