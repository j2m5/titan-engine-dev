import {
  DataTexture,
  FloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Uniform,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget
} from 'three'
import { noiseFunctions } from '@/core/materials/shaders/lib/chunks/Noise'
import { slopeNormalFunctions, slopeNormalUniforms } from '@/core/materials/shaders/lib/chunks/SlopeNormal'
import { terrainLandformFunctions } from '@/core/materials/shaders/lib/chunks/TerrainLandforms'
import { terrainDetailFunctions, terrainDetailUniforms } from '@/core/materials/shaders/lib/chunks/TerrainDetail'
import { triplanarDetailFunctions } from '@/core/materials/shaders/lib/chunks/TriplanarDetail'
import { landformAxis } from '@/core/terrain/landformField'
import { titanDunes } from '@/core/terrain/titanDunes'
import { WRAP_TILES } from '@/core/terrain/detailWrap'

/** Actual GLSL readback. The reference relief is a cosine with its tangent slope encoded in R. */
export function checkTerrainLandforms() {
  const size = 64
  const renderer = new WebGLRenderer()
  const target = new WebGLRenderTarget(size, size, { type: FloatType, depthBuffer: false })
  const geometry = new PlaneGeometry(2, 2)
  const data = new Uint8Array(256 * 4)
  for (let x = 0; x < 256; x++) {
    const a = (2 * Math.PI * (x + 0.5)) / 256
    const slope = 0.6 * Math.sin(a)
    const up = Math.sqrt(1 - slope * slope)
    data.set(
      [Math.round(127.5 * (1 + slope)), 128, Math.round(127.5 * (1 + up)), 128 + Math.round(126 * Math.cos(a))],
      x * 4
    )
  }
  const ridge = new DataTexture(data, 256, 1, RGBAFormat)
  ridge.wrapS = ridge.wrapT = RepeatWrapping
  ridge.minFilter = ridge.magFilter = LinearFilter
  ridge.needsUpdate = true
  const bands = new Uint8Array(256 * 4)
  for (let x = 0; x < 256; x++) {
    const value = 128 + Math.round(30 * Math.cos((2 * Math.PI * (x + 0.5)) / 32))
    bands.set([value, value, value, 255], x * 4)
  }
  const strata = new DataTexture(bands, 256, 1, RGBAFormat)
  strata.wrapS = strata.wrapT = RepeatWrapping
  strata.minFilter = LinearMipmapLinearFilter
  strata.magFilter = LinearFilter
  strata.generateMipmaps = true
  strata.needsUpdate = true
  const axis = landformAxis(8)
  const uniforms = {
    uDetailNorMap: new Uniform(ridge),
    uDetailNor2Map: new Uniform(ridge),
    uSteepDiffMap: new Uniform(ridge),
    uSteepTintNorm: new Uniform(new Vector2(1.86, 1)),
    uSteepGate: new Uniform(0),
    bumpMap: new Uniform(ridge),
    bumpScale: new Uniform(1),
    uSlopeRange: new Uniform(0.5),
    uDetailScale: new Uniform(1 / 40),
    uDetailLayerGates: new Uniform(new Vector3(0, 1, 0)),
    uDetailBrightness: new Uniform(1),
    uDetailSaturation: new Uniform(1),
    uLandformMeters: new Uniform(1),
    uLandformAxis: new Uniform(new Vector4(axis.x, axis.y, axis.z, 0)),
    uImpactMinerals: new Uniform(new Vector2()),
    uShift: new Uniform(new Vector3()),
    uAcrossSlope: new Uniform(new Vector3()),
    uVariant: new Uniform(-1),
    uSlope: new Uniform(0.21),
    vHeightMeters: new Uniform(920),
    vMidShade: new Uniform(new Vector2()),
    uDistance: new Uniform(400)
  }
  const material = new ShaderMaterial({
    uniforms,
    defines: { USE_TERRAIN_DETAIL: 1, USE_ROCK_DETAIL: 1, USE_TITAN_DUNES: 1 },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      ${noiseFunctions}
      ${terrainDetailUniforms}
      ${triplanarDetailFunctions}
      ${terrainDetailFunctions}
      uniform sampler2D bumpMap;
      uniform float bumpScale;
      ${slopeNormalUniforms}
      ${slopeNormalFunctions}
      const float uBodyRadiusUnits = 1740000.0;
      uniform float vHeightMeters, uSlope;
      uniform vec2 vMidShade;
      vec3 vViewPosition, vDetailPos;
      ${terrainLandformFunctions}
      uniform float uVariant, uDistance;
      uniform vec3 uShift, uAcrossSlope;
      void main() {
        vec2 uv = gl_FragCoord.xy / ${size}.0;
        if (uVariant == -11.0) {
          gl_FragColor = titanDunes(normalize(vec3(uv.x - 0.1, uv.y - 0.5, 1.0)));
          return;
        }
        if (uVariant == -9.0) {
          float x = gl_FragCoord.x + uShift.x;
          float incidence = 0.125 * sin(x * 1.7) + 0.051 * cos(x * 0.49);
          gl_FragColor = vec4(filterRegolithIncidence(incidence, 0.25, 55.0));
          return;
        }
        if (uVariant == -8.0) {
          float incidence = (gl_FragCoord.x - 32.5) * 0.015625;
          gl_FragColor = vec4(filterRegolithIncidence(incidence, 0.25, 800.0),
                              filterRegolithIncidence(incidence, -0.02, 800.0),
                              filterRegolithIncidence(incidence, 0.25, 85000.0), incidence);
          return;
        }
        if (uVariant == -4.0) {
          vec3 up = normalize(vec3(1.0, (gl_FragCoord.xy - 32.0) * uDistance / uBodyRadiusUnits));
          vec3 east = cross(vec3(0.0, 1.0, 0.0), up);
          vec2 dem;
          vec3 n = perturbNormalFromSlope(up, east, vec2(0.25), vec3(0.16, 0.23, -0.5), dem);
          vec3 north = cross(up, normalize(east));
          gl_FragColor = vec4(-vec2(dot(n,normalize(east)),dot(n,north)) / dot(n,up), dem);
          return;
        }
        if (uVariant == -3.0) {
          vec3 n = vec3(0.0, 0.0, 1.0), tilted, tint;
          float ao, roughness;
          TriplanarUv t = triplanarUvFor(vec3(uv, 0.0), uDistance);
          sampleDetailSet(uDetailNorMap, uDetailNorMap, uDetailNorMap, vec2(2.0), t, n, vec3(0.0), n, tilted, ao, tint, roughness);
          gl_FragColor = vec4(tint, ao);
          return;
        }
        if (uVariant == -2.0) {
          vec3 up = normalize(vec3(0.39, 0.64, 0.7) + vec3(uv * 0.05, 0.0));
          gl_FragColor = regolithImpacts(up * 885.0, up, 0.0, 0.0);
          return;
        }
        if (uVariant >= 0.0) {
          vec3 q = vec3(uv, 0.0) + uShift;
          TriplanarUv t = triplanarUvFor(q, 1.0);
          vec3 n = vec3(0.0, 0.0, 1.0);
          vec3 sampled = triplanarNormalDetiled(uDetailNorMap, t, n, n, vec3(uVariant));
          float h = sampleDetiled(uDetailNorMap, t.xy, t.xyDx, t.xyDy, uVariant).a;
          gl_FragColor = vec4(sampled.xy, -vec2(dFdx(h), dFdy(h)) * (0.6 * 255.0 * ${size}.0 / (126.0 * 6.2831853)));
          return;
        }
        vViewPosition = vec3(gl_FragCoord.xy, uDistance);
        vDetailPos = vec3(gl_FragCoord.xy, 17.0) + uShift / uDetailScale;
        vec3 up = normalize(vec3(0.32, 0.63, 0.78) + vec3(uv * 0.001, 0.0));
        if (uVariant == -5.0 || uVariant == -7.0 || uVariant == -10.0) {
          vViewPosition.xy *= uVariant == -5.0 ? 0.125 : (uVariant == -7.0 ? 8.0 : uDistance / 1024.0);
          vDetailPos = vec3(vViewPosition.xy, 0.0) + uShift / uDetailScale;
          up = normalize(vec3(vViewPosition.xy, uBodyRadiusUnits));
        }
        vec3 n = up;
        vec3 c = vec3(0.45, 0.31, 0.18);
        float ao = 1.0, rock = 0.0;
        applyTerrainLandforms(n, c, ao, rock, up, uSlope, uDistance, uAcrossSlope);
        if (uVariant == -6.0) {
          gl_FragColor = vec4(c, length(n - up));
          return;
        }
        gl_FragColor = vec4(n - up, dot(c, vec3(0.2,0.7,0.1)) * ao);
      }`
  })
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const scene = new Scene()
  scene.add(new Mesh(geometry, material))
  const read = () => {
    const pixels = new Float32Array(size * size * 4)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
    const gl = renderer.getContext()
    if (gl.getError() !== gl.NO_ERROR || !pixels.every(Number.isFinite)) throw new Error('Invalid terrain output')
    return pixels
  }
  const difference = (a: Float32Array, b: Float32Array) => {
    let peak = 0,
      sum = 0
    for (let i = 0; i < a.length; i++) {
      const delta = Math.abs(a[i] - b[i])
      peak = Math.max(peak, delta)
      sum += delta
    }
    return { peak, mean: sum / a.length }
  }

  try {
    uniforms.uVariant.value = -11
    const dune = read(), gradient = new Vector3(), direction = new Vector3()
    let duneError = 0
    for (let y = 0; y < size; ++y) for (let x = 0; x < size; ++x) {
      direction.set((x + 0.5) / size - 0.1, (y + 0.5) / size - 0.5, 1).normalize()
      const h = titanDunes(direction, gradient)
      const i = 4 * (y * size + x)
      duneError = Math.max(duneError, Math.abs(dune[i + 3] - h),
        Math.hypot(dune[i] - gradient.x, dune[i + 1] - gradient.y, dune[i + 2] - gradient.z))
    }
    if (duneError > 0.001) throw new Error('Dune orientation / height mismatch ' + duneError)
    uniforms.uVariant.value = -1
    let seam = 0,
      slopeError = 0,
      rotated = 0,
      minDifference = Infinity
    const profiles = [read()]
    for (let profile = 1; profile <= 4; ++profile) {
      uniforms.uLandformAxis.value.w = profile
      const pixels = read()
      for (const other of profiles) minDifference = Math.min(minDifference, difference(other, pixels).mean)
      profiles.push(pixels)
      for (let axis = 0; axis < 3; axis++) {
        uniforms.uShift.value.setComponent(axis, WRAP_TILES)
        seam = Math.max(seam, difference(pixels, read()).peak)
        uniforms.uShift.value.setScalar(0)
      }
      uniforms.uDistance.value = 85000
      if (difference(profiles[0], read()).peak > 1e-5) throw new Error('Distant profile changed orbital shading')
      uniforms.uDistance.value = 400
    }
    for (let variant = 0; variant < 8; variant++) {
      uniforms.uVariant.value = variant
      const pixels = read()
      for (let i = 0; i < pixels.length; i += 4) {
        slopeError = Math.max(slopeError, Math.abs(pixels[i] - pixels[i + 2]), Math.abs(pixels[i + 1] - pixels[i + 3]))
        rotated = Math.max(rotated, Math.abs(pixels[i + 1]))
      }
      uniforms.uShift.value.set(WRAP_TILES, -WRAP_TILES, 0)
      const wrapped = read()
      for (let i = 0; i < wrapped.length; i += 4)
        seam = Math.max(seam, Math.abs(pixels[i] - wrapped[i]), Math.abs(pixels[i + 1] - wrapped[i + 1]))
      uniforms.uShift.value.setScalar(0)
    }
    // Looking along a scarp, different elevations project to almost the
    // same radial direction. Only the exposed wall should show the variation.
    uniforms.uVariant.value = -10
    uniforms.uLandformAxis.value.w = 3
    const scarp = (slope: number, meters: number) => {
      uniforms.uDistance.value = meters
      uniforms.uSlope.value = slope
      uniforms.vHeightMeters.value = 920
      const lower = read()
      uniforms.vHeightMeters.value = 1350
      return difference(lower, read())
    }
    const cliffs = [scarp(0.92, 65000), scarp(0.21, 65000), scarp(0.92, 240000)]
    if (cliffs[0].mean < 0.012 || cliffs[0].mean > 0.15 || cliffs[1].peak > 1e-5 || cliffs[2].peak > 1e-5)
      throw new Error('Vertical detail on cliffs ' + JSON.stringify(cliffs))
    uniforms.uDistance.value = 65000
    const untextured = read()
    uniforms.uSteepGate.value = 1
    const withRock = read()
    const cliffTexture = difference(untextured, withRock).mean
    uniforms.uShift.value.set(-WRAP_TILES, WRAP_TILES, WRAP_TILES)
    if (cliffTexture < 0.001 || cliffTexture > 0.04 || difference(withRock, read()).peak > 1e-5)
      throw new Error('Cliff texture missing or unstable ' + cliffTexture)
    uniforms.uShift.value.setScalar(0)
    uniforms.uSteepGate.value = 0
    // At a distance of 100 m a decimetre or two per pixel resolves thin beds.
    // They should be visible under overhead light (colour/AO) on walls only.
    uniforms.uVariant.value = -1
    uniforms.uLandformAxis.value.w = 2
    uniforms.uDistance.value = 100
    const bedding = (slope: number) => {
      uniforms.uSlope.value = slope
      uniforms.vHeightMeters.value = 920
      const base = read()
      uniforms.vHeightMeters.value += 1.8
      const shifted = read()
      let sum = 0
      for (let i = 3; i < base.length; i += 4) sum += Math.abs(shifted[i] - base[i])
      return sum / (size * size)
    }
    const wall = bedding(0.9),
      flat = bedding(0.02)
    // Hold position, slope and light fixed. The same geometry signal that
    // moves a mesh vertex should change the local surface material.
    const albedo = (profile: number, relief: number) => {
      uniforms.uLandformAxis.value.w = profile
      uniforms.vMidShade.value.x = relief
      const pixels = read()
      let sum = 0
      for (let i = 3; i < pixels.length; i += 4) sum += pixels[i]
      return sum / (size * size)
    }
    const ejecta = albedo(1, 0.06) / albedo(1, -0.1)
    const basalt = albedo(3, -0.1) / albedo(3, 0.06)
    uniforms.uVariant.value = -2
    const impacts = read()
    let active = 0
    for (let i = 0; i < impacts.length; i += 4) {
      if (Math.hypot(impacts[i], impacts[i + 1], impacts[i + 2]) > 0.01) active++
    }
    const craters = active / (size * size)
    // Measure both airless materials on the same roughness, slope and map
    // pixel. Fresh rays must be local. Only a small fraction of Mercury's
    // darker surface should show highly reflective, cooler deposits.
    uniforms.uVariant.value = -6
    uniforms.uLandformAxis.value.w = 1
    uniforms.vMidShade.value.x = 0.02
    const control = read()
    uniforms.uImpactMinerals.value.set(1, 0)
    const moon = read()
    uniforms.uImpactMinerals.value.set(0, 1)
    const mercury = read()
    let rays = 0,
      hollows = 0,
      plains = 0
    for (let i = 0; i < mercury.length; i += 4) {
      if (moon[i] > 1.03 * control[i]) rays++
      if (mercury[i + 2] > 1.07 * control[i + 2] && mercury[i + 2] / control[i + 2] > mercury[i] / control[i]) hollows++
      if (mercury[i + 1] < 0.9 * control[i + 1]) plains++
    }
    if (
      rays < 3 ||
      rays > size * size * 0.08 ||
      hollows < 3 ||
      hollows > size * size * 0.07 ||
      plains < size * size * 0.85
    )
      throw new Error('Airless materials ' + JSON.stringify({ rays, hollows, plains }))
    uniforms.uDistance.value = 85000
    const orbit = read()
    uniforms.uImpactMinerals.value.set(0, 0)
    if (difference(orbit, read()).peak > 1e-5) throw new Error('Impact minerals tinted the orbital map')
    uniforms.vMidShade.value.x = 0
    uniforms.uVariant.value = -3
    const contrast = (tiles: number) => {
      uniforms.uDistance.value = tiles
      const pixels = read()
      let sum = 0
      for (let i = 0; i < pixels.length; i += 4) sum += (pixels[i] - 1) ** 2
      return Math.sqrt(sum / (size * size))
    }
    const near = contrast(1),
      small = contrast(9)
    // At Tycho during descent a pixel spans several cells of the finest relief.
    // Hold the map gradient fixed. Only the added tilt should fade with pixel size.
    uniforms.uVariant.value = -4
    const tilt = (meters: number) => {
      uniforms.uDistance.value = meters
      return [...read().slice(0, 4)]
    }
    const close = tilt(3),
      mid = tilt(83),
      distant = tilt(240)
    if (
      Math.abs(close[1] - 0.23) > 1e-4 ||
      Math.abs(close[0] - 0.5 * close[2] - 0.16) > 1e-4 ||
      !(mid[1] > 0.04 && mid[1] < 0.2) ||
      Math.abs(distant[1]) > 1e-4 ||
      Math.abs(distant[0] - close[2]) > 1e-4 ||
      Math.abs(distant[2] - 0.3) > 0.01
    )
      throw new Error('Unresolved slope obscures the DEM ' + JSON.stringify({ close, mid, distant }))
    // On a windblown flat, surface tilt changes faster across the crests than
    // along them. Rotate the wind by a quarter turn and test both directions.
    uniforms.uVariant.value = -5
    uniforms.uDistance.value = 90
    uniforms.uSlope.value = 0.01
    const ripples = [0, 1].map((axis) => {
      uniforms.uLandformAxis.value.set(1 - axis, axis, 0, 2)
      const pixels = read()
      uniforms.uShift.value.set(WRAP_TILES, -WRAP_TILES, WRAP_TILES)
      seam = Math.max(seam, difference(pixels, read()).peak)
      uniforms.uShift.value.setScalar(0)
      let normal = 0,
        along = 0,
        opposing = 0,
        repeat = 0
      for (let x = 1; x < size; x++)
        for (let y = 1; y < size; y++) {
          const index = (x + y * size) * 4 + axis
          const step = 4 * (axis ? size : 1)
          normal += Math.abs(pixels[index] - pixels[index - step])
          along += Math.abs(pixels[index] - pixels[index - 4 * (axis ? 1 : size)])
          if ((axis ? y : x) >= 32) {
            opposing += Math.abs(pixels[index] - pixels[index - 16 * step])
            repeat += Math.abs(pixels[index] - pixels[index - 32 * step])
          }
        }
      return {
        crosswind: normal / Math.max(along, 1e-5),
        period: opposing / Math.max(repeat, 1e-5),
        contrast: opposing / (32 * (size - 1))
      }
    })
    if (ripples.some((r) => r.crosswind < 2.1 || r.period < 1.4 || r.contrast < 0.042))
      throw new Error('Dune ripple direction or wavelength ' + JSON.stringify(ripples))
    // At 8 m/pixel, rotate only the downhill direction of the measured
    // slope. The incisions must follow it without striping a flat plain.
    uniforms.uVariant.value = -7
    uniforms.uDistance.value = 14000
    uniforms.uSlope.value = 0.44
    uniforms.uLandformAxis.value.set(axis.x, axis.y, axis.z, 2)
    const neutral = read()
    const gullies = [0, 1].map((component) => {
      uniforms.uAcrossSlope.value.set(1 - component, component, 0).multiplyScalar(0.44)
      const pixels = read()
      let cross = 0,
        along = 0
      for (let i = 0; i < pixels.length; i += 4) {
        const x = i + component
        const y = i + 1 - component
        cross += Math.abs(pixels[x] - neutral[x])
        along += Math.abs(pixels[y] - neutral[y])
      }
      uniforms.uAcrossSlope.value.multiplyScalar(0.02 / 0.44)
      const plain = difference(neutral, read()).peak
      return { cross: cross / (size * size), along: along / (size * size), plain }
    })
    if (gullies.some((g) => g.cross < 0.011 || g.cross > 0.105 || g.cross < 1.6 * g.along || g.plain > 1e-5))
      throw new Error('Downhill direction, intensity or flat region ' + JSON.stringify(gullies))
    // At a few kilometres rock detail can use the existing steep texture.
    // It must survive an RTC origin change, including at the enlarged scale.
    uniforms.uAcrossSlope.value.set(0, 0.44, 0)
    const stone = [100, 3500, 85000].map((distance) => {
      uniforms.uDistance.value = distance
      uniforms.uSteepGate.value = 0
      const bare = read()
      uniforms.uSteepGate.value = 1
      const textured = read()
      uniforms.uDetailLayerGates.value.y = 0
      if (difference(bare, read()).peak > 1e-5) throw new Error('Stone without diffuse texture')
      uniforms.uDetailLayerGates.value.y = 1
      for (let i = 0; i < 3; i++) {
        uniforms.uShift.value.setComponent(i, WRAP_TILES)
        seam = Math.max(seam, difference(textured, read()).peak)
        uniforms.uShift.value.setScalar(0)
      }
      let sum = 0
      for (let i = 3; i < bare.length; i += 4) sum += Math.abs(textured[i] - bare[i])
      return sum / (size * size)
    })
    if (stone[0] > 1e-5 || stone[1] < 0.005 || stone[1] > 0.08 || stone[2] > 1e-5)
      throw new Error('Mid-distance exposure of rock ' + JSON.stringify(stone))
    // The finer streamed normal must survive the 40 km origin wrap, but
    // should not add another layer on top of near-field or orbital detail.
    const textureTilt = [100, 3500, 85000].map((distance) => {
      uniforms.uDistance.value = distance
      uniforms.uDetailLayerGates.value.z = 0
      const bare = read()
      uniforms.uDetailLayerGates.value.z = 1
      const tilted = read()
      for (let i = 0; i < 3; i++) {
        uniforms.uShift.value.setComponent(i, -WRAP_TILES)
        seam = Math.max(seam, difference(tilted, read()).peak)
        uniforms.uShift.value.setScalar(0)
      }
      let sum = 0
      for (let i = 0; i < tilted.length; i += 4) {
        sum += Math.abs(tilted[i] - bare[i])
        if (Math.abs(tilted[i + 3] - bare[i + 3]) > 1e-5) throw new Error('Stone normal changed albedo')
      }
      return sum / (size * size)
    })
    // The texture describes the local rock, not a change to the planetary
    // colour. Recover contrast within the footprint while preserving its mean.
    uniforms.uDetailLayerGates.value.z = 0
    uniforms.uDistance.value = 3500
    uniforms.uSteepGate.value = 0
    const plain = read()
    uniforms.uSteepGate.value = 1
    uniforms.uSteepDiffMap.value = strata
    uniforms.uSteepTintNorm.value.x = 255 / 128
    const faces = read()
    let stoneMean = 0,
      stoneContrast = 0
    for (let i = 3; i < faces.length; i += 4) {
      const diff = (faces[i] / plain[i] - 1) / (size * size)
      stoneMean += diff
      stoneContrast += Math.abs(diff)
    }
    if (textureTilt[0] > 1e-5 || textureTilt[1] < 0.045 || textureTilt[1] > 0.31 || textureTilt[2] > 1e-5 ||
        Math.abs(stoneMean) > 0.036 || stoneContrast < 0.123 || stoneContrast > 0.24)
      throw new Error('Stone response at 8 metres per pixel ' + JSON.stringify({ textureTilt, stoneMean, stoneContrast }))
    // At grazing incidence only a fraction of a rough surface faces the sun.
    // The local adjustment must vanish both at night and in the orbital view.
    uniforms.uVariant.value = -8
    const incidence = read()
    let transition = 0
    for (let i = 0; i < size * 4; i += 4) {
      const [filtered, night, orbit, cosine] = incidence.subarray(i, i + 4)
      const lit = Math.max(0, filtered)
      if (night !== cosine || orbit !== cosine || (Math.abs(cosine) >= 0.2 && filtered !== cosine))
        throw new Error('Grazing filter changed the unfiltered light')
      if (cosine === 0) transition = lit
      if (i && (lit < Math.max(0, incidence[i - 4]) || lit > Math.max(0, incidence[i - 4]) + 0.01563))
        throw new Error('Discontinuous grazing light on regolith')
    }
    if (transition < 0.012 || transition > 0.035) throw new Error('Unresolved regolith lighting ' + transition)
    // A one-pixel pan changes which fragments share a 2x2 derivative quad.
    // A fixed patch of regolith must retain the same illumination.
    uniforms.uVariant.value = -9
    const first = read()
    uniforms.uShift.value.x = 1
    const pan = read()
    let flicker = 0
    for (let x = 0; x < size - 1; ++x) flicker = Math.max(flicker, Math.abs(pan[4 * x] - first[4 * (x + 1)]))
    if (flicker > 1e-5) throw new Error('Unstable regolith lighting during pan ' + flicker)
    const result = {
      checks: 4 * 5 + 8 * 2 + 18 + 2 * 4 + 3 * 5 + 5 + 3 * 4 + 2 + 7,
      cliffTexture,
      cliffs,
      textureTilt,
      stoneMean,
      stoneContrast,
      flicker,
      transition,
      stone,
      gullies,
      rays,
      hollows,
      plains,
      seam,
      minDifference,
      rotated,
      slopeError,
      wall,
      flat,
      ejecta,
      basalt,
      craters,
      near,
      small,
      tilt: [close[1], mid[1], distant[1]],
      ripples
    }
    if (!(near > 0.3 && small < near * 0.35 && small > near * 0.06))
      throw new Error('Distant aliasing ' + JSON.stringify({ near, small }))
    if (!(craters > 0.018 && craters < 0.06)) throw new Error('Regolith craters cover ' + craters)
    if (!(ejecta > 1.15 && ejecta < 2 && basalt > 0.18 && basalt < 0.82))
      throw new Error(`Material response to relief: ${JSON.stringify(result)}`)
    if (wall < 0.012 || flat > 1e-5) throw new Error(`Exposed strata: ${JSON.stringify(result)}`)
    if (seam > 0.02 || minDifference < 0.009 || rotated < 0.4 || slopeError > 0.12)
      throw new Error(`Terrain continuity / tangent orientation: ${JSON.stringify(result)}`)
    return result
  } finally {
    geometry.dispose()
    material.dispose()
    ridge.dispose()
    strata.dispose()
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
