import type { RingDustVolume } from './RingDustVolume'

/** Uniform-подмножество материала камней, нужное kill-switch'у и живой подстройке */
interface RockDustUniforms {
  uDustDensity: { value: number }
  uDustScaleHeight?: { value: number }
  uDustNearFade?: { value: number }
  uDustAnglePower?: { value: number }
}

/** Живо-настраиваемые ручки модели пыли (для отладки в консоли) */
interface RingDustTunables {
  density: number
  scaleHeight: number
  nearFade: number
  anglePower: number
}

interface RingDustDebugTarget {
  volume: RingDustVolume
  rockUniforms: RockDustUniforms[]
}

/** Диагностический хендл пыли кольца (dev-консоль) */
interface RingDustDebugHandle {
  /** 0 выкл, 1 τ false-color, 2 alpha, 3 гейт, 4 теплокарта шагов */
  setDebugMode(mode: 0 | 1 | 2 | 3 | 4): void
  /** Kill-switch объёма-гало (камни не трогает) */
  setVolumeEnabled(on: boolean): void
  /** Kill-switch аэроперспективы камней (объём не трогает) */
  setRockFogEnabled(on: boolean): void
  /** Живая подстройка модели: пишет в объём И в материалы камней (общая модель) */
  set(params: Partial<RingDustTunables>): void
  /** Снимок фактического состояния: юниформы объёма, флаги меша, плотности камней */
  dump(): Record<string, unknown>
}

declare global {
  interface Window {
    __titanRingDust?: RingDustDebugHandle
  }
}

const handles = new Set<RingDustDebugHandle>()

/** Консоль управляет последним живым кольцом. Владелец снимает регистрацию при dispose. */
const installRingDustDebug = (target: RingDustDebugTarget): (() => void) => {
  const savedDensities = target.rockUniforms.map((u) => u.uDustDensity.value)
  let rockFogEnabled = true

  const handle: RingDustDebugHandle = {
    setDebugMode(mode) {
      target.volume.dustMaterial.uniforms.uDustDebugMode.value = mode
    },
    setVolumeEnabled(on) {
      target.volume.visible = on
    },
    setRockFogEnabled(on) {
      rockFogEnabled = on
      target.rockUniforms.forEach((u, i) => {
        u.uDustDensity.value = on ? savedDensities[i] : 0
      })
    },
    set({ density, scaleHeight, nearFade, anglePower }) {
      const vu = target.volume.dustMaterial.uniforms
      if (density !== undefined) {
        vu.uDustDensity.value = density
        savedDensities.fill(density)
        if (rockFogEnabled) target.rockUniforms.forEach((u) => (u.uDustDensity.value = density))
      }
      if (scaleHeight !== undefined) {
        vu.uDustScaleHeight.value = scaleHeight
        target.rockUniforms.forEach((u) => u.uDustScaleHeight && (u.uDustScaleHeight.value = scaleHeight))
      }
      if (nearFade !== undefined) {
        vu.uDustNearFade.value = nearFade
        target.rockUniforms.forEach((u) => u.uDustNearFade && (u.uDustNearFade.value = nearFade))
      }
      if (anglePower !== undefined) {
        vu.uDustAnglePower.value = anglePower
        target.rockUniforms.forEach((u) => u.uDustAnglePower && (u.uDustAnglePower.value = anglePower))
      }
    },
    dump() {
      const u = target.volume.dustMaterial.uniforms
      return {
        volume: {
          visible: target.volume.visible,
          // Слой пыли: объём рисует DepthVolumePass, не основной проход камеры
          layersMask: target.volume.layers.mask,
          frustumCulled: target.volume.frustumCulled,
          parentChain: (() => {
            const chain: string[] = []
            let o = target.volume.parent
            while (o) {
              chain.push(`${o.name || o.type}(visible=${o.visible})`)
              o = o.parent
            }
            return chain.join(' <- ')
          })()
        },
        uniforms: {
          density: u.uDustDensity.value,
          scaleHeight: u.uDustScaleHeight.value,
          ringInner: u.uDustRingInner.value,
          ringOuter: u.uDustRingOuter.value,
          anglePower: u.uDustAnglePower.value,
          nearFade: u.uDustNearFade.value,
          maxSteps: u.uDustMaxSteps.value,
          debugMode: u.uDustDebugMode.value,
          camRingPos: u.uDustCamRingPos.value.toArray(),
          lightDirRing: u.uDustLightDirRing.value.toArray()
        },
        rockDensities: target.rockUniforms.map((r) => r.uDustDensity.value)
      }
    }
  }
  handles.add(handle)
  window.__titanRingDust = handle
  return () => {
    if (!handles.delete(handle) || window.__titanRingDust !== handle) return
    const previous = [...handles].at(-1)
    if (previous) window.__titanRingDust = previous
    else delete window.__titanRingDust
  }
}

export { installRingDustDebug }
export type { RingDustDebugHandle, RingDustDebugTarget, RockDustUniforms, RingDustTunables }
