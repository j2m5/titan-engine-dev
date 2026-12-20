import {
  FloatType,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Uniform,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget
} from 'three'
import { terrainOrbitalImpactFunctions } from '@/core/materials/shaders/lib/chunks/TerrainOrbitalImpacts'
import { slopeNormalFunctions, slopeNormalUniforms } from '@/core/materials/shaders/lib/chunks/SlopeNormal'
import { BEDROCK_STEP_RADIANS } from '@/core/terrain/cubeSphere'
import { impactCraters, IMPACT_BAND_CELLS, IMPACT_DENSITY } from '@/core/terrain/impactCraters'
import { BASIN_FEATHER, basinBands, sampleBasins } from '@/core/terrain/proceduralBasins'
import { impactSeeds } from '@/core/terrain/landformField'

/** Geometric height and gradient on the same spherical grid, before footprint filtering. */
export function checkOrbitalImpacts() {
  const size = 64
  const renderer = new WebGLRenderer()
  const target = new WebGLRenderTarget(size, size, { type: FloatType, depthBuffer: false })
  const uniforms = {
    uImpactSeeds: new Uniform(impactSeeds(19)),
    uImpactGain: new Uniform(1),
    uPixelMeters: new Uniform(0),
    uBasin: new Uniform(false),
    uMapSlope: new Uniform(0),
    uExtent: new Uniform(0),
    uBand: new Uniform(0),
    uDensity: new Uniform(0),
    uCenter: new Uniform(new Vector3())
  }
  const material = new ShaderMaterial({
    uniforms,
    defines: { USE_ROCK_DETAIL: 1, USE_TERRAIN_IMPACTS: 1 },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D bumpMap;
      uniform float bumpScale, uExtent, uDensity;
      const float uBodyRadiusUnits = 1735970.0;
      uniform float uPixelMeters, uMapSlope;
      uniform bool uBasin;
      uniform int uBand;
      uniform vec3 uCenter;
      ${slopeNormalUniforms}
      ${slopeNormalFunctions}
      ${terrainOrbitalImpactFunctions}
      void main() {
        if (uPixelMeters > 0.0) {
          vec2 offset = (gl_FragCoord.xy - 32.0) * uPixelMeters;
          vec3 up = normalize(vec3(offset.x, uBodyRadiusUnits, offset.y));
          vec3 n = up, c = vec3(1.0);
          applyOrbitalImpacts(n, c, up, uMapSlope, uPixelMeters * 970.0);
          gl_FragColor = vec4(n - up, c.r - 1.0);
          return;
        }
        vec2 d = (gl_FragCoord.xy - 32.0) / (uBasin ? 23.0 * uExtent : 4096.0);
        vec3 up = normalize(uCenter + vec3(d.x, 0., d.y));
        gl_FragColor = uBasin
          ? impactRelief(up, uExtent, uint(uImpactSeeds.x), uDensity, 0.0, uint(uImpactSeeds.z), ${BASIN_FEATHER}, true)
          : impactBand(up, uExtent, uint(uImpactSeeds[uBand]), uDensity, 0.0);
      }`
  })
  const geometry = new PlaneGeometry(2, 2)
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const scene = new Scene()
  scene.add(new Mesh(geometry, material))
  const pixels = new Float32Array(size * size * 4)
  function draw() {
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
    const gl = renderer.getContext()
    if (!pixels.every(Number.isFinite) || gl.getError() !== gl.NO_ERROR) throw new Error('Invalid impact readback')
  }

  const dir = new Vector3()
  const gradient = new Vector3()
  let heightError = 0, slopeError = 0, rims = 0, bowls = 0, mismatches = 0, checks = 0
  try {
    // At a pole and across two cube edges, including negative co-ordinates.
    for (const [id, x, y, z] of [[19, 0, 1, 0], [5, -1, -1, 0.5], [21, 0.25, 1, -1]]) {
      uniforms.uCenter.value.set(x, y, z)
      const seeds = impactSeeds(id)
      uniforms.uImpactSeeds.value = seeds
      for (const band of [0, 1]) {
        const extent = 1 / (BEDROCK_STEP_RADIANS * IMPACT_BAND_CELLS[band])
        const density = IMPACT_DENSITY[band]
        uniforms.uExtent.value = extent
        uniforms.uDensity.value = density
        uniforms.uBand.value = band
        draw()
        for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
          const k = 4 * (j * size + i)
          dir.set(x + (i - 31.5) / 4096, y, z + (j - 31.5) / 4096).normalize()
          const value = impactCraters(dir, extent, seeds[band], seeds[2], density, gradient)
          if (value > 0.001) rims++
          if (value < -0.001) bowls++
          const diff = Math.abs(pixels[k + 3] - value)
          const tilt = Math.hypot(pixels[k] - gradient.x, pixels[k + 1] - gradient.y, pixels[k + 2] - gradient.z)
          heightError = Math.max(heightError, diff)
          slopeError = Math.max(slopeError, tilt)
          if (diff > 0.0004 || tilt > 0.015) mismatches++
          checks++
        }
      }
    }
    // The small synthetic basins resolve between the old orbital texture
    // and the local impacts. Check their central peaks and wide floors.
    uniforms.uBasin.value = true
    uniforms.uCenter.value.set(0, 1, 0)
    const sum = new Vector3()
    let resolved = 0
    for (const b of basinBands(931, 'impact').slice(2)) {
      uniforms.uExtent.value = b.frequency
      uniforms.uDensity.value = b.density
      uniforms.uImpactSeeds.value = new Int32Array([b.seed, 0, b.province])
      draw()
      for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
        const k = 4 * (j * size + i)
        const span = 23 * b.frequency
        dir.set((i - 31.5) / span, 1, (j - 31.5) / span).normalize()
        const h = sampleBasins([b], dir, 0, gradient, sum) * b.frequency / b.gain
        const tilt = Math.hypot(pixels[k] - gradient.x, pixels[k + 1] - gradient.y, pixels[k + 2] - gradient.z)
        if (Math.abs(h) > 0.001) ++resolved
        if (Math.abs(h - pixels[k + 3]) > 0.00015 || tilt > 0.002)
          throw new Error(`Procedural basin differs at ${i},${j} in band ${b.frequency}: ${h} vs ${pixels[k + 3]}, tilt ${tilt}`)
      }
    }
    if (resolved < 100) throw new Error(`Insufficient coverage of synthetic impacts: ${resolved}`)
    uniforms.uBasin.value = false
    // At low altitude the mesh already owns the slope. At the opposite end
    // of the descent even the widest rim is smaller than a pixel.
    uniforms.uImpactSeeds.value = impactSeeds(19)
    const visibility = [[12, 0], [100, 0], [310, 0], [960, 0], [100, 0.6]].map(([meters, slope]) => {
      uniforms.uPixelMeters.value = meters
      uniforms.uMapSlope.value = slope
      draw()
      let peak = 0
      for (let k = 0; k < pixels.length; k += 4) {
        const tilt = Math.hypot(pixels[k], pixels[k + 1], pixels[k + 2])
        peak = Math.max(peak, tilt, Math.abs(pixels[k + 3]))
      }
      checks++
      return peak
    })
    if (visibility[0] > 1e-5 || visibility[1] < 0.02 || visibility[2] < 0.02 ||
        visibility[3] > 1e-5 || visibility[4] > 1e-5)
      throw new Error('Incomplete transfer between mesh and material ' + JSON.stringify(visibility))
    const result = { checks, heightError, slopeError, rims, bowls, mismatches, visibility }
    if (rims < 300 || bowls < 300 || mismatches > 3 || heightError > 0.001)
      throw new Error('Orbital impacts differ from the mesh ' + JSON.stringify(result))
    return result
  } finally {
    geometry.dispose()
    material.dispose()
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
