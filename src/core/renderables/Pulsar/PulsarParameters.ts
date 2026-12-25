import { Color } from 'three'
import { Actor } from '@/core/models/Actor'
import { readRenderingData } from '@/core/helpers/renderingData'
import { fromAstronomicalUnits } from '@/core/helpers/scaling'
import type { IPulsarRenderingObject } from '@/core/models/types'

const DEG = Math.PI / 180

/** Геометрия и излучение маяка в радианах и единицах сцены. */
export interface PulsarBeamParameters {
  beamPeriodSeconds: number
  beamTiltRad: number
  beamHalfAngleRad: number
  beamLengthUnits: number
  beamColor: Color
  beamIntensity: number
  beamPhaseRad: number
}

export interface PulsarParameters extends PulsarBeamParameters {
  /** Отношение радиуса Шварцшильда к радиусу звезды. */
  compactness: number
  surfaceProfile: NonNullable<IPulsarRenderingObject['surfaceProfile']>
  exposureBias: number
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

function finite(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function compactness(actor: Actor): number {
  const mass = actor.physicalObject?.getAttribute('mass') ?? 0
  const radiusKm = actor.physicalObject?.getAttribute('radius') ?? 0
  if (!(mass > 0 && radiusKm > 0 && Number.isFinite(mass) && Number.isFinite(radiusKm))) return 0.4

  // Прямые лучи около звезды с R ≥ 2 Rs. Сверхкомпактные объекты за пределами модели.
  const rsKm = 2 * 6.6743e-11 * mass / (299792458 ** 2) / 1000
  return Math.min(0.5, rsKm / radiusKm)
}

export function pulsarParameters(actor: Actor): PulsarParameters {
  const data: IPulsarRenderingObject = readRenderingData<IPulsarRenderingObject>(actor) ?? {}

  return {
    compactness: compactness(actor),
    surfaceProfile: data.surfaceProfile === 'crescent' ? 'crescent' : 'polar',
    exposureBias: Math.max(finite(data.exposureBias, 1), 0),
    // Период короче 0.05 с при 60 к/с — стробоскоп, а не маяк
    beamPeriodSeconds: Math.max(finite(data.beamPeriodSeconds, 4), 0.05),
    beamTiltRad: clamp(finite(data.beamTiltDeg, 30), 0, 90) * DEG,
    beamHalfAngleRad: clamp(finite(data.beamHalfAngleDeg, 6), 0.5, 45) * DEG,
    beamLengthUnits: fromAstronomicalUnits(Math.max(finite(data.beamLengthAu, 500), 1e-3)),
    beamColor: new Color(data.beamColor ?? 0xbcd4ff),
    beamIntensity: Math.max(finite(data.beamIntensity, 6), 0),
    beamPhaseRad: finite(data.beamPhaseDeg, 0) * DEG
  }
}
