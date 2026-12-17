import { Color, Uniform, Vector3, type Vector4 } from 'three'
import { MAX_STORMS } from './BrownDwarfWeather'
import { BROWN_DWARF_DEFAULTS as defaults } from './BrownDwarfParameters'

/** Образец для клонирования. Каждая пара «сфера + импостор» получает собственные Uniform. */
export const surfaceUniforms = {
  uColorCloud: new Uniform(new Color()),
  uColorCloudHigh: new Uniform(new Color()),
  uColorHot: new Uniform(new Color()),
  uColorHotDeep: new Uniform(new Color()),
  uOpticalDepth: new Uniform(defaults.opticalDepth),
  uLightDirection: new Uniform(new Vector3()),
  uIrradiance: new Uniform(new Color(0, 0, 0)),
  uCloudAlbedo: new Uniform(new Color()),
  uGapAlbedo: new Uniform(new Color()),
  uHazeAlbedo: new Uniform(new Color()),
  uGapGlow: new Uniform(defaults.gapGlow),
  uLimbDarkening: new Uniform(defaults.limbDarkening),
  uGapThreshold: new Uniform(defaults.gapThreshold),
  uDeckSoftness: new Uniform(defaults.deckSoftness),
  uBreathAmplitude: new Uniform(defaults.breathAmplitude),
  uSeed: new Uniform(defaults.seed),
  uBandCount: new Uniform(defaults.bandCount),
  uTurbulence: new Uniform(defaults.turbulence),
  uBandWarp: new Uniform(defaults.bandWarp),
  uZonalShear: new Uniform(defaults.zonalShear),
  uFineDetail: new Uniform(defaults.fineDetail),
  uPolarChaos: new Uniform(defaults.polarChaos),
  uVortexStrength: new Uniform(defaults.vortexStrength),
  uStormDepth: new Uniform(defaults.stormDepth),
  uStormCount: new Uniform(defaults.stormCount),
  uStorms: new Uniform<Vector4[]>([]),
  uBreakup: new Uniform(defaults.breakup),
  uHaze: new Uniform(defaults.haze),
  uWeatherPhase: new Uniform(0)
}

export const surfaceDeclarations = `
    uniform vec3 uColorCloud;
    uniform vec3 uColorCloudHigh;
    uniform vec3 uColorHot;
    uniform vec3 uColorHotDeep;
    uniform float uOpticalDepth;
    uniform vec3 uLightDirection;
    uniform vec3 uIrradiance;
    uniform vec3 uCloudAlbedo;
    uniform vec3 uGapAlbedo;
    uniform vec3 uHazeAlbedo;
    uniform float uGapGlow;
    uniform float uLimbDarkening;
    uniform float uGapThreshold;
    uniform float uDeckSoftness;
    uniform float uBreathAmplitude;
    uniform float uSeed;
    uniform float uBandCount;
    uniform float uTurbulence;
    uniform float uBandWarp;
    uniform float uZonalShear;
    uniform float uFineDetail;
    uniform float uPolarChaos;
    uniform float uVortexStrength;
    uniform float uStormDepth;
    uniform int uStormCount;
    uniform vec4 uStorms[${MAX_STORMS}];
    uniform float uBreakup;
    uniform float uHaze;
    uniform float uWeatherPhase;
`
