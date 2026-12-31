import { type PerspectiveCamera, Vector3 } from 'three'
import type { TerrainHeightField } from '@/core/terrain/TerrainHeightField'
import { waterRegion } from '@/core/terrain/waterRegions'
import { toThreeJSUnits } from '@/core/helpers/scaling'
import { iceGroups, iceNames, iceSites, type IceBody, type Site } from './iceSites'
import { proceduralNames, proceduralSites, type ProceduralBody } from './proceduralSites'

const meter = toThreeJSUnits(0.001)
const rad = Math.PI / 180
const rockyWorlds = { Mars: 'Марс', Moon: 'Луна', Io: 'Ио', Mercury: 'Меркурий', Venus: 'Венера', Ceres: 'Церера' }
const liquidWorlds = { Earth: 'Земля', 'Yavin IV': 'Явин IV', Titan: 'Титан' }
type LiquidBody = keyof typeof liquidWorlds
export type Body = keyof typeof rockyWorlds | IceBody | LiquidBody | ProceduralBody
export const worlds = {
  ...rockyWorlds,
  ...liquidWorlds,
  ...Object.fromEntries(proceduralNames.map((id) => [id, id])),
  ...Object.fromEntries(iceNames.map((id) => [id, iceSites[id].name]))
} as Record<Body, string>
export const slug = (body: Body) => body.toLowerCase().replaceAll(' ', '-')
type Approach = {
  distance: number
  heightDecay: number
  rangeDecay: number
  lookAhead: number
}

type Camera =
  | { pitch: number; back?: never; duration?: never; approach?: never }
  | { pitch: number; back?: never; duration: number; approach?: Approach }
  | { back: number; pitch?: never; duration?: never; approach?: never }

export type Route = Camera & { id: string; label: string; body: Body; rootId?: number; epoch: number; site: Site; height: number }

type AtmosphereView = Pick<Route, 'id' | 'label' | 'body' | 'rootId' | 'epoch'> & {
  phase: number
  tilt?: number
  duration?: never
}

// Фазы в градусах. Даты затмений рассчитаны по кеплеровым орбитам из каталога движка.
export const atmosphereViews: AtmosphereView[] = [
  { body: 'Pluto', id: 'pluto/haze', label: 'Голубая дымка', epoch: 2451545, phase: 160 },
  { body: 'Triton', id: 'triton/haze', label: 'Дымка', epoch: 2451545, phase: 154 },
  { body: 'Io', id: 'io/aurora', label: 'Сияние в затмении', epoch: 2451546.70213, phase: 12 },
  { body: 'Europa', id: 'europa/aurora', label: 'Сияние в затмении', epoch: 2451546.8852, phase: 20 },
  { body: 'Ganymede', id: 'ganymede/aurora', label: 'Полярные овалы', epoch: 2452139.39648, phase: 34, tilt: 42 },
  { body: 'Callisto', id: 'callisto/aurora', label: 'Сияние в затмении', epoch: 2452356.91714, phase: 24 }
]

export function atmospherePose(view: AtmosphereView, center: Vector3, radiusKm: number, camera: PerspectiveCamera) {
  const sun = center.clone().negate().normalize()
  const side = sun.clone().cross(new Vector3(0, 1, 0)).normalize().applyAxisAngle(sun, (view.tilt ?? 0) * rad)
  const up = side.cross(sun).normalize()
  // Диск занимает две трети меньшего измерения кадра, вокруг остаётся место для дымки.
  const projection = camera.projectionMatrix.elements
  const range = toThreeJSUnits(radiusKm) * Math.hypot(1, 1.5 * Math.max(projection[0], projection[5]))
  const eye = center.clone().addScaledVector(sun.applyAxisAngle(up, -view.phase * rad), range)
  return { eye, up }
}

// Supply a fixed camera when matching an audit frame. Descents use just the landing site.
type LocalSite = Site | { site: Site; height: number; pitch: number }

function localViews(body: keyof typeof rockyWorlds, hills: LocalSite, plain: LocalSite, wall?: LocalSite): Route[] {
  const view = (key: string, label: string, point: LocalSite, height: number, pitch: number) => ({
    body, label, id: slug(body) + '/' + key, epoch: 2451545,
    ...('site' in point ? point : { site: point, height, pitch })
  })
  const low = view('low', 'Низкий полёт', hills, 490, 11)
  return [
    low,
    view('ground', 'У грунта', plain, 9, 13),
    wall ? view('cliff', 'Обрыв', wall, 90, 12) : view('cliff', 'Обрыв', low.site, 36, 24),
    { ...view('descent', 'Спуск', low.site, 85000, 42), duration: 24 }
  ]
}

// У ориентиров координаты задают точку прицеливания. Дистанции и высоты в метрах.
const daylight: Partial<Record<Body, number>> = {
  Mars: 2451545.71,
  Moon: 2451546.6,
  Europa: 2451544.96,
  Pluto: 2451544.06,
  Mimas: 2451545.11,
  Umbriel: 2451544.969,
  Isvara: 2451545.164,
  'Ohann II': 2451545.54
}

function iceViews(body: IceBody): Route[] {
  const { low, height, ground, cliff, group } = iceSites[body]
  const rootId = iceGroups[group].rootId
  // Each camera is fixed to a point on the rotating body.
  const epoch = daylight[body] ?? 2451545
  const view = (key: string, label: string, site: Site, h: number, pitch: number) => ({
    body, label, site, height: h, pitch, id: slug(body) + '/' + key, epoch, rootId
  })
  const inbound: Site = [low[0], low[1], low[2] + 180]
  const scale = height / 420
  return [
    view('low', 'Низкий полёт', low, height, 12),
    view('ground', 'У льда', ground, Math.max(10, Math.round(23 * scale)), 11),
    // The bright ring on Umbriel is lit at the same epoch as its low pass.
    // The other cliff sites were selected on the sunlit side at J2000.
    { ...view('cliff', 'Обрыв', cliff, Math.max(17, 146 * scale), 9), epoch: body === 'Umbriel' ? epoch : 2451545 },
    {
      ...view('descent', 'Спуск', inbound, Math.round(scale * 112000), 7),
      duration: 26,
      approach: { distance: Math.round(scale * 117000), heightDecay: 7.4, rangeDecay: 5.9, lookAhead: 2100 * scale }
    }
  ]
}

function landmark(
  body: Body, id: string, label: string, site: Site, height: number, back: number, epoch = daylight[body] ?? 2451545
): Route {
  return { body, id: slug(body) + '/' + id, label, site, height, back, epoch }
}

// Coordinates use the height map's meridian. A descent points away from
// the landing site, while a stationary view points towards its subject.
function waterViews(body: LiquidBody): Route[] {
  const view = (key: string, label: string, site: Site, height: number, pitch: number, epoch = 2451545) => ({
    body, label, site, height, pitch, id: slug(body) + '/' + key, epoch, rootId: body === 'Yavin IV' ? 80 : 1
  })
  const descent = (site: Site, height: number, distance: number, epoch?: number) => ({
    ...view('descent', 'Спуск к воде', site, height, 9, epoch),
    duration: 32, approach: { distance, heightDecay: 8.15, rangeDecay: 6, lookAhead: 1600 }
  })
  switch (body) {
    case 'Earth':
      return [
        view('low', 'Индийский океан', [-16, 245, 0], 13, 9),
        view('shore', 'Прибой Маврикия', [-20.1927333, 237.7727848, -42], 9, 10),
        view('glint', 'Солнечная дорожка', [-15, 100, 111.7], 14, 9, 2451545.022),
        view('shelf', 'Мадагаскар', [-16, 225, 164], 470000, 54),
        view('pass', 'Перевал', [27.82, 266.88, 27], 1100, 9, 2451544.835),
        descent([-20.1895397, 237.7808401, 77], 205000, 244000)
      ]
    case 'Yavin IV':
      return [
        view('low', 'Открытое море', [-6.9572789, 150.1130918, 14], 13, 10),
        view('shore', 'Бирюзовая отмель', [13.22788, 190.9853425, 66], 22, 12),
        view('bay', 'Южный залив', [-37.3096658, 209.8917424, 140], 58, 14),
        view('glint', 'Вечерний свет', [-6.9619251, 150.1217489, 272], 29, 9, 2451545.278),
        descent([-6.9864289, 150.1674068, 234], 186000, 228000)
      ]
    case 'Titan':
      return [
        view('low', 'Море Лигеи', [76.7590543, 289.9018849, 197], 12, 8, 2457907.95),
        view('shore', 'Море Кракена', [72.941113, 232.2236547, -90], 11, 6, 2457895.5),
        view('punga', 'Море Пунги', [83.48438, 200.5267, 90], 35, 10, 2457896.1),
        view('ontario', 'Озеро Онтарио', [-73.7336065, 356.1292163, 41], 23, 9, 2451547.11),
        view('dunes', 'Дюны', [0.18, 136.2, 112], 830, 17),
        descent([76.7590543, 289.9018849, 17], 86000, 94000, 2457907.95)
      ]
  }
}

function proceduralViews(body: ProceduralBody): Route[] {
  const site = proceduralSites[body]
  const radius = site.radiusKm * 1000
  const route = (key: string, label: string) => ({
    body, label, id: slug(body) + '/' + key, epoch: 2451545, rootId: site.rootId
  })
  const views: Route[] = [
    { ...route('orbit', 'Орбита'), site: site.orbit, height: 0.38 * radius, pitch: 51 }
  ]
  if ('rift' in site) {
    views.push({ ...route('rift', 'Разломы'), site: site.rift, height: 0.078 * radius, back: 0.043 * radius })
  } else {
    const r = site.basinRadius
    views.push({ ...route('basin', 'Бассейн'), site: site.basin, height: 2.25 * r, back: 0.93 * r })
    if ('low' in site) {
      views.push(
        { ...route('low', 'Низкий полёт'), site: site.low, height: 0.0006 * radius, pitch: 16 },
        { ...route('ground', 'У грунта'), site: site.ground, height: Math.max(12, 0.000045 * radius), pitch: 11 },
        { ...route('cliff', 'Обрыв'), site: site.cliff, height: Math.max(18, 0.00015 * radius), pitch: 9 },
        {
          ...route('descent', 'В чашу'), site: site.basin, height: 2.25 * r, pitch: 8, duration: 30,
          approach: { distance: 1.7 * r, heightDecay: 7.6, rangeDecay: 6.2, lookAhead: 0.00065 * radius }
        }
      )
    }
  }
  return views
}

export const routes: Route[] = [
  ...localViews('Mars', [-24.9, -139.5, 142.3206], [19.3, 76.34, 13.8731], [-47.65, 47.94, -127.8306]),
  landmark('Mars', 'olympus', 'Олимп', [18.40, 226, 240], 392000, 555000),
  landmark('Mars', 'caldera', 'Кальдера', [18.40, 226.25, 223], 36000, 55000),
  {
    body: 'Mars', id: 'mars/olympus-descent', label: 'В кальдеру', site: [18.03, 226.52, 150],
    epoch: 2451545.71, height: 450000, pitch: 6, duration: 32,
    approach: { distance: 490000, heightDecay: 8.5, rangeDecay: 6, lookAhead: 1800 }
  },
  landmark('Mars', 'candor', 'Кандор', [-6.03, 289.22, 85], 54000, 93000),
  landmark('Mars', 'ridge', 'Гребень', [-6.03, 289.22, 329], 1900, 8000),
  ...localViews('Moon', [36.85, 126.75, 144.6775], [-57.4, 131.01, 178.8025], [45.3, 16.7, -44.2488]),
  landmark('Moon', 'tycho', 'Тихо', [-43.30, -11.22, 129], 66000, 74000),
  landmark('Moon', 'rim', 'Вал Тихо', [-42.04, -11.22, 195], 6800, 18000),
  landmark('Moon', 'peak', 'Вид на пик', [-43.30, -11.22, 175], 3000, 12000),
  {
    body: 'Moon', id: 'moon/tycho-descent', label: 'К пику Тихо', site: [-43.63038, -11.09083, 145],
    epoch: 2451546.6, height: 67000, pitch: -3, duration: 30,
    approach: { distance: 71000, heightDecay: 7.25, rangeDecay: 5.2, lookAhead: 9500 }
  },
  landmark('Moon', 'copernicus', 'Коперник', [9.62, -20.08, 148], 70000, 60000),
  ...localViews('Io', [-6.7, -91.93, 167.3119], [14.75, -85.54, 160.8118]),
  ...localViews('Mercury', [-41.15, -150.15, -35.9328], [24.5, -158.67, -11.2541], [43.35, -153.7, -70.1666]),
  ...localViews('Venus',
    { site: [-11, 10.6, -75], height: 650, pitch: 14 },
    { site: [6, 64.64, 163], height: 11, pitch: 12 },
    { site: [-11, 10.6, 108], height: 65, pitch: 15 }
  ),
  ...localViews('Ceres',
    { site: [-10.31, 316.38, -124], height: 475, pitch: 10 },
    { site: [22, 291.31, 36], height: 13, pitch: 12 },
    { site: [-10.42, 316.44, 103], height: 100, pitch: 30 }
  ),
  ...(Object.keys(liquidWorlds) as LiquidBody[]).flatMap(waterViews),
  ...iceNames.flatMap(iceViews),
  ...proceduralNames.flatMap(proceduralViews),
  // Revisit the measured sites with the lighting used in the solar terrain audit.
  landmark('Mercury', 'pit', 'Южная впадина', [-77.89, 288.48, 24], 32000, 23000),
  landmark('Mercury', 'north', 'У полюса', [87.74, 34.26, 100], 30000, 36000, 2451485),
  landmark('Venus', 'basin', 'Впадина', [-11.01, 10.52, -79], 17000, 30000),
  landmark('Venus', 'maxwell', 'Горы Максвелла', [64.8, 180.8, 198], 21000, 30000, 2451603),
  landmark('Earth', 'everest', 'Гималаи', [27.98, 266.92, 192], 16000, 23000, 2451544.83),
  landmark('Ceres', 'ahuna', 'Ахуна', [-10.42, 316.1, 142], 22000, 29000),
  landmark('Ceres', 'occator', 'Оккатор', [19.82, 239.32, 85], 77000, 63000, 2451545.057),
  landmark('Io', 'peak', 'Горный массив', [-38.34, 265.58, 82], 65000, 59000, 2451544.72),
  landmark('Europa', 'rafts', 'Ледяные плиты', [9.7, 87.3, 146], 6250, 14800, 2451544.83),
  landmark('Ganymede', 'crest', 'Уступ', [-50.33935546875, 302.98095703125, 117], 59000, 65000, 2451545.3),
  landmark('Callisto', 'valhalla', 'Вальхалла', [15.7, 123.5, 84], 1070000, 645000, 2451548.72),
  landmark('Callisto', 'asgard', 'Асгард', [31, 40.5, 117], 719000, 340000, 2451546.74),
  landmark('Mimas', 'peak', 'Пик Гершеля', [-1.2, 62.97, 160], 14500, 26500, 2451545.25),
  landmark('Enceladus', 'meridian', 'Нулевой меридиан', [62.09, 0.044, 180], 11500, 2300, 2451545.32),
  landmark('Tethys', 'odysseus', 'Одиссей', [33, 51, 295], 329000, 113000, 2451545.63),
  landmark('Tethys', 'ithaca', 'Итака', [-7, 159, 3], 134000, 96000),
  landmark('Dione', 'scarps', 'Уступы', [-8, 240, 143], 43000, 46000, 2451545.36),
  landmark('Iapetus', 'ridge', 'Хребет', [0, 24, 320], 58000, 85000, 2451544.9),
  landmark('Triton', 'terrain', 'Конусы', [-19.4, 278.33, 177], 4000, 11000, 2451543.28),
  landmark('Charon', 'canyon', 'Каньоны', [-1, 80, 89], 64000, 40000),
  landmark('Makemake', 'ridges', 'Гряды', [-32, 282, 335.1708], 12000, 18000, 2451545.412299396),
  landmark('Sedna', 'plain', 'Равнина', [10, 327, 348.7626], 12000, 18000, 2451544.897898964),
  {
    body: 'Enceladus', id: 'enceladus/south', label: 'Южные борозды', site: [-80, 218, 49],
    height: 35500, pitch: 57, epoch: 2451545
  },
  // Target the crater in each supplied map. The Mimas texture is centred
  // on the prime meridian, so its local Herschel is half a turn from IAU.
  {
    body: 'Mimas', id: 'mimas/herschel', label: 'Гершель', site: [-1.38, 68.24, 122],
    height: 165000, back: 48000, epoch: 2451545.272
  },
  {
    body: 'Umbriel', id: 'umbriel/ring', label: 'Светлое кольцо', site: [4.43, -92.78, 213],
    height: 156000, back: 78000, epoch: 2451544.986
  },
  {
    body: 'Pluto', id: 'pluto/heart', label: 'Сердце Плутона', site: [13, 184, 197],
    height: 1920000, back: 356000, epoch: 2451542.7
  },
  {
    body: 'Pluto', id: 'pluto/sputnik', label: 'Равнина Спутника', site: [19.51, 178.69, 154],
    height: 93000, back: 82000, epoch: 2451543.85
  },
  {
    body: 'Europa', id: 'europa/conamara', label: 'Конамара', site: [9.7, 87.3, 110],
    height: 39000, back: 55000, epoch: 2451544.83
  },
  {
    body: 'Europa', id: 'europa/lineae', label: 'Парные гряды', site: [34.9, 77.05, 141],
    height: 3800, back: 5600, epoch: 2451545.01
  }
]

/** Measure flight height from the same liquid surface as camera collision. */
export function flightSurface(field: Pick<TerrainHeightField, 'radiusKm' | 'surfaceRadiusUnits' | 'midbandParams'>, up: Vector3) {
  const land = field.surfaceRadiusUnits(up)
  const { waterLevelMeters, waterCaps } = field.midbandParams
  if (waterLevelMeters === null || waterRegion(waterCaps, up) < 0) return land
  return Math.max(land, toThreeJSUnits(field.radiusKm + waterLevelMeters / 1000))
}

export function coursePose(route: Route, ground: (up: Vector3) => number, progress = 0) {
  const [lat, lon, bearing] = route.site.map((degrees) => degrees * rad)
  const up = new Vector3(-Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon))
  const east = new Vector3(Math.sin(lon), 0, Math.cos(lon))
  const direction = new Vector3().crossVectors(up, east).multiplyScalar(Math.cos(bearing))
    .addScaledVector(east, Math.sin(bearing))
  if (route.back !== undefined) {
    const target = up.clone().multiplyScalar(ground(up))
    const eye = target.clone().addScaledVector(up, route.height * meter).addScaledVector(direction, route.back * meter)
    return { eye, target, up }
  }
  const t = Math.min(1, Math.max(0, progress))
  if (route.approach) {
    // Держим высоту относительно места назначения, чтобы камера плавно
    // перелетала через вал. В начале и конце пути скорость стремится к нулю.
    const { distance, heightDecay, rangeDecay, lookAhead } = route.approach
    const ramp = (x: number) => x * (1 - Math.max(0, 1 - x / 0.1) ** 3)
    const remaining = t < 0.5 ? 1 - ramp(t) : ramp(1 - t)
    const decay = (rate: number) => Math.expm1(rate * remaining) / Math.expm1(rate)
    const base = ground(up)
    const angle = distance * meter / base * decay(rangeDecay)
    const c = Math.cos(angle), s = Math.sin(angle)
    const radial = up.clone().multiplyScalar(c).addScaledVector(direction, s)
    const forward = up.clone().multiplyScalar(s).addScaledVector(direction, -c)
    const height = 50 + (route.height - 50) * decay(heightDecay)
    const radius = Math.max(base + height * meter, ground(radial) + 35 * meter)
    const eye = radial.clone().multiplyScalar(radius)
    // При сближении плавно переводим взгляд с точки прибытия на дальний склон.
    const y = radius - base * c - 50 * meter + lookAhead * meter * Math.tan(route.pitch * rad)
    const x = base * s + lookAhead * meter
    const target = eye.clone().add(forward).addScaledVector(radial, -y / x)
    return { eye, target, up: radial }
  }
  let { height, pitch } = route
  if (route.duration) {
    // Угловой размер рельефа растёт с почти постоянной скоростью.
    // Заход по касательной замедляется с 13 км до сотен метров хода.
    const remaining = 1 - t
    const back = 12200 * remaining ** 3 + 1250 * remaining
    up.addScaledVector(direction, -back * meter / ground(up)).normalize()
    direction.projectOnPlane(up).normalize()
    height = 40 * (route.height / 40) ** remaining
    pitch = 9 + (pitch - 9) * remaining ** 1.8
  }
  const eye = up.clone().multiplyScalar(ground(up) + height * meter)
  const target = eye.clone().add(direction).addScaledVector(up, -Math.tan(pitch * rad))
  return { eye, target, up }
}
