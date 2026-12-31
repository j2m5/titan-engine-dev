import '@/core/framework/TitanThree'
import {
  Color, DataTexture, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGLRenderer
} from 'three'
import { Postprocessing } from '@/core/graphic/Postprocessing'
import { TerrainMaterial } from '@/core/materials/TerrainMaterial'
import { Actor } from '@/core/models/Actor'
import { AtmosphereRegistry } from '@/core/services/AtmosphereRegistry'
import { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'

/** Integrate the displayed silhouette across each column and compare with the exact area under a moving line. */
export function checkTerrainSilhouette() {
  const size = 128
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  renderer.setSize(size, size)
  const gl = renderer.getContext()
  const scene = new Scene()
  scene.background = new Color(0, 0, 0)
  const camera = new PerspectiveCamera(90, 1, 0.1, 1000)
  const material = new TerrainMaterial(Actor.find(19)!)
  const paint = new DataTexture(new Uint8Array([210, 210, 210, 255]), 1, 1)
  paint.needsUpdate = true
  const transmission = new Uint8Array([32, 32, 32, 255])
  const atmosphere = new DataTexture(transmission, 1, 1)
  atmosphere.needsUpdate = true
  material.uniforms.diffuseMap.value = paint
  material.uniforms.uTerrainLambert.value = 0
  material.uniforms.lightPosition.value.set(0, 0, 10000)
  // Large +Z radius keeps the patch normal constant. Top edge projects to y = slope * x + phase.
  const mesh = new Mesh(new PlaneGeometry(4, 4).translate(0, -2, 64), material)
  // A single bright point directly behind a mixed pixel must remain luminous.
  const point = new Mesh(new PlaneGeometry(4 / size, 4 / size), new MeshBasicMaterial({ color: new Color(0.82, 0.82, 0.82) }))
  point.position.set(2 / size, 0, -2)
  point.visible = false
  // An untagged surface at virtually the same depth is a material boundary.
  const adjacent = new Mesh(new PlaneGeometry(4, 4), new MeshBasicMaterial({ color: 0 }))
  adjacent.position.z = -1.01
  adjacent.visible = false
  scene.add(mesh, point, adjacent)
  const pp = new Postprocessing(renderer, scene, camera, new AtmosphereRegistry(), new DepthVolumeRegistry())
  const pixels = new Uint8Array(size * size * 4)
  const results: { samples: number; slope: number; vertical: boolean; areaError: number; motionError: number }[] = []
  const center = 4 * (size / 2 * size + size / 2) + 1
  const draw = () => {
    pp.render(0)
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    if (gl.getError() !== gl.NO_ERROR || pixels.some((v, i) => i % 4 === 3 && v !== 255)) {
      throw new Error('Invalid terrain frame or alpha')
    }
    return pixels[center]
  }
  const checkOcclusion = (requested: number) => {
    mesh.rotation.z = 0
    mesh.position.set(0, 0.75 / size, -65)
    // Query the bound renderbuffer. A request for eight samples may have fallen back to four.
    let actual = 0
    const previous = mesh.onBeforeRender
    mesh.onBeforeRender = () => { actual = gl.getParameter(gl.SAMPLES) as number }
    const edge = draw()
    mesh.onBeforeRender = previous
    point.position.y = 2 / size
    point.visible = true
    const star = draw()
    const ground = pixels[center - 8 * size]
    // The point still shines behind a mostly covered pixel. One pixel higher it must not light the edge.
    mesh.position.y = 1.5 / size
    const obscured = draw()
    mesh.position.y = 0.75 / size
    point.position.y = 6 / size
    const neighboring = draw()
    point.visible = false
    adjacent.visible = true
    const seam = draw()
    adjacent.visible = false
    const values = { requested, actual, edge, star, ground, obscured, neighboring, seam }
    if (Math.abs(neighboring - edge) > 5) {
      throw new Error('Star in adjacent sky pixel brightened the terrain edge ' + JSON.stringify(values))
    }
    if (Math.min(star, obscured) < ground - 12 || edge > 0.7 * ground) {
      throw new Error('Lost a bright point behind the terrain ' + JSON.stringify(values))
    }
    return values
  }
  const occlusion = []
  try {
    pp.initialize()
    for (const samples of [8, 4]) {
      pp.composer!.multisampling = samples
      for (const [slope, vertical] of [[1 / 16, false], [-1 / 8, true], [0.375, false], [0.72, true], [1, false]] as const) {
        mesh.rotation.z = Math.atan(slope) + (vertical ? Math.PI / 2 : 0)
        const at = (x: number, y: number) => pixels[4 * (vertical ? x * size + size - 1 - y : y * size + x) + 1]
        const previous = new Float64Array(size)
        let areaError = 0, motionError = 0
        const steps = 8
        for (let step = 0; step <= steps; step++) {
          const phase = step / steps
          const offset = 2 * phase / size
          mesh.position.set(vertical ? -offset : 0, vertical ? 0 : offset, -65)
          draw()
          for (let x = 8; x < size - 8; x++) {
            const edge = size / 2 + phase + slope * (x + 0.5 - size / 2)
            const bottom = Math.floor(edge) - 1
            const ground = at(x, bottom - 2), sky = at(x, bottom + 4)
            if (ground < 165 || sky > 4) throw new Error('Missing bright terrain or sky ' + JSON.stringify({ ground, sky }))
            const area = (at(x, bottom) + at(x, bottom + 1) + at(x, bottom + 2) - 3 * sky) / (ground - sky)
            const error = bottom + area - edge
            areaError += Math.abs(error)
            if (step) motionError += Math.abs(error - previous[x])
            previous[x] = error
          }
        }
        areaError /= (steps + 1) * (size - 16)
        motionError /= steps * (size - 16)
        results.push({ samples, slope, vertical, areaError, motionError })
        // A 45° line can cross two of four samples simultaneously. Keep shallow horizons stricter.
        const diagonal = Math.abs(slope) >= 0.5
        if (areaError > (diagonal ? 0.15 : 0.09) || motionError > (diagonal ? 0.19 : 0.12)) {
          throw new Error('Uneven terrain edge ' + JSON.stringify(results))
        }
      }
      occlusion.push(checkOcclusion(samples))
    }
    // A constant LUT keeps the surface albedo unchanged. Only the tangent transmission varies.
    material.defines.USE_SUN_TINT = '1'
    material.needsUpdate = true
    Object.assign(material.uniforms, {
      uAtmoTransmittance: { value: atmosphere },
      uAtmoBottomRadius: { value: 100 },
      uAtmoDatumRadius: { value: 100 },
      uAtmoTopRadius: { value: 110 },
      uAtmoSunAngularRadius: { value: 0.005 },
      uSunTintStrength: { value: 0 }
    })
    const opaqueAir = draw()
    transmission.fill(255)
    atmosphere.needsUpdate = true
    const clearAir = draw()
    const { edge, seam } = occlusion.at(-1)!
    const values = { occlusion, opaqueAir, clearAir }
    if (Math.abs(seam - opaqueAir) > 2) {
      throw new Error('Corrected a material boundary without a depth gap ' + JSON.stringify(values))
    }
    if (opaqueAir < edge + 30 || Math.abs(clearAir - edge) > 2) {
      throw new Error('Horizon lost atmosphere selectivity ' + JSON.stringify(values))
    }
    return { results, ...values }
  } finally {
    pp.dispose()
    adjacent.geometry.dispose()
    adjacent.material.dispose()
    point.geometry.dispose()
    point.material.dispose()
    mesh.geometry.dispose()
    paint.dispose()
    atmosphere.dispose()
    material.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
