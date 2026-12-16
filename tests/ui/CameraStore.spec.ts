import { describe, expect, it } from 'vitest'
import { Object3D } from 'three'
import { CameraController } from '@/core/camera/CameraController'
import { cameraStore } from '@/ui/mobx/CameraStore'
import { AU, LightSpeed } from '@/core/constants'
import { formatter } from '@/ui/helpers'

describe('CameraStore: speed display boundaries', () => {
  it.each([
    [0.001, '1 m/s'],
    [0.0011, '1.1 m/s'],
    [0.022, '22 m/s'],
    [0.999, '999 m/s'],
    [1, '1 km/s'],
    [1.1, '1.1 km/s'],
    [LightSpeed - 1, '299,791 km/s'],
    [LightSpeed, '1 c'],
    [LightSpeed + 1, '1 c'],
    [AU - 1, '499 c'],
    [AU, '1 au/s'],
    [AU + 1, '1 au/s']
  ])('formats %s km/s as %s', (speed, expected) => {
    const controller = new CameraController()
    cameraStore.connect(controller)
    controller.setSpeed(speed)

    const display = cameraStore.formatSpeed
    expect(`${formatter(display.precision).format(display.speed)} ${display.unit}`).toBe(expected)
  })
})

describe('CameraStore: toggle позиционного слежения', () => {
  it('зеркалит включение, честное переключение цели и повторное отключение', () => {
    const controller = new CameraController()
    const first = new Object3D()
    const second = new Object3D()

    cameraStore.connect(controller)

    cameraStore.toggleFollow(first)
    expect(cameraStore.currentTarget).toBe(first)

    cameraStore.toggleFollow(second)
    expect(cameraStore.currentTarget).toBe(second)

    cameraStore.toggleFollow(second)
    expect(cameraStore.currentTarget).toBeNull()
  })
})
