import { describe, expect, it } from 'vitest'
import { profile, captureSize } from '@/core/renderables/galaxy/quality'

describe('Milky Way render budget', () => {
  it('uses the reference ray count at rest, keeps point stars at display resolution in motion', () => {
    expect(profile(1920, 1080, 'high', false)).toMatchObject({ width: 1920, volumeWidth: 1920, volumeHeight: 1080, block: 32 })
    expect(profile(1920, 1080, 'balanced', true)).toMatchObject({
      width: 1920, height: 1080, volumeWidth: 1344, volumeHeight: 756, block: 20
    })
    expect(profile(2560, 1440, 'balanced', false)).toMatchObject({ volumeWidth: 1536, volumeHeight: 864, block: 24 })
    expect(profile(3840, 2160, 'eco', true)).toMatchObject({ width: 1440, height: 810, volumeWidth: 720, refine: false })
  })

  it('bounds allocations at high DPR, in portrait and while minimized', () => {
    expect(profile(7680, 4320, 'high', false)).toMatchObject({ width: 2560, height: 1440 })
    expect(profile(2000, 4000, 'balanced', false)).toMatchObject({ width: 720, height: 1440 })
    expect(profile(0, 0, 'eco', false)).toMatchObject({ volumeWidth: 1, volumeHeight: 1 })
    expect(profile(10000, 1, 'balanced', true).volumeHeight).toBeGreaterThanOrEqual(1)
  })

  it('renders real 4K screenshots and scales extreme windows to a fixed pixel budget', () => {
    expect(captureSize(1920, 1080, 16384)).toEqual({ width: 3840, height: 2160 })
    expect(captureSize(800, 1600, 4096)).toEqual({ width: 1080, height: 2160 })
    expect(captureSize(1920, 1080, 2048)).toEqual({ width: 2048, height: 1152 })
    expect(profile(3840, 2160, 'high', false, true)).toMatchObject({ volumeWidth: 3840, volumeHeight: 2160 })
    for (const aspect of [0.0001, 2.45, 4, 100]) {
      const { width, height } = captureSize(1200 * aspect, 1200, 16384)
      expect(width).toBeGreaterThan(0)
      expect(height).toBeGreaterThan(0)
      expect(width * height).toBeLessThanOrEqual(3840 * 2160)
      expect(Math.abs(aspect * height - width)).toBeLessThanOrEqual(Math.max(aspect, 1))
    }
  })
})
