import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Line,
  LineBasicMaterial,
  PerspectiveCamera,
  Sphere,
  type Texture,
  Uniform,
  Vector3
} from 'three'
import { Actor } from '@/core/models/Actor'
import type { Orbit } from '@/core/models/Orbit'
import { AU, SpaceScale } from '@/core/constants'
import type { Acceptable } from '@/core/services/visitors/Acceptable'
import type { IObject3DVisitor } from '@/core/services/visitors/IObject3DVisitor'
import { OVERLAY_LAYER } from '@/core/graphic/passes/DepthVolume'
import { registerRestorableGeometry } from '@/core/lifecycle/retainedSceneGeometry'
import { OrbitCurve } from './OrbitCurve'
import { tessellateOrbit } from './orbitTessellation'

const SCENE_UNITS_PER_AU = AU * SpaceScale
const CHORD_ERROR_PIXELS = 0.25

// Bound only while OverlayPass draws. The same lines are shared by the
// live composer and the screenshot composer, with different depth targets.
export const orbitSceneDepth = new Uniform<Texture | null>(null)

/** When the lens pass swaps buffers, sample the original scene depth and
 * ignore the unrelated depth attachment. When drawing into the scene itself,
 * test against the far plane in hardware to avoid a texture feedback loop. */
function prepareOrbitMaterial(shader: Parameters<LineBasicMaterial['onBeforeCompile']>[0]): void {
  shader.uniforms.uOrbitSceneDepth = orbitSceneDepth
  shader.uniforms.uUseSceneDepth = { get value() { return orbitSceneDepth.value !== null } }
  shader.fragmentShader = `
    uniform sampler2D uOrbitSceneDepth;
    uniform bool uUseSceneDepth;
  ` + shader.fragmentShader.replace('#include <logdepthbuf_fragment>', `
    if (uUseSceneDepth && texelFetch(uOrbitSceneDepth, ivec2(gl_FragCoord.xy), 0).r < 1.0) discard;
    gl_FragDepth = uUseSceneDepth ? 0.0 : 1.0;
  `)
}

class OrbitLine extends Line<BufferGeometry, LineBasicMaterial> implements Acceptable<IObject3DVisitor> {
  public readonly model: Actor
  private curve: OrbitCurve | null = null
  private storage: Float32Array = new Float32Array(0)
  private readonly bounds = new Sphere()
  private readonly eye = new Vector3()
  private readonly origin = new Vector3()
  private reuseDistance = -1
  private previousAngularError = 0
  private previousChordRatio = 0
  private previousNear = 0

  public constructor(model: Actor, orbit: Orbit | null = model.orbit) {
    super(
      registerRestorableGeometry(new BufferGeometry()),
      new LineBasicMaterial({
        color: model.getAttribute('color', '#ffffff'),
        depthWrite: false
      })
    )
    this.material.onBeforeCompile = prepareOrbitMaterial
    this.model = model
    this.name = model.getAttribute('name', '') + 'OrbitLine'
    this.userData.type = 'orbit'
    this.layers.set(OVERLAY_LAYER)
    this.scale.setScalar(SCENE_UNITS_PER_AU)
    this.geometry.setAttribute('position', new BufferAttribute(this.storage, 3))
    this.geometry.setDrawRange(0, 0)
    this.syncOrbit(orbit)
  }

  public syncOrbit(orbit: Orbit | null): void {
    const axis = orbit?.getAttribute('semiMajorAxis', 0)
    if (!orbit || !axis || !Number.isFinite(axis)) {
      this.curve = null
      this.geometry.setDrawRange(0, 0)
      return
    }
    if (this.curve?.matches(orbit)) return

    this.curve = new OrbitCurve(orbit)
    this.origin.set(0, 0, 0)
    this.reuseDistance = -1
    // A view-independent bound for the complete curve. Spare capacity in the
    // vertex buffer, and changes of LOD, must not affect frustum culling.
    const first = this.curve.pointAt(0, this.eye)
    if (this.curve.closed) {
      this.curve.pointAt(0.5, this.bounds.center)
      this.bounds.center.lerp(first, 0.5)
      this.bounds.radius = Math.abs(axis)
    } else {
      this.bounds.center.set(0, 0, 0)
      this.bounds.radius = first.length()
    }
    this.installPath(tessellateOrbit(this.curve, this.origin, this.storage))
  }

  /** Adapt to the final render camera and physical target pixels, including screenshots. */
  public prepareView(camera: PerspectiveCamera, viewportHeight: number): void {
    if (!this.curve || !(viewportHeight > 0) || !Number.isFinite(viewportHeight)) return
    camera.getWorldPosition(this.eye)
    this.parent?.worldToLocal(this.eye)
    this.eye.multiplyScalar(1 / SCENE_UNITS_PER_AU)
    const projection = camera.projectionMatrix.elements
    const tanY = 1 / projection[5]
    // The projected error grows towards the corners, including off-axis views.
    const edgeX = (1 + Math.abs(projection[8])) / projection[0]
    const edgeY = (1 + Math.abs(projection[9])) * tanY
    const edgeFactor = 1 + edgeX * edgeX + edgeY * edgeY
    const angularError = (2 * tanY * CHORD_ERROR_PIXELS) / (viewportHeight * edgeFactor)
    const maxChordRatio = 0.5 / Math.sqrt(edgeFactor)
    const near = camera.near / (SCENE_UNITS_PER_AU * (this.parent?.matrixWorld.getMaxScaleOnAxis() ?? 1))
    if (
      this.reuseDistance >= 0 &&
      this.eye.distanceToSquared(this.origin) <= this.reuseDistance ** 2 &&
      angularError >= this.previousAngularError &&
      angularError < this.previousAngularError * 2 &&
      maxChordRatio >= this.previousChordRatio &&
      near === this.previousNear
    )
      return

    this.origin.copy(this.eye)
    const path = tessellateOrbit(this.curve, this.origin, this.storage, { angularError, maxChordRatio, near })
    this.installPath(path)
    // Keep a quarter of the measured clearance as a movement allowance. The
    // quarter-pixel build tolerance therefore stays below half a pixel on reuse.
    this.reuseDistance = path.clearance * 0.25
    this.previousAngularError = angularError
    this.previousChordRatio = maxChordRatio
    this.previousNear = near
  }

  private installPath(path: ReturnType<typeof tessellateOrbit>): void {
    const geometry = this.geometry
    if (path.positions !== this.storage) {
      // Three releases the previous attribute on dispose while it is still attached.
      geometry.dispose()
      this.storage = path.positions
      geometry.setAttribute('position', new BufferAttribute(this.storage, 3).setUsage(DynamicDrawUsage))
    } else {
      const position = geometry.getAttribute('position') as BufferAttribute
      position.clearUpdateRanges()
      position.addUpdateRange(0, path.count * 3)
      position.needsUpdate = true
    }
    geometry.setDrawRange(0, path.count)
    geometry.boundingBox = null
    const sphere = (geometry.boundingSphere ??= new Sphere())
    sphere.copy(this.bounds)
    sphere.center.sub(this.origin)
    sphere.radius += (sphere.center.length() + sphere.radius) * 2 ** -22
    this.position.copy(this.origin).multiplyScalar(SCENE_UNITS_PER_AU)
  }

  public accept(visitor: IObject3DVisitor): void {
    // Already adopted by the focus frame, or temporarily parented to its body.
    if (this.parent?.children.includes(this)) visitor.visitNode(this)
    else visitor.visitRootNode(this)
  }
}

export { OrbitLine }
