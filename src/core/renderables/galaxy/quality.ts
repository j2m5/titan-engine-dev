import { MathUtils } from 'three'
import { screenshotSize, type ScreenshotSize } from '@/core/graphic/screenshot'
import type { GalaxySettings } from './GalaxyFlight'

const budgets = {
  eco: { width: 1440, height: 900, moving: 13, still: 17 },
  balanced: { width: 2560, height: 1440, moving: 20, still: 24 },
  high: { width: 2560, height: 1440, moving: 22, still: 32 }
}

/** Limit HDR and opacity targets independently from the shared canvas and its CSS size. */
export function profile(w: number, h: number, quality: GalaxySettings['quality'], moving: boolean, capture = false) {
  const limits = budgets[quality]
  const scale = capture ? 1 : Math.min(1, limits.width / Math.max(1, w), limits.height / Math.max(1, h))
  const width = Math.max(1, Math.round(w * scale))
  const height = Math.max(1, Math.round(h * scale))
  const balanced = MathUtils.clamp(0.7 * Math.sqrt(1920 * 1080 / (width * height)), 0.6, 0.7)
  const ratio = quality === 'high' ? 1 : quality === 'eco' ? 0.5 : balanced
  return {
    width, height,
    volumeWidth: Math.max(1, Math.round(width * ratio)),
    volumeHeight: Math.max(1, Math.round(height * ratio)),
    block: moving ? limits.moving : limits.still,
    refine: quality !== 'eco'
  }
}

/** Bound the area too. An ultrawide screenshot otherwise needs several full-width HDR buffers. */
export function captureSize(w: number, h: number, maxSize: number): ScreenshotSize {
  const size = screenshotSize(w, h, maxSize)
  const scale = Math.min(1, Math.sqrt(3840 * 2160 / (size.width * size.height)))
  return {
    width: Math.max(1, Math.floor(size.width * scale)),
    height: Math.max(1, Math.floor(size.height * scale))
  }
}
