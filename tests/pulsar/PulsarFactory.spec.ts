import { describe, it, expect } from 'vitest'
import { PerspectiveCamera, Sprite, Vector3, WebGLRenderer } from 'three'
import { J2000 } from '@/core/constants'
import { WhiteDwarf } from '@/core/renderables/WhiteDwarf/WhiteDwarf'
import { RenderableFactory } from '@/core/renderables/RenderableFactory'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { ResourceObserver } from '@/core/services/ResourceObserver'
import { PulsarBeams } from '@/core/renderables/Pulsar/PulsarBeams'
import { ApparentSizeLod } from '@/core/renderables/utils/ApparentSizeLod'
import { OrientationModel } from '@/core/libs/OrientationModel'
import { Actor } from '@/core/models/Actor'
import type { IPulsarRenderingObject } from '@/core/models/types'

/** WebGL-контекста в jsdom нет; фабрике от рендерера нужны только эти вызовы */
const fakeRenderer = {
  domElement: { height: 1080 },
  getRenderTarget: () => null,
  setRenderTarget: () => {},
  render: () => {}
} as unknown as WebGLRenderer

const makeFactory = (): RenderableFactory =>
  new RenderableFactory(fakeRenderer, {} as unknown as ResourceObserver, new AtmosphereRegistry(), new DepthVolumeRegistry())

function pulsarActor(data: IPulsarRenderingObject, rotation: { ascendingNode: number; inclination: number } | null): Actor {
  const row = (r: Record<string, number> | null) => (r ? { getAttribute: (k: string, f = 0): number => r[k] ?? f } : null)
  return {
    placement: null,
    orbit: null,
    parent: null,
    rotation: row(rotation),
    physicalObject: row({ radius: 10, temperature: 1e6, mass: 2.8e30, rotationPeriod: 0.0000092, axialTilt: 0 }),
    renderingObject: { getAttribute: (): unknown => data },
    resources: { first: () => null },
    getAttribute: (k: string, f: unknown = ''): unknown => (k === 'categoryId' ? 12 : k === 'name' ? 'PSR' : f)
  } as unknown as Actor
}

describe('RenderableFactory: пульсар', () => {
  it('узел несёт LOD с телом и импостором и лучи с кватернионом полюса; спрайта-ореола нет', () => {
    const actor = pulsarActor({ beamIntensity: 6 }, { ascendingNode: 125, inclination: 62 })
    const node = makeFactory().make(actor)

    const lod = node.children.find((c) => c instanceof ApparentSizeLod)
    const sprites = lod?.children.filter((c) => c instanceof Sprite) ?? []
    const beams = node.children.find((c) => c instanceof PulsarBeams) as PulsarBeams | undefined

    expect(lod).toBeDefined()
    expect(sprites).toHaveLength(0)
    expect(beams).toBeDefined()
    expect(beams!.quaternion.angleTo(new OrientationModel(actor).getPoleQuaternion())).toBeCloseTo(0, 6)
  })

  it.each([0, 6])('горячий полюс следует фазе маяка даже при яркости лучей %i', (beamIntensity) => {
    const actor = pulsarActor({
      beamIntensity, beamTiltDeg: 60, beamPeriodSeconds: 8, beamPhaseDeg: 90
    }, { ascendingNode: 125, inclination: 62 })
    const node = makeFactory().make(actor)
    const lod = node.children.find((c) => c instanceof ApparentSizeLod)!
    const body = lod.children.find((child) => child instanceof WhiteDwarf)!
    const beams = node.children.find((child) => child instanceof PulsarBeams)
    const pole = new OrientationModel(actor).getPoleQuaternion()
    const ctx = { camera: new PerspectiveCamera(), epoch: J2000, delta: 0, elapsed: 37 }
    for (const [seconds, x, z] of [[0, 0, -1], [2, -1, 0], [-2, 1, 0], [8, 0, -1]]) {
      ctx.epoch = J2000 + seconds / 86400
      body.updateObject(ctx)
      const axis: Vector3 | undefined = body.material.uniforms.uMagneticAxis?.value
      expect(axis).toBeDefined()
      const world = axis!.clone().applyQuaternion(body.quaternion)
      const expected = new Vector3(x * Math.sqrt(0.75), 0.5, z * Math.sqrt(0.75)).applyQuaternion(pole)
      expect(world.distanceTo(expected)).toBeLessThan(0.00002)
      if (beams) {
        beams.updateObject(ctx)
        const beam = beams.material.uniforms.uAxis.value.clone().applyQuaternion(beams.quaternion)
        expect(world.distanceTo(beam)).toBeLessThan(1e-10)
      }
    }
  })

  it('beamIntensity 0 — лучей нет', () => {
    const node = makeFactory().make(pulsarActor({ beamIntensity: 0 }, null))

    expect(node.children.some((c) => c instanceof PulsarBeams)).toBe(false)
  })

  it('без строки вращения лучи стоят вдоль +Y узла (полюс по умолчанию), узел не падает', () => {
    const node = makeFactory().make(pulsarActor({}, null))
    const beams = node.children.find((c) => c instanceof PulsarBeams) as PulsarBeams
    const up = new Vector3(0, 1, 0).applyQuaternion(beams.quaternion)

    expect(up.angleTo(new Vector3(0, 1, 0))).toBeCloseTo(0, 6)
  })

  it('тело и импостор при 1e6 К и 10 км — конечные юниформы (нет NaN в цвете и яркости)', () => {
    const node = makeFactory().make(pulsarActor({}, null))
    const lod = node.children.find((c) => c instanceof ApparentSizeLod)!
    let checked = 0
    for (const level of lod.children) {
      const mat = (level as { material?: { uniforms?: Record<string, { value: unknown }> } }).material
      if (!mat?.uniforms) continue
      for (const [k, u] of Object.entries(mat.uniforms)) {
        const v = u.value
        if (typeof v === 'number') {
          expect(Number.isFinite(v), k).toBe(true)
          checked++
        } else if (v && (v as { isColor?: boolean }).isColor) {
          const c = v as { r: number; g: number; b: number }
          expect([c.r, c.g, c.b].every(Number.isFinite), k).toBe(true)
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(0)
  })
})
