import { fromAstronomicalUnits, toThreeJSUnits } from '@/core/helpers/scaling'

export type ScenarioConfig = {
  id: number
  rootId: number
  name: string
  description: string
  preview: string
  skybox: number[]
  defaultCameraPosition: [number, number, number]
  lightSources: number[]
  /** При старте следуем за этим телом. Смещение камеры задано относительно него, +Z направлена к светилу. */
  initialTargetId?: number
  /** Экспозиция отражённого света карликов относительно солнечного потока на 1 а.е. */
  reflectedLightExposure?: number
  /** Свой путь проявляется от одного до двух порогов в радиусах тела. По умолчанию 8, 0 отключает затухание по радиусу. */
  orbitFadeRadii?: number
}

export const Scenarios: ScenarioConfig[] = [
  {
    id: 1,
    rootId: 1,
    name: 'Solar system',
    description: 'Explore the planets and their moons, cross the rings of Saturn or follow Halley’s Comet around the Sun.',
    preview: 'scenarios/solar-system.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    defaultCameraPosition: [0, fromAstronomicalUnits(2), fromAstronomicalUnits(2)],
    lightSources: [4]
  },
  {
    id: 2,
    rootId: 42,
    name: 'Sagittarius A* system',
    description: 'See how the black hole at the centre of the Milky Way bends light from a simulated accretion disk and the stars behind it.',
    preview: 'scenarios/sagittarius-a.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    defaultCameraPosition: [0, fromAstronomicalUnits(1), fromAstronomicalUnits(1)],
    lightSources: [43]
  },
  {
    id: 3,
    rootId: 55,
    name: 'TOI-519 system',
    description: 'Trace the blue cloud bands of TOI-519b as it orbits close to its red dwarf star.',
    preview: 'scenarios/toi-519.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    defaultCameraPosition: [0, fromAstronomicalUnits(0.02), fromAstronomicalUnits(0.02)],
    lightSources: [56]
  },
  {
    id: 4,
    rootId: 59,
    name: 'Tatoo system',
    description: 'Watch twin suns set over the deserts of Tatooine in this model of the Tatoo system from Star Wars.',
    preview: 'scenarios/tatoo.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    defaultCameraPosition: [0, fromAstronomicalUnits(1.2), fromAstronomicalUnits(1.2)],
    lightSources: [60, 61]
  },
  {
    id: 5,
    rootId: 80,
    name: 'Yavin system',
    description: 'See Yavin Prime rise above the forests and oceans of Yavin IV in this model of the Star Wars system.',
    preview: 'scenarios/yavin.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    defaultCameraPosition: [0, fromAstronomicalUnits(1.2), fromAstronomicalUnits(1.2)],
    lightSources: [81]
  },
  {
    id: 6,
    rootId: 86,
    name: 'Horuset system',
    description: 'Visit the ancient Sith world of Korriban and explore the twelve moons of Darkness.',
    preview: 'scenarios/horuset.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    defaultCameraPosition: [0, fromAstronomicalUnits(1.2), fromAstronomicalUnits(1.2)],
    lightSources: [87]
  },
  {
    id: 7,
    rootId: 101,
    name: 'Luhman 16 system',
    description: 'The nearest brown dwarf binary. Compare the glowing clouds of Luhman 16A (L7.5) and 16B (T0.5).',
    preview: 'scenarios/luhman-16.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    defaultCameraPosition: [0, fromAstronomicalUnits(3), fromAstronomicalUnits(3)],
    lightSources: [102, 103]
  },
  {
    id: 8,
    rootId: 104,
    name: 'Sirius system',
    description: 'Fly from the brilliant blue-white star Sirius A to its Earth-sized white dwarf companion, Sirius B.',
    preview: 'scenarios/sirius.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    // 25 а.е. охватывают всю орбиту (большая полуось пары — 19.8 а.е.).
    // Диск Сириуса B при этом много мельче пикселя: масштабный контраст
    // в двести раз и есть то, ради чего сцена заведена
    defaultCameraPosition: [0, fromAstronomicalUnits(25), fromAstronomicalUnits(25)],
    lightSources: [105, 106]
  },
  {
    id: 9,
    rootId: 107,
    name: 'Helix Nebula system',
    description: 'Closest bright planetary nebula and the white dwarf that lit it: a shell 1.7 ly across around a body the size of Earth',
    preview: 'scenarios/helix.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    // Полуразмер туманности — 53 629 а.е.; с 127 000 а.е. оболочка помещается
    // в кадр целиком. Сам карлик оттуда невидим: его диск дорастает до порога
    // импостора лишь примерно с 0.02 а.е., то есть в шесть миллионов раз ближе.
    // Этот разрыв масштабов и есть сцена — к звезде летят навигацией
    defaultCameraPosition: [0, fromAstronomicalUnits(90000), fromAstronomicalUnits(90000)],
    lightSources: [108]
  },
  {
    id: 10,
    rootId: 110,
    name: 'Ring Nebula system',
    description: 'M57: a genuine torus seen almost down its axis, lit by one of the hottest known stellar cores',
    preview: 'scenarios/ring-nebula.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    // Полуразмер кольца — 19 000 а.е.; с 45 000 тор помещается в кадр целиком
    defaultCameraPosition: [0, fromAstronomicalUnits(32000), fromAstronomicalUnits(32000)],
    lightSources: [111]
  },
  {
    id: 11,
    rootId: 113,
    name: 'MyCn 18 system',
    description: 'The Engraved Hourglass Nebula: two lobes pinched to a narrow waist, named for the very shape',
    preview: 'scenarios/mycn-18.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    // Талия узкая (0.18 полуразмера), поэтому камера ставится дальше — иначе
    // лепестки уходят за кадр раньше, чем читается сама форма
    defaultCameraPosition: [0, fromAstronomicalUnits(36000), fromAstronomicalUnits(36000)],
    lightSources: [114]
  },
  {
    id: 12,
    rootId: 116,
    name: 'Westerlund 1-26 system',
    description:
      'Red supergiant W26 inside the cocoon it blew for itself: a star seven astronomical units in radius lighting the inner wall of its own nebula',
    preview: 'scenarios/westerlund-1-26.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    // Полуразмер кокона — 430 а.е.; с ~1000 а.е. он помещается в кадр целиком,
    // а звезда в его сердце видна небольшим диском. Позиция стартовая.
    defaultCameraPosition: [0, fromAstronomicalUnits(720), fromAstronomicalUnits(720)],
    lightSources: [117]
  },
  {
    id: 13,
    rootId: 128,
    name: 'Alkaid system',
    description:
      'B-star Alkaid inside a blue reflection nebula: a ringed gas giant, an icy world and a belt of dark rock and ice in cold light',
    preview: 'scenarios/alkaid.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    // Полуразмер кокона — 190 а.е.; с ~450 а.е. он в кадре целиком. Позиция стартовая.
    defaultCameraPosition: [0, fromAstronomicalUnits(320), fromAstronomicalUnits(320)],
    lightSources: [129]
  },
  {
    id: 14,
    rootId: 141,
    name: 'Crab Nebula (M1)',
    description:
      'Supernova remnant compressed to system scale: a torn filamentary shell, the pulsar wind torus with twin jets, and the lighthouse beams of PSR B0531+21',
    preview: 'scenarios/crab-nebula.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    // Оболочка 900 а.е. с ~1810 а.е.; прокси — куб [-2,2] в масштабе оболочки.
    // дистанция·1.3 + 2·900·√3 ≈ 5471 < far 6000: запас 30 % в любом ракурсе.
    defaultCameraPosition: [0, fromAstronomicalUnits(1280), fromAstronomicalUnits(1280)],
    lightSources: []
  },
  {
    id: 15,
    rootId: 147,
    name: 'NGC 1851E system',
    description:
      'Millisecond pulsar PSR J0514-4002E and its mass-gap companion, drawn as a stellar-mass black hole: a 7.44-day eccentric orbit and no accretion disk',
    preview: 'scenarios/ngc-1851e.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    // Апоцентр пульсара 0.124 а.е.; с 0.35 а.е. эллипс в кадре целиком. Горизонт дыры
    // (7 км) отсюда невидим — к нему летят навигацией, как к Сириусу B
    defaultCameraPosition: [0, fromAstronomicalUnits(0.25), fromAstronomicalUnits(0.25)],
    lightSources: []
  },
  {
    id: 16,
    rootId: 162,
    name: 'Gliese 758 system',
    description: 'Gliese 758 B · T7 ± 1 · 597 K. A late T dwarf reflects the warm light of a Sun-like star on an eccentric orbit.',
    preview: 'scenarios/gliese-758.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    initialTargetId: 163,
    defaultCameraPosition: [toThreeJSUnits(140000), toThreeJSUnits(22000), toThreeJSUnits(135000)],
    lightSources: [166],
    orbitFadeRadii: 8,
    reflectedLightExposure: 1400
  },
  {
    id: 17,
    rootId: 164,
    name: 'WD 0806−661 system',
    description: 'WD 0806−661 B · Y · 357 K. A long exposure reveals clouds lit by a distant white dwarf. The 2,500 AU orbit is illustrative.',
    preview: 'scenarios/wd-0806-661.webp',
    skybox: [1, 2, 3, 4, 5, 6],
    initialTargetId: 165,
    defaultCameraPosition: [toThreeJSUnits(178000), toThreeJSUnits(41000), toThreeJSUnits(163000)],
    lightSources: [167],
    orbitFadeRadii: 8,
    reflectedLightExposure: 5e9
  },
  {
    id: 18,
    rootId: 171,
    name: 'Milky Way',
    description: 'Fly from the barred spiral into the Local Arm, past the Sun and a young star cluster. A procedural reconstruction.',
    preview: 'scenarios/milky-way.webp',
    skybox: [],
    // У галактики своя камера в килопарсеках. Системная камера остаётся в начале координат.
    defaultCameraPosition: [0, 0, 0],
    lightSources: []
  }
]
