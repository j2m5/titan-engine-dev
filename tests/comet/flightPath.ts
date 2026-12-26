import { CubicInterpolant, Matrix4, type PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { getJD } from '@/core/helpers/jd'
import { KeplerianModel } from '@/core/libs/KeplerianModel'
import { OrientationModel } from '@/core/libs/OrientationModel'
import type { Actor } from '@/core/models/Actor'
import { cometFrame, cometOverview, nextPerihelion, type CometView } from '@/core/transitions/cometView'

export const stops = { sun: 0, tails: 6, coma: 16, jets: 26, nucleus: 34, surface: 42 }
export type Stop = keyof typeof stops

export function passage(orbit: KeplerianModel, year: number): number {
  return nextPerihelion(orbit, getJD(new Date(Date.UTC(year, 0, 1))))
}

/** Камера в орбитальных осях. При смене даты под ней вращается само ядро. */
export function createFlightPath(camera: PerspectiveCamera, actor: Actor): (seconds: number) => CometView {
  const orbit = new KeplerianModel(actor)
  const date = passage(orbit, 2061)
  const reference = cometFrame(orbit.getStateByEpoch(date).position, orbit.getNormalVector())
  const local = reference.invert().multiply(new OrientationModel(actor).getQuaternion(date))
  const wide = cometOverview(camera, new Quaternion(), 24e6)
  const fit = wide.distance / 16e6
  const times: number[] = []
  const samples: number[] = []
  let previous: Quaternion | undefined

  // Масштаб интерполируется в логарифмах. Смещение точки прицеливания —
  // в долях кадра, иначе на границе миллионов км камера перелетает ядро.
  function key(time: number, { distance, aim, rotation }: CometView) {
    const sign = previous && rotation.dot(previous) < 0 ? -1 : 1
    const signed = rotation.toArray().map(value => value * sign)
    previous = new Quaternion().fromArray(signed)
    times.push(time)
    samples.push(Math.log(distance), ...aim.clone().divideScalar(distance).toArray(), ...signed)
  }

  function look(eye: Vector3, up: Vector3, roll = 0): Quaternion {
    return new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(eye, new Vector3(), up))
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), roll))
  }

  const up = new Vector3(0, 1, 0)
  function near(time: number, distance: number, eye: Vector3, lift: number) {
    key(time, {
      distance: distance * fit,
      aim: new Vector3(0, -lift, 0).applyQuaternion(local),
      rotation: look(eye, new Vector3(0, -1, 0)).premultiply(local)
    })
  }

  key(stops.sun, {
    distance: 22e6 * fit, aim: new Vector3(6e6, -2.3e6, 0),
    rotation: look(new Vector3(1.2, 0.3, 1), up, -0.33)
  })
  key(stops.tails, wide)
  key(11, {
    distance: 5.7e6 * fit, aim: new Vector3(2.1e6, -350000, 0),
    rotation: look(new Vector3(-0.12, 0.2, 1), up, -0.28)
  })
  key(stops.coma, {
    distance: 260000 * fit, aim: new Vector3(48000, 0, 0),
    rotation: look(new Vector3(-0.58, 0.38, 1), up, -0.35)
  })
  key(20, {
    distance: 8100 * fit, aim: new Vector3(190, 0, 0),
    rotation: look(new Vector3(-1, 0.08, -0.1), up, -0.9)
  })
  near(23, 410, new Vector3(0.52, -0.15, -1), 27)
  near(stops.jets, 74, new Vector3(0.41, 0.08, -1), 5)
  near(30, 26, new Vector3(0.21, 0.2, -1), 0)
  near(stops.nucleus, 20, new Vector3(-0.52, -0.14, -1), 0)
  near(38, 14, new Vector3(-0.99, -0.46, -1), 0)
  near(stops.surface, 12.7, new Vector3(-0.32, -0.54, -1), -0.45)

  const path = new CubicInterpolant(times, samples, 8, new Float64Array(8))
  return seconds => {
    const values: Float64Array = path.evaluate(seconds)
    const distance = Math.exp(values[0])
    return {
      distance,
      aim: new Vector3().fromArray(values, 1).multiplyScalar(distance),
      rotation: new Quaternion().fromArray(values, 4).normalize()
    }
  }
}
