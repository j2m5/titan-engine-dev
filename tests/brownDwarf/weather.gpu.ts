import { DataUtils, HalfFloatType, PerspectiveCamera, Scene, WebGLRenderer, WebGLRenderTarget } from 'three'
import { J2000 } from '@/core/constants'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { Actor } from '@/core/models/Actor'
import { BrownDwarf } from '@/core/renderables/BrownDwarf/BrownDwarf'
import { brownDwarfParameters } from '@/core/renderables/BrownDwarf/BrownDwarfParameters'

/** Фиксируем ориентацию тела, чтобы измерить только движение атмосферы. */
export function checkBrownDwarfWeather() {
  const size = 384
  const diameter = 320
  const renderer = new WebGLRenderer({ logarithmicDepthBuffer: true })
  const camera = new PerspectiveCamera(50, 1, 1e-6, 1e9)
  const target = new WebGLRenderTarget(size, size, { type: HalfFloatType })
  const scene = new Scene()
  const pixels = new Uint16Array(size * size * 4)
  const results = []
  renderer.setSize(size, size)
  renderer.setClearColor(0, 0)
  renderer.setRenderTarget(target)

  try {
    for (const id of [102, 103]) {
      const actor = Actor.find(id)!
      const radius = toThreeJSUnits(actor.physicalObject!.getAttribute('radius', 0))
      const periodDays = brownDwarfParameters(actor).weatherPeriodHours / 24
      const body = new BrownDwarf(actor)
      body.rotation.set(0.12, 0.32, 0)
      const distance = radius * Math.hypot(1, size / diameter / Math.tan(camera.fov * Math.PI / 360))
      camera.rotation.set(0, 0, 0)
      camera.position.set(0, 0, distance)
      scene.add(body)

      function frame(days: number, elapsed = 0) {
        body.updateObject({ epoch: J2000 + days, elapsed, delta: 0, camera })
        renderer.render(scene, camera)
        renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
        const light = new Float32Array(size * size)
        let disk = 0, exterior = 0
        for (let i = 0; i < light.length; i++) {
          const y = Math.floor(i / size) + 0.5 - size / 2
          const x = i % size + 0.5 - size / 2
          const r = Math.sqrt(x * x + y * y)
          const value = DataUtils.fromHalfFloat(pixels[i * 4])
          if (!Number.isFinite(value) || value < 0) throw new Error('Invalid weather radiance')
          if (r < diameter / 2 - 1) {
            disk += value
            light[i] = value
          }
          if (r > diameter / 2 + 0.25) exterior += value
        }
        if (!disk || renderer.getContext().getError()) throw new Error('Invalid weather draw')
        return { light, disk, exterior }
      }

      try {
        const start = frame(0)
        const change = (f: typeof start) => {
          let sum = 0
          for (let i = 0; i < f.light.length; i++) sum += Math.abs(f.light[i] - start.light[i])
          return sum / start.disk
        }
        const pause = change(frame(0, 230))
        const motion = change(frame(0.25))
        const rewind = change(frame(0))
        const seam = change(frame(-1 / 86400))
        const repeat = change(frame(periodDays))
        if (pause || rewind || repeat || !(motion > 0.08 && seam < 0.01)) {
          throw new Error(`Weather clock ${id}: ${JSON.stringify({ pause, motion, rewind, seam, repeat })}`)
        }
        const uniforms = body.material.uniforms
        function disabled(name: string) {
          const uniform = uniforms[name]
          const previous = uniform.value
          uniform.value = 0
          const result = frame(0)
          uniform.value = previous
          return result
        }
        const storms = change(disabled('uStormCount'))
        const breakup = change(disabled('uBreakup'))
        const parallax = change(disabled('uParallax'))
        const clear = disabled('uHaze')
        const haze = change(clear)
        const rim = start.exterior / start.disk
        results.push({ id, pause, motion, rewind, seam, repeat, storms, breakup, parallax, haze, rim })
        if (!(storms > 0.002 && breakup > 0.04 && parallax > 0.01 && haze > 0.001)) {
          throw Object.assign(new Error('Missing atmospheric layer'), { results })
        }
        if (!(rim > 0.00005 && rim < 0.02 && clear.exterior === 0)) {
          throw Object.assign(new Error('Invalid atmospheric limb'), { results })
        }
        // Взгляд вдоль горизонта с орбиты и из самой дымки. Центр экрана
        // лежит на аналитическом силуэте, несколько строк выше виден только газ.
        for (const orbit of [1.09, 1.008]) {
          camera.position.z = radius * orbit
          camera.rotation.x = Math.asin(1 / orbit)
          frame(0)
          const above = 4 * ((size / 2 + 3) * size + size / 2)
          const alpha = DataUtils.fromHalfFloat(pixels[above + 3])
          if (!(alpha > 0 && alpha < 1)) throw new Error(`Invalid limb opacity at ${orbit} radii: ${alpha}`)
        }

        // Наводим камеру на центр главного циклона. Проверяем, что
        // просветы находятся в рукавах и не засвечивают сам глаз.
        const center = uniforms.uStorms.value[0]
        const cos = Math.sqrt(1 - center.x * center.x)
        body.rotation.set(0, 0, 0)
        camera.position.set(cos * Math.cos(center.y), center.x, cos * Math.sin(center.y)).multiplyScalar(distance)
        camera.lookAt(body.position)
        const cyclone = frame(0)
        let eye = 0, arms = 0, eyePixels = 0, armPixels = 0
        for (let dy = -24; dy < 24; dy++) {
          for (let dx = -24; dx < 24; dx++) {
            const r = Math.hypot(dx + 0.5, dy + 0.5)
            const value = cyclone.light[(size / 2 + dy) * size + size / 2 + dx]
            if (r <= 3) { eye += value; eyePixels++ }
            if (r >= 9 && r <= 18) { arms += value; armPixels++ }
          }
        }
        if (!(arms / armPixels > 1.5 * (eye / eyePixels))) {
          throw new Error(`Storm ${id}: eye ${eye / eyePixels}, arms ${arms / armPixels}`)
        }
      } finally {
        scene.remove(body)
        body.dispose()
      }
    }
    return { results }
  } finally {
    renderer.setRenderTarget(null)
    target.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
