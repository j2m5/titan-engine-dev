import type { ShaderMaterial } from 'three'
import { glslFloat } from '@/core/materials/shaders/lib/chunks/WaterGlint'
import { sampleOceanSurface } from '@/core/materials/shaders/lib/chunks/waterOceanMath'
import type { Vec3 } from '@/core/materials/shaders/lib/chunks/waterOctavesMath'

/** Compare the real fragment shader with the CPU across packet boundaries and filter scales. */
export function checkWavePackets(material: ShaderMaterial, read: () => Float32Array, height: number) {
  const fixtures: { p: Vec3; up: Vec3; time: number; dx: Vec3; dy: Vec3 }[] = [
    { p: [0, 0, 0], up: [0, 1, 0], time: 0, dx: [0.01, 0, 0], dy: [0, 0, 0.01] },
    { p: [137.25, -412.75, 936.125], up: [0, -1, 0], time: 3.7, dx: [1, 0, 0], dy: [0, 0, 1] },
    { p: [-40822.75, -412.75, 936.125], up: [0, -1, 0], time: 3.7, dx: [1, 0, 0], dy: [0, 0, 1] },
    { p: [320, 640, -10.25], up: [0.6, 0, 0.8], time: 38, dx: [8, 0, -6], dy: [0, 4, 0] },
    { p: [-640, 55.2, 40959.9], up: [0, 0, 1], time: 100.1, dx: [900, 0, 0], dy: [0, 1100, 0] }
  ]
  const expected = fixtures.map(({ p, up, time, dx, dy }) => sampleOceanSurface(p, up, time, 0, 1, { dx, dy }))
  const vec = (v: Vec3) => `vec3(${v.map(glslFloat).join(',')})`
  const choices = fixtures.map(({ p, up, time, dx, dy }, i) =>
    `case ${i}: packet = waterOceanSurface(${vec(p)}, ${vec(up)}, ${glslFloat(time)}, ${vec(dx)}, ${vec(dy)}, 1.0); break;`
  ).join('\n')
  const original = material.fragmentShader
  const output = 'gl_FragColor = vec4(color, alpha);'
  if (!original.includes(output)) throw new Error('Missing water fragment output')
  let maxError = 0
  try {
    for (const slopes of [true, false]) {
      const counts = fixtures.map(() => 0)
      material.fragmentShader = original.replace(output, `
        WaterOceanSurface packet;
        switch (int(gl_FragCoord.x) % ${fixtures.length}) { ${choices} }
        gl_FragColor = ${slopes ? 'vec4(packet.height, packet.gradient) + vec4(4.0)' : 'vec4(packet.crest, packet.variance, 0.0, 1.0)'};
        return;`)
      material.needsUpdate = true
      const pixels = read()
      const width = pixels.length / (height * 4)
      const values = expected.map(wave => slopes
        ? [wave.height + 4, ...wave.gradient.map(v => v + 4)]
        : [wave.crest, wave.variance])
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] === 0) continue
        const fixture = ((i / 4) % width) % fixtures.length
        for (let channel = 0; channel < values[fixture].length; channel++) {
          maxError = Math.max(maxError, Math.abs(pixels[i + channel] - values[fixture][channel]))
        }
        counts[fixture]++
      }
      if (counts.some(n => n === 0)) throw new Error(`Empty wave packet fixture: ${counts}`)
    }
  } finally {
    material.fragmentShader = original
    material.needsUpdate = true
  }
  if (!Number.isFinite(maxError) || maxError > 0.001) throw new Error(`Wave packet CPU/GPU mismatch: ${maxError}`)
  return maxError
}
