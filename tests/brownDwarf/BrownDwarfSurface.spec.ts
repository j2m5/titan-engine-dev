import { BROWN_DWARF_DEFAULTS } from '@/core/renderables/BrownDwarf/BrownDwarfParameters'
import { brownDwarfStorms, MAX_STORMS } from '@/core/renderables/BrownDwarf/BrownDwarfWeather'
import { AppShaderChunk } from '@/core/materials/shaders/lib/chunks'
import { brownDwarfSurface } from '@/core/materials/shaders/lib/chunks/BrownDwarfSurface'
import {
  bdBandChaos,
  bdBands,
  bdBreath,
  bdCloudTau,
  bdCompose,
  bdDepth,
  bdGap,
  bdOctaveWeight,
  bdPolarWeight,
  bdShade,
  bdShearAngle,
  bdTauEff,
  bdTransmit,
  bdWarpLatitude,
  BREATH_AXES,
  DECK_RELIEF_HIGH,
  DECK_RELIEF_LOW,
  GAP_GLOW_FLOOR,
  GAP_MIN_WIDTH,
  HDR_CEILING,
  OCTAVE_CUTOFF,
  OCTAVE_NYQUIST
} from './brownDwarfSurfaceMirror'

describe('чанк brownDwarfSurface: композиция через пропускание', () => {
  it('зарегистрирован в AppShaderChunk', () => {
    expect(AppShaderChunk.brownDwarfSurface).toBe(brownDwarfSurface)
  })

  it('пропускание монотонно убывает по толще', () => {
    const samples = [0, 0.5, 1, 2, 4, 8].map((tau) => bdTransmit(tau))

    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]).toBeLessThan(samples[i - 1])
    }
  })

  it('нулевая толща открывает нутро целиком', () => {
    expect(bdCompose(0.2, 9, bdTransmit(0))).toBeCloseTo(9)
  })

  it('большая толща оставляет только палубу', () => {
    expect(bdCompose(0.2, 9, bdTransmit(20))).toBeCloseTo(0.2, 5)
  })

  it('лимб набирает толщу: tauEff растёт при падении mu', () => {
    const center = bdTauEff(0.5, 1, 3)
    const edge = bdTauEff(0.5, 0.1, 3)

    expect(edge).toBeGreaterThan(center)
    // на самом лимбе прогалины закрыты полностью
    expect(bdTransmit(bdTauEff(0.5, 1e-4, 3))).toBeCloseTo(0, 6)
  })

  it('tauEff не даёт NaN на вырожденном mu', () => {
    expect(Number.isFinite(bdTauEff(0.5, 0, 3))).toBe(true)
  })
})

describe('дыхание яркости: пересев формы невозможен', () => {
  const amplitude = 0.08
  const dirs = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [0.577, 0.577, 0.577]
  ]

  it('лежит в [1-a, 1+a] при любом времени, включая скачки', () => {
    // Скачки времени — сценарий фриза: фоновая вкладка, CDP-скриншот, GC.
    // Прошлая арка умерла на том, что такой скачок пересеивал УЗОР; здесь
    // время физически не может выйти за амплитуду и не трогает форму.
    const times = [0, 0.016, 1, 60, 3600, 1e6, -1e6]

    for (const t of times) {
      for (const dir of dirs) {
        const value = bdBreath(dir, t, amplitude)

        expect(value).toBeGreaterThanOrEqual(1 - amplitude - 1e-9)
        expect(value).toBeLessThanOrEqual(1 + amplitude + 1e-9)
      }
    }
  })

  it('нулевая амплитуда делает объект полностью статичным по яркости', () => {
    expect(bdBreath([1, 0, 0], 12345, 0)).toBe(1)
  })

  it('положительная амплитуда действительно меняет яркость со временем', () => {
    // Дополняет проверку границ: константная функция тоже уложилась бы в
    // [1-a, 1+a], но не дышала бы. Без этой проверки обнулённая сумма
    // синусов прошла бы все тесты файла.
    expect(bdBreath(dirs[0], 0, amplitude)).not.toBeCloseTo(bdBreath(dirs[0], 10, amplitude), 6)
  })
})

describe('bdShade: единственная точка композиции на оба LOD', () => {
  it('совпадает с ручной сборкой из примитивов', () => {
    // cloud/cloudHigh и hot/hotDeep нарочно разные: одинаковые значения не
    // поймали бы забытый mix (композиция прошла бы тест и без него)
    const field: [number, number, number] = [0.4, 0.7, 0.3]
    const LIMB = 0.6
    const manual = bdCompose(
      (0.2 * (1 - field[1]) + 0.05 * field[1]) * (0.32 + 0.68 * 0.8),
      // Множитель яркости растёт с глубиной: без него красный канал был бы
      // равен gapGlow по всей прогалине разом
      (9 * (1 - field[2]) + 20 * field[2]) *
        (2 * (GAP_GLOW_FLOOR * (1 - field[2]) + 1 * field[2])) *
        // Лимбовое потемнение: у прогалины tau нулевой, и bdTauEff ей
        // потемнения не даёт
        (1 - LIMB * (1 - 0.8)) *
        bdBreath([1, 0, 0], 5, 0.08),
      bdTransmit(bdTauEff(field[0], 0.8, 3))
    )

    expect(bdShade(field, 0.8, [1, 0, 0], 0.2, 0.05, 9, 20, 3, 2, LIMB, 5, 0.08)).toBeCloseTo(
      Math.min(manual, HDR_CEILING),
      10
    )
  })

  it('держит потолок HDR', () => {
    // Открытая прогалина с абсурдной яркостью нутра упирается в потолок
    expect(bdShade([0, 1, 1], 1, [1, 0, 0], 0, 0, 1e6, 1e6, 3, 1, 0.6, 0, 0)).toBe(HDR_CEILING)
  })

  it('объявлена в чанке', () => {
    expect(brownDwarfSurface).toContain('vec3 bdShade(')
  })
})

describe('глубина прогалин', () => {
  it('нулевой порог выключает горячие ядра даже при нулевой плотности', () => {
    expect(bdDepth(0, 0)).toBe(0)
    expect(bdDepth(0.7, 0)).toBe(0)
  })

  it('открытая прогалина глубокая, сомкнутая палуба — нулевая', () => {
    expect(bdDepth(0, 0.42)).toBe(1)
    expect(bdDepth(0.05, 0.42)).toBe(1)
    expect(bdDepth(0.42, 0.42)).toBe(0)
    expect(bdDepth(0.8, 0.42)).toBe(0)
  })

  it('внутри прогалины есть градиент, а не ступенька', () => {
    // Ради этого глубина и берётся до порога: после него значение двоичное
    const samples = [0.05, 0.15, 0.25, 0.35].map((d) => bdDepth(d, 0.42))

    for (let i = 1; i < samples.length; i++) expect(samples[i]).toBeLessThan(samples[i - 1])
    expect(samples[0]).toBeGreaterThan(0.8)
    expect(samples[3]).toBeLessThan(0.2)
  })

  it('в полураскрытой прогалине жар ядра приглушён', () => {
    const half = bdDepth(0.21, 0.42)
    expect(half).toBeGreaterThan(0.25)
    expect(half).toBeLessThan(0.5)
  })

  it('объявлена в чанке и посчитана до порога', () => {
    expect(brownDwarfSurface).toContain('float bdDepth(')
    // Расчёт от пороговой толщи превратил бы градиент в ступеньку.
    expect(brownDwarfSurface).toContain('bdDepth(density, gapThreshold)')
  })
})

describe('яркость прогалины растёт с глубиной, а не только оттенок', () => {
  // Сравниваем одинаковый красный канал в открытом и частично закрытом просвете.
  const DEEP_GAP = 0.888
  const gap = (depth: number): number => bdShade([0, 0.5, depth], 1, [1, 0, 0], 0, 0, 1, 1, 3, 3.3, 0.6, 0, 0)

  it('ядро прогалины хотя бы вдвое ярче её кромки', () => {
    // Без множителя по глубине красный канал равен gapGlow по всей прогалине
    // разом: вся она уходит в плечо кривой и выцветает в белый
    expect(gap(DEEP_GAP) / gap(0)).toBeGreaterThan(2)
  })

  it('мелкая прореха не гаснет в чёрную дыру', () => {
    expect(gap(0)).toBeCloseTo(3.3 * GAP_GLOW_FLOOR, 10)
  })

  it('яркость монотонна по глубине', () => {
    const s = [0, 0.25, 0.5, 0.75, DEEP_GAP].map(gap)
    for (let i = 1; i < s.length; i++) expect(s[i]).toBeGreaterThan(s[i - 1])
  })
})

describe('лимбовое потемнение прогалины', () => {
  // tau = 0 — разошедшаяся палуба. Именно здесь bdTauEff бесполезен: ноль,
  // делённый на mu, остаётся нулём при любом угле
  const gapAt = (mu: number, u: number): number =>
    bdShade([0, 0.5, 0.888], mu, [1, 0, 0], 0, 0, 1, 1, 3, 3.3, u, 0, 0)

  it('яркость прогалины растёт с mu', () => {
    const s = [0, 0.25, 0.5, 0.75, 1].map((mu) => gapAt(mu, 0.6))

    for (let i = 1; i < s.length; i++) expect(s[i]).toBeGreaterThan(s[i - 1])
  })

  it('на силуэте остаётся пол 1 − u, а не ноль', () => {
    // Степенной закон pow(mu, k) дал бы здесь ноль, то есть чёрную кромку
    expect(gapAt(0, 0.6) / gapAt(1, 0.6)).toBeCloseTo(0.4, 10)
  })

  it('ноль — точный откат: mu перестаёт влиять', () => {
    const s = [0, 0.3, 0.7, 1].map((mu) => gapAt(mu, 0))

    for (const v of s) expect(v).toBe(s[0])
  })

  it('цвет палубы от лимбового потемнения не зависит', () => {
    // Без протечки снизу (hot = 0) палуба — чистый cloudLit. Множитель ложится
    // на glow и попасть сюда не может; если попал, значит его применили ко
    // всей композиции, а у палубы падение уже есть через tau·opticalDepth/mu
    const deck = (u: number): number =>
      bdShade([1, 0.5, 0], 0.4, [1, 0, 0], 0.25, 0.1125, 0, 0, 3, 3.3, u, 0, 0)

    expect(deck(1)).toBe(deck(0))
  })

  it('в чанке линейный закон, а не степенной', () => {
    expect(brownDwarfSurface).toContain('1.0 - uLimbDarkening * (1.0 - mu)')
    expect(brownDwarfSurface).not.toContain('pow(mu')
  })
})

describe('тёмная палуба не ровная', () => {
  it('плотные облака темнеют к лимбу, оставаясь видимыми на силуэте', () => {
    const deckAt = (mu: number) => bdShade([1, 0, 0], mu, [0, 0, 1], 0.2, 0.1, 0, 0, 100, 1, 0, 0, 0)

    expect(deckAt(0)).toBeGreaterThan(0)
    expect(deckAt(0)).toBeLessThan(deckAt(0.5))
    expect(deckAt(0.5)).toBeLessThan(deckAt(1))
  })

  // Жалоба владельца: светлые полосы детализированы, тёмные однородны.
  // Причина была в том, что два механизма гасили друг друга — цвет палубы
  // темнел с высотой верхушки, а тоновый множитель с высотой светлел.
  // Перепад выходил 1.11 раза, то есть палуба читалась плоской.
  const deck = (h: number, hot: number): number =>
    bdShade([1, h, 0], 1, [1, 0, 0], 0.25, 0.1125, hot, hot, 3, 3.3, 0.6, 0, 0)

  it('сама палуба даёт перепад больше двух раз', () => {
    expect(deck(0, 0) / deck(1, 0)).toBeGreaterThan(2)
  })

  it('с протечкой свечения снизу перепад остаётся заметным', () => {
    // Протечка постоянна по палубе и слегка сглаживает перепад
    expect(deck(0, 1) / deck(1, 1)).toBeGreaterThan(1.6)
  })

  it('толща палубы следует плотности и выше порога', () => {
    // Порог обрезал всё плотнее себя в единицу, и форма вихрей в тёмных
    // областях терялась — хотя в плотности она ровно та же, что в светлых
    expect(brownDwarfSurface).toContain('BD_DECK_RELIEF_LOW, BD_DECK_RELIEF_HIGH, density')
    expect(brownDwarfSurface).toContain('density) * relief')
  })
})

describe('разделение погоды и оптической толщи', () => {
  it('в толщу время не входит', () => {
    const start = brownDwarfSurface.indexOf('float bdTauEff(')
    const end = brownDwarfSurface.indexOf('vec3 bdCompose(')

    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)

    const tauEff = brownDwarfSurface.slice(start, end)

    expect(tauEff).not.toContain('uWeatherPhase')
    // Граница слова обязательна: `float tau` содержит `float t` подстрокой
    expect(tauEff).not.toMatch(/\bfloat t\b/)
  })

  it('дыхание собрано на синусах, а не на шуме', () => {
    const breath = brownDwarfSurface.slice(brownDwarfSurface.indexOf('float bdBreath'))

    expect(breath).toContain('sin(')
    expect(breath).not.toContain('snoise')
    expect(breath).not.toContain('fbm')
  })

  it('числовые константы GLSL синхронизированы с зеркалом', () => {
    // Без этой проверки оси дыхания, коэффициенты тона палубы и потолок HDR
    // можно поменять прямо в GLSL, оставив зеркало (и остальные тесты файла,
    // которые гоняют только TS-сторону) прежними.
    expect(brownDwarfSurface).toContain(`#define BD_HDR_CEILING ${HDR_CEILING.toFixed(1)}`)
    expect(brownDwarfSurface).toContain(`#define BD_DECK_RELIEF_LOW ${DECK_RELIEF_LOW}`)
    expect(brownDwarfSurface).toContain(`#define BD_DECK_RELIEF_HIGH ${DECK_RELIEF_HIGH}`)
    expect(brownDwarfSurface).toContain(`#define BD_OCTAVE_NYQUIST ${OCTAVE_NYQUIST}`)
    expect(brownDwarfSurface).toContain(`#define BD_OCTAVE_CUTOFF ${OCTAVE_CUTOFF.toFixed(1)}`)

    for (const [x, y, z] of BREATH_AXES) {
      expect(brownDwarfSurface).toContain(`vec3(${x}, ${y}, ${z})`)
    }
  })

  it('частоты и фазовые коэффициенты дыхания зафиксированы', () => {
    // В зеркале не вынесены в отдельные константы (зашиты в bdBreath),
    // поэтому фиксируются термом целиком — правка множителя или
    // коэффициента при t в GLSL уронит эту строку.
    expect(brownDwarfSurface).toContain('vec3(0.71, 0.43, 0.55)) * 3.0 + t * 0.11')
    expect(brownDwarfSurface).toContain('vec3(-0.36, 0.82, 0.44)) * 5.0 - t * 0.07')
    expect(brownDwarfSurface).toContain('vec3(0.52, -0.29, 0.8)) * 8.0 + t * 0.19')
  })
})

describe('аналитическое поле: полосы и порог', () => {
  it('полосы меняют фазу от пояса к поясу', () => {
    // Центры соседних поясов: sin там равен ровно ∓1, знаки максимально
    // разнесены. Широты выводятся из bandCount, а не подобраны
    const bandCount = 9
    const center = (band: number): number => (band + 0.5) / bandCount

    expect(bdBands(center(1), 0, bandCount, 0)).toBeCloseTo(0, 6)
    expect(bdBands(center(2), 0, bandCount, 0)).toBeCloseTo(1, 6)
  })

  it('шум гнёт полосы, а не сдвигает их целиком', () => {
    // При turbulence = 0 шум на полосы не влияет вовсе
    const flat = bdBands(0.2, 0.9, 9, 0)
    const bent = bdBands(0.2, 0.9, 9, 1.6)

    expect(flat).toBeCloseTo(bdBands(0.2, -0.9, 9, 0), 10)
    expect(bent).not.toBeCloseTo(flat, 3)
  })

  it('порог даёт полный размах: по обе стороны — чистые ноль и единица', () => {
    // Ровно то, чего не было у запекания: провалы и гребни, а не средний тон
    expect(bdGap(0.1, 0.5, 0.01, 0)).toBe(0)
    expect(bdGap(0.9, 0.5, 0.01, 0)).toBe(1)
  })

  it('полуширина порога растёт с футпринтом, а на импосторе съедает край', () => {
    // Огромный футпринт (билборд в 12 px) обязан вырождать порог в усреднение
    const sharp = bdGap(0.52, 0.5, 0.001, 0)
    const blurred = bdGap(0.52, 0.5, 0.5, 0)

    expect(sharp).toBeGreaterThan(0.9)
    expect(blurred).toBeGreaterThan(0.4)
    expect(blurred).toBeLessThan(0.6)
  })

  it('нижний предел полуширины не даёт краю выродиться в ступеньку', () => {
    expect(bdGap(0.5 + GAP_MIN_WIDTH * 0.5, 0.5, 0, 0)).toBeGreaterThan(0)
    expect(bdGap(0.5 + GAP_MIN_WIDTH * 0.5, 0.5, 0, 0)).toBeLessThan(1)
  })
})

describe('мягкость кромки палубы', () => {
  it('мягкость расширяет переход', () => {
    // Плотность 0.40 при пороге 0.42 сегодня лежит ВНЕ полосы перехода
    // (полуширина 0.004), то есть читается чистой прогалиной
    expect(bdGap(0.4, 0.42, 0, 0)).toBe(0)
    expect(bdGap(0.4, 0.42, 0, 0.04)).toBeGreaterThan(0.1)
  })

  it('мягкость складывается с футпринтом, а не заменяет его', () => {
    // При огромном футпринте порог и так размыт — мягкость обязана размыть ещё
    const wide = bdGap(0.3, 0.42, 0.4, 0)
    const wider = bdGap(0.3, 0.42, 0.4, 0.04)

    expect(wide).toBeGreaterThan(0)
    expect(wider).toBeGreaterThan(wide)
  })

  it('нулевая мягкость сохраняет сглаживание поперёк пояса', () => {
    // У синусоиды амплитудой 0.325 при шаге 0.2 пояса полуширина ~0.102.
    expect(bdGap(0.4, 0.5, 0.2, 0)).toBeCloseTo(0, 3)
    expect(bdGap(0.45, 0.5, 0.2, 0)).toBeCloseTo(0.162, 3)
    expect(bdGap(0.5, 0.5, 0.2, 0)).toBeCloseTo(0.5)
  })

  it('нутро палубы остаётся непрозрачным: смягчается кромка, а не пояс', () => {
    const tau = bdCloudTau(0.6, 0.42, 0, 0.04)

    expect(bdTransmit(bdTauEff(tau, 1, 3))).toBeLessThan(0.1)
  })

  it('дымка оставляет пустой просвет прозрачным и смягчает частичный у лимба', () => {
    const tau = bdCloudTau(0.1, 0.42, 0, 0.1)

    expect(bdCloudTau(0, 0.42, 0, 0.1)).toBe(0)
    expect(bdTransmit(bdTauEff(tau, 1, 3))).toBeGreaterThan(0.9)
    expect(bdTransmit(bdTauEff(tau, 0.05, 3))).toBeLessThan(0.25)
  })

  it('глубокий просвет сохраняет свет при двух пикселях на пояс', () => {
    // Даже при совместном действии мягкости и экранного фильтра
    // не должно быть дополнительной толщи в прозрачном центре.
    expect(bdGap(0.08, 0.42, 0.5, 0.2)).toBe(0)
    expect(bdGap(0.25, 0.42, 0.5, 0.2)).toBeGreaterThan(0)
  })
})

describe('структурный контракт поля', () => {
  it('bdField не берёт вторую производную через отфильтрованный шум', () => {
    expect(brownDwarfSurface).toContain('vec4 bdField(')
    expect(brownDwarfSurface.replace(/\/\/.*$/gm, '')).not.toContain('fwidth(density)')
  })

  it('погоду задаёт фаза симуляции, часы кадра не участвуют', () => {
    expect(brownDwarfSurface).toContain('uWeatherPhase')
    expect(brownDwarfSurface).not.toMatch(/\btime\b/)
  })

  it('поле не держит собственной копии fbm', () => {
    // fbm живёт в чанке звезды; дубль — второй источник правды
    expect(brownDwarfSurface).not.toContain('float fbm(')
  })
})

describe('турбулентность коричневого карлика', () => {
  it('коробление сдвигает широту, а нулевая ручка его выключает', () => {
    expect(bdWarpLatitude(0.3, 0.8, 0)).toBe(0.3)
    expect(bdWarpLatitude(0.3, 0.8, 0.1)).toBeCloseTo(0.3728, 10)
    expect(bdWarpLatitude(1, -0.8, 0.1)).toBe(1)
    expect(bdWarpLatitude(-1, 0.8, 0.1)).toBe(-1)
  })

  it('пояса перестают быть равной ширины: расстояния между нулями расходятся', () => {
    // Нули sin(широта·PI·bandCount) — границы поясов. При короблении
    // расстояния между ними обязаны различаться, иначе это та же линейка
    const bandCount = 9
    const noise = (y: number): number => Math.sin(y * 17.3) * Math.cos(y * 7.1)
    const edges: number[] = []

    for (let y = -0.9; y < 0.9; y += 0.0005) {
      const a = Math.sin(bdWarpLatitude(y, noise(y), 0.08) * Math.PI * bandCount)
      const b = Math.sin(bdWarpLatitude(y + 0.0005, noise(y + 0.0005), 0.08) * Math.PI * bandCount)

      if (a * b < 0) edges.push(y)
    }

    const widths = edges.slice(1).map((e, i) => e - edges[i])
    const spread = Math.max(...widths) / Math.min(...widths)

    expect(edges.length).toBeGreaterThan(8)
    expect(spread).toBeGreaterThan(1.3)
  })

  it('сдвиг меняет знак от пояса к поясу', () => {
    const bandCount = 9
    const center = (band: number): number => (band + 0.5) / bandCount

    expect(bdShearAngle(center(1), bandCount, 0.5)).toBeCloseTo(-0.45, 10)
    expect(bdShearAngle(center(2), bandCount, 0.5)).toBeCloseTo(0.45, 10)
    expect(bdShearAngle(center(2), bandCount, 0.5, Math.PI / 2)).toBeGreaterThan(0.5)
  })

  it('нулевой сдвиг — точка отката', () => {
    // toBeCloseTo, а не toBe: sin(...) может быть отрицательным, и
    // IEEE754 отрицательное×0 даёт -0 — Object.is(-0, 0) внутри toBe ложно,
    // хотя по величине это тот же ноль
    expect(bdShearAngle(0.37, 9, 0)).toBeCloseTo(0, 10)
  })

  it('пер-поясная сила турбулентности лежит в [0.4, 1] и не обнуляется', () => {
    // Ноль означал бы пояс без всякой турбулентности — гладкую полосу
    for (const n of [-1, -0.5, 0, 0.5, 1]) {
      expect(bdBandChaos(n)).toBeGreaterThanOrEqual(0.4)
      expect(bdBandChaos(n)).toBeLessThanOrEqual(1)
    }
  })
})

describe('структурный контракт турбулентности', () => {
  it('поле берёт деталь двух масштабов', () => {
    const start = brownDwarfSurface.indexOf('vec4 bdField(')
    const end = brownDwarfSurface.indexOf('float bdTauEff(')
    const field = brownDwarfSurface.slice(start, end)

    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    expect((field.match(/\bbdFbm\(/g) ?? []).length).toBe(3)
    expect(field).toContain('bdVeil(upperDir)')
  })
})

describe('полярный развал поясов', () => {
  it('на экваторе полосы целы, у полюса гаснут', () => {
    expect(bdPolarWeight(0, 1)).toBe(1)
    expect(bdPolarWeight(0.5, 1)).toBe(1)
    expect(bdPolarWeight(0.99, 1)).toBe(0)
  })

  it('переход монотонный и симметричный по знаку широты', () => {
    const samples = [0.75, 0.8, 0.85, 0.9, 0.95].map((y) => bdPolarWeight(y, 1))

    for (let i = 1; i < samples.length; i++) expect(samples[i]).toBeLessThan(samples[i - 1])
    expect(bdPolarWeight(-0.88, 1)).toBeCloseTo(bdPolarWeight(0.88, 1), 12)
  })

  it('нулевая ручка — точка отката: пояса доходят до полюсов', () => {
    expect(bdPolarWeight(0.99, 0)).toBe(1)
  })
})

describe('структурный контракт вихрей', () => {
  it('вихри стоят до вычисления домена шума, иначе они его не коробят', () => {
    const field = brownDwarfSurface.slice(brownDwarfSurface.indexOf('vec4 bdField('))
    const vort = field.indexOf('bdVortices(')
    const domain = field.indexOf('vec3 p =')

    expect(vort).toBeGreaterThanOrEqual(0)
    expect(domain).toBeGreaterThan(vort)
  })

  it('число и расположение вихрей задаёт материал тела', () => {
    expect(brownDwarfSurface).toContain('uStorms[i]')
    expect(brownDwarfSurface).toContain('uStormCount')
  })
})

describe('координаты циклонов', () => {
  const layout = (bandCount: number, seed = 4096) =>
    brownDwarfStorms({ stormRadius: BROWN_DWARF_DEFAULTS.stormRadius, bandCount, seed })

  it('у каждого сида воспроизводимый набор центров на тёмных поясах', () => {
    for (const count of [3.5, 4.5, 9]) {
      const storms = layout(count)
      expect(storms).toHaveLength(MAX_STORMS)
      expect(storms).toEqual(layout(count))
      expect(storms).not.toEqual(layout(count, 8192))
      for (const storm of storms) {
        expect(bdBands(storm.x, 0, count, 1.6)).toBeCloseTo(1, 6)
        expect(Math.abs(storm.y)).toBeLessThanOrEqual(Math.PI)
      }
    }
  })

  it('при малом числе поясов оси конечны и лежат за пределами полярных шапок', () => {
    for (const storm of layout(0.5)) {
      expect(Math.abs(storm.x)).toBeLessThanOrEqual(0.85)
      expect(storm.toArray().every(Number.isFinite)).toBe(true)
    }
  })

  it('учитывает длину параллели и сохраняет вытянутость на разных широтах', () => {
    for (const [i, storm] of layout(4.5).entries()) {
      const cos = Math.sqrt(1 - storm.x ** 2)
      const north = 1 / (storm.z * cos)
      const east = cos / Math.abs(storm.w)
      expect(east / north).toBeCloseTo(1.45)
      if (i === 0) expect(north).toBeCloseTo(BROWN_DWARF_DEFAULTS.stormRadius)
      else expect(north).toBeLessThan(BROWN_DWARF_DEFAULTS.stormRadius)
    }
  })
})

describe('ограничение октав по экрану', () => {
  it('вблизи вес ровно единица: правка тождественна', () => {
    // Главное свойство безопасности арки. smoothstep возвращает ноль ниже
    // edge0, значит ниже порога Найквиста гашения нет вовсе, и крупный план
    // не меняется
    for (const frequency of [1, 2, 4, 8, 16, 32]) {
      expect(bdOctaveWeight(0.001, frequency)).toBe(1)
    }

    // Ровно на пороге — ещё единица
    expect(bdOctaveWeight(OCTAVE_NYQUIST / 32, 32)).toBe(1)
  })

  it('за отсечкой вес ровно ноль', () => {
    expect(bdOctaveWeight(OCTAVE_CUTOFF, 1)).toBe(0)
    expect(bdOctaveWeight(1, 32)).toBe(0)
  })

  it('вес не растёт с частотой и проходит весь диапазон', () => {
    const weights = [1, 2, 4, 8, 16, 32].map((frequency) => bdOctaveWeight(0.05, frequency))

    for (let i = 1; i < weights.length; i++) expect(weights[i]).toBeLessThanOrEqual(weights[i - 1])

    expect(weights[0]).toBe(1)
    expect(weights[weights.length - 1]).toBe(0)
  })

  it('вес зависит от произведения следа на частоту, а не от их суммы', () => {
    // Одинаковое произведение (0.7) при разной сумме (2.35 против 1.7) —
    // вес обязан совпасть. Именно поэтому вызову с доменом p * 4 нужен
    // footprint * 4, а не footprint как есть
    expect(bdOctaveWeight(0.35, 2)).toBeCloseTo(bdOctaveWeight(0.7, 1), 12)

    // Другое произведение — вес обязан отличаться, иначе проверка выше
    // прошла бы и при полностью постоянной функции
    expect(bdOctaveWeight(0.9, 1)).toBeLessThan(bdOctaveWeight(0.7, 1))
  })

  it('в чанке своя fbm, и делит она на сумму ВЫЖИВШИХ амплитуд', () => {
    expect(brownDwarfSurface).toContain('float bdOctaveWeight(')
    expect(brownDwarfSurface).toContain('float bdFbm(')
    // Деление на полную сумму уплощало бы поле с дистанцией
    expect(brownDwarfSurface).toContain('maxValue += amplitude * w')
  })

  it('у независимых слоёв своё ограничение частоты с учётом масштаба', () => {
    expect(brownDwarfSurface).toContain('float footprint = starDomainPerPixel(p)')
    expect(brownDwarfSurface).toContain('bdFbm(p, 6, 0.85, footprint)')
    expect(brownDwarfSurface).toContain('starDomainPerPixel(wisps) * BD_FINE_SCALE')
    expect(brownDwarfSurface).toContain('bdFbm(p * 2.3 + 11.0, 4, 0.7, footprint * 2.3)')
  })
})
