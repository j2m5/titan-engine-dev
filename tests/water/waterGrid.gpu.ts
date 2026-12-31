import {
  DataTexture, Float32BufferAttribute, FloatType, Mesh, MeshBasicMaterial, NearestFilter, NoBlending,
  PerspectiveCamera, PlaneGeometry, Scene,
  ShaderMaterial, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { WaterShader } from '@/core/materials/shaders/WaterShader'
import type { Actor } from '@/core/models/Actor'
import { three } from '@/config/three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { createWaterGrid } from '@/core/renderables/Water/WaterGrid'
import { createWaterHeightTexture } from '@/core/renderables/Water/waterHeightTexture'
import { WATER_DETAIL_WRAP_METERS } from '@/core/materials/shaders/lib/chunks/waterOctavesMath'

// Actual three.js grid program on a body large enough to expose absolute-UV rounding.
export function checkWaterGrid() {
  const renderer = new WebGLRenderer({ antialias: false, logarithmicDepthBuffer: true })
  const errors: string[] = []
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    errors.push(gl.getProgramInfoLog(program) ?? '', gl.getShaderInfoLog(vertex) ?? '', gl.getShaderInfoLog(fragment) ?? '')
  }
  const width = 192, height = 96, radius = 6360000, meter = toThreeJSUnits(0.001)
  const target = new WebGLRenderTarget(width, height, { type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter })
  const camera = new PerspectiveCamera(60, width / height, 0.1 * meter, 500000 * meter)
  const scene = new Scene()
  renderer.setClearColor(0, 0)
  const model = {
    physicalObject: { getAttribute: () => radius / 1000 },
    renderingObject: { getAttribute: () => ({ waterLevelMeters: 0 }) }
  } as unknown as Actor
  const shader = new WaterShader(model)
  const material = new ShaderMaterial({
    uniforms: shader.uniforms, vertexShader: shader.vertexShader, fragmentShader: shader.fragmentShader,
    blending: NoBlending,
    defines: { USE_WATER_WAVES: '1', USE_WATER_DEPTH: '1', USE_WATER_HEIGHT: '1', USE_WATER_GRID: '1' }
  })
  const grid = new Mesh(createWaterGrid(radius), material)
  grid.frustumCulled = false
  scene.add(grid)
  const normal = new DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1)
  normal.needsUpdate = true
  const w = 8192, h = 4
  const map = { data: new Uint16Array(w * h), width: w, height: h, minMeters: -2048, maxMeters: 2047.9375 }
  for (let y = 0; y < h; ++y) map.data.fill(65535, y * w + w / 2, (y + 1) * w)
  const heights = createWaterHeightTexture(map)
  const u = material.uniforms
  const clouds = new DataTexture(new Uint8Array([255, 96, 32, 255]), 1, 1)
  clouds.needsUpdate = true
  material.defines.SCENE_CLOUD_NEAR = 1
  u.sceneCloudReflection = { value: clouds }
  u.sceneCloudReflectionRadius = { value: 0 }
  u.uWaterHeightSize.value.set(w, h)
  u.uWaterHeightMap.value = heights
  u.uWaterHeightDecode.value.set(2047.96875, 0.0625, 32767.5, 32767.5)
  u.uSlopeTexel.value.set(1 / w, 1 / h)
  u.uSlopeTexelMeters.value.set(2 * Math.PI * radius / w, Math.PI * radius / h)
  u.uWaterNormalMap.value = normal
  u.uWaterPixelAngle.value = 2 * Math.tan(Math.PI / 6) / height
  u.uWaterSwell.value = 0
  u.uFoamStrength.value = 0
  u.lightPosition.value.set(1, 0.6, 0.1).multiplyScalar(1000)
  u.uWaterGrid.value.set(1, 0, 0, radius)
  u.uWaterGridEast.value.set(0, 0, -1)
  u.uWaterGridCell.value.set(w / 2 - 1, h / 2 - 1, 0.5, 0.5)
  const period = WATER_DETAIL_WRAP_METERS
  u.uWaterGridOrigin.value.set(radius - Math.round(radius / period) * period, 0, 0)
  const look = (altitude: number, along: number) => {
    camera.position.set(altitude * meter, 0, 0)
    camera.up.set(0, 1, 0)
    camera.lookAt(0, along * meter, 0)
  }
  const read = () => {
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    if (errors.length) throw new Error(errors.join('\n'))
    const floats = new Float32Array(width * height * 4)
    renderer.readRenderTargetPixels(target, 0, 0, width, height, floats)
    if (!floats.every(Number.isFinite)) throw new Error('Nonfinite grid output')
    return floats
  }
  try {
    look(5, 0)
    const flat = read()
    const offset = (x: number) => 4 * (width * (height / 2) + x)
    if (flat[offset(0) + 3] < 0.5 || flat[offset(width - 1) + 3] > 0) throw new Error('Dry or wet side missing')
    // At 5 m altitude adjacent fragments span only 6 cm. Inspect the signed
    // column before coverage is applied, in metres relative to the shore.
    const original = shader.fragmentShader
    material.fragmentShader = original.replace('float depthMeters = clamp(column.x,',
      'gl_FragColor = vec4(column.xyz, 1.0); return; float depthMeters = clamp(column.x,')
    material.needsUpdate = true
    const columns = read()
    const step = 10 * Math.tan(Math.PI / 6) / height
    const grade = 4095.9375 * w / (2 * Math.PI * radius)
    let maxPositionError = 0
    for (let x = 0; x < width; ++x) {
      const expected = (width / 2 - x - 0.5) * step
      maxPositionError = Math.max(maxPositionError, Math.abs(columns[offset(x)] / grade - expected))
    }
    if (maxPositionError > 0.005) throw new Error(`Grid coast offset ${maxPositionError} m`)

    // A straight, gently shelving beach. Across a fixed depth there must be
    // broken fronts and clear patches, not an unbroken white contour.
    look(90, 0)
    u.uWaterHeightDecode.value.set(63.9990234375, 1 / 512, 32767.5, 32767.5)
    u.uFoamStrength.value = 1
    material.fragmentShader = original.replace('gl_FragColor = vec4(color, alpha);',
      'gl_FragColor = vec4(foam, baseColor.gb, alpha);')
    material.needsUpdate = true
    // Even without painted foam, the wet/dry boundary itself must advance
    // and recede on the 1:38 beach. A calm lake should stay at the datum.
    look(6, 0)
    const excursion = (strength: number) => {
      u.uWaterSwell.value = strength
      u.uFoamStrength.value = 0
      const edge: number[] = []
      for (let i = 0; i < 9; i++) {
        u.uTime.value = i * u.uFoamPeriod.value / 8
        const pixels = read()
        let x = width
        while (x > 0 && pixels[offset(x - 1) + 3] === 0) x--
        if (x === 0 || x === width) throw new Error('Unbounded shoreline')
        edge.push(x * step * 6 / 5)
      }
      return Math.max(...edge) - Math.min(...edge)
    }
    const swash = excursion(1)
    const stillLake = excursion(0.024)
    if (swash < 1.5 || swash > 8 || stillLake > 0.18) throw new Error(`Shoreline motion: ${swash} / ${stillLake}`)
    look(90, 0)
    u.uTime.value = 0
    u.uWaterSwell.value = 0
    u.uFoamStrength.value = 1
    const front = read()
    const samples = width / 2 * height
    let cover = 0, broken = 0
    for (let x = 0; x < width / 2; ++x) {
      let lo = 1, hi = 0
      for (let y = 0; y < height; ++y) {
        const f = front[4 * (y * width + x)]
        cover += f / samples
        lo = Math.min(lo, f)
        hi = Math.max(hi, f)
      }
      broken += (hi - lo) * 2 / width
    }
    if (broken < 0.18 || cover < 0.012 || cover > 0.30) throw new Error(`Surf coverage ${cover}, variation ${broken}`)
    u.uTime.value = 1.8
    const advanced = read()
    let animation = 0
    for (let i = 0; i < front.length; i += 4) animation += Math.abs(advanced[i] - front[i]) / samples
    if (animation < 0.02) throw new Error(`Static surf: ${animation}`)
    u.uFoamStrength.value = 0
    if (read().some((v, i) => i % 4 === 0 && v !== 0)) throw new Error('Foam present at zero strength')
    u.uWaterShallowColor.value.set(0x20ee55)
    const lagoon = read()
    const tint = lagoon[offset(60) + 1] - front[offset(60) + 1]
    if (tint < 0.1) throw new Error(`Shallows ignore the surface profile: ${tint}`)
    u.uTime.value = 0
    u.uWaterHeightDecode.value.set(2047.96875, 0.0625, 32767.5, 32767.5)

    // Look east across the sea at an escarpment. It is behind the sampled
    // water pixel, so the colour there can only change through reflection.
    material.fragmentShader = original
    material.needsUpdate = true
    // Move the coast a texel east in the DEM itself so both the relative
    // coordinates of the grid and the absolute shell UVs see the same coast.
    for (let y = 0; y < h; ++y) map.data[y * w + w / 2] = 0
    heights.needsUpdate = true
    u.uWaterRippleStrength.value = 0
    u.uWaterGlintGain.value = 0
    camera.position.set(9 * meter, 0, 0)
    camera.up.set(1, 0, 0)
    camera.lookAt(0, 0, -145 * meter)
    const reflected = read()
    // A conservative bound on terrain near the camera must skip reflection
    // over open ocean, including when a larger, global maximum exists.
    const maxHeight = u.uWaterReflectionCeiling.value
    u.uWaterReflectionCeiling.value = -1
    const noHeadland = read()
    u.uWaterReflectionCeiling.value = maxHeight
    const plane = new PlaneGeometry(meter * 90000, meter * 90000).rotateY(Math.PI / 2)
    const centre = Array(4).fill([radius * meter, 0, 0]).flat()
    plane.setAttribute('patchCenter', new Float32BufferAttribute(centre, 3))
    plane.setAttribute('detailOrigin', new Float32BufferAttribute(new Float32Array(12), 3))
    const shell = new Mesh(plane, material)
    // Flatten the same view to a remote patch. With zero waves the reflected
    // headland must persist at the hand-off, not turn to sky in one frame.
    grid.visible = false
    scene.add(shell)
    u.uWaterGrid.value.w = 0
    const distantCoast = read()
    const handoff = new Vector3().fromArray(distantCoast, offset(90)).distanceTo(
      new Vector3().fromArray(reflected, offset(90)))
    if (distantCoast[offset(90) + 3] < 0.95 || handoff > 0.008) throw new Error(`Coast reflection changed between meshes: ${handoff}`)
    grid.visible = true
    scene.remove(shell)
    u.uWaterGrid.value.w = radius
    map.data.fill(0)
    heights.needsUpdate = true
    const open = read()
    u.sceneCloudReflectionRadius.value = radius + 2800
    const cloudy = read()
    const cloudLight = cloudy[offset(90)] - open[offset(90)]
    if (cloudLight < 0.06) throw new Error(`Missing reflection from cloud image: ${cloudLight}`)
    u.sceneCloudReflectionRadius.value = 0
    const strength = (pixels: Float32Array) => new Vector3().fromArray(pixels, offset(90)).length()
    const oceanError = Math.abs(strength(noHeadland) - strength(open))
    if (oceanError > 0.0001) throw new Error(`Open-ocean reflection bound ignored: ${oceanError}`)
    const shoreContrast = 1 - strength(reflected) / strength(open)
    if (!(shoreContrast > 0.25 && shoreContrast < 1)) throw new Error(`Missing reflected coast: ${shoreContrast}`)

    // A perfectly still body should have the same colour at every projected
    // pixel size. This catches a switch of optical model during descent.
    look(9, 0)
    const fineAngle = u.uWaterPixelAngle.value
    const clear = read()
    u.uWaterPixelAngle.value = 6
    const distant = read()
    let colourShift = 0
    for (let i = 0; i < clear.length; ++i) colourShift = Math.max(colourShift, Math.abs(clear[i] - distant[i]))
    if (colourShift > 0.008) throw new Error(`Distant water colour discontinuity: ${colourShift}`)

    // A coarse land triangle can cross the surface even where the DEM is
    // unambiguously wet. Only a sub-pixel overlap may be corrected from orbit.
    const land = new Mesh(plane, new MeshBasicMaterial({ colorWrite: false }))
    land.renderOrder = -1
    // The D24 depth buffer cannot separate the sea from a bottom only
    // centimetres below it at the Solar System camera's logarithmic range.
    // Count holes on a fully wet strip and also require raised land to win.
    land.scale.setScalar(128 / 90000)
    scene.add(land)
    const oldFar = camera.far
    let shoreHoles = 0
    try {
      camera.far = three.camera.far
      camera.updateProjectionMatrix()
      look(6.8, 24)
      u.uWaterPixelAngle.value = fineAngle
      u.uWaterHeightDecode.value.x = 0.045
      land.position.x = -4 * meter
      const submerged = read()
      if (submerged[offset(width / 2) + 3] === 0) throw new Error('Missing open sea before depth test')
      land.position.x = -0.045 * meter
      const beach = read()
      // WebGL rows begin at the bottom. Keep the sky out of the count.
      for (let y = 0; y < 0.6 * height; y++) {
        for (let x = 0; x < width; x++) {
          if (beach[4 * (y * width + x) + 3] === 0) shoreHoles++
        }
      }
      if (shoreHoles > 0) throw new Error(`Dry pixels under the swash: ${shoreHoles}`)
      land.position.x = 3.5 * meter
      if (read()[offset(width / 2) + 3] > 0) throw new Error('Near water covered an occluder')
    } finally {
      scene.remove(land)
      land.scale.setScalar(1)
      camera.far = oldFar
      camera.updateProjectionMatrix()
      u.uWaterHeightDecode.value.x = 2047.96875
    }

    grid.visible = false
    scene.add(land, shell)
    u.uWaterGrid.value.w = 0
    u.uWaterPixelAngle.value = 0.0014
    try {
      const covered = (altitude: number, rise: number) => {
        look(altitude, 0)
        land.position.x = rise * meter
        return read()[offset(width / 2) + 3] < 0.5
      }
      if (covered(470000, 18)) throw new Error('Distant polygon punched a hole in the sea')
      if (!covered(470000, 230) || !covered(1500, 3)) throw new Error('Liquid covered a visible cliff')
    } finally {
      scene.remove(land, shell)
      plane.dispose()
      land.material.dispose()
      u.uWaterGrid.value.w = radius
      grid.visible = true
    }

    // The atmosphere later resolves sky and ground at pixel centres. Cover
    // the mixed MSAA row at the tangent without lifting the whole surface.
    camera.fov = 7
    camera.updateProjectionMatrix()
    u.uWaterPixelAngle.value = 2 * Math.tan(camera.fov * Math.PI / 360) / height
    const dip = Math.acos(radius / (radius + 13))
    look(13, 13 / Math.tan(dip))
    const horizon = read()
    const rim = horizon[offset(width / 2) + 3]
    if (rim <= 0.95 || horizon[offset(width / 2) + 8 * width + 3] !== 0)
      throw new Error(`Water silhouette coverage: ${rim}`)
    camera.fov = 60
    camera.updateProjectionMatrix()

    // The test normal map is constant. Short waves should have finite energy
    // without the large swell and should disappear in the distance.
    look(5, 0)
    u.uWaterRippleStrength.value = 1
    u.uWaterPixelAngle.value = fineAngle
    material.fragmentShader = original.replace('float oceanMu =',
      'gl_FragColor = vec4(oceanNormal, 1.0); return; float oceanMu =')
    material.needsUpdate = true
    const fine = read()
    let energy = 0
    for (let i = 0; i < fine.length; i += 4) {
      energy += (fine[i + 1] ** 2 + fine[i + 2] ** 2) / (width * height)
    }
    const ripple = Math.sqrt(energy)
    // A significant repeated slope at a fixed lag turns into a comb of
    // bright lines. Compare between 0.7 and 2.4 m on both screen axes.
    let correlation = 0
    for (const axis of [1, width]) {
      for (let lag = 12; lag <= 40; ++lag) {
        let power = 0, paired = 0
        for (let y = 0; y < height - (axis === width ? lag : 0); ++y) {
          for (let x = 0; x < width - (axis === 1 ? lag : 0); ++x) {
            const a = 4 * (y * width + x), b = a + 4 * axis * lag
            paired += fine[a + 1] * fine[b + 1] + fine[a + 2] * fine[b + 2]
            power += fine[a + 1] ** 2 + fine[a + 2] ** 2
          }
        }
        correlation = Math.max(correlation, Math.abs(paired / power))
      }
    }
    if (!(ripple > 0.013 && ripple < 0.16)) throw new Error(`Short wave slope RMS: ${ripple}`)
    // The projected caustic term is measured independently of specular flashes.
    material.fragmentShader = original.replace('float crestFoam =',
      'gl_FragColor = vec4(causticLight, 1.0); return; float crestFoam =')
    material.needsUpdate = true
    u.uWaterHeightDecode.value.x = 2.4
    const light = read()
    u.uTime.value = 0.9
    const drift = read()
    let caustics = 0
    for (let i = 0; i < light.length; i += 4) {
      caustics += Math.abs(light[i + 1] - drift[i + 1]) / (width * height)
    }
    if (!(caustics > 0.0007 && caustics < 0.08)) throw new Error(`Bottom light modulation: ${caustics}`)
    u.uTime.value = 0
    u.uWaterHeightDecode.value.x = 2047.96875
    if (read().some((v, i) => i % 4 !== 3 && v !== 0)) throw new Error('Caustics visible in deep water')
    u.uWaterGlintGain.value = 1

    // Isolate actual vertex motion by measuring distance to the projected surface.
    material.fragmentShader = original.replace('vec3 normal = normalize(vNormal);',
      `gl_FragColor = vec4(length(vViewPosition) / ${meter}, 0.0, 0.0, 1.0); return; vec3 normal = normalize(vNormal);`)
    material.needsUpdate = true
    look(7, 45)
    u.uWaterSwell.value = 1
    const first = read()
    u.uTime.value = 2.8
    const second = read()
    material.fragmentShader = original.replace('oceanPremul = mix(oceanPremul, oceanFoamLit, oceanFoam);',
      'gl_FragColor = vec4(oceanFoam, 0.0, 0.0, 1.0); return;')
    material.needsUpdate = true
    look(95, 0)
    u.uFoamStrength.value = 1
    let whitecaps = 0
    for (const time of [2.8, 6, 9.5]) {
      u.uTime.value = time
      const foam = read()
      for (let i = 0; i < foam.length; i += 4) whitecaps += foam[i] / (width * height * 3)
    }
    if (correlation > 0.35 || whitecaps < 0.0025 || whitecaps > 0.032)
      throw new Error(`Regular ripples or implausible whitecaps: ${correlation}, ${whitecaps}`)
    u.uWaterSwell.value = 0.024
    if (read().some((v, i) => i % 4 === 0 && v !== 0)) throw new Error('Breaking crests on a still lake')
    look(7, 45)
    u.uWaterSwell.value = 1
    u.uFoamStrength.value = 0
    u.uTime.value = 2.8
    let motion = 0
    for (let x = 0; x < width; ++x) motion += Math.abs(first[offset(x)] - second[offset(x)]) / width
    if (motion < 0.25) throw new Error(`Stationary wave geometry: ${motion}`)

    material.fragmentShader = original
    material.defines.WATER_REGION_COUNT = '1'
    material.uniforms.uWaterCaps = { value: [new Vector4(-1, 0, 0, 0.9)] }
    material.needsUpdate = true
    if (read().some((v, i) => i % 4 !== 3 && v > 0)) throw new Error('Water leaked outside the basin')
    material.uniforms.uWaterCaps.value[0].copy(new Vector4(1, 0, 0, 0.9))
    const lake = read()
    if (new Vector3().fromArray(lake, offset(48)).lengthSq() <= 0) throw new Error('Missing lake')

    // The DEM is a flat shelf 1 m below sea level. Only sub-cell shoals
    // can be reflected. Neither the local nor the global bound may hide them.
    look(650, 0)
    u.uWaterSwell.value = 0
    u.uShoreRelief.value.set(radius, 11)
    material.defines.USE_SHORE_RELIEF = 1
    material.fragmentShader = original.replace('void main() {', `void main() {
      vec3 skyProbe = vec3(0.0);
      float unused;
      float depthProbe = waterGridSample(vDetailPos * WATER_METERS_PER_UNIT, false, unused).x;
      float reflectedProbe = waterReflectTerrain(skyProbe, uWaterGrid.xyz, normalize(vec3(0.002, 0.0, -1.0)),
        vec3(1.0), vec3(1.0), vec3(1.0), depthProbe, 0.0, 650.0);
      gl_FragColor = vec4(depthProbe > 0.0 ? reflectedProbe : 0.0, 0.0, 0.0, 1.0);
      return;`)
    material.needsUpdate = true
    // All raw samples are zero, so changing the decode scale only changes the upper bound.
    u.uWaterHeightDecode.value.set(1, 0.002, 0, 0)
    u.uWaterReflectionCeiling.value = 150
    const full = read()
    const shoals = full.filter((v, i) => i % 4 === 0 && v > 0.5).length
    if (shoals < 100) throw new Error(`Missing reference shoal reflections: ${shoals}`)
    for (const local of [true, false]) {
      u.uWaterReflectionCeiling.value = local ? -0.5 : 150
      u.uWaterHeightDecode.value.y = local ? 0.002 : 0
      if (read().some((v, i) => i % 4 === 0 && Math.abs(v - full[i]) > 1e-5))
        throw new Error(`${local ? 'Local' : 'Global'} DEM bound clipped a raised shoal`)
    }
    return { maxPositionError, motion, cover, broken, animation, tint, shoreContrast, oceanError, colourShift, ripple, caustics, rim, cloudLight, correlation, whitecaps, swash, stillLake, shoreHoles, handoff, shoals }
  } finally {
    renderer.setRenderTarget(null)
    grid.geometry.dispose()
    material.dispose()
    heights.dispose()
    normal.dispose()
    clouds.dispose()
    target.dispose()
    renderer.dispose()
  }
}
