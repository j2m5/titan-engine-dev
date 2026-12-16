import { makeAutoObservable, observable, runInAction } from 'mobx'
import { Object3D, Vector3 } from 'three'
import { AU, LightSpeed } from '@/core/constants'
import { config } from '@/core/framework/config'
import { CameraController, MIN_CAMERA_SPEED_KM_S } from '@/core/camera/CameraController'

class CameraStore {
  public minSpeed: number = MIN_CAMERA_SPEED_KM_S
  public maxSpeed: number = 150000000 * 30
  public speed: number = 100000
  public distanceTo: number = 0
  public currentTarget: Object3D | null = null
  public position: Vector3 = new Vector3().fromArray(config('cameraPosition'))

  private _controller: CameraController | null = null

  public constructor() {
    makeAutoObservable<CameraStore, '_controller'>(this, {
      _controller: false,
      currentTarget: observable.ref
    })
  }

  /** Подключение к сервису-владельцу скорости: стор становится его зеркалом. */
  public connect(controller: CameraController): void {
    this._controller = controller
    runInAction((): void => {
      this.minSpeed = controller.minSpeed
      this.maxSpeed = controller.maxSpeed
    })
    this.mirror()
    controller.subscribe('change', this.mirror)
  }

  private mirror = (): void => {
    runInAction((): void => {
      this.speed = this._controller!.speed
      this.currentTarget = this._controller!.followTarget
    })
  }

  public get formatSpeed(): { speed: number; unit: string; precision?: number } {
    if (this.speed < LightSpeed) {
      const meters = this.speed < 1
      const speed = meters ? this.speed * 1000 : this.speed
      return { speed, unit: meters ? 'm/s' : 'km/s', precision: speed < 10 ? 1 : 0 }
    } else if (this.speed >= LightSpeed && this.speed < AU) {
      return { speed: this.speed / LightSpeed, unit: 'c' }
    } else {
      return { speed: this.speed / AU, unit: 'au/s' }
    }
  }

  public setSpeed(payload: number): void {
    this._controller?.setSpeed(payload)
  }

  public setDistanceTo(payload: number): void {
    this.distanceTo = payload
  }

  public setCurrentTarget(payload: Object3D | null): void {
    this._controller?.setFollowTarget(payload)
  }

  public toggleFollow(payload: Object3D): void {
    this._controller?.toggleFollow(payload)
  }

  public setPosition(payload: Vector3): void {
    this.position = payload
  }
}

export const cameraStore: CameraStore = new CameraStore()
