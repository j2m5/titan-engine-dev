import {
  Camera,
  DepthTexture,
  InstancedMesh,
  MathUtils,
  NearestFilter,
  Object3D,
  OrthographicCamera,
  RedFormat,
  Scene,
  ShaderMaterial,
  UnsignedIntType,
  UnsignedShortType,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget
} from 'three'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { createBoulderShadowUniforms } from '@/core/materials/shaders/lib/chunks/BoulderShadow'
import {
  BoulderShadowFrame,
  BOULDER_SHADOW_DEPTH_METERS,
  BOULDER_SHADOW_INSET,
  BOULDER_SHADOW_SIZE,
  BOULDER_SHADOW_WIDTH_METERS,
  BOULDER_SHADOW_ZOOM
} from './boulderShadowFrame'

const UNIT = toThreeJSUnits(0.001)

/** One local depth atlas shared by the ground and all visible boulder variants. */
export class TerrainBoulderShadows {
  private readonly frame: BoulderShadowFrame
  private readonly secondary?: BoulderShadowFrame
  private readonly size: number
  private readonly uniforms: ReturnType<typeof createBoulderShadowUniforms>
  private readonly scene = new Scene()
  private readonly camera: OrthographicCamera
  private readonly inset: number
  // Deliberately linear depth: the main renderer's logarithmic-depth chunks must not enter this pass.
  private readonly depthMaterial = new ShaderMaterial({
    name: 'Boulder linear shadow depth',
    colorWrite: false,
    vertexShader: `attribute vec3 boulderState; varying float vFade, vPlane;
      void main() {
        vFade = boulderState.x;
        vPlane = boulderState.z > 0.0 ? position.y + boulderState.z : 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `varying float vFade, vPlane;
      void main() {
        float threshold = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
        if (vPlane < 0.0 || vFade <= threshold) discard;
        gl_FragColor = vec4(1.0);
      }`
  })
  private readonly proxies: InstancedMesh[] = []
  private readonly unbind: (() => void)[] = []
  private readonly receivers = new Set<ShaderMaterial>()
  private readonly cameraLocal = new Vector3()
  private readonly anchor = new Vector3()
  private readonly direction = new Vector3()
  private readonly radial = new Vector3()
  private readonly viewport = new Vector4()
  private readonly scissor = new Vector4()
  private readonly targetViewport = new Vector4()
  private readonly targetScissor = new Vector4()
  private target: WebGLRenderTarget | null = null
  private pending = false
  private disposed = false

  public constructor(
    private readonly host: Object3D,
    private readonly renderer: WebGLRenderer,
    private readonly meshes: readonly InstancedMesh[],
    private readonly sizeScale = 1,
    detail = false,
    binary = false
  ) {
    // Two rows of equal near/far tiles: R8 + D16 at 2560² = 18.75 MiB.
    // Keep the near texels at least as fine as the usual 1024² inset.
    const limit = renderer.capabilities?.maxTextureSize ?? BOULDER_SHADOW_SIZE
    this.size = binary ? (limit >= 2560 ? 1280 : 1024) : BOULDER_SHADOW_SIZE
    this.frame = new BoulderShadowFrame(sizeScale, this.size)
    if (binary) this.secondary = new BoulderShadowFrame(sizeScale, this.size)
    this.uniforms = createBoulderShadowUniforms(sizeScale)
    const inset = binary ? this.size : BOULDER_SHADOW_INSET
    this.inset = detail && limit >= this.size + inset ? inset : 0
    this.uniforms.uBoulderShadowSettings.value.x = 1 / this.size
    this.uniforms.uBoulderShadowAtlas.value.x = this.inset / this.size
    const half = (BOULDER_SHADOW_WIDTH_METERS * UNIT * sizeScale) / 2
    this.camera = new OrthographicCamera(-half, half, half, -half, 0, BOULDER_SHADOW_DEPTH_METERS * UNIT * sizeScale)
  }

  public bind(material: ShaderMaterial): void {
    if (this.disposed || this.receivers.has(material)) return
    this.receivers.add(material)
    Object.assign(material.uniforms, this.uniforms)
    const previous = material.onBeforeRender
    const callback: ShaderMaterial['onBeforeRender'] = (...args) => {
      previous.apply(material, args)
      this.beforeReceiver(args[2], material)
      material.uniformsNeedUpdate = true
    }
    material.onBeforeRender = callback
    this.unbind.push(() => {
      if (material.onBeforeRender === callback) material.onBeforeRender = previous
    })
  }

  public update(cameraLocal: Vector3, sunLocal: Vector3, anchor: Vector3, nearest = Infinity): void {
    if (this.disposed) return
    if (!this.meshes.some((mesh) => mesh.count > 0)) {
      this.hide()
      return
    }
    this.cameraLocal.copy(cameraLocal)
    this.anchor.copy(anchor)
    this.radial.copy(cameraLocal).normalize()
    this.direction.copy(sunLocal)
    // For a fixed primary release the atlas even if the ground is out of view.
    if (!this.secondary && !this.resolveLights()) return
    this.uniforms.uBoulderShadowAtlas.value.y = this.inset
      ? 1 - MathUtils.smoothstep(nearest / (UNIT * this.sizeScale), 120, 240)
      : 0
    this.pending = true
  }

  private strength(frame: BoulderShadowFrame, sunLocal: Vector3): number {
    if (!frame.update(this.cameraLocal, sunLocal)) return 0
    return MathUtils.smoothstep(this.radial.dot(frame.sun), 0.01, 0.04)
  }

  private resolveLights(u?: ShaderMaterial['uniforms']): boolean {
    if (u && u.uEclipseStarRadius.value > 0) {
      this.direction.subVectors(u.uEclipseStar.value, this.cameraLocal)
    }
    this.uniforms.uBoulderShadowStrength.value = this.strength(this.frame, this.direction)
    this.uniforms.uSecondaryBoulderStrength.value = this.secondary && u && u.uSecondaryStarRadius.value > 0
      ? this.strength(this.secondary, this.direction.subVectors(u.uSecondaryStar.value, this.cameraLocal))
      : 0
    if (this.uniforms.uBoulderShadowStrength.value > 0 || this.uniforms.uSecondaryBoulderStrength.value > 0) return true
    this.hide()
    return false
  }

  private prepareDepth(material: ShaderMaterial): void {
    // EclipseSystem publishes both moving stars after terrain traversal.
    // Read their current body-local centres just before the first draw.
    if (this.secondary && !this.resolveLights(material.uniforms)) return
    // Cliff meshes are created only when the first exposed bed enters range.
    while (this.proxies.length < this.meshes.length) {
      const mesh = this.meshes[this.proxies.length]
      const proxy = new InstancedMesh(mesh.geometry, this.depthMaterial, 0)
      proxy.instanceMatrix = mesh.instanceMatrix
      proxy.frustumCulled = false
      this.scene.add(proxy)
      this.proxies.push(proxy)
    }
    this.renderDepth()
  }

  private beforeReceiver(camera: Camera, material: ShaderMaterial): void {
    if (this.disposed) return
    // Runs inside the enclosing render/timer, and only once even when many terrain patches receive it.
    if (this.pending) this.prepareDepth(material)
    if (!this.target) return
    this.frame.viewToShadow(this.host.matrixWorld, camera.matrixWorld, this.uniforms.uBoulderShadowMatrix.value)
    this.secondary?.viewToShadow(this.host.matrixWorld, camera.matrixWorld, this.uniforms.uSecondaryBoulderMatrix.value)
    this.uniforms.uBoulderShadowMap.value = this.target.depthTexture
  }

  private renderDepth(): void {
    const r = this.renderer
    const previous = r.getRenderTarget(),
      face = r.getActiveCubeFace(),
      mip = r.getActiveMipmapLevel()
    const gl = r.getContext()
    // The context can be lost one frame before the canvas event is delivered.
    const box: Int32Array | null = gl.getParameter(gl.SCISSOR_BOX)
    if (box === null) {
      this.hide()
      return
    }
    r.getCurrentViewport(this.viewport)
    this.scissor.fromArray(box)
    const scissorTest = gl.isEnabled(gl.SCISSOR_TEST)
    const autoClear = r.autoClear,
      color = r.autoClearColor,
      depth = r.autoClearDepth,
      stencil = r.autoClearStencil,
      xr = r.xr.enabled,
      shadowUpdate = r.shadowMap.autoUpdate,
      autoReset = r.info.autoReset
    try {
      if (!this.target) {
        const width = this.size + this.inset
        const height = this.secondary ? this.size * 2 : this.size
        this.target = new WebGLRenderTarget(width, height, {
          format: RedFormat,
          minFilter: NearestFilter,
          magFilter: NearestFilter,
          generateMipmaps: false
        })
        this.target.depthTexture = new DepthTexture(width, height, this.inset ? UnsignedShortType : UnsignedIntType)
        this.target.scissorTest = true
      }
      r.xr.enabled = false
      r.shadowMap.autoUpdate = false
      r.info.autoReset = false
      // WebGLBackground enables depth writes before auto-clear, even after a depthWrite:false pass.
      r.autoClear = true
      r.autoClearColor = false
      r.autoClearDepth = true
      r.autoClearStencil = false
      if (this.uniforms.uBoulderShadowStrength.value > 0) this.renderRow(this.target, this.frame, 0)
      if (this.secondary && this.uniforms.uSecondaryBoulderStrength.value > 0) {
        this.renderRow(this.target, this.secondary, this.size)
      }
      this.pending = false
    } catch (error) {
      this.hide()
      throw error
    } finally {
      if (previous) {
        // A caller can override the active area after binding its target. Rebind with
        // that area to restore Three's current viewport as well as GL, without changing
        // its separate logical canvas viewport. Preserve the target's own defaults.
        this.targetViewport.copy(previous.viewport)
        this.targetScissor.copy(previous.scissor)
        const targetScissorTest = previous.scissorTest
        previous.viewport.copy(this.viewport)
        previous.scissor.copy(this.scissor)
        previous.scissorTest = scissorTest
        try {
          r.setRenderTarget(previous, face, mip)
        } finally {
          previous.viewport.copy(this.targetViewport)
          previous.scissor.copy(this.targetScissor)
          previous.scissorTest = targetScissorTest
        }
      } else {
        r.setRenderTarget(null, face, mip)
        // Also retain an ArrayCamera eye's physical area on the default framebuffer.
        r.state.viewport(this.viewport)
        r.state.scissor(this.scissor)
        r.state.setScissorTest(scissorTest)
      }
      r.autoClear = autoClear
      r.autoClearColor = color
      r.autoClearDepth = depth
      r.autoClearStencil = stencil
      r.xr.enabled = xr
      r.shadowMap.autoUpdate = shadowUpdate
      r.info.autoReset = autoReset
    }
  }

  private renderRow(target: WebGLRenderTarget, frame: BoulderShadowFrame, y: number): void {
    this.proxies.forEach((proxy, i) => {
      proxy.count = this.meshes[i].count
      proxy.position.copy(this.anchor).sub(frame.origin)
    })
    this.camera.position.copy(frame.sun).multiplyScalar((BOULDER_SHADOW_DEPTH_METERS * UNIT * this.sizeScale) / 2)
    this.camera.up.copy(frame.up)
    this.camera.lookAt(0, 0, 0)
    this.renderTile(target, 0, y, this.size, 1)
    if (this.uniforms.uBoulderShadowAtlas.value.y > 0) {
      this.renderTile(target, this.size, y, this.inset, BOULDER_SHADOW_ZOOM)
    }
  }

  private renderTile(target: WebGLRenderTarget, x: number, y: number, size: number, zoom: number): void {
    // Both rectangles are physical pixels, independent of the canvas DPR.
    // A viewport alone would let the second clear erase the first tile.
    target.viewport.set(x, y, size, size)
    target.scissor.copy(target.viewport)
    if (this.camera.zoom !== zoom) {
      this.camera.zoom = zoom
      this.camera.updateProjectionMatrix()
    }
    this.renderer.setRenderTarget(target)
    this.renderer.render(this.scene, this.camera)
  }

  public hide(): void {
    this.pending = false
    this.uniforms.uBoulderShadowStrength.value = 0
    this.uniforms.uSecondaryBoulderStrength.value = 0
    this.uniforms.uBoulderShadowMap.value = null
    this.target?.dispose()
    this.target = null
  }

  public dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.hide()
    for (const unbind of this.unbind) unbind()
    this.unbind.length = 0
    this.receivers.clear()
    // Geometry belongs to the live layer; only dispose proxy-specific state here.
    for (const proxy of this.proxies) proxy.dispose()
    this.scene.clear()
    this.depthMaterial.dispose()
  }
}
