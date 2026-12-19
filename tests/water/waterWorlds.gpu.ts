import '@/core/framework/TitanThree'
import {
  FloatType, NearestFilter, PerspectiveCamera, Scene, Vector3, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { WaterSphere } from '@/core/renderables/Water/WaterSphere'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import type { Actor } from '@/core/models/Actor'
import type { IPlanetRenderingObject } from '@/core/models/types'
import { renderingDataTemplates } from '@/ui/editor/forms/dataTemplates'
import { updateTerrainFrame } from '../helpers/updateTerrainFrame'

/** Actual sphere, material and camera updates on planets with no normal or slope texture. */
export function checkWaterWorlds() {
  const meter = toThreeJSUnits(0.001), width = 224, height = 112
  const renderer = new WebGLRenderer({ antialias: false, logarithmicDepthBuffer: true })
  renderer.setSize(width, height)
  renderer.setClearColor(0, 0)
  const target = new WebGLRenderTarget(width, height, { type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter })
  const camera = new PerspectiveCamera(55, width / height, 0.05 * meter, 800000 * meter)
  const scene = new Scene()
  const profile = renderingDataTemplates.find(t => t.value === 'ocean')!.data as IPlanetRenderingObject
  const empty = { where: () => ({ first: () => undefined }) }
  const shells: WaterSphere[] = []
  function create(radiusKm: number, level: number, settings: Partial<IPlanetRenderingObject> = {}) {
    const model = {
      children: empty, resources: empty,
      getAttribute: (key: string) => key === 'name' ? 'Ocean test' : undefined,
      physicalObject: { getAttribute: () => radiusKm },
      renderingObject: { getAttribute: () => ({ ...profile, waterLevelMeters: level, ...settings }) }
    } as unknown as Actor
    const map = {
      width: 1536, height: 768, minMeters: level - 3000, maxMeters: level + 1000,
      data: new Uint16Array(1536 * 768).fill(31000)
    }
    const shell = new WaterSphere(model, level, renderer, null, undefined, map)
    shell.visible = false
    scene.add(shell)
    shells.push(shell)
    return { radius: radiusKm * 1000 + level, shell }
  }

  function sample({ radius, shell }: ReturnType<typeof create>, lat: number, lon: number, elapsed = 80) {
    const a = lat * Math.PI / 180, b = lon * Math.PI / 180
    const up = new Vector3(-Math.cos(a) * Math.cos(b), Math.sin(a), Math.cos(a) * Math.sin(b))
    const east = new Vector3(Math.sin(b), 0, Math.cos(b))
    const u = shell.material.uniforms
    camera.position.copy(up).multiplyScalar((radius + 11) * meter)
    camera.up.copy(up)
    camera.lookAt(up.clone().multiplyScalar(radius * meter).addScaledVector(east, 15 * meter))
    shell.visible = true
    updateTerrainFrame(shell, { delta: 0.01, epoch: 0, elapsed, camera })
    u.lightPosition.value.copy(up).multiplyScalar(1100).addScaledVector(east, -300)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    const pixels = new Float32Array(4 * width * height)
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
    shell.visible = false
    if (!pixels.every(Number.isFinite) || renderer.getContext().getError()) throw new Error('Invalid water grid output')
    if (u.uWaterMappedWaves.value || u.uWaterNormalMap.value) throw new Error('Unexpected texture on new planet')
    return pixels
  }

  try {
    // Changing the datum while preserving physical surface radius and depths
    // must not change the projected waves, including at the seam and poles.
    const elevated = create(9840, 242)
    const equivalent = create(9840.242, 0)
    const views = [[0, 0], [0, 0.0001], [0, 359.9999], [68, 75], [90, 0], [-90, 0], [35, 103], [-45, 301]]
    let maxError = 0, minMotion = Infinity
    for (const [lat, lon] of views) {
      const first = sample(elevated, lat, lon)
      const other = sample(equivalent, lat, lon)
      const next = sample(elevated, lat, lon, 80.8)
      let motion = 0
      for (let i = 0; i < first.length; i += 4) {
        if (first[i + 3] < 0.9) throw new Error(`Gap in ocean at ${lat}, ${lon}`)
        for (let c = 0; c < 3; c++) {
          maxError = Math.max(maxError, Math.abs(first[i + c] - other[i + c]))
          motion += Math.abs(first[i + c] - next[i + c])
        }
      }
      minMotion = Math.min(minMotion, motion / (width * height))
    }
    if (maxError > 0.0002 || minMotion < 0.001) throw new Error(`Datum mismatch or static waves: ${maxError}, ${minMotion}`)

    const lakes = create(1755, -642, { waterProfile: 'tropical', waterRegions: [[0, 0, 4], [-90, 0, 12]] })
    const sites = [[0, 0, true], [0, 180, false], [0, 359.999, true], [-89.99, 90, true], [82, 0, false]] as const
    for (const [lat, lon, wet] of sites) {
      const pixels = sample(lakes, lat, lon)
      if (pixels.some(value => value > 0) !== wet) throw new Error(`Incorrect lake coverage at ${lat}, ${lon}`)
    }
    return { oceanViews: views.length, lakeViews: sites.length, maxError, minMotion }
  } finally {
    renderer.setRenderTarget(null)
    for (const shell of shells) shell.dispose()
    target.dispose()
    renderer.dispose()
  }
}
