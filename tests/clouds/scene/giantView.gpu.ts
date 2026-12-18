import {
  Color,
  DataUtils,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  WebGLRenderer,
  WebGLRenderTarget
} from 'three'
import { Pass } from 'postprocessing'
import { SpaceScale } from '@/core/constants'
import { Postprocessing } from '@/core/graphic/Postprocessing'
import { CloudBlendPass } from '@/core/graphic/clouds/CloudBlendPass'
import { SceneCloudRuntime } from '@/core/clouds/SceneCloudRuntime'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'
import { LensRegistry } from '@/core/services/LensRegistry'
import { CloudRegistry } from '@/core/services/CloudRegistry'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import type { SceneCloudProbeReport } from './probe'
import { createRenderer } from '@/core/graphic/renderingFactories'

export async function run(): Promise<SceneCloudProbeReport> {
  const renderer = createRenderer({ logarithmicDepthBuffer: true, antialias: false }, 1)
  renderer.setSize(17, 17)
  const report: SceneCloudProbeReport = {
    name: 'pipeline',
    checks: 0,
    cases: [],
    maxError: 0,
    resourcesReleased: false
  }
  const check = (ok: boolean, label: string) => {
    if (!ok) throw Error(label)
    report.checks++
  }
  const scene = new Scene(),
    camera = new PerspectiveCamera(65, 1, 1e-6, 1e8)
  const registry = new CloudRegistry(),
    lenses = new LensRegistry()
  const runtime = new SceneCloudRuntime(registry)
  const settings = { showClouds: false, cloudQuality: 'low' as const }
  const post = new Postprocessing(
    renderer,
    scene,
    camera,
    new AtmosphereRegistry(),
    new DepthVolumeRegistry(),
    lenses,
    runtime,
    settings
  )
  const object = new Group(),
    surfaceLod = new Group()
  const geometry = new SphereGeometry(69911 * SpaceScale, 32, 24)
  const material = new MeshBasicMaterial({ color: new Color(8, 0, 0), side: DoubleSide })
  const sphere = new Mesh(geometry, material),
    impostor = new Mesh(geometry, material)
  let surfaceDraws = 0,
    impostorDraws = 0
  sphere.onBeforeRender = () => {
    surfaceDraws++
  }
  impostor.onBeforeRender = () => {
    impostorDraws++
  }
  surfaceLod.add(sphere, impostor)
  object.add(surfaceLod)
  scene.add(object)
  scene.background = new Color(12, 10, 7)
  registry.register({
    actorId: 10,
    object,
    surfaceLod,
    getSurface: () => sphere,
    datumRadiusMeters: 69911000,
    resourcePaths: new Map(),
    lightColor: new Color(),
    lambert: 1,
    descriptor: { state: 'off', qualityProfile: 'giant', volume: null, far: null, issues: [] }
  })
  const go = (depth: number) => {
    camera.position.z = (69911 - depth) * SpaceScale
    camera.updateMatrixWorld()
    post.render(1 / 60, 'complete')
  }
  let hdrMax = 0,
    centerLight = 0
  class Observe extends Pass {
    constructor() {
      super('Darkness')
      this.needsSwap = false
    }
    override render(r: WebGLRenderer, input: WebGLRenderTarget) {
      const pixels = new Uint16Array(17 * 17 * 4)
      r.readRenderTargetPixels(input, 0, 0, 17, 17, pixels)
      centerLight = DataUtils.fromHalfFloat(pixels[4 * (8 * 17 + 8)])
      hdrMax = Math.max(...pixels.filter((_, i) => i % 4 !== 3))
    }
  }
  try {
    post.initialize()
    const composer = post.composer!
    const blend = composer.passes.findIndex((p) => p instanceof CloudBlendPass)
    composer.addPass(new Observe(), blend + 1)
    go(-2000)
    check(hdrMax > 0 && surfaceDraws > 0 && impostorDraws > 0, 'bright control')
    surfaceDraws = impostorDraws = 0
    for (const depth of [350, 500]) {
      for (const enabled of [false, true]) {
        settings.showClouds = enabled
        if (enabled) lenses.register({ object, rsUnits: 1, simulationRadiusUnits: 1, background: () => null })
        for (const angle of [0, Math.PI / 2, Math.PI]) {
          camera.rotation.y = angle
          go(depth)
          check(
            hdrMax === 0,
            `first dark frame ${JSON.stringify({ depth, hdrMax, view: runtime.giantView(camera)?.depthKm, clouds: runtime.diagnostics, surfaceDraws })}`
          )
          const gl = renderer.getContext(),
            rgba = new Uint8Array(4)
          gl.readPixels(8, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
          check(Math.max(...rgba.slice(0, 3)) <= 1, 'dark control after grading')
          check(
            runtime.diagnostics.cloudUpdates === 0 && runtime.diagnostics.shadowUpdates === 0,
            'skip opaque interior'
          )
        }
        if (enabled) lenses.unregister(lenses.entries()[0])
      }
    }
    check(surfaceDraws === 0 && impostorDraws === 0 && surfaceLod.visible, 'no shell')
    // Disable direct atmosphere-to-bloom output so Observe samples that
    // completed endpoint, instead of the pre-atmosphere scene buffer.
    composer.autoRenderToScreen = false
    for (const pass of composer.passes) pass.renderToScreen = false
    camera.rotation.y = 0
    go(-60)
    const downward = hdrMax
    camera.rotation.y = Math.PI
    go(-60)
    check(hdrMax > downward, `the deck only blocks inward rays, down ${downward}, up ${hdrMax}`)
    check(hdrMax > 0 && surfaceDraws === 0 && impostorDraws === 0, 'restore and ascend')
    // A grazing ray moving just 500 m in impact altitude must not jump
    // directly from the HDR sky to the solid interior of a giant.
    const limb: number[] = []
    for (let depth = 0; depth <= 110; depth += 0.5) {
      camera.rotation.y = Math.asin((69911 - depth) / (69911 + 40))
      go(-40)
      limb.push(centerLight)
    }
    const jump = Math.max(...limb.slice(1).map((v, i) => Math.abs(v - limb[i])))
    check(
      limb[0] > 8 && limb.at(-1)! < 1 && jump < 1,
      'soft giant limb ' + JSON.stringify([limb[0], limb.at(-1), jump])
    )
    report.cases.push('giant-first-dark-frame')
  } finally {
    post.dispose()
    runtime.dispose()
    registry.clear()
    material.dispose()
    geometry.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    report.resourcesReleased = true
  }
  return report
}
