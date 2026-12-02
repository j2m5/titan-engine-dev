import { Quaternion, Vector3 } from 'three'
import { degToRad } from 'three/src/math/MathUtils'
import { Orbit } from '@/core/models/Orbit'
import { orbitalFrameQuaternion } from '@/core/libs/frames'

/** Focus-relative conic geometry in AU, independent of epoch and orbital phase. */
export class OrbitCurve {
  private readonly semiMajorAxis: number
  private readonly eccentricity: number
  private readonly inclination: number
  private readonly ascendingNode: number
  private readonly argOfPeriapsis: number
  private readonly frame: Quaternion
  private readonly minorAxis: number
  private readonly anomalyLimit: number
  public readonly closed: boolean

  public constructor(orbit: Orbit) {
    this.semiMajorAxis = orbit.getAttribute('semiMajorAxis', 0)
    this.eccentricity = orbit.getAttribute('eccentricity', 0)
    this.inclination = orbit.getAttribute('inclination', 0)
    this.ascendingNode = orbit.getAttribute('ascendingNode', 0)
    this.argOfPeriapsis = orbit.getAttribute('argOfPeriapsis', 0)
    this.closed = this.eccentricity < 1
    this.frame = orbitalFrameQuaternion(
      degToRad(this.inclination),
      degToRad(this.ascendingNode),
      degToRad(this.argOfPeriapsis)
    )
    this.minorAxis =
      Math.abs(this.semiMajorAxis) * Math.sqrt(Math.abs(1 - this.eccentricity)) * Math.sqrt(1 + this.eccentricity)
    const inverseE = 1 / this.eccentricity
    // r = |a|*(e*cosh(H)-1), capped at 100*max(|a|, periapsis).
    this.anomalyLimit = this.closed ? Math.PI * 2 : Math.acosh(100 * Math.max(inverseE, 1 - inverseE) + inverseE)
  }

  public matches(orbit: Orbit): boolean {
    return (
      this.semiMajorAxis === orbit.getAttribute('semiMajorAxis', 0) &&
      this.eccentricity === orbit.getAttribute('eccentricity', 0) &&
      this.inclination === orbit.getAttribute('inclination', 0) &&
      this.ascendingNode === orbit.getAttribute('ascendingNode', 0) &&
      this.argOfPeriapsis === orbit.getAttribute('argOfPeriapsis', 0)
    )
  }

  /** Sample normalized eccentric anomaly into the caller's vector without allocations. */
  public pointAt(t: number, target: Vector3): Vector3 {
    if (this.closed) {
      const anomaly = (t === 1 ? 0 : t) * this.anomalyLimit
      // cos(E)-e = (1-e)-2*sin(E/2)^2 preserves a small periapsis near e=1.
      target.set(
        this.semiMajorAxis * (1 - this.eccentricity - 2 * Math.sin(anomaly / 2) ** 2),
        this.minorAxis * Math.sin(anomaly),
        0
      )
    } else {
      const anomaly = (2 * t - 1) * this.anomalyLimit
      // cosh(H)-1 = 2*sinh(H/2)^2 avoids cancellation near e=1.
      target.set(
        Math.abs(this.semiMajorAxis) * (this.eccentricity - 1 - 2 * Math.sinh(anomaly / 2) ** 2),
        this.minorAxis * Math.sinh(anomaly),
        0
      )
    }
    return target.applyQuaternion(this.frame)
  }
}
