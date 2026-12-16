import {
  DataTexture,
  FloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RedFormat,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  Uniform,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget
} from 'three'
import { noiseFunctions } from '@/core/materials/shaders/lib/chunks/Noise'
import { slopeNormalFunctions, slopeNormalUniforms } from '@/core/materials/shaders/lib/chunks/SlopeNormal'
import { terrainDetailUniforms } from '@/core/materials/shaders/lib/chunks/TerrainDetail'
import {
  terrainMacroDetailFunctions,
  terrainMacroDetailUniforms
} from '@/core/materials/shaders/lib/chunks/TerrainMacroDetail'
import {
  terrainShadowMarchFunctions,
  terrainShadowMarchUniforms
} from '@/core/materials/shaders/lib/chunks/TerrainShadowMarch'
import { triplanarDetailFunctions } from '@/core/materials/shaders/lib/chunks/TriplanarDetail'

/** One lunar slope viewed from low altitude through an unresolved orbital footprint. */
export function checkDescentShading() {
  const size = 64
  const renderer = new WebGLRenderer()
  const target = new WebGLRenderTarget(size, size, { type: FloatType, depthBuffer: false })
  const width = 512
  const texelAngle = (2 * Math.PI) / width
  const texel = 1735970 * texelAngle
  const samples = new Uint8Array(width)
  samples[width / 2] = 255
  const peak = new DataTexture(samples, width, 1, RedFormat)
  peak.wrapS = RepeatWrapping
  peak.minFilter = peak.magFilter = LinearFilter
  peak.needsUpdate = true
  const ridgeWidth = 4096
  const ridgeSamples = new Uint8Array(ridgeWidth)
  ridgeSamples.set([82, 171, 255, 255, 255, 171, 82], ridgeWidth / 2 - 3)
  const ridge = new DataTexture(ridgeSamples, ridgeWidth, 1, RedFormat)
  ridge.wrapS = RepeatWrapping
  ridge.minFilter = ridge.magFilter = LinearFilter
  ridge.needsUpdate = true
  const uniforms = {
    uShadowHeightMap: new Uniform(peak),
    uShadowTexelAngle: new Uniform(texelAngle),
    uShadowHeightRange: new Uniform(0.65 * texel),
    uShadowMaxDistUnits: new Uniform(texel * 60),
    uShadowPenumbraTan: new Uniform(0.0093),
    uPixelMeters: new Uniform(1),
    uSunSlope: new Uniform(0.5),
    uMacroStreakStrength: new Uniform(0),
    uMacroTerraceStrength: new Uniform(0),
    uMacroStructureSlope: new Uniform(new Vector2(0.2, 0.45)),
    uMacroPeriodUnits: new Uniform(3000),
    uMacroStreakPeriodUnits: new Uniform(800),
    uMacroTerraceStepMeters: new Uniform(150),
    uMacroFadeRange: new Uniform(new Vector2(8e5, 2e6)),
    uMacroSlopeRef: new Uniform(0.08),
    uMacroStreakChart: new Uniform(1),
    uMacroStrength: new Uniform(0.25),
    uMacroNormalScale: new Uniform(1)
  }
  const material = new ShaderMaterial({
    uniforms,
    defines: { USE_ROCK_DETAIL: 1, USE_TERRAIN_DETAIL: 1 },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D diffuseMap, bumpMap;
      uniform float bumpScale, uPixelMeters, uSunSlope;
      const float uBodyRadiusUnits = 1735970.0;
      const vec2 vMidShade = vec2(0.0, 1.0);
      float vHeightMeters;
      ${noiseFunctions}
      ${terrainDetailUniforms}
      ${triplanarDetailFunctions}
      ${slopeNormalUniforms}
      ${slopeNormalFunctions}
      ${terrainMacroDetailUniforms}
      ${terrainMacroDetailFunctions}
      ${terrainShadowMarchUniforms}
      ${terrainShadowMarchFunctions}
      void main() {
        if (uPixelMeters <= 0.0) {
          float offset = gl_FragCoord.x - 0.5;
          offset = uPixelMeters == 0.0 ? offset / 16.0 : 8.0 + offset * 0.5;
          float phi = 3.14159265359 + (offset + 0.5) * uShadowTexelAngle;
          vec3 radial = vec3(-cos(phi), 0.0, sin(phi));
          float elevation = uPixelMeters == 0.0 ? 0.25 : tan(0.065);
          vec3 sun = normalize(elevation * radial - vec3(sin(phi), 0.0, cos(phi)));
          gl_FragColor = vec4(terrainShadowMarch(radial, sun));
          return;
        }
        vec2 xy = (gl_FragCoord.xy - 32.0) * uPixelMeters;
        vec3 up = normalize(vec3(xy, uBodyRadiusUnits));
        vec3 east = cross(vec3(0.0, 1.0, 0.0), up);
        vec3 sun = normalize(east + uSunSlope * up);
        vHeightMeters = 72.0 + 0.38 * xy.x;
        vec3 base = normalize(up - 0.38 * normalize(east));
        vec3 n = base, albedo = vec3(1.0);
        float ao = 1.0, visibility = 1.0;
        applyTerrainMacroDetail(n, albedo, ao, visibility, up, east, sun, vec2(0.38, 0.0), 0.38,
                                0.0, vec2(0.5), 970.0 * uPixelMeters);
        gl_FragColor = vec4((n - base).xy, 1.0 - albedo.r * ao, 1.0 - visibility);
      }`
  })
  const geometry = new PlaneGeometry(2, 2)
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const scene = new Scene()
  scene.add(new Mesh(geometry, material))
  function read(streak: number, terrace: number) {
    uniforms.uMacroStreakStrength.value = streak
    uniforms.uMacroTerraceStrength.value = terrace
    const pixels = new Float32Array(size * size * 4)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
    const gl = renderer.getContext()
    if (!pixels.every(Number.isFinite) || gl.getError() !== gl.NO_ERROR) throw new Error('Invalid descent readback')
    return pixels
  }
  try {
    const rows = [5, 68, 148, 2600].map((meters) => {
      uniforms.uPixelMeters.value = meters
      const plain = read(0, 0)
      function meanChange(pixels: Float32Array) {
        let total = 0
        for (let i = 0; i < plain.length; i++) total += Math.abs(plain[i] - pixels[i])
        return total / plain.length
      }
      const relief = meanChange(new Float32Array(plain.length))
      return { relief, streak: meanChange(read(0.6, 0)), terrace: meanChange(read(0, 0.5)) }
    })
    const [near, midway, orbit, distant] = rows
    if (near.relief > 1e-5 || near.streak < 0.002 || near.terrace < 0.002 ||
        orbit.streak > 1e-5 || orbit.terrace > 1e-5 || midway.streak >= near.streak ||
        midway.terrace >= near.terrace || midway.streak < 1e-5 || midway.terrace < 1e-5 ||
        orbit.relief < 0.005 || orbit.relief > 0.09 || distant.relief > 1e-5)
      throw new Error('Unresolved ridges or missing macro detail during descent ' + JSON.stringify(rows))
    // At low sun a sub-grid step covers only part of the lit wall. A
    // fully black band would draw a contour line across the crater.
    uniforms.uSunSlope.value = 0.41
    const terraceShadows = [5, 18, 68].map((meters) => {
      uniforms.uPixelMeters.value = meters
      const pixels = read(0, 0.5)
      let peakShadow = 0
      for (let i = 3; i < pixels.length; i += 4) peakShadow = Math.max(peakShadow, pixels[i])
      return peakShadow
    })
    if (terraceShadows[0] < 0.03 || terraceShadows[1] < 0.03 ||
        terraceShadows.some((peak) => peak > 0.5) || terraceShadows[2] >= terraceShadows[1])
      throw new Error('Terrace shadows during descent ' + JSON.stringify(terraceShadows))
    // A single raised texel must cast a continuous shadow right from its foot.
    uniforms.uPixelMeters.value = 0
    const light = read(0, 0)
    if (light[0] !== 1 || light[4 * 48] !== 1) throw new Error('Spurious peak shadow')
    for (let x = 14; x <= 28; x++)
      if (light[4 * x] !== 0) throw new Error('Detached peak shadow at texel ' + x / 16)
    // At low sun the same ridge must still block the light 33 texels away.
    const spacing = (1735970 * 2 * Math.PI) / ridgeWidth
    uniforms.uShadowHeightMap.value = ridge
    uniforms.uShadowTexelAngle.value = (2 * Math.PI) / ridgeWidth
    uniforms.uShadowHeightRange.value = 3.4 * spacing
    uniforms.uShadowMaxDistUnits.value = 54 * spacing
    uniforms.uShadowPenumbraTan.value = 0.005
    uniforms.uPixelMeters.value = -1
    const far = read(0, 0)
    for (let x = 0; x <= 50; x++)
      if (far[4 * x] !== 0) throw new Error('Gap in a long shadow at texel ' + (8 + 0.5 * x))
    if (far[4 * 63] !== 1) throw new Error('Long shadow extends too far')
    return { checks: 87, rows, terraceShadows }
  } finally {
    geometry.dispose()
    material.dispose()
    peak.dispose()
    ridge.dispose()
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
