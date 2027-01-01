import '@/core/framework/TitanThree'
import {
  DataTexture, LinearMipmapLinearFilter, Mesh, OrthographicCamera, PlaneGeometry, RepeatWrapping, Scene, ShaderMaterial,
  Uniform, Vector3, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { planetSurfaceDiffuse, planetSurfaceDirectGain } from '@/core/materials/shaders/lib/chunks/PlanetSurfaceCommon'
import { terrainUvFunctions } from '@/core/materials/shaders/lib/chunks/TerrainUv'
import { impactPlacement } from '@/core/materials/shaders/lib/chunks/TerrainOrbitalImpacts'
import { proceduralDiffuseVertex, proceduralStyleChunk } from '@/core/materials/shaders/lib/chunks/ProceduralSurface'
import { terrainProceduralFunctions, surfaceWeatheringFunctions } from '@/core/materials/shaders/lib/chunks/TerrainProcedural'
import { Actor } from '@/core/models/Actor'
import { ProceduralSurfaceGenerator } from '@/core/services/ProceduralSurfaceGenerator'
import { resourceStorage } from '@/core/services/ResourceStorage'
import { LANDFORM_ID, type Landform } from '@/core/terrain/landformProfiles'
import { terrainDataOf } from '@/core/terrain/terrainClassPresets'
import { midbandParamsOf } from '@/core/terrain/midbandParams'
import { BASIN_HEIGHT_RANGE, basinBands, sampleBasins } from '@/core/terrain/proceduralBasins'

/** Compare the real sRGB render target (linear alpha) to the basin field
 * that displaces the mesh. Sampling the seam on both sides catches a flip
 * or a change to the longitude convention as well as a mismatched seed. */
export function checkProceduralSurface(fullCatalog = false) {
  const renderer = new WebGLRenderer()
  const generator = new ProceduralSurfaceGenerator(renderer)
  const previous = new WebGLRenderTarget(1, 1)
  renderer.setRenderTarget(previous)
  const actors = fullCatalog
    ? Actor.all().all().filter((actor) => terrainDataOf(actor).proceduralSurface)
    : [Actor.find(99)!, Actor.find(151)!]
  const rows = []
  try {
    if (!actors.length) throw new Error('Empty procedural catalog')
    // Limit live targets even when every body in a batch needs a 4K texture.
    for (let first = 0; first < actors.length; first += 4) {
      const group = actors.slice(first, first + 4)
      generator.prepare(group)
      const pending = renderer.info.programs?.[0]
      if (renderer.getRenderTarget() !== previous || (renderer.extensions.has('KHR_parallel_shader_compile') && !pending))
        throw new Error('Surface warmup leaked a target or skipped the program')
      for (const actor of group) {
        const target = resourceStorage.getTexture(generator.ensureDiffuse(actor))?.renderTarget
        if (!(target instanceof WebGLRenderTarget) || renderer.getRenderTarget() !== previous)
          throw new Error('Missing generated surface or leaked framebuffer')
        if (pending && (renderer.info.programs?.length !== 1 || renderer.info.programs[0] !== pending))
          throw new Error('The render target missed the prepared shader program')
        rows.push(inspectSurface(renderer, target, actor))
      }
      generator.dispose()
    }
    checkSurfaceFootprint(renderer)
    checkRockDetail(renderer)
    return rows
  } finally {
    renderer.setRenderTarget(null)
    previous.dispose()
    generator.dispose()
    renderer.dispose()
  }
}

/** Colour-code the mip levels. The same angular footprint should keep the
 * same detail at both poles and at the equator, even astride the UV seam. */
function checkSurfaceFootprint(renderer: WebGLRenderer): void {
  const width = 512
  const mipmaps = Array.from({ length: 10 }, (_, level) => {
    const w = width >> level, h = Math.max(1, w >> 1)
    const data = new Uint8Array(w * h * 4).fill(24 + level * 24)
    // At the pole, a footprint spanning all longitudes averages this wave to 128.
    for (let i = 0; i < w * h; i++)
      data[4 * i + 1] = Math.round(128 + 100 * Math.cos(2 * Math.PI * (i + 0.5) / w))
    return { width: w, height: h, data }
  })
  const map = new DataTexture(mipmaps[0].data, width, width / 2)
  map.mipmaps = mipmaps
  map.wrapS = RepeatWrapping
  map.minFilter = LinearMipmapLinearFilter
  map.needsUpdate = true
  const uniforms = {
    diffuseMap: new Uniform(map), uDiffuseCorrection: new Uniform(new Vector3()),
    uAxis: new Uniform(new Vector3()), uStep: new Uniform(0)
  }
  const material = new ShaderMaterial({
    defines: { USE_BASIN_RELIEF: 1 }, uniforms,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D diffuseMap;
      uniform vec3 uDiffuseCorrection, uAxis;
      uniform float uStep;
      ${terrainUvFunctions}
      void main() {
        vec2 p = (gl_FragCoord.xy - 2.4) * uStep;
        vec3 east = vec3(0.0, 0.0, 1.0);
        vec3 vLocalDir = uAxis + p.x * east + p.y * cross(uAxis, east);
        vec2 uv = terrainUv(normalize(vLocalDir));
        ${planetSurfaceDiffuse}
        gl_FragColor = vec4(diffuseSample, 1.0);
      }
    `
  })
  const scene = new Scene(), camera = new OrthographicCamera()
  const geometry = new PlaneGeometry(2, 2), target = new WebGLRenderTarget(4, 4)
  const previous = renderer.getRenderTarget()
  scene.add(new Mesh(geometry, material))
  const pixel = new Uint8Array(4)
  try {
    renderer.setRenderTarget(target)
    for (const y of [0, 1, -1]) {
      uniforms.uAxis.value.set(y === 0 ? -1 : 0, y, 0)
      for (const level of [0, 2, 3]) {
        uniforms.uStep.value = 2 * Math.PI * 2 ** level / width
        renderer.render(scene, camera)
        renderer.readRenderTargetPixels(target, 2, 2, 1, 1, pixel)
        if (Math.abs(pixel[0] - (24 + 24 * level)) > 2)
          throw new Error(`Procedural albedo at y=${y}: expected mip ${level}, got ${pixel[0] / 24 - 1}`)
        if (y && Math.abs(pixel[1] - 128) > 3)
          throw new Error(`Polar footprint depends on longitude at y=${y}, mip ${level}: ${pixel[1]}`)
      }
    }
  } finally {
    renderer.setRenderTarget(previous)
    target.dispose(); geometry.dispose(); map.dispose(); material.dispose()
  }
}

function inspectSurface(renderer: WebGLRenderer, target: WebGLRenderTarget, actor: Actor) {
  const id = actor.getAttribute('id')!
  let samples = 0
  const { width, height } = target
  const pixels = new Uint8Array(width * height * 4)
  renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
  const params = midbandParamsOf(actor)
  const bands = basinBands(params.basinSeed!, params.landform, params.surfaceAge)
  const d = new Vector3(), g = new Vector3(), sum = new Vector3()
  let maxError = 0, hits = 0, seam = 0, interior = 0, high = 0
  // Radial profile of the young basin on Korriban VII, sampled in
  // body directions so a polar crater isn't stretched in longitude.
  const center = new Vector3(-0.02777511, -0.80260934, 0.59585803)
  let floor = 0, rim = 0, nFloor = 0, nRim = 0
  for (let y = 0; y < height; ++y) {
    const a = Math.PI * ((y + 0.5) / height - 0.5)
    const sin = Math.sin(a), cos = Math.cos(a)
    const direction = (x: number) => {
      const phi = 2 * Math.PI * (x + 0.5) / width
      return d.set(-Math.cos(phi) * cos, sin, Math.sin(phi) * cos)
    }
    const pixel = (x: number) => pixels[4 * (y * width + x) + 1]
    seam += Math.abs(pixel(0) - pixel(width - 1))
    interior += Math.abs(pixel(9) - pixel(10))
    for (let x = 1; x < width - 1; x += 8)
      high += Math.abs(2 * pixel(x) - pixel(x - 1) - pixel(x + 1))
    if (id === 99 && Math.abs(center.y - sin) < 0.06) {
      for (let x = 0; x < width; ++x) {
        const r = direction(x).distanceTo(center) / 0.04821695
        if (r > 0.29 && r < 0.66) {
          floor += pixel(x)
          ++nFloor
        }
        if (r > 0.86 && r < 1.09) {
          rim += pixel(x)
          ++nRim
        }
      }
    }
    if (y % 3) continue
    for (let x = 0; x < width; x += 17) {
      ++samples
      const h = sampleBasins(bands, direction(x), 0, g, sum)
      const alpha = pixels[4 * (y * width + x) + 3]
      maxError = Math.max(maxError, Math.abs(alpha - (128 + 255 * h / BASIN_HEIGHT_RANGE)))
      if (h < -0.00006) ++hits
    }
  }
  high *= 8 / (width * height)
  // About 28 sRGB levels across the resolved rim versus 14 with
  // the generic small-crater profile. Allow for GPU quantisation.
  if (id === 99 && !(rim / nRim - floor / nFloor > 24))
    throw new Error(`Insufficient fresh rim contrast: ${rim / nRim} against ${floor / nFloor}`)
  if (maxError > 1 || hits < 20) throw new Error(`Basin mismatch on ${id}: ${maxError} bytes, ${hits} pits`)
  if (seam > 2 * interior + height) throw new Error(`Albedo seam on ${id}: ${seam} vs ${interior}`)
  if (high < 1.6) throw new Error(`Missing fine albedo detail on ${id}: ${high}`)
  return { id, width, height, samples, maxError, hits, high, seam: seam / height }
}

/** Keep the underlying albedo and macro slope constant. At a footprint
 * narrower than one baked texel, measure both components of the normal.
 * Render the same rays at two resolutions to catch screen-locked detail. */
function checkRockDetail(renderer: WebGLRenderer): void {
  const size = 96
  const scene = new Scene(), camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const geometry = new PlaneGeometry(2, 2)
  const uniforms = {
    uFieldOffset: new Uniform(new Vector3(12.58, -63.62, 33.25)),
    uSurfaceType: new Uniform<number>(LANDFORM_ID.impact),
    uAlbedoNoise: new Uniform(0.35),
    uSand: new Uniform(false),
    uShift: new Uniform(new Vector3()),
    uNear: new Uniform(false),
    uSpan: new Uniform(0.0144),
    uPixel: new Uniform(0.00015)
  }
  const material = new ShaderMaterial({
    defines: { USE_BASIN_RELIEF: 1 },
    vertexShader: proceduralDiffuseVertex,
    fragmentShader: `
      varying vec2 vUv;
      uniform float uPixel, uSpan;
      uniform vec3 uShift;
      uniform bool uNear;
      uniform vec3 uFieldOffset;
      ${proceduralStyleChunk}
      ${impactPlacement}
      ${terrainProceduralFunctions}
      ${surfaceWeatheringFunctions}
      void main() {
        vec3 up = normalize(vec3(1.0, (vUv - 0.5) * uSpan));
        vec3 n = up, color = vec3(0.45);
        applyProceduralRock(n, color, up, 0.04, uPixel);
        float occlusion = 1.0, uTerrainOcclusionDirect = 0.0, cloudShadow = 1.0;
        if (uNear) {
          vec3 tile = uShift + vec3(0.13, (vUv - 0.5) * 5.0);
          vec3 g = vec3(0.0);
          surfaceWear(g, color, occlusion, tile, uPixel, 0.05, 1.0, 0.21, 0.18,
                      vec4(0.07), vec4(0.09), vec4(0.17));
          gl_FragColor = vec4(0.5 + g.yz, color.g, occlusion);
          return;
        }
        float sunElevation = vUv.x - 0.25;
        ${planetSurfaceDirectGain}
        gl_FragColor = vec4(0.5 + n.yz, color.g, directGain);
      }
    `,
    uniforms
  })
  const target = new WebGLRenderTarget(size, size)
  const previous = renderer.getRenderTarget()
  scene.add(new Mesh(geometry, material))
  function read(width: number, pixel = 0.0144 / width) {
    uniforms.uPixel.value = pixel
    target.setSize(width, width)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    const pixels = new Uint8Array(width * width * 4)
    renderer.readRenderTargetPixels(target, 0, 0, width, width, pixels)
    return pixels
  }
  try {
    for (const profile of Object.values(LANDFORM_ID)) {
      if (profile === LANDFORM_ID.none) continue
      uniforms.uSand.value = profile === LANDFORM_ID.aeolian
      uniforms.uSurfaceType.value = profile
      const a = read(size), b = read(2 * size)
      // Even if a local facet faces the light, it must not shine far
      // beyond the horizon. Keep full illumination on the day side.
      if (a[3] !== 0 || a[size + 3] < 2 || a[size + 3] > 64 || a[3 * size + 3] !== 255)
        throw new Error('Unfiltered direct light at the terminator')
      for (const footprint of [0.00000005, 0.02]) {
        const far = read(size, footprint)
        for (let k = 0; k < far.length; k += 4) {
          if (Math.abs(far[k] - 127.5) > 2.5 || Math.abs(far[k + 1] - 127.5) > 2.5 || Math.abs(far[k + 2] - 115) > 1)
            throw new Error(`Profile ${profile} leaks medium detail at footprint ${footprint}`)
        }
      }
      let fine = 0, diff = 0, tone = 0
      for (let y = 0; y < size; ++y) {
        for (let x = 1; x < size - 1; ++x) {
          const i = 4 * (y * size + x), j = 8 * (y * 2 * size + x)
          for (let c = 0; c < 2; ++c) {
            const k = j + c, m = k + 8 * size
            const avg = (b[k] + b[k + 4] + b[m] + b[m + 4]) * 0.25
            fine += Math.abs(2 * a[i + c] - a[i - 4 + c] - a[i + 4 + c])
            diff += Math.abs(a[i + c] - avg)
          }
          tone += Math.abs(a[i + 2] - a[i - 2])
        }
      }
      const n = size * (size - 2)
      if (fine < 2 * n || tone < 0.3 * n || diff > 10 * n) {
        throw new Error(`Profile ${profile} detail, tone, LOD mismatch: ${fine / n}, ${tone / n}, ${diff / n}`)
      }
    }

    // Keep the seed and palette identical. Material differences should
    // survive even in a region without any crater deposition.
    uniforms.uSpan.value = 0.12
    function region(profile: Landform, sand = false) {
      uniforms.uSurfaceType.value = LANDFORM_ID[profile]
      uniforms.uSand.value = sand
      return read(size, uniforms.uSpan.value / size)
    }
    function compare(a: Uint8Array, b: Uint8Array, type: string) {
      let diff = 0
      for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i])
      if (diff / a.length < 0.75) throw new Error(`Insufficient profile separation for ${type}: ${diff / a.length}`)
    }
    const impact = region('impact')
    compare(impact, region('eroded'), 'rock / eroded')
    compare(impact, region('impact', true), 'rock / sand')
    compare(region('ice-ridges'), region('ice-faults'), 'ice ridges / faults')
    compare(region('ice-plains'), region('ice-pits'), 'ice plains / pits')

    // The full [0, 1] control affects pigmentation only. A non-zero floor
    // or early saturation would make the parameter useless to new worlds.
    uniforms.uAlbedoNoise.value = 0
    const plain = region('impact')
    uniforms.uAlbedoNoise.value = 1
    const strong = region('impact')
    let response = 0
    for (let i = 0; i < plain.length; i += 4) {
      if (plain[i] !== strong[i] || plain[i + 1] !== strong[i + 1] || Math.abs(plain[i + 2] - 115) > 1)
        throw new Error('Albedo control changed the slope or left residual colour')
      response += Math.abs(impact[i + 2] - strong[i + 2])
    }
    if (response < 0.4 * size * size) throw new Error('Albedo control saturates at the default setting')
    // Adjacent patches reconstruct the same point with different, wrapped
    // detail origins. Compare the normals, colour and occlusion at that join.
    uniforms.uNear.value = true
    uniforms.uAlbedoNoise.value = 0.35
    for (const type of ['rock', 'ice', 'sand', 'lava']) {
      uniforms.uSurfaceType.value = LANDFORM_ID[type === 'ice' ? 'ice-ridges' : type === 'lava' ? 'volcanic' : 'impact']
      uniforms.uSand.value = type === 'sand'
      uniforms.uShift.value.set(0, 0, 0)
      const close = read(size, 0.12)
      uniforms.uShift.value.set(-1024, 1024, 1024)
      const wrapped = read(size, 0.12)
      const far = read(size, 28)
      let difference = 0, strength = 0
      for (let i = 0; i < close.length; i++) {
        const neutral = i % 4 === 3 ? 255 : i % 4 === 2 ? 115 : 127.5
        if (Math.abs(far[i] - neutral) > 1) throw new Error('Unfiltered local relief')
        difference += Math.abs(close[i] - wrapped[i])
        strength += Math.abs(close[i] - neutral)
      }
      if (difference > 0.28 * close.length || strength < 0.72 * close.length)
        throw new Error(`${type} wrap mismatch or missing relief: ${difference / close.length}, ${strength / close.length}`)
    }
  } finally {
    renderer.setRenderTarget(previous)
    target.dispose()
    geometry.dispose()
    material.dispose()
  }
}
