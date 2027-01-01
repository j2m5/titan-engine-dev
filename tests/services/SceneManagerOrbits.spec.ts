import { afterEach, describe, expect, it, vi } from 'vitest'
import { Group, Mesh, PerspectiveCamera, Scene } from 'three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { Actor } from '@/core/models/Actor'
import { Orbit } from '@/core/models/Orbit'
import { DynamicNode } from '@/core/renderables/utils/DynamicNode'
import { SceneManager } from '@/core/services/SceneManager'
import { Object3DVisitor } from '@/core/services/visitors/Object3DVisitor'
import { scenarioContext } from '@/core/scenario/ScenarioContext'
import { Scenarios } from '@/config/scenarios'

function fixture(enabled = false) {
  let orbit: Orbit | null = new Orbit({ semiMajorAxis: 1, eccentricity: 0.1 })
  const body = {
    get orbit() { return orbit },
    rotation: null,
    physicalObject: null,
    parent: null,
    getAttribute: (key: string, fallback?: unknown) => key === 'id' ? 10001 : fallback
  } as unknown as Actor
  const root = {
    getAttribute: () => 10000,
    children: { eachRecursive: (visit: (actor: Actor, depth: number) => void) => visit(body, 1) }
  } as unknown as Actor
  const node = new DynamicNode(body)
  const rootObject = Object.assign(new Group(), {
    accept: (visitor: { visitRoot(object: Group): void }) => visitor.visitRoot(rootObject)
  })
  // Match the factory's graph-building contract for DynamicNode children.
  Object.defineProperty(body, 'parent', { value: root })
  const scene = new Scene()
  const settings = { showOrbitLines: enabled }
  vi.spyOn(Actor, 'find').mockReturnValue(root)
  scenarioContext.set(Scenarios[0])
  const manager = new SceneManager(
    { add() {}, update() {}, dispose() {} } as never,
    settings as never,
    scene,
    { make: (actor: Actor) => actor === root ? rootObject : node, eclipses: { update() {}, clear() {} } } as never
  )
  manager.initialize()
  const camera = new PerspectiveCamera(50, 1, 0.01, 1000)
  camera.position.z = 10
  camera.updateMatrixWorld()
  return { manager, node, rootObject, scene, settings, camera, setOrbit: (value: Orbit | null) => { orbit = value } }
}

afterEach(() => {
  scenarioContext.set(null)
  vi.restoreAllMocks()
})

describe('SceneManager orbit lifecycle', () => {
  it('fades an extended object’s own orbit without requiring a global fade for planets', () => {
    const { manager, node, camera, settings } = fixture(true)
    node.renderable = Object.assign(new Mesh(), { annotationFadeDistance: 10 })
    camera.position.z = 8
    expect(manager.prepareOrbitLines(camera, 1080)).toBe(false)
    camera.position.z = 15
    expect(manager.prepareOrbitLines(camera, 1080)).toBe(true)
    expect(node.allocatedOrbit?.material.opacity).toBeCloseTo(0.5)
    camera.position.z = 30
    expect(manager.prepareOrbitLines(camera, 1080)).toBe(true)
    expect(node.allocatedOrbit?.material.opacity).toBe(1)
    expect(settings.showOrbitLines).toBe(true)
    manager.dispose()
  })

  it.each([undefined, 5])('fades a body’s own orbit and restores it at a distance (orbitFadeRadii = %s)', (override) => {
    const { manager, node, camera } = fixture(true)
    const radius = toThreeJSUnits(60000)
    Object.defineProperty(node.model, 'physicalObject', { value: { getAttribute: () => 60000 } })
    if (override !== undefined) scenarioContext.set({ ...Scenarios[0], orbitFadeRadii: override })
    camera.position.z = 3 * radius
    expect(manager.prepareOrbitLines(camera, 1080)).toBe(false)
    camera.position.z = 1.5 * (override ?? 8) * radius
    expect(manager.prepareOrbitLines(camera, 1080)).toBe(true)
    expect(node.allocatedOrbit?.material.opacity).toBeCloseTo(0.5)
    camera.position.z = 25 * radius
    expect(manager.prepareOrbitLines(camera, 1080)).toBe(true)
    expect(node.allocatedOrbit?.material.opacity).toBe(1)
    camera.position.z = 3 * radius
    expect(manager.prepareOrbitLines(camera, 1080)).toBe(false)
    expect(node.allocatedOrbit?.visible).toBe(false)
    scenarioContext.set({ ...Scenarios[0], orbitFadeRadii: 0 })
    expect(manager.prepareOrbitLines(camera, 1080)).toBe(true)
    expect(node.allocatedOrbit?.material.opacity).toBe(1)
    manager.dispose()
  })

  it('does not read or allocate paths under a hidden owner until that owner is shown', () => {
    const f = fixture(true)
    const readOrbit = vi.spyOn(f.node.model, 'orbit', 'get')
    f.rootObject.visible = false
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(false)
    expect(readOrbit).not.toHaveBeenCalled()
    expect(f.node.allocatedOrbit).toBeNull()
    f.rootObject.visible = true
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(true)
    const line = f.node.allocatedOrbit!
    const prepare = vi.spyOn(line, 'prepareView')
    readOrbit.mockClear()
    f.rootObject.visible = false
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(false)
    expect(readOrbit).not.toHaveBeenCalled()
    expect(prepare).not.toHaveBeenCalled()
    expect(line.visible).toBe(false)
    f.manager.dispose()
  })

  it('hides a stale path when its body moves into a hidden or detached focus and adopts it when attached', () => {
    const f = fixture(true)
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(true)
    const line = f.node.allocatedOrbit!
    const readOrbit = vi.spyOn(f.node.model, 'orbit', 'get')
    const focus = new Group()
    focus.visible = false
    f.scene.add(focus)
    focus.add(f.node)
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(false)
    expect(readOrbit).not.toHaveBeenCalled()
    expect(line.visible).toBe(false)
    focus.visible = true
    focus.removeFromParent()
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(false)
    expect(readOrbit).not.toHaveBeenCalled()
    expect(line.visible).toBe(false)
    f.scene.add(focus)
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(true)
    expect(line.parent === focus).toBe(true)
    expect(f.rootObject.children.includes(line)).toBe(false)
    f.manager.dispose()
  })

  it('creates no orbit line until display is enabled, then adopts it beside its body', () => {
    const f = fixture()
    const readOrbit = vi.spyOn(f.node.model, 'orbit', 'get')
    expect(f.node.allocatedOrbit).toBeNull()
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(false)
    expect(readOrbit).not.toHaveBeenCalled()
    expect(f.node.allocatedOrbit).toBeNull()
    f.settings.showOrbitLines = true
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(true)
    expect(f.node.allocatedOrbit?.parent).toBe(f.rootObject)
    expect(f.rootObject.children).toContain(f.node.allocatedOrbit)
    expect(f.node.children).not.toContain(f.node.allocatedOrbit)
    f.settings.showOrbitLines = false
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(false)
    expect(f.node.allocatedOrbit?.visible).toBe(false)
    f.manager.dispose()
  })

  it('observes stationary, missing, appearing and edited orbits without rebuilding the scene', () => {
    const f = fixture()
    f.setOrbit(new Orbit({ semiMajorAxis: 0 }))
    f.settings.showOrbitLines = true
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(false)
    expect(f.node.allocatedOrbit).toBeNull()
    f.setOrbit(null)
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(false)
    f.setOrbit(new Orbit({ semiMajorAxis: 1, eccentricity: 0.1 }))
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(true)
    const line = f.node.allocatedOrbit!
    const initial = Array.from(line.geometry.getAttribute('position').array)
    f.setOrbit(new Orbit({ semiMajorAxis: 2, eccentricity: 0.1 }))
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(true)
    expect(Array.from(line.geometry.getAttribute('position').array)).not.toEqual(initial)
    f.setOrbit(null)
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(false)
    expect(line.visible).toBe(false)
    f.settings.showOrbitLines = false
    const traverse = vi.spyOn(f.scene, 'traverse')
    expect(f.manager.prepareOrbitLines(f.camera, 1080)).toBe(false)
    expect(traverse).not.toHaveBeenCalled()
    f.manager.dispose()
  })

  it('synchronizes explicit node orbit access and adopts a detached path when its body gets a parent', () => {
    const f = fixture()
    f.node.removeFromParent()
    const line = f.node.orbit
    expect(line.parent === f.node).toBe(true)
    f.rootObject.add(f.node)
    f.setOrbit(null)
    expect(f.node.orbit === line).toBe(true)
    expect(line.parent === f.rootObject).toBe(true)
    expect(line.geometry.drawRange.count).toBe(0)
    f.manager.dispose()
  })

  it('keeps explicit visitor adoption in the body parent frame and disposes resources once', () => {
    const f = fixture()
    const line = f.node.orbit
    line.accept(new Object3DVisitor(f.scene))
    expect(line.parent === f.node.parent).toBe(true)
    expect(line.parent?.children).toContain(line)
    const disposeGeometry = vi.spyOn(line.geometry, 'dispose')
    const disposeMaterial = vi.spyOn(line.material, 'dispose')
    f.manager.dispose()
    expect(disposeGeometry).toHaveBeenCalledOnce()
    expect(disposeMaterial).toHaveBeenCalledOnce()
  })
})
