import type { ShaderMaterial } from 'three'

interface FoamContext {
  material: ShaderMaterial
  read: () => Float32Array
  setView: (altitude: number, lookDistance: number) => void
}

/** Instrument the actual medium and near production paths; keep geometry and lighting. */
export function checkFoamLighting({ material, read, setView }: FoamContext) {
  const original = material.fragmentShader
  const defines = { ...material.defines }
  const strength = material.uniforms.uFoamStrength.value
  const texel = material.uniforms.uSlopeTexelMeters.value.clone()
  const failures: string[] = []
  const measurements: Record<string, number[]> = {}
  const replace = (source: string, anchor: string, replacement: string): string => {
    if (!source.includes(anchor)) throw new Error(`Missing foam fixture anchor: ${anchor}`)
    return source.replace(anchor, replacement)
  }
  try {
    setView(2, 100)
    material.uniforms.uFoamStrength.value = 1
    material.uniforms.uSlopeTexelMeters.value.set(1, 1)
    const cases: { name: string; height: number; shadow: number; eclipse: number[]; want?: number[]; tint?: number[]; sky?: boolean }[] = [
      { name: 'day', height: 1, shadow: 1, eclipse: [1, 1, 1], want: [1.2, 1.2, 1.2] },
      { name: 'opaque-cloud', height: 1, shadow: 0, eclipse: [1, 1, 1], want: [0.2, 0.2, 0.2] },
      { name: 'partial-cloud', height: 1, shadow: 0.1, eclipse: [1, 1, 1], want: [0.3, 0.3, 0.3] },
      { name: 'eclipse', height: 1, shadow: 1, eclipse: [0, 0, 0], want: [0.08, 0.08, 0.08] },
      { name: 'coloured-eclipse', height: 1, shadow: 0.1, eclipse: [0.5, 0.25, 0.75], want: [0.19, 0.135, 0.245] },
      { name: 'night', height: -1, shadow: 1, eclipse: [1, 1, 1], want: [0.08, 0.08, 0.08] },
      { name: 'sun-tint', height: 1, shadow: 1, eclipse: [1, 1, 1], tint: [1, 0.5, 0.25], want: [1.2, 0.7, 0.45] },
      { name: 'sky-clear', height: 1, shadow: 1, eclipse: [1, 1, 1], sky: true },
      { name: 'sky-shadow', height: 1, shadow: 0, eclipse: [1, 1, 1], sky: true }
    ]
    const foamColour = material.uniforms.uFoamColor.value.toArray() as number[]
    for (const fixture of cases) {
      let shader = replace(original, 'void main() {', 'void main() { vec3 auditFoam = vec3(0.0), auditNearFoam = vec3(0.0); float auditCoverage = 0.0;')
      shader = replace(shader, 'float NdotL = dot(normal, lightDirection);', `float NdotL = ${fixture.height}.0;`)
      shader = replace(shader, 'float waveNdotL = dot(waveNormal, lightDirection);', `float waveNdotL = ${fixture.height}.0;`)
      shader = replace(shader, 'vec3 glintNormal = normal;', `cloudShadow = ${fixture.shadow.toFixed(2)}; eclipse = vec3(${fixture.eclipse.map(v => v.toFixed(2)).join(',')}); vec3 glintNormal = normal;`)
      shader = replace(shader, 'vec3 glintNormal = normal;', `
        #ifdef USE_SUN_TINT
          sunTintFactor = vec3(${(fixture.tint ?? [1, 1, 1]).map(v => v.toFixed(2)).join(',')});
        #endif
        vec3 glintNormal = normal;`)
      shader = replace(shader, 'float oceanSunHeight = dot(oceanUp, oceanSun);', `float oceanSunHeight = ${fixture.height}.0;`)
      // Exercise the real coverage expression at an exact zero gain as well.
      shader = replace(shader, 'if (uFoamStrength > 0.0 && uSlopeTexelMeters.y > 0.0) {', 'if (uSlopeTexelMeters.y > 0.0) {')
      shader = replace(shader, 'float distFootprint = fwidth(dist);', 'dist = 0.0; float distFootprint = fwidth(dist);')
      shader = replace(shader, 'foam *= mix(1.0 - FOAM_TEAR, 1.0, smoothstep(0.3, 0.7, noise + 0.3 * foam));',
        'foam = 0.75; foamWeight = 1.0;')
      shader = replace(shader, 'color = mix(color, foamLit, foam);', 'auditFoam = foamLit; auditCoverage = foam; color = mix(color, foamLit, foam);')
      shader = replace(shader, 'oceanPremul = mix(oceanPremul, oceanFoamLit, oceanFoam);', 'auditNearFoam = oceanFoamLit; oceanPremul = mix(oceanPremul, oceanFoamLit, oceanFoam);')
      for (const near of [false, true]) {
        material.defines = { ...defines }
        if (fixture.tint || fixture.sky) material.defines.USE_SUN_TINT = 1
        if (fixture.sky) material.defines.USE_SKY_AMBIENT = 1
        if (!fixture.tint && !fixture.sky) delete material.defines.USE_SUN_TINT
        if (!fixture.sky) delete material.defines.USE_SKY_AMBIENT
        delete material.defines.USE_WATER_SKY
        material.fragmentShader = replace(shader, 'gl_FragColor = vec4(color, alpha);',
          `gl_FragColor = vec4(${near ? 'auditNearFoam' : 'auditFoam'}, auditCoverage);`)
        material.needsUpdate = true
        for (const gain of [1, 3, 0]) {
          material.uniforms.uFoamStrength.value = gain
          const pixels = read()
          let samples = 0, error = 0, coverageError = 0
          const expectedCoverage = gain === 3 ? 1 : gain === 0 ? 0 : 0.75
          const measured = [0, 0, 0, 0]
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] + pixels[i + 1] + pixels[i + 2] === 0) continue
            samples++
            for (let c = 0; c < 3; c++) {
              if (fixture.want) error = Math.max(error, Math.abs(pixels[i + c] - fixture.want[c] * foamColour[c]))
              measured[c] += pixels[i + c]
            }
            coverageError = Math.max(coverageError, Math.abs(pixels[i + 3] - expectedCoverage))
            measured[3] += pixels[i + 3]
          }
          const name = `${fixture.name}/${near ? 'near' : 'medium'}/strength-${gain}`
          measurements[name] = measured.map(v => v / Math.max(samples, 1))
          if (near) {
            const medium = measurements[`${fixture.name}/medium/strength-${gain}`]
            for (let c = 0; c < 4; c++) error = Math.max(error, Math.abs(measurements[name][c] - medium[c]))
          }
          if (samples < 100 || error > 1e-5 || coverageError > 1e-5)
            failures.push(`${name}: samples=${samples}, light error=${error}, coverage error=${coverageError}`)
        }
      }
    }
    // Changing cloud transmittance removes only the direct term, preserving LUT sky ambient.
    for (const near of ['medium', 'near']) {
      const clear = measurements[`sky-clear/${near}/strength-1`]
      const shadow = measurements[`sky-shadow/${near}/strength-1`]
      for (let c = 0; c < 3; c++) {
        if (Math.abs(clear[c] - shadow[c] - foamColour[c]) > 1e-5 || shadow[c] < 0.08 * foamColour[c] - 1e-5)
          failures.push(`${near}: cloud transmittance changes sky ambient`)
      }
    }
  } finally {
    material.fragmentShader = original
    material.defines = defines
    material.needsUpdate = true
    material.uniforms.uFoamStrength.value = strength
    material.uniforms.uSlopeTexelMeters.value.copy(texel)
  }
  if (failures.length) throw Object.assign(new Error(failures.join('\n')), { results: measurements })
  return measurements
}
