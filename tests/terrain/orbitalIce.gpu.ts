import {
  FloatType, Mesh, OrthographicCamera, PlaneGeometry, Scene,
  ShaderMaterial, Uniform, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { noiseFunctions } from '@/core/materials/shaders/lib/chunks/Noise'
import { WRAP_TILES } from '@/core/terrain/detailWrap'
import { terrainIceFunctions } from '@/core/materials/shaders/lib/chunks/TerrainIce'
import { BEDROCK_STEP_RADIANS } from '@/core/terrain/cubeSphere'
import { LANDFORM_ID, type IceLandform } from '@/core/terrain/landformProfiles'
import { iceRegion, IceRelief } from '@/core/terrain/iceRelief'
import { impactSeeds, landformAxis } from '@/core/terrain/landformField'

/** Actual GLSL values at the poles, cube edges and inside Pluto's basin.
 * Heights are in units of the band period, slopes in metres per metre. */
export function checkOrbitalIce() {
  const size = 48
  const renderer = new WebGLRenderer()
  const target = new WebGLRenderTarget(size, size, { type: FloatType, depthBuffer: false })
  const uniforms = {
    uImpactSeeds: new Uniform(impactSeeds(21)),
    uLandformAxis: new Uniform(new Vector4()),
    uIceAxis: new Uniform(new Vector4()),
    uIcePeriods: new Uniform(new Vector2()),
    uBasinTest: new Uniform(0),
    uTestAlbedo: new Uniform(0),
    uPixel: new Uniform(0),
    uImpactGain: new Uniform(1),
    uWrap: new Uniform(0),
    uBand: new Uniform(0),
    uCenter: new Uniform(new Vector3())
  }
  const material = new ShaderMaterial({
    uniforms,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform vec4 uLandformAxis;
      uniform int uBand;
      uniform vec3 uCenter;
      uniform float uBasinTest, uTestAlbedo;
      float vHeightMeters;
      uniform float uPixel, uWrap;
      const float uLandformMeters = 1.0, uDetailScale = 1.0 / 40.0, uDetailScale2 = 1.0 / 7.0, uBodyRadiusUnits = 1561000.0;
      vec3 vViewPosition, vDetailPos, vDetailPos2;
      float terrainTiltWeight(vec3 up) { return 1.0 - smoothstep(0.9, 5.5, length(fwidth(up)) * 41721.51); }
      ${noiseFunctions}
      ${terrainIceFunctions}
      void main() {
        if (uPixel > 0.0) {
          vec2 offset = (gl_FragCoord.xy - 24.0) * uPixel;
          vViewPosition = vec3(offset.xy, uPixel * 970.0);
          vDetailPos = vec3(offset.x + uWrap, 14.0, offset.y);
          vDetailPos2 = vec3(offset.x + uWrap * (7.0 / 40.0), 14.0, offset.y);
          vec3 up = normalize(vec3(offset.x, uBodyRadiusUnits, offset.y));
          if (uBasinTest != 0.0) {
            up = normalize(vec3(uBasinTest * uBodyRadiusUnits, 0.32 * uBodyRadiusUnits + offset.x, offset.y));
          }
          if (uTestAlbedo > 0.0) up = normalize(uCenter + vec3(offset, offset.y - offset.x) / uBodyRadiusUnits);
          vec3 n = normalize(up + vec3(0.0, 0.0, abs(uBasinTest) * 0.13)), c = vec3(1.0);
          if (uTestAlbedo > 0.0) c = vec3(uTestAlbedo);
          vHeightMeters = -2400.0 + offset.y * 0.12;
          float occlusion = 1.0, slope = 0.0, polish = 0.0;
          applyIceRelief(n, c, occlusion, slope, polish, up, 0.1, 0.1, length(vViewPosition));
          gl_FragColor = vec4(n.xz - up.xz, c.r * occlusion, c.b + polish);
          return;
        }
        vec2 d = (gl_FragCoord.xy - 24.0) / 512.0;
        vec3 up = normalize(uCenter + vec3(d.x, d.y, d.y - d.x));
        gl_FragColor = iceBand(up, uBand, 0.0, iceBeltCoverage(up));
      }`
  })
  function selectProfile(profile: IceLandform) {
    const id = LANDFORM_ID[profile]
    uniforms.uLandformAxis.value.w = id
    if (material.defines.TERRAIN_ICE_PROFILE !== String(id)) {
      material.defines.TERRAIN_ICE_PROFILE = String(id)
      material.needsUpdate = true
    }
  }
  const geometry = new PlaneGeometry(2, 2)
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const scene = new Scene()
  scene.add(new Mesh(geometry, material))
  const pixels = new Float32Array(size * size * 4)
  const dir = new Vector3(), gradient = new Vector3()
  const results: Record<string, number[]> = {}
  const examples: [number, IceLandform][] = [
    [14, 'ice-plains'], [16, 'ice-plains'], [21, 'ice-ridges'], [22, 'ice-grooves'],
    [23, 'ice-craters'], [25, 'ice-faults'], [26, 'ice-faults'], [27, 'ice-faults'],
    [28, 'ice-craters'], [31, 'ice-grooves'], [32, 'ice-faults'], [34, 'ice-faults'],
    [35, 'ice-craters'], [36, 'ice-pits'], [37, 'ice-faults'], [69, 'ice-grooves'],
    [151, 'ice-grooves'], [153, 'ice-faults'], [157, 'ice-grooves'], [159, 'ice-faults']
  ]
  try {
    for (const [id, profile] of examples) {
      const relief = new IceRelief(profile, id)
      const seeds = impactSeeds(id)
      uniforms.uImpactSeeds.value = seeds
      uniforms.uIcePeriods.value.set(relief.bands[0][0], relief.bands[1][0])
      const axis = landformAxis(id)
      uniforms.uLandformAxis.value.set(axis.x, axis.y, axis.z, 0)
      selectProfile(profile)
      uniforms.uIceAxis.value.fromArray([...landformAxis(id, 1).toArray(), iceRegion(profile, id)])
      let height = 0, slope = 0, mismatches = 0, checks = 0, active = 0
      const centers = [[0, 1, 0], [-1, -1, 0.5], [0.25, 1, -1], [1, 0.29, 0], [1, 0.32, 0.301]]
      if (id === 21) centers.push([-0.047, 0.171, 1]) // Conamara and its transition into lineae
      // Dark crust at 36°N 40°E and a transition to brighter terrain.
      if (id === 22) centers.push([-0.62, 0.588, 0.52], [-0.343, 0.656, 0.672])
      if (id === 25) centers.push([0.11, -1, 0.26]) // Southern fissures
      if (id === 26) centers.push([0.94, -0.12, 0.35])
      if (id === 31) centers.push([0.89, -0.34, 0.23])
      if (id === 37) centers.push([0.56, 0.07, 0.82])
      for (const [x, y, z] of centers) {
        uniforms.uCenter.value.set(x, y, z)
        for (const band of [0, 1]) {
          const k = 1 / (BEDROCK_STEP_RADIANS * relief.bands[band][0])
          const axis = landformAxis(id, band)
          uniforms.uBand.value = band
          renderer.setRenderTarget(target)
          renderer.render(scene, camera)
          renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
          const gl = renderer.getContext()
          if (!pixels.every(Number.isFinite) || gl.getError() !== gl.NO_ERROR) throw new Error('Invalid ice readback')
          for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
            const offset = (j * size + i) * 4
            dir.set(x + (i - 23.5) / 512, y + (j - 23.5) / 512, z + (j - i) / 512).normalize()
            const value = relief.sample(dir, band, k, seeds[band], seeds[2], axis, gradient)
            const diff = Math.abs(pixels[offset + 3] - value)
            const tilt = Math.hypot(
              pixels[offset] - gradient.x, pixels[offset + 1] - gradient.y, pixels[offset + 2] - gradient.z
            )
            if (Math.abs(value) > 0.0003) active++
            if (diff > 0.00016) {
              const point = { profile, id, band, x, y, z, i, j, k, seeds, value, shader: pixels[offset + 3] }
              throw new Error('Ice height disagrees with the mesh ' + JSON.stringify(point))
            }
            if (diff > 0.000045 || tilt > 0.004) mismatches++
            height = Math.max(height, diff)
            slope = Math.max(slope, tilt)
            checks++
          }
        }
      }
      const sampleLook = (pixel: number, wrap = 0) => {
        uniforms.uPixel.value = pixel
        uniforms.uWrap.value = wrap
        renderer.render(scene, camera)
        renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
        if (!pixels.every(Number.isFinite)) throw new Error('Invalid ice appearance')
        return pixels.slice()
      }
      // Micronormals must still resolve structure at 1 cm per pixel, and
      // settle at long range instead of sparkling on distant fissures.
      const closeUp = sampleLook(0.01)
      let grain = 0
      for (let i = 4; i < closeUp.length; i += 4) {
        if (i % (4 * size) === 0) continue
        grain += Math.hypot(closeUp[i] - closeUp[i - 4], closeUp[i + 1] - closeUp[i - 3]) / (size * (size - 1))
      }
      if (grain < 0.003 || grain > 0.18) throw new Error('Unresolved surface grain ' + JSON.stringify({ profile, grain }))
      if (id === 22) {
        // Once the mesh tilts are filtered, reconstructed groove normals
        // must still correspond to the same geometry for both albedos.
        uniforms.uCenter.value.set(-0.62, 0.588, 0.52)
        for (const pixel of [100, 160]) {
          uniforms.uTestAlbedo.value = 0.21
          const dark = sampleLook(pixel)
          uniforms.uTestAlbedo.value = 0.67
          const bright = sampleLook(pixel)
          let signal = 0, error = 0
          for (let i = 0; i < dark.length; i += 4) {
            signal = Math.max(signal, Math.hypot(bright[i], bright[i + 1]))
            error = Math.max(error, Math.hypot(bright[i] - dark[i], bright[i + 1] - dark[i + 1]))
          }
          if (signal < 0.0001 || error > 0.00001)
            throw new Error('Albedo changes groove slopes ' + JSON.stringify({ pixel, signal, error }))
        }
        uniforms.uTestAlbedo.value = 0
      }
      if (id === 14) {
        const roughness = (sign: number) => {
          uniforms.uBasinTest.value = sign
          const pixels = sampleLook(119)
          uniforms.uBasinTest.value = 0
          let total = 0
          for (let i = 1; i < pixels.length; i += 4) total += Math.abs(pixels[i])
          return total / (size * size)
        }
        const basin = roughness(1), exterior = roughness(-1)
        if (basin >= 0.09 || exterior <= 0.11) throw new Error('Regional smoothing ' + JSON.stringify({ basin, exterior }))
      }
      // Only change the ice history, keeping the seed, slopes, patch and axes
      // identical. Small scale relief on quiet ground must respond too.
      if (id === 21) {
        const signatures: [IceLandform, Float32Array][] = []
        for (const p of new Set(examples.map(([, p]) => p))) {
          selectProfile(p)
          const image = sampleLook(0.75)
          for (const [other, previous] of signatures) {
            let change = 0
            for (let i = 0; i < image.length; i += 4) {
              change += Math.hypot(image[i] - previous[i], image[i + 1] - previous[i + 1]) / (size * size)
            }
            if (change < 0.006) throw new Error('Uniform ice microrelief ' + JSON.stringify({ other, p, change }))
          }
          signatures.push([p, image])
        }
        selectProfile(profile)
      }
      const close = sampleLook(0.13)
      const wrapped = sampleLook(0.13, WRAP_TILES * 40)
      const orbit = sampleLook(4000)
      let seam = 0, tilt = 0, color = 0
      for (let i = 0; i < pixels.length; ++i) {
        const neutral = i % 4 < 2 ? 0 : 1
        if (Math.abs(orbit[i] - neutral) > 1e-5) throw new Error('Ice hides global geography')
        seam += Math.abs(close[i] - wrapped[i]) / pixels.length
        if (neutral) color += Math.abs(close[i] - 1) / pixels.length
        else tilt += Math.abs(close[i]) / pixels.length
      }
      if (seam > 0.002 || tilt < 0.006 || color < 0.02)
        throw new Error('Ice appearance ' + JSON.stringify({ profile, seam, tilt, color }))
      uniforms.uPixel.value = 0
      uniforms.uWrap.value = 0
      results[id] = [checks, active, mismatches, height, slope, seam, tilt, color, grain]
      // Allow rare adjacent choices at a Voronoi tie or overlapping impact rim.
      if (active < 100 || mismatches > checks * 0.001) {
        throw new Error('Ice does not follow the mesh ' + JSON.stringify(results))
      }
    }
    return results
  } finally {
    geometry.dispose()
    material.dispose()
    target.dispose()
    renderer.dispose()
  }
}
