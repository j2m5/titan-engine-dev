import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, Scene } from 'three'
import '@/core/framework/TitanThree'
import { Actor } from '@/core/models/Actor'
import { depthVolumeBatchEnd } from '@/core/graphic/passes/DepthVolumeBatchRenderer'
import { SimulationClock } from '@/core/time/SimulationClock'
import { DEPTH_VOLUME_LAYER } from '@/core/graphic/passes/DepthVolume'
import { isVisibleInTree } from '@/core/graphic/passes/DepthVolumePass'
import { disposeSceneTree } from '@/core/lifecycle/disposeSceneTree'
import { Comet } from '@/core/renderables/Comet/Comet'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'

const tp = 2446470.958961021
const actor = Actor.find(168)!

function create(registry: DepthVolumeRegistry) {
  const comet = new Comet(actor, registry)
  const node = new DynamicNode(actor)
  node.add(comet)
  node.renderable = comet
  const scene = new Scene()
  scene.add(node)
  const camera = new PerspectiveCamera()
  const tick = (epoch: number) => {
    scene.traverse(o => o.updateObject({ epoch, camera, delta: 1 / 60, elapsed: 0 }))
    scene.updateMatrixWorld()
  }
  return { scene, tick, comet }
}

describe('comet volumes', () => {
  it('unregisters every volume on disposal and reopens without retaining the old scene', () => {
    const registry = new DepthVolumeRegistry()
    for (let i = 0; i < 2; i++) {
      const { scene, tick } = create(registry)
      tick(tp)
      expect(registry.size).toBeGreaterThan(0)
      for (const volume of registry.volumes()) {
        expect(volume.layers.isEnabled(DEPTH_VOLUME_LAYER)).toBe(true)
        expect(volume.layers.isEnabled(0)).toBe(false)
        expect(volume.userData.clickable).toBeFalsy()
      }
      disposeSceneTree(scene)
      expect(registry.size).toBe(0)
    }
  })

  it('batches active layers through a 10,000,000× crossing and drops them after a jump', () => {
    const registry = new DepthVolumeRegistry()
    const { scene, tick } = create(registry)
    const clock = new SimulationClock(tp - 0.1)
    clock.setSpeedOfTime(1e7)
    for (let i = 0; i < 4; i++) {
      tick(clock.epoch)
      const active = registry.volumes().filter(isVisibleInTree)
      expect(active.length).toBeGreaterThan(1)
      expect(depthVolumeBatchEnd(active, 0)).toEqual(active.length)
      for (const volume of active) {
        expect(volume.boundingRadius).toBeGreaterThan(0)
        expect(Number.isFinite(volume.boundingRadius)).toBe(true)
      }
      clock.advance(1 / 60)
    }
    clock.advance(5)
    tick(clock.epoch)
    expect(registry.volumes().filter(isVisibleInTree)).toEqual([])
    disposeSceneTree(scene)
  })

  it('deactivates all gas and dust draws in the cold phase while retaining the nucleus', () => {
    const registry = new DepthVolumeRegistry()
    const { scene, tick, comet } = create(registry)
    const active = () => registry.volumes().filter(isVisibleInTree)
    tick(tp)
    expect(active().length).toBeGreaterThan(0)
    tick(2461401.5)
    expect(active()).toEqual([])
    expect(isVisibleInTree(comet)).toBe(true)
    tick(tp + 27563.261164376978)
    expect(active().length).toBeGreaterThan(0)
    tick(2460252.58954)
    expect(active()).toEqual([])
    disposeSceneTree(scene)
  })
})
