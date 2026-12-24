import { Vector2, Vector3, Object3D, PerspectiveCamera, WebGLRenderer, type Data3DTexture } from 'three'
import { DeepPartial, NebulaParams, mergeNebulaParams } from '@/core/renderables/Nebula/NebulaParams'
import { NebulaVolume } from '@/core/renderables/Nebula/volume/NebulaVolume'
import { ImpostorBaker } from '@/core/renderables/Nebula/volume/ImpostorBaker'
import { NebulaDensityBaker } from '@/core/renderables/Nebula/volume/NebulaDensityBaker'
import { NebulaBakeQueue } from '@/core/renderables/Nebula/volume/NebulaBakeQueue'
import { IMPOSTOR_FRAME_FILL, NebulaView, selectLOD } from '@/core/renderables/Nebula/volume/lod'
import { tinyDensityTexture } from './volume/tinyDensityTexture'
import type { DepthVolumeRegistry } from '@/core/services/DepthVolumeRegistry'

const MAX_VIEW_DRIFT = 0.15
const REBAKE_DRIFT_PX = 3
const IMPOSTOR_RESOLUTION = 512

/**
 * Standalone volumetric nebula: `new Nebula(renderer, params)` -> `scene.add(...)`.
 * Adaptive LOD mixes live and baked premultiplied images inside one volume draw.
 * Baking is incremental; call bakeQueue.pumpFrame() once per frame when standalone.
 * Density coordinates are scaled uniformly by size; anisotropy lives in uInvAxis.
 */
class Nebula extends Object3D {
  public readonly params: NebulaParams
  private readonly volume: NebulaVolume
  private readonly tinyDensity: Data3DTexture | null
  private readonly impostor = new Object3D()
  private readonly view = new NebulaView()
  private impostorWeight = 0
  private baker: ImpostorBaker | null = null
  private densityBaker: NebulaDensityBaker | null = null
  private densityPending = false
  private readonly densityJob = {}
  private readonly impostorJob = {}
  private desiredBlend = 1
  private viewTolerance = MAX_VIEW_DRIFT
  private refreshedWhileMoving = false
  private bakeFailed = false
  private disposed = false
  private readonly boundingRadius: number

  private readonly _center = new Vector3()
  private readonly _cameraWorld = new Vector3()
  private readonly _right = new Vector3()
  private readonly _edge = new Vector3()
  private readonly _ndcA = new Vector3()
  private readonly _ndcB = new Vector3()
  private readonly _viewSize = new Vector2()

  /**
   * @param depthVolumeRegistry registry of DepthVolumePass — the raymarch volume is
   * drawn by that pass (ray cut at the scene depth). null: the volume stays in the
   * graph but no pass draws it (tests, standalone scenes).
   */
  public constructor(
    private readonly renderer: WebGLRenderer,
    params: DeepPartial<NebulaParams> = {},
    depthVolumeRegistry: DepthVolumeRegistry | null = null,
    public readonly bakeQueue = new NebulaBakeQueue()
  ) {
    super()
    this.params = mergeNebulaParams(params)
    this.name = 'Nebula'
    this.boundingRadius = this.params.size

    this.volume = new NebulaVolume(this.params, depthVolumeRegistry)
    this.add(this.volume)
    // size is the density cube half-extent (the raster proxy also encloses the billboard).
    this.volume.scale.multiplyScalar(this.params.size)

    this.impostor.name = 'NebulaImpostorFrame'
    this.add(this.impostor)
    // billboard quad spans the bake frame so the baked sphere maps 1:1 onto it.
    this.impostor.scale.setScalar(this.params.size / IMPOSTOR_FRAME_FILL)

    this.tinyDensity = this.deferBake && this.params.quality.bake3DTexture ? tinyDensityTexture(this.params) : null
    if (this.tinyDensity) this.volume.material.setBakedDensityTexture(this.tinyDensity)
    if (!this.deferBake) this.ensureBakers()

    // optional call: renderer stubs in tests expose a domElement without addEventListener
    this.renderer.domElement?.addEventListener?.('webglcontextrestored', this.onContextRestored)
  }

  /**
   * A lost context wipes render-target contents: three recreates them empty, so the
   * baked density field and the impostor would come back blank. three's own
   * listener was registered first (WebGLRenderer constructor) — the context is ready.
   */
  private readonly onContextRestored = (): void => {
    this.bakeQueue.cancel(this.densityJob)
    this.bakeQueue.cancel(this.impostorJob)
    this.bakeFailed = false
    this.baker?.invalidate()
    this.clearTextures()
    if (this.baker) this.startDensity()
    else if (this.volume.visible && !this.deferBake) this.ensureBakers()
  }

  private get deferBake(): boolean {
    const q = this.params.quality
    return q.forceLOD === 'auto' && q.deferBelowPx > 0
  }

  /** Reserve the maximum resident texture footprint before creating any targets. */
  private ensureBakers(): void {
    if (this.baker || this.bakeFailed || this.disposed) return
    const densityBytes = this.params.quality.bake3DTexture ? this.params.quality.bakeResolution ** 3 * 2 : 0 // gas + dust RG8
    const impostorBytes = 2 * IMPOSTOR_RESOLUTION ** 2 * 8 // front + staging RGBA16F
    if (!this.bakeQueue.reserve(this, densityBytes + impostorBytes)) return
    try {
      this.baker = new ImpostorBaker(this.renderer, IMPOSTOR_RESOLUTION)
      if (this.params.quality.bake3DTexture) {
        this.densityBaker = new NebulaDensityBaker(this.renderer, this.params.quality.bakeResolution)
      }
      this.startDensity()
    } catch (error) {
      this.failBaking()
      throw error
    }
  }

  private startDensity(): void {
    const baker = this.densityBaker
    this.densityPending = baker !== null
    if (!baker) return
    baker.start(this.params)
    if (this.volume.visible) this.enqueueDensity(baker)
  }

  private enqueueDensity(baker: NebulaDensityBaker): void {
    this.bakeQueue.enqueue(this.densityJob, () => {
      try {
        if (!baker.step()) return false
        this.volume.material.setBakedDensityTexture(baker.texture)
        this.densityPending = false
        return true
      } catch (error) {
        this.failBaking()
        throw error
      }
    })
  }

  private releaseBakers(): void {
    this.bakeQueue.cancel(this.densityJob)
    this.bakeQueue.cancel(this.impostorJob)
    this.baker?.dispose()
    this.densityBaker?.dispose()
    this.baker = null
    this.densityBaker = null
    this.densityPending = false
    this.bakeQueue.release(this)
  }

  private failBaking(): void {
    this.bakeFailed = true
    this.releaseBakers()
    this.clearTextures()
  }

  private clearTextures(): void {
    this.impostorWeight = 0
    this.refreshedWhileMoving = false
    this.volume.material.setBakedDensityTexture(this.tinyDensity)
    this.volume.material.uniforms.uImpostorMap.value = null
    this.volume.material.uniforms.uLodBlend.value = 1
  }

  /** Select and bake the representation after camera follow and collision. */
  public updateView(camera: PerspectiveCamera): void {
    if (this.disposed) return
    // Projection runs before either renderer refreshes the camera matrices.
    camera.updateWorldMatrix(true, false)
    camera.getWorldPosition(this._cameraWorld)
    const q = this.params.quality
    const adaptive = q.adaptive && q.forceLOD === 'auto'
    const radius = this.projectedScreenRadius(camera)
    // Release on retreat even when flying away with the cloud behind us.
    // Half the admission radius gives hysteresis around the threshold.
    const deferred = this.deferBake && radius < q.deferBelowPx * (this.baker ? 0.5 : 1)
    if (deferred && this.baker) {
      this.releaseBakers()
      this.clearTextures()
    }
    if (adaptive && (!this.visible || !this.view.inView(camera, this._center, this.boundingRadius * this.volume.boundingRadius))) {
      this.volume.visible = false
      this.refreshedWhileMoving = false
      // Density is view-independent. Keep completed slices, but let visible
      // clouds use the queue until this one re-enters the frame.
      if (this.densityPending) this.bakeQueue.cancel(this.densityJob)
      if (this.baker?.pending) {
        this.bakeQueue.cancel(this.impostorJob)
        this.baker.invalidate()
      }
      return
    }
    if (!this.volume.visible && this.densityPending && this.densityBaker) this.enqueueDensity(this.densityBaker)
    this.volume.visible = true
    const moving = adaptive && this.view.moving(camera, this._center, this._cameraWorld, this.boundingRadius)
    const u = this.volume.material.uniforms
    if (!moving) this.refreshedWhileMoving = false
    // A reduced, baked field can resolve thin sheets even in flight. Cutting
    // samples when the camera starts moving exposes noise just as history resets.
    const guided = q.resolutionScale < 1 && this.volume.material.guidedSampling
    const motionSteps = this.params.morphology === 'diffuse' ? 48 : Math.min(80, Math.round(48 / q.resolutionScale))
    const steps = moving ? Math.min(guided ? 96 : motionSteps, q.maxSteps) : q.maxSteps
    const lightSteps = moving ? Math.min(4, q.lightSteps) : q.lightSteps
    if (steps !== u.uMaxSteps.value || lightSteps !== u.uLightSteps.value) this.volume.material.temporalRevision++
    u.uMaxSteps.value = steps
    u.uLightSteps.value = lightSteps
    u.uOpacityScale.value = 1
    if (deferred) return
    const { blend } = selectLOD(radius, q.forceLOD)
    this.desiredBlend = blend
    this.ensureBakers()
    const baker = this.baker
    // Finish density first: every tile in an impostor must see the same field.
    // Align fine strands in the transition band without continuously
    // refreshing subpixel clouds. Use the same tolerance on the final tile.
    this.viewTolerance = Math.min(MAX_VIEW_DRIFT, REBAKE_DRIFT_PX / Math.max(1, radius))
    const stale = !baker || baker.shouldRebake(this._center, this._cameraWorld, this.viewTolerance)
    // Respond immediately to a jump. If the camera keeps moving, use the
    // live volume until it settles instead of baking already obsolete views.
    if (blend < 1 && baker && !this.densityPending && !baker.pending && stale && !this.refreshedWhileMoving) {
      this.refreshedWhileMoving = moving
      baker.begin(this.volume, camera, this._center, this.boundingRadius)
      this.bakeQueue.enqueue(this.impostorJob, () => this.stepImpostor(baker))
    }

    this.applyBlend(stale)
  }

  private applyBlend(stale: boolean): void {
    const q = this.params.quality
    const fade = q.adaptive && q.forceLOD === 'auto'
    this.impostorWeight = stale ? 0 : fade ? Math.min(1, this.impostorWeight + 1 / 8) : 1
    this.volume.material.uniforms.uLodBlend.value = 1 - (1 - this.desiredBlend) * this.impostorWeight
  }

  private stepImpostor(baker: ImpostorBaker): boolean {
    const u = this.volume.material.uniforms
    const prevVisible = this.volume.visible
    const prevOpacity = u.uOpacityScale.value
    const prevBlend = u.uLodBlend.value
    const prevSteps = u.uMaxSteps.value
    const prevLightSteps = u.uLightSteps.value
    let complete = false
    try {
      this.volume.visible = true
      u.uOpacityScale.value = 1
      u.uLodBlend.value = 1
      // Motion may start or stop between tiles. Bake a single quality level.
      u.uMaxSteps.value = this.params.quality.maxSteps
      u.uLightSteps.value = this.params.quality.lightSteps
      complete = baker.step()
      if (complete) {
        this.volume.setImpostor(baker.texture, this.impostor)
        this.impostor.quaternion.copy(baker.orientation)
      }
    } catch (error) {
      this.failBaking()
      throw error
    } finally {
      this.volume.visible = prevVisible
      u.uOpacityScale.value = prevOpacity
      u.uMaxSteps.value = prevSteps
      u.uLightSteps.value = prevLightSteps
      u.uLodBlend.value = this.bakeFailed ? 1 : prevBlend
    }
    // The camera may have moved again since the first tile was submitted.
    if (complete) this.applyBlend(baker.shouldRebake(this._center, this._cameraWorld, this.viewTolerance))
    return complete
  }

  /** Projected pixel radius of the nebula's bounding sphere at the current camera. */
  private projectedScreenRadius(camera: PerspectiveCamera): number {
    this.getWorldPosition(this._center)
    this._right.setFromMatrixColumn(camera.matrixWorld, 0) // camera world X axis
    this._edge.copy(this._center).addScaledVector(this._right, this.boundingRadius)

    this._ndcA.copy(this._center).project(camera)
    this._ndcB.copy(this._edge).project(camera)

    this.renderer.getSize(this._viewSize)
    const dx = (this._ndcB.x - this._ndcA.x) * 0.5 * this._viewSize.x
    const dy = (this._ndcB.y - this._ndcA.y) * 0.5 * this._viewSize.y
    const px = Math.hypot(dx, dy)
    // Guard: a non-finite radius would make selectLOD return blend=NaN, and the
    // NaN-comparison visibility flags (blend>0, blend<1) would BOTH be false ->
    // the nebula vanishes entirely. Fall back to full raymarch.
    return Number.isFinite(px) ? px : Infinity
  }

  public dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.renderer.domElement?.removeEventListener?.('webglcontextrestored', this.onContextRestored)
    this.volume.dispose()
    this.volume.geometry.dispose()
    this.volume.material.dispose()
    this.tinyDensity?.dispose()
    this.releaseBakers()
  }
}

export { Nebula }
