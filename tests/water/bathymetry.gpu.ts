import {
  Camera, DataTexture, FloatType, Mesh, NoBlending, PlaneGeometry, RGBAFormat, Scene,
  ShaderMaterial, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget
} from 'three'
import { Actor } from '@/core/models/Actor'
import { BEDROCK_STEP_RADIANS } from '@/core/terrain/cubeSphere'
import { LandformField } from '@/core/terrain/landformField'
import { midbandParamsOf } from '@/core/terrain/midbandParams'
import { waterBathymetryFunctions } from '@/core/materials/shaders/lib/chunks/WaterBathymetry'
import { createWaterHeightTexture } from '@/core/renderables/Water/waterHeightTexture'
import { type HeightMapData, rowMeanRaw } from '@/core/terrain/heightMapFormat'

function direction(u: number, v: number): Vector3 {
  const lon = u * Math.PI * 2
  const lat = (v - 0.5) * Math.PI
  return new Vector3(-Math.cos(lon) * Math.cos(lat), Math.sin(lat), Math.sin(lon) * Math.cos(lat))
}

/** One float pixel per location, including native maps that span several texture array layers. */
export function readWaterColumns(
  renderer: WebGLRenderer, map: HeightMapData, level: number, radius: number, uv: number[], coverageSpan?: number,
  searchMeters = 100000, shoreRelief = 0
): Float32Array {
  const size = Math.min(512, uv.length / 2)
  const rows = Math.ceil(uv.length / (2 * size))
  // Match vLocalDir in the water shader. Rebuilding the direction from
  // rounded UVs adds several metres of error on a 6100 km sphere.
  const inputRows = shoreRelief ? 2 * rows : rows
  const input = new Float32Array(size * inputRows * 4)
  for (let i = 0; i < uv.length; i += 2) {
    input[i * 2] = uv[i]
    input[i * 2 + 1] = uv[i + 1]
    if (shoreRelief) direction(uv[i], uv[i + 1]).toArray(input, size * rows * 4 + i * 2)
  }
  const locations = new DataTexture(input, size, inputRows, RGBAFormat, FloatType)
  locations.needsUpdate = true
  const heights = createWaterHeightTexture(map)
  const target = new WebGLRenderTarget(size, rows, { type: FloatType, depthBuffer: false })
  const geometry = new PlaneGeometry(2, 2)
  const material = new ShaderMaterial({
    defines: shoreRelief ? { USE_SHORE_RELIEF: 1 } : {},
    uniforms: {
      uShoreRelief: { value: new Vector2(radius, shoreRelief) },
      locations: { value: locations },
      coverageSpan: { value: coverageSpan ?? -1 },
      searchMeters: { value: searchMeters },
      texelMeters: { value: new Vector2(2 * Math.PI * radius / map.width, Math.PI * radius / map.height) },
      uWaterHeightMap: { value: heights },
      uWaterHeightSize: { value: new Vector2(map.width, map.height) },
      uWaterHeightDecode: { value: new Vector4(level - map.minMeters, (map.maxMeters - map.minMeters) / 65535,
        rowMeanRaw(map, 0), rowMeanRaw(map, map.height - 1)) }
    },
    blending: NoBlending, depthTest: false, depthWrite: false,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D locations;
      uniform vec2 texelMeters;
      uniform float coverageSpan;
      uniform float searchMeters;
      ${waterBathymetryFunctions}
      void main() {
        vec2 uv = texelFetch(locations, ivec2(gl_FragCoord.xy), 0).xy;
        float minCellDepth;
        vec3 column = waterColumnAndSlope(uv, true, minCellDepth);
        #ifdef USE_SHORE_RELIEF
          ivec2 offset = ivec2(0, textureSize(locations, 0).y / 2);
          vec3 up = normalize(texelFetch(locations, ivec2(gl_FragCoord.xy) + offset, 0).xyz);
          waterShoreRelief(up, column, minCellDepth);
        #endif
        float dist = waterShoreDistance(uv, column, minCellDepth, texelMeters * vec2(sin(3.14159265 * uv.y), 1.0), searchMeters);
        gl_FragColor = vec4(column.x, dist, column.y, coverageSpan >= 0.0 ? waterCoastCoverage(column.x, coverageSpan) : column.z);
      }
    `
  })
  try {
    const scene = new Scene()
    scene.add(new Mesh(geometry, material))
    renderer.setRenderTarget(target)
    renderer.render(scene, new Camera())
    const result = new Float32Array(size * rows * 4)
    renderer.readRenderTargetPixels(target, 0, 0, size, rows, result)
    return result
  } finally {
    renderer.setRenderTarget(null)
    geometry.dispose()
    material.dispose()
    target.dispose()
    heights.dispose()
    locations.dispose()
  }
}

function checkCoastalRelief(renderer: WebGLRenderer): void {
  const params = midbandParamsOf(Actor.find(83)!)
  const radius = 6100000
  const level = params.waterLevelMeters!
  const shore = new LandformField(params, radius, radius * BEDROCK_STEP_RADIANS)
  const map = { width: 16, height: 8, minMeters: level, maxMeters: level, data: new Uint16Array(128) }
  const points = [0, 0.5, 1, 0.5]
  for (let i = 0; i < 128; i++) points.push(Math.fround(i / 128), Math.fround(0.5 + 0.47 * Math.cos(i * 2.7)))
  const data = readWaterColumns(renderer, map, level, radius, points, undefined, 60, params.shoreReliefMeters)
  let maxDepth = 0, maxSlope = 0
  for (let i = 0; i < points.length; i += 2) {
    const p = direction(points[i], points[i + 1])
    const sample = { heightMeters: 0, tiltE: 0, tiltN: 0, envelope: 0, octaveWeightSum: 0 }
    shore.addSample(p, level, 0, 0, sample, true, 0, 0, 0, 0)
    const pitch = Math.PI * radius / map.height
    const east = data[i * 2 + 2] / (pitch * Math.hypot(p.x, p.z))
    const north = -data[i * 2 + 3] / pitch
    maxDepth = Math.max(maxDepth, Math.abs(data[i * 2] + sample.heightMeters))
    maxSlope = Math.max(maxSlope, Math.hypot(east - sample.tiltE, north - sample.tiltN))
  }
  if (!(maxDepth < 0.09 && maxSlope < 0.002)) {
    throw new Error(`Coast: Δdepth ${maxDepth} m, Δslope ${maxSlope}`)
  }
}

export function checkWaterBathymetry(): unknown {
  const r = new WebGLRenderer()
  try {
    checkCoastalRelief(r)
    const row = [700, 900, 1100, 1300, 1300, 1100, 900, 700]
    const map = { width: 8, height: 4, minMeters: -1200, maxMeters: 64335, data: new Uint16Array([...row, ...row, ...row, ...row]) }
    const radius = 400 * 8 / (2 * Math.PI)
    const read = (uv: number[]) => readWaterColumns(r, map, -200, radius, uv, undefined, 600)
    const cases = [
      { uv: [2 / 8, 0.5], depth: 0, distance: 0 },
      { uv: [6 / 8, 0.5], depth: 0, distance: 0 },
      { uv: [1.75 / 8, 0.5], depth: 50, distance: 100 },
      { uv: [6.25 / 8, 0.5], depth: 50, distance: 100 },
      { uv: [0, 0.5], depth: 300, distance: 600 },
      { uv: [1, 0.5], depth: 300, distance: 600 },
      { uv: [0.25, 1], depth: 0, distance: 600 },
      { uv: [0.75, 0], depth: 0, distance: 600 }
    ]
    const pixels = read(cases.flatMap(sample => sample.uv))
    for (const [i, { depth, distance }] of cases.entries()) {
      if (Math.abs(pixels[4 * i] - depth) > 0.001 || Math.abs(pixels[4 * i + 1] - distance) > 0.01) {
        throw new Error(`Water sample ${i}: expected ${depth}m / ${distance}m, got ${pixels.slice(i * 4, i * 4 + 2)}`)
      }
    }
    const edge = readWaterColumns(r, map, -200, radius, [1.75 / 8, 0.5, 2 / 8, 0.5, 2.25 / 8, 0.5], 200)
    if (edge[3] !== 0.75 || edge[7] !== 0.5 || edge[11] !== 0.25) throw new Error(`Shoreline pixel coverage: ${edge}`)
    // A north/south ramp tests row orientation and both components of the bilinear derivative.
    for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) map.data[y * 8 + x] += y * (10 + x)
    const slope = read([2 / 8, 0.5])
    if (slope[0] !== -17.25 || slope[2] !== 201.5 || slope[3] !== 11.5) throw new Error(`Water slope: ${slope}`)
    const pole = read([0, 1, 0.63, 1, 0.9, 0, 0.21, 0])
    if (pole[0] !== 0 || pole[4] !== 0 || pole[8] !== -40.5 || pole[12] !== -40.5) throw new Error(`Polar height: ${pole}`)
    for (let y = 0; y < 4; y++) map.data.set([700, 900, 950, 1300, 1300, 950, 900, 700], y * 8)
    const join = read([(2.5 - 0.0001) / 8, 0.5, (2.5 + 0.0001) / 8, 0.5])
    // The next segment rises from 950 to 1300. The level 1000 is 1/7 of its 400 m span away.
    const toContour = 400 / 7
    if (Math.abs(join[1] - toContour) > 0.15 || Math.abs(join[5] - toContour) > 0.15) throw new Error(`Foam distance jumps at cell edge: ${join}`)
    // The centred slope predicts the coast beyond 80 m, but the next cell steepens immediately.
    for (let y = 0; y < 4; y++) map.data.set([700, 950, 950, 1300, 1300, 950, 950, 700], y * 8)
    const steepBeach = readWaterColumns(r, map, -200, radius, [2.5 / 8, 0.5], undefined, 80)
    if (Math.abs(steepBeach[1] - toContour) > 0.1) throw new Error(`Missing steep beach within 80 m: ${steepBeach[1]}`)
    // At the centre of a level shelf there is no uphill direction. The next cell still meets land.
    for (let y = 0; y < 4; y++) map.data.set([750, 950, 950, 950, 1350, 750, 750, 750], y * 8)
    const shelf = readWaterColumns(r, map, -200, radius, [2.5 / 8, 0.5], undefined, 500)
    if (Math.abs(shelf[1] - 450) > 0.1) throw new Error(`Missing coast beside a flat shelf: ${shelf[1]}`)
    for (let y = 0; y < 4; y++) map.data.fill([700, 900, 950, 1300][y], y * 8, (y + 1) * 8)
    const rowJoin = read([0.3, 1 - (2.5 - 0.0001) / 4, 0.3, 1 - (2.5 + 0.0001) / 4])
    if (Math.abs(rowJoin[1] - toContour) > 0.15 || Math.abs(rowJoin[5] - toContour) > 0.15) throw new Error(`Foam distance jumps at row edge: ${rowJoin}`)
    // A submerged ridge can have exactly the slope of a beach. Its highest
    // texel is still 10 m under water, including across the longitude seam.
    for (let y = 0; y < 4; y++) map.data.set([990, 980, 600, 300, 350, 650, 970, 980], y * 8)
    const offshore = readWaterColumns(r, map, -200, radius, [1.5 / 8, 0.5, 6.5 / 8, 0.5, 0, 0.5], undefined, 1000)
    for (const i of [1, 5, 9]) {
      if (offshore[i] < 1000) throw new Error(`Shore foam on an entirely submerged ridge: ${offshore[i]} m`)
    }
    // The same point has a real coast across the next texel, on the other
    // side of the wrap. The centre/adjacent wet texels alone cannot show it.
    for (let y = 0; y < 4; y++) map.data.set([960, 940, 920, 900, 880, 920, 1000, 980], y * 8)
    const acrossWrap = readWaterColumns(r, map, -200, radius, [0.5 / 8, 0.5], undefined, 1000)
    if (Math.abs(acrossWrap[1] - 800) > 1) throw new Error(`Missing real shoreline across wrap: ${acrossWrap[1]} m`)
    // Along this diagonal the endpoints AND midpoint are underwater. The bed
    // reaches sea level twice between the start and midpoint of the same cell.
    const bar = { ...map, width: 10, height: 5, data: new Uint16Array(50).fill(800) }
    bar.data[2 * bar.width + 3] = bar.data[3 * bar.width + 2] = 1500
    bar.data[3 * bar.width + 3] = 0
    const diagonal = readWaterColumns(r, bar, -200, 400 * bar.width / (2 * Math.PI), [2.5 / bar.width, 0.5], undefined, 570)
    // Signed depth across one 400 m × 400 m cell is 200 - 1400t + 2200t².
    const barDistance = 400 * Math.SQRT2 * (1400 - Math.sqrt(200000)) / 4400
    if (Math.abs(diagonal[1] - barDistance) > 0.1) throw new Error(`Missed the near edge of a sandbar: ${diagonal[1]} m`)
    const probes = [pixels, edge, slope, pole, join, steepBeach, shelf, rowJoin, offshore, acrossWrap, diagonal]
    return { samples: probes.reduce((count, values) => count + values.length / 4, 0),
      eastDistanceMeters: pixels[9], westDistanceMeters: pixels[13], steepBeachMeters: steepBeach[1],
      flatShelfMeters: shelf[1], sandbarMeters: diagonal[1],
      slope: Array.from(slope), cellEdgeDistanceMeters: [join[1], join[5], rowJoin[1], rowJoin[5]] }
  } finally {
    r.dispose()
  }
}
