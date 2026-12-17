import { type PerspectiveCamera, type ShaderMaterial, Vector3 } from 'three'
import { checkFoamLighting } from './foamLighting.gpu'
import { checkWavePackets } from './wavePackets.gpu'
import { OCEAN_WARP_K, OCEAN_WARP_STRENGTH, OCEAN_WAVES } from '@/core/materials/shaders/lib/chunks/waterOceanMath'

interface OceanRegressionContext {
  material: ShaderMaterial
  camera: PerspectiveCamera
  height: number
  read: () => Float32Array
  setView: (altitude: number, lookDistance: number) => void
}

const average = (pixels: Float32Array): number => {
  let sum = 0
  for (let i = 0; i < pixels.length; i += 4) sum += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3
  return sum / (pixels.length / 4)
}

function replace(source: string, anchor: string, replacement: string): string {
  if (!source.includes(anchor)) throw new Error(`Missing GPU instrumentation anchor: ${anchor}`)
  return source.replace(anchor, replacement)
}

function checkGrazingReflection(material: ShaderMaterial, read: () => Float32Array) {
  const original = material.fragmentShader, roughness = material.uniforms.uWaterRoughness.value
  try {
    // A surface with equal slopes along and across the line of sight makes
    // directional masking measurable independently of the particular wave seed.
    let shader = replace(original, 'void main() {', 'void main() { vec3 measuredSlope = vec3(0.0);')
    shader = replace(shader, 'const float sunRippleGain =', `
      vec3 crossView = normalize(cross(oceanUp, oceanView));
      vec3 alongView = cross(crossView, oceanUp);
      ocean.gradient = -0.2 * (crossView + alongView);
      fineRipple = vec3(0.0);
      const float sunRippleGain =`)
    shader = replace(shader, 'float oceanMu =', `
      measuredSlope = vec3(vec2(dot(oceanNormal, alongView), dot(oceanNormal, crossView)) / dot(oceanNormal, oceanUp),
        dot(oceanView, oceanUp));
      float oceanMu =`)
    material.fragmentShader = replace(shader, 'gl_FragColor = vec4(color, alpha);', 'gl_FragColor = vec4(measuredSlope, 1.0);')
    material.needsUpdate = true
    material.uniforms.uWaterRoughness.value = 0.2
    const pixels = read()
    let count = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (!(pixels[i + 2] > 0 && pixels[i + 2] < 0.05)) continue
      if (!(pixels[i] >= -1e-4 && pixels[i] < 0.1 && Math.abs(pixels[i + 1] - 0.2) < 1e-4))
        throw new Error(`Grazing reflection slope along/across the view: ${pixels[i]}, ${pixels[i + 1]}`)
      count++
    }
    if (count < 100) throw new Error(`Insufficient grazing reflection pixels: ${count}`)
  } finally {
    material.uniforms.uWaterRoughness.value = roughness
    material.fragmentShader = original
    material.needsUpdate = true
  }
}

/** Instruments actual production output; no duplicate surface/lighting implementation. */
export function checkOceanRegressions({ material, camera, height, read, setView }: OceanRegressionContext) {
  const packetError = checkWavePackets(material, read, height)
  const foamLighting = checkFoamLighting({ material, read, setView })
  const failures: string[] = []
  const check = (condition: boolean, message: string): void => { if (!condition) failures.push(message) }
  const uniforms = material.uniforms
  const original = material.fragmentShader
  const fov = camera.fov
  const pixelAngle = uniforms.uWaterPixelAngle.value
  const foam = uniforms.uFoamStrength.value
  const exposure = uniforms.uWaterSkyExposure.value
  const knee = uniforms.uWaterSkyHdrKnee.value
  const nightFloor = uniforms.uWaterNightFloor.value
  const defines = { ...material.defines }
  const setShader = (source: string): void => {
    material.fragmentShader = source
    material.needsUpdate = true
  }
  let grazingHeight = 0, grazingPixels = 0
  let eclipseSky = 0, partialError = 0, hdrPixels = 0, fallbackError = 0
  try {
    uniforms.uFoamStrength.value = 0
    camera.fov = 2 * Math.atan(Math.tan(25 * Math.PI / 180) * height / 1080) * 180 / Math.PI
    camera.updateProjectionMatrix()
    uniforms.uWaterPixelAngle.value = 2 * Math.tan(camera.fov * Math.PI / 360) / height
    setView(10, 1000)
    checkGrazingReflection(material, read)
    // Some spread-spectrum headings resolve across the elongated pixels.
    // Classify the fully unresolved pixels from their actual rasterized axes,
    // independently of the GLSL filter, before requiring zero wave height.
    const derivativeField = (axis: 'x' | 'y'): Float32Array => {
      setShader(replace(original, 'gl_FragColor = vec4(color, alpha);',
        `vec3 auditDerivative = dFd${axis}(vDetailPos * WATER_METERS_PER_UNIT);
         gl_FragColor = vec4(0.5 + 0.5 * auditDerivative / (1.0 + abs(auditDerivative)), length(vViewPosition) * WATER_METERS_PER_UNIT);`))
      return read()
    }
    const derivativeX = derivativeField('x'), derivativeY = derivativeField('y')
    const unresolvedPixels = new Set<number>()
    let footprintPixels = 0
    for (let i = 0; i < derivativeX.length; i += 4) {
      if (derivativeX[i + 3] < 900 || derivativeX[i + 3] > 1100) continue
      const decode = (v: number): number => { const s = 2 * v - 1; return s / (1 - Math.abs(s)) }
      const dx = [0, 1, 2].map(c => decode(derivativeX[i + c]))
      const dy = [0, 1, 2].map(c => decode(derivativeY[i + c]))
      check([...dx, ...dy].every(Number.isFinite), 'Non-finite grazing pixel derivative readback')
      const dot = (a: readonly number[], b: readonly number[]): number => a.reduce((s, v, c) => s + v * b[c], 0)
      let minimumPhaseFootprint = Infinity
      for (const wave of OCEAN_WAVES) {
        const k = wave.direction.map(v => 2 * Math.PI * v / wave.period)
        // Triangle inequality bounds every warp phase, including both parallax
        // queries. Propagate a conservative encoding error of four float ULPs.
        const lowerBound = Math.max(...[dx, dy].map((d, axis) => {
          const encoded = axis === 0 ? derivativeX : derivativeY
          const rounding = d.reduce((sum, v, c) => {
            const error = Math.max(Math.abs(decode(encoded[i + c] - 4 * 2 ** -23) - v),
              Math.abs(decode(encoded[i + c] + 4 * 2 ** -23) - v))
            return sum + error * (Math.abs(k[c]) + OCEAN_WARP_STRENGTH * Math.abs(OCEAN_WARP_K[c]))
          }, 0)
          return Math.abs(dot(k, d)) - OCEAN_WARP_STRENGTH * Math.abs(dot(OCEAN_WARP_K, d)) - rounding
        }))
        minimumPhaseFootprint = Math.min(minimumPhaseFootprint, lowerBound)
      }
      if (minimumPhaseFootprint > Math.PI) unresolvedPixels.add(i)
      footprintPixels++
    }
    check(footprintPixels > 100, `Grazing footprint fixture has too few pixels: ${footprintPixels}`)
    check(unresolvedPixels.size > 100,
      `Grazing fixture has too few independently verified unresolved pixels: ${unresolvedPixels.size}`)
    let instrumented = replace(original, 'void main() {', 'void main() {\n float auditHeight = 0.0;')
    instrumented = replace(instrumented, 'float oceanAlpha2 =', 'auditHeight = ocean.height;\n float oceanAlpha2 =')
    instrumented = replace(instrumented, 'gl_FragColor = vec4(color, alpha);',
      'gl_FragColor = vec4(abs(auditHeight), length(vViewPosition) * WATER_METERS_PER_UNIT, 0.0, alpha);')
    setShader(instrumented)
    const field = read()
    for (let i = 0; i < field.length; i += 4) {
      if (!unresolvedPixels.has(i)) continue
      if (field[i + 3] === 0 || field[i + 1] < 900 || field[i + 1] > 1100) continue
      grazingHeight = Math.max(grazingHeight, field[i])
      grazingPixels++
    }
    check(grazingPixels > 100, `Grazing fixture has too few pixels: ${grazingPixels}`)
    check(grazingHeight < 0.01, `Unresolved grazing waves survive: ${grazingHeight} m`)

    camera.fov = fov
    camera.updateProjectionMatrix()
    uniforms.uWaterPixelAngle.value = pixelAngle
    setView(2, 100)
    const sun = new Vector3(0.25, 0.45, -1).normalize()
    uniforms.uEclipseStar.value.copy(sun).multiplyScalar(10000)
    uniforms.uEclipseStarRadius.value = 100
    uniforms.uEclipseOccluders.value[0].set(sun.x * 10, sun.y * 10, sun.z * 10, 4)
    uniforms.uEclipseUmbra.value[0].set(0, 0, 0, 0)
    uniforms.uEclipseCount.value = 1
    setShader(replace(original, 'gl_FragColor = vec4(color, alpha);', 'gl_FragColor = vec4(eclipse, alpha);'))
    const mask = read()
    check(average(mask) === 0, 'Eclipse fixture does not fully cover the water')

    let skyOutput = replace(original, 'void main() {', 'void main() {\n vec3 auditSky = vec3(0.0);')
    skyOutput = replace(skyOutput, 'float oceanDiffuse =', 'auditSky = oceanSky;\n float oceanDiffuse =')
    skyOutput = replace(skyOutput, 'gl_FragColor = vec4(color, alpha);', 'gl_FragColor = vec4(auditSky, alpha);')
    setShader(skyOutput)
    eclipseSky = average(read())
    check(eclipseSky < 1e-7, `Reflected sky ignores full eclipse: ${eclipseSky}`)

    // Attenuation must precede the atmosphere's nonlinear HDR knee.
    uniforms.uWaterSkyExposure.value = 100
    uniforms.uWaterSkyHdrKnee.value = 0.25
    uniforms.uEclipseCount.value = 0
    const clearSky = read()
    uniforms.uEclipseCount.value = 1
    const illumination = [0.5, 0.25, 0.75] as const
    uniforms.uEclipseUmbra.value[0].set(...illumination, 1)
    const partialSky = read()
    for (let i = 0; i < clearSky.length; i += 4) for (let c = 0; c < 3; c++) {
      const clear = clearSky[i + c]
      if (clear >= 63 || clear <= 1) continue
      const linear = 1 + (clear - 1) / 0.25
      const attenuated = linear * illumination[c]
      const expected = Math.min(attenuated, 1) + Math.max(attenuated - 1, 0) * 0.25
      partialError = Math.max(partialError, Math.abs(partialSky[i + c] - expected))
      hdrPixels++
    }
    check(hdrPixels > 100, `Partial-eclipse fixture lacks HDR samples: ${hdrPixels}`)
    check(partialError < 1e-4, `Eclipse applied after HDR compression: ${partialError}`)

    uniforms.uEclipseUmbra.value[0].set(0, 0, 0, 0)
    let ambientOutput = replace(original, 'void main() {', 'void main() {\n vec3 auditAmbient = vec3(0.0);')
    ambientOutput = replace(ambientOutput, 'float oceanDiffuse =', 'auditAmbient = oceanAmbient;\n float oceanDiffuse =')
    ambientOutput = replace(ambientOutput, 'gl_FragColor = vec4(color, alpha);',
      'gl_FragColor = vec4(auditAmbient, alpha);')
    for (const useAtmosphere of [true, false]) {
      material.defines = { ...defines }
      if (!useAtmosphere) {
        delete material.defines.USE_WATER_SKY
        delete material.defines.USE_SUN_TINT
        delete material.defines.USE_SKY_AMBIENT
        setShader(skyOutput)
        uniforms.uEclipseCount.value = 0
        const clearFallback = read()
        uniforms.uEclipseCount.value = 1
        const darkFallback = read()
        let fallbackPixels = 0
        for (let i = 0; i < clearFallback.length; i += 4) {
          if (clearFallback[i] === 0 && clearFallback[i + 1] === 0 && clearFallback[i + 2] === 0) continue
          // The sun is above the daytime ramp and the fallback tint is white.
          // Totality must retain exactly the night fraction of this environment.
          for (let c = 0; c < 3; c++) fallbackError = Math.max(fallbackError,
            Math.abs(darkFallback[i + c] - clearFallback[i + c] * nightFloor))
          fallbackPixels++
        }
        check(fallbackPixels > 100 && fallbackError < 1e-6,
          `Fallback reflection ignores eclipse or loses night floor: ${fallbackError}`)
      }
      setShader(ambientOutput)
      const ambient = read()
      let ambientError = 0, ambientPixels = 0
      for (let i = 0; i < ambient.length; i += 4) {
        if (ambient[i] === 0 && ambient[i + 1] === 0 && ambient[i + 2] === 0) continue
        for (let c = 0; c < 3; c++) ambientError = Math.max(ambientError, Math.abs(ambient[i + c] - nightFloor))
        ambientPixels++
      }
      check(ambientPixels > 100 && ambientError < 1e-6,
        `Solar ambient survives eclipse (${useAtmosphere}): ${ambientError}`)
    }
  } finally {
    setShader(original)
    material.defines = defines
    camera.fov = fov
    camera.updateProjectionMatrix()
    setView(12, 100)
    uniforms.uWaterPixelAngle.value = pixelAngle
    uniforms.uFoamStrength.value = foam
    uniforms.uWaterSkyExposure.value = exposure
    uniforms.uWaterSkyHdrKnee.value = knee
    uniforms.uEclipseCount.value = 0
    uniforms.uEclipseUmbra.value[0].set(0, 0, 0, 0)
  }
  if (failures.length) throw new Error(failures.join('\n'))
  return { packetError, foamLighting, grazingHeight, grazingPixels, eclipseSky, partialError, hdrPixels, fallbackError }
}
