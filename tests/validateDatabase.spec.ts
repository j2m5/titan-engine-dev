import { describe, it, expect } from 'vitest'
import { validateDatabase, DatabaseSnapshot, ScenarioRefs } from '@/core/framework/validation/validateDatabase'
import { shippedSnapshot } from './helpers/shippedSnapshot'
import { LinearSRGBColorSpace, NoColorSpace, SRGBColorSpace } from 'three'
import { validCloudConfig } from './clouds/cloudFixtures'

it('validates explicit clouds against actor resource links and reports actor and cloud field', () => {
  const db = baseSnapshot()
  db.actors.push(planet(11, 10))
  const clouds = validCloudConfig()
  db.renderingObjects.push({ id: 91, actorId: 11, data: { clouds } })
  db.resources.push({ id: 32, resourceType: 'diffuse', lifecycle: 'resident', path: 'cloud.png' })
  db.actorResource.push({ id: 1, actorId: 10, resourceId: 32 })
  expect(validateDatabase(db).errors).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ entity: 11, message: expect.stringContaining('clouds.layers[0].pattern.map') })
    ])
  )
  db.actorResource.push({ id: 2, actorId: 11, resourceId: 32 })
  expect(validateDatabase(db).errors.filter((issue) => issue.message.includes('clouds.'))).toEqual([])
})

it('не связывает облака с ресурсом по двум некорректным actorId = NaN', () => {
  const db = baseSnapshot()
  db.resources.push({ id: 32, resourceType: 'diffuse', lifecycle: 'resident', path: 'cloud.png' })
  db.actorResource.push({ id: 1, actorId: NaN, resourceId: 32 })
  db.renderingObjects.push({ id: 91, actorId: NaN, data: { clouds: validCloudConfig() } })
  const messages = validateDatabase(db).errors.map(issue => issue.message)
  expect(messages).toContainEqual(expect.stringContaining('clouds.layers[0].pattern.map'))
})

it('проверяет облака всех акторов без повторного обхода связей для каждой строки', () => {
  const readsFor = (count: number) => {
    const db = baseSnapshot()
    let reads = 0
    db.resources.push({ id: 32, resourceType: 'diffuse', lifecycle: 'resident', path: 'cloud.png' })
    db.actorResource.push({
      id: 1, resourceId: 32,
      get actorId() {
        reads++
        return 11
      }
    })
    for (let id = 11; id < 11 + count; id++) {
      db.actors.push(planet(id, 10))
      db.renderingObjects.push({ id: 100 + id, actorId: id, data: { clouds: validCloudConfig() } })
    }
    const problems = validateDatabase(db).errors.filter(issue => issue.message.includes('clouds.'))
    const missing = new Set(problems.map(issue => issue.entity))
    expect(missing.has(11)).toBe(false)
    expect(missing.size).toBe(count - 1)
    return reads
  }
  const single = readsFor(1)
  expect(single).toBeGreaterThan(0)
  expect(readsFor(32)).toBe(single)
})

/**
 * Минимальный валидный снимок: один анкор-актор (barycenter) без обязательных связей.
 * Каждый тест мутирует копию под конкретный нарушаемый инвариант.
 */
function baseSnapshot(): DatabaseSnapshot {
  return {
    categories: [
      { id: 1, alias: 'barycenter', name: 'Barycenter' },
      { id: 4, alias: 'planet', name: 'Planet' },
      { id: 3, alias: 'star', name: 'Star' }
    ],
    actors: [{ id: 10, categoryId: 1, parentId: null, name: 'Root', description: '', color: '#fff' }],
    orbits: [],
    rotationObjects: [],
    physicalObjects: [],
    renderingObjects: [],
    placements: [],
    resources: [],
    actorResource: []
  }
}

/** Полноценный актор-планета со всеми обязательными связями — без warnings */
function planet(id: number, parentId: number) {
  return { id, categoryId: 4, parentId, name: `P${id}`, description: '', color: '#fff' }
}

describe('validateDatabase — diagnostic pipeline', () => {
  it('keeps relation, property, rendering, positioning, component and scenario diagnostics in order', () => {
    const db = baseSnapshot()
    db.actors.push(planet(11, 10))
    db.resources.push({ id: 32, resourceType: 'diffuse', lifecycle: 'resident', path: 'image.png', colorSpace: 'invalid' as never })
    db.renderingObjects.push({ id: 91, actorId: 999, data: null as never })
    db.placements.push({ id: 71, actorId: 10, x: 0, y: 0, z: 0 })

    const result = validateDatabase(db, [{ id: 1, rootId: 10, initialTargetId: 999, lightSources: [], skybox: [] }])

    expect(result.issues).toEqual([
      { level: 'error', collection: 'renderingObjects', entity: 91, message: 'renderingObjects#91.actorId=999 references missing record' },
      { level: 'error', collection: 'resources', entity: 32, message: 'resources#32 colorSpace must be omitted, "", "srgb" or "srgb-linear"' },
      { level: 'error', collection: 'renderingObjects', entity: 91, message: 'renderingObjects#91 data must be a non-null JSON object' },
      { level: 'error', collection: 'placements', entity: 71, message: 'placements#71 (actor 10, barycenter) will never be applied: the category is positioned as "keplerian", not "placed"' },
      { level: 'error', collection: 'actors', entity: 11, message: 'Actor 11 (planet) "P11" has no physicalObject' },
      { level: 'warning', collection: 'actors', entity: 11, message: 'Actor 11 (planet) "P11" has no renderingObject' },
      { level: 'warning', collection: 'actors', entity: 11, message: 'Actor 11 (planet) "P11" has no orbit' },
      { level: 'error', collection: 'scenarios', entity: 1, message: 'scenarios#1.initialTargetId=999 must reference an actor in this system' }
    ])
    expect(result.errors).toEqual([...result.issues.slice(0, 5), result.issues[7]])
    expect(result.warnings).toEqual(result.issues.slice(5, 7))
    expect(result.ok).toBe(false)
  })

  it.each([null, [], false])('excludes rejected atmosphere data %j from specialized validation', (data) => {
    const db = baseSnapshot()
    db.categories.push({ id: 5, alias: 'atmosphere', name: 'Atmosphere' })
    db.actors.push({ ...planet(11, 10), categoryId: 5 })
    db.renderingObjects.push({ id: 91, actorId: 11, data: data as never })

    expect(validateDatabase(db).issues).toEqual([
      { level: 'error', collection: 'renderingObjects', entity: 91, message: 'renderingObjects#91 data must be a non-null JSON object' }
    ])
  })
})

describe('validateDatabase — поверхность планеты', () => {
  function surfaceErrors(data: Record<string, unknown>) {
    const db = baseSnapshot()
    db.actors.push(planet(11, 10))
    db.physicalObjects.push({ id: 1, actorId: 11, parentId: null, radius: 800, mass: 1, axialTilt: 0, rotationPeriod: 1, temperature: 0 })
    db.renderingObjects.push({ id: 71, actorId: 11, data })
    return validateDatabase(db).errors
  }

  it.each([
    ['terrainClass', 'rocky'],
    ['landform', 'unknown'],
    ['midbandWavelengthKm', 0],
    ['bedrockStrength', 1.1],
    ['terrainShadowSoftness', 0],
    ['regolithMix', -0.1],
    ['boulderDensity', 3],
    ['cliffMaterial', 'missing'],
    ['cliffMaterial', ['layered']],
    ['steepFull', 0.1],
    ['macroStructureSlopeFull', 0.2],
    ['frostLineWidthMeters', 0],
    ['waterRoughness', 0],
    ['terrainWetDarken', 2]
  ] as const)('указывает строку и актора для %s = %j даже без уровня воды', (key, value) => {
    const errors = surfaceErrors({ [key]: value })
    expect(errors).toMatchObject([{ collection: 'renderingObjects', entity: 71 }])
    expect(errors[0].message).toContain('actor 11')
    expect(errors[0].message).toContain(key)
  })

  it('принимает дефолты, явное отключение пресета и граничные значения', () => {
    expect(surfaceErrors({})).toEqual([])
    expect(surfaceErrors({
      terrainClass: 'none', landform: 'none', midbandWavelengthKm: null, waterLevelMeters: null,
      bedrockStrength: 0, boulderDensity: 2, cliffMaterial: 'jointed', regolithMix: 1, waterRoughness: 1
    })).toEqual([])
  })

  it('не применяет параметры планеты к другой категории', () => {
    const db = baseSnapshot()
    db.renderingObjects.push({ id: 71, actorId: 10, data: { landform: 'other', waterRoughness: 0 } })
    expect(validateDatabase(db).errors).toEqual([])
  })

  it('проверяет явно заданные области воды и у других категорий', () => {
    const db = baseSnapshot()
    db.renderingObjects.push({ id: 71, actorId: 10, data: { waterRegions: [] } })
    expect(validateDatabase(db).errors).toMatchObject([{
      collection: 'renderingObjects', entity: 71, message: expect.stringContaining('waterRegions')
    }])
    db.renderingObjects[0].data.waterRegions = [[86, 355, 10]]
    expect(validateDatabase(db).errors).toEqual([])
  })
})

describe('validateDatabase — liquid surfaces', () => {
  function errorsFor(data: Record<string, unknown>) {
    const db = baseSnapshot()
    db.actors.push(planet(11, 10))
    db.physicalObjects.push({ id: 1, actorId: 11, parentId: null, radius: 800, mass: 1, axialTilt: 0, rotationPeriod: 1, temperature: 0 })
    db.renderingObjects.push({ id: 71, actorId: 11, data: { emission: 1, waterLevelMeters: 0, ...data } })
    return validateDatabase(db).errors.filter(e => e.collection === 'renderingObjects' && e.entity === 71)
  }

  it('accepts a default ocean and separate polar seas on an unrelated planet', () => {
    expect(errorsFor({})).toEqual([])
    expect(errorsFor({ waterLevelMeters: -272, waterProfile: 'methane', waterRegions: [[86, 355, 10], [-65, 12, 4]] })).toEqual([])
  })

  it('respects preset inheritance when validating coastal relief before loading terrain', () => {
    const coast = { shoreReliefMeters: 8, terrainClass: 'none' }
    expect(errorsFor(coast).map(e => e.message).join(' ')).toContain('shoreReliefMeters')
    expect(errorsFor({ ...coast, landform: 'eroded', bedrockStrength: 0.25 })).toEqual([])
    expect(errorsFor({ ...coast, terrainClass: 'rocky-atmosphere' })).toEqual([])
    expect(errorsFor({ ...coast, terrainClass: 'rocky-atmosphere', bedrockStrength: 0 })
      .map(e => e.message).join(' ')).toContain('shoreReliefMeters')
  })

  it.each([
    ['waterLevelMeters', '0'],
    ['waterLevelMeters', -800000],
    ['waterRegions', [[100, 25, 30]]],
    ['waterProfile', 'invalid'],
    ['waterSwell', 4],
    ['waterFoamSurfMeters', 2],
    ['waterAbsorption', [0.1, 0.1, 0]]
  ] as const)('reports invalid %s before the editor writes the database', (key, value) => {
    expect(errorsFor({ [key]: value }).map(e => e.message).join(' ')).toContain(key)
  })
})

describe('validateDatabase — optional enums', () => {
  it.each([null, 0, 2, '1', true])('rejects invalid direction %j', (direction) => {
    const db = baseSnapshot()
    db.rotationObjects.push({ id: 1, actorId: 10, meridianAngle: 0, ascendingNode: 0,
      inclination: 0, period: 1, direction: direction as never })
    expect(validateDatabase(db).errors).toContainEqual(expect.objectContaining({
      collection: 'rotationObjects', entity: 1, message: expect.stringContaining('direction')
    }))
  })

  it.each([undefined, 1, -1])('accepts direction %j', (direction) => {
    const db = baseSnapshot()
    db.rotationObjects.push({ id: 1, actorId: 10, meridianAngle: 0, ascendingNode: 0,
      inclination: 0, period: 1, direction: direction as 1 | -1 | undefined })
    expect(validateDatabase(db).ok).toBe(true)
  })

  it.each([null, 0, 6, '4', true])('rejects invalid lagrange %j', (lagrange) => {
    const db = baseSnapshot()
    db.categories.push({ id: 7, alias: 'nebula', name: 'Nebula' })
    db.actors.push({ ...planet(11, 10), categoryId: 7 })
    db.placements.push({ id: 1, actorId: 11, x: 0, y: 0, z: 0, lagrange: lagrange as never })
    expect(validateDatabase(db).errors).toContainEqual(expect.objectContaining({
      collection: 'placements', entity: 1, message: expect.stringContaining('lagrange')
    }))
  })
})

describe('validateDatabase — rendering data boundary', () => {
  it.each([1, true, 'x', 0, false, '', [], null, undefined])('rejects non-object data %j without throwing', (data) => {
    const db = baseSnapshot()
    db.renderingObjects.push({ id: 1, actorId: 10, data: data as never })

    const result = validateDatabase(db)

    expect(result.ok).toBe(false)
    expect(result.errors).toContainEqual(expect.objectContaining({
      collection: 'renderingObjects', entity: 1, message: expect.stringMatching(/data.*object/i)
    }))
  })

  it('accepts objects containing nested arrays and null values', () => {
    const db = baseSnapshot()
    db.renderingObjects.push({ id: 1, actorId: 10, data: { values: [1, 2], optional: null } })
    expect(validateDatabase(db).ok).toBe(true)
  })
})

describe('validateDatabase — resource color space', () => {
  it.each(['sRGB', 'unknown', null, 0, false])('rejects unsupported color space %j', (colorSpace) => {
    const db = baseSnapshot()
    db.resources.push({ id: 1, resourceType: 'diffuse', lifecycle: 'streamable', path: 'image.webp', colorSpace: colorSpace as never })
    expect(validateDatabase(db).errors).toContainEqual(expect.objectContaining({
      collection: 'resources', entity: 1, message: expect.stringContaining('colorSpace')
    }))
  })

  it.each([undefined, NoColorSpace, SRGBColorSpace, LinearSRGBColorSpace])('accepts color space %j', (colorSpace) => {
    const db = baseSnapshot()
    db.resources.push({ id: 1, resourceType: 'diffuse', lifecycle: 'streamable', path: 'image.webp', colorSpace })
    expect(validateDatabase(db).errors).toEqual([])
  })
})

describe('validateDatabase — форма данных атмосфер', () => {
  /** Валидный слой плотности и валидная строка атмосферы для мутаций */
  const layer = () => ({ width: 0, expTerm: 1, expScale: -0.125, linearTerm: 0, constantTerm: 0 })
  const atmosphereRow = () => ({
    id: 1,
    actorId: 11,
    data: {
      solarIrradiance: [1.474, 1.8504, 1.91198],
      sunAngularRadius: 0.004,
      bottomRadius: 6360,
      topRadius: 6420,
      rayleighDensity: [layer(), layer()],
      rayleighScattering: [0.005802, 0.013558, 0.0331],
      mieDensity: [layer(), layer()],
      mieScattering: [0.003996, 0.003996, 0.003996],
      mieExtinction: [0.00444, 0.00444, 0.00444],
      miePhaseFunctionG: 0.8,
      absorptionDensity: [layer(), layer()],
      absorptionExtinction: [0.00065, 0.001881, 0.000085],
      groundAlbedo: [0.1, 0.1, 0.1],
      muSMin: -0.207912
    } as Record<string, unknown>
  })

  function snapshotWith(row: ReturnType<typeof atmosphereRow>, categoryId: number = 4): DatabaseSnapshot {
    const db = baseSnapshot()
    db.categories.push({ id: 5, alias: 'atmosphere', name: 'Atmosphere' })
    db.actors.push({ ...planet(11, 10), categoryId })
    db.renderingObjects.push(row)
    return db
  }

  it('checks missing irradiance using the atmosphere category', () => {
    const categoryId = 5
    const row = atmosphereRow()
    expect(validateDatabase(snapshotWith(row, categoryId)).errors).toEqual([])
    delete row.data.solarIrradiance
    expect(validateDatabase(snapshotWith(row, categoryId)).errors).toContainEqual(expect.objectContaining({
      collection: 'renderingObjects', entity: 1, message: expect.stringContaining('data.solarIrradiance')
    }))
  })

  it('rejects empty atmosphere data for its category', () => {
    const categoryId = 5
    const row = { ...atmosphereRow(), data: {} }
    const result = validateDatabase(snapshotWith(row, categoryId))
    for (const field of ['solarIrradiance', 'rayleighDensity', 'sunAngularRadius', 'miePhaseFunctionG', 'muSMin']) {
      expect(result.errors.some((e) => e.message.includes(`data.${field}`)), field).toBe(true)
    }
    expect(result.errors.some((e) => e.message.includes('radii invalid'))).toBe(true)
  })

  it.each(['sunAngularRadius', 'miePhaseFunctionG', 'muSMin'])('requires finite %s', (field) => {
    for (const value of [undefined, null, '0', false, NaN, Infinity]) {
      const row = atmosphereRow()
      row.data[field] = value
      expect(validateDatabase(snapshotWith(row, 5)).errors.some((e) =>
        e.message.includes(`data.${field}`)), String(value)).toBe(true)
    }
    const row = atmosphereRow()
    row.data[field] = 0
    expect(validateDatabase(snapshotWith(row, 5)).errors).toEqual([])
  })

  it.each(['refractivity', 'horizonShimmer'])('validates optional %s, including explicit zero', (field) => {
    const row = atmosphereRow()
    const db = snapshotWith(row, 5)
    expect(validateDatabase(db).errors).toEqual([])
    for (const value of [-1, null, '0', false, NaN, Infinity, ...(field === 'horizonShimmer' ? [0.021] : [])]) {
      row.data[field] = value
      expect(validateDatabase(db).errors.some(e => e.message.includes(`data.${field}`)), String(value)).toBe(true)
    }
    for (const value of [0, 0.000277, 0.02]) {
      row.data[field] = value
      expect(validateDatabase(db).errors).toEqual([])
    }
  })

  it('keeps radius and extent checks active without irradiance', () => {
    const row = atmosphereRow()
    delete row.data.solarIrradiance
    row.data.topRadius = 1
    expect(validateDatabase(snapshotWith(row, 5)).errors.some((e) => e.message.includes('radii invalid'))).toBe(true)
    row.data.topRadius = 6361
    expect(validateDatabase(snapshotWith(row, 5)).warnings.some((e) => e.message.includes('hard edge'))).toBe(true)
  })

  it('does not require atmosphere fields for ordinary planet rendering', () => {
    const db = snapshotWith({ ...atmosphereRow(), data: { bumpScale: 1 } })
    db.physicalObjects.push({
      id: 1, actorId: 11, parentId: null, mass: 1, radius: 6360,
      axialTilt: 0, rotationPeriod: 1, temperature: 0
    })
    expect(validateDatabase(db).errors).toEqual([])
  })

  it('валидная строка атмосферы проходит без ошибок формы', () => {
    const result = validateDatabase(snapshotWith(atmosphereRow()))

    expect(result.errors.some((e) => /atmosphere/i.test(e.message))).toBe(false)
  })

  it('ловит плотностный профиль-одиночку вместо пары слоёв', () => {
    const row = atmosphereRow()
    // классическая поломка контракта: объект вместо [layer, layer]
    row.data.absorptionDensity = layer() as never

    const result = validateDatabase(snapshotWith(row))

    expect(result.errors.some((e) => /absorptionDensity/.test(e.message))).toBe(true)
  })

  it('ловит спектральную тройку неверной длины', () => {
    const row = atmosphereRow()
    row.data.mieScattering = [0.001, 0.001] as never

    const result = validateDatabase(snapshotWith(row))

    expect(result.errors.some((e) => /mieScattering/.test(e.message))).toBe(true)
  })

  it('ловит extinction меньше scattering (нефизично)', () => {
    const row = atmosphereRow()
    row.data.mieScattering = [0.01, 0.01, 0.01] as never
    row.data.mieExtinction = [0.005, 0.005, 0.005] as never

    const result = validateDatabase(snapshotWith(row))

    expect(result.warnings.some((e) => /extinction/i.test(e.message))).toBe(true)
  })
})

describe('validateDatabase — якорь атмосферы к планете', () => {
  const layer = () => ({ width: 0, expTerm: 1, expScale: -0.125, linearTerm: 0, constantTerm: 0 })

  /**
   * Реальная топология: планета (актор 11, physicalObject с radius)
   * и её атмосфера — отдельный дочерний актор 12 с atmosphere-данными.
   */
  function snapshotWithAtmosphere(bottomRadius: number, topRadius: number, planetRadius: number): DatabaseSnapshot {
    const db = baseSnapshot()
    db.actors.push(planet(11, 10), planet(12, 11))
    db.physicalObjects.push({
      id: 1,
      actorId: 11,
      parentId: null,
      mass: 1,
      radius: planetRadius,
      axialTilt: 0,
      rotationPeriod: 1,
      temperature: 0
    })
    db.renderingObjects.push({
      id: 1,
      actorId: 12,
      data: {
        solarIrradiance: [1.474, 1.8504, 1.91198],
        sunAngularRadius: 0.004,
        bottomRadius,
        topRadius,
        rayleighDensity: [layer(), layer()],
        rayleighScattering: [0.005802, 0.013558, 0.0331],
        mieDensity: [layer(), layer()],
        mieScattering: [0.003996, 0.003996, 0.003996],
        mieExtinction: [0.00444, 0.00444, 0.00444],
        miePhaseFunctionG: 0.8,
        absorptionDensity: [layer(), layer()],
        absorptionExtinction: [0.00065, 0.001881, 0.000085],
        groundAlbedo: [0.1, 0.1, 0.1],
        muSMin: -0.207912
      }
    })
    return db
  }

  it('bottomRadius, совпадающий с радиусом родительской планеты, проходит', () => {
    const result = validateDatabase(snapshotWithAtmosphere(6360, 6420, 6360))

    expect(result.errors.some((e) => /bottomRadius/.test(e.message))).toBe(false)
  })

  it('ловит рассогласование bottomRadius с радиусом планеты (кейс Yavin Prime)', () => {
    const result = validateDatabase(snapshotWithAtmosphere(195550, 196000, 195500))

    expect(result.errors.some((e) => /bottomRadius/.test(e.message) && /195500/.test(e.message))).toBe(true)
  })

  it('ловит topRadius <= bottomRadius (NaN в LUT-генераторе)', () => {
    const result = validateDatabase(snapshotWithAtmosphere(6420, 6360, 6420))

    expect(result.errors.some((e) => /radii invalid/i.test(e.message))).toBe(true)
  })

  it('ловит bottomRadius строкой вместо числа', () => {
    const result = validateDatabase(snapshotWithAtmosphere('100' as unknown as number, 6420, 6360))

    expect(result.errors.some((e) => /radii invalid/i.test(e.message))).toBe(true)
  })

  it('атмосфера без физобъекта у родителя не падает и не ругается на якорь', () => {
    const db = snapshotWithAtmosphere(6360, 6420, 6360)
    db.physicalObjects = []

    const result = validateDatabase(db)

    expect(result.errors.some((e) => /bottomRadius/.test(e.message))).toBe(false)
  })
})

describe('validateDatabase — структура результата', () => {
  it('пустой валидный снимок проходит без ошибок', () => {
    const result = validateDatabase(baseSnapshot())

    expect(result.ok).toBe(true)
    expect(result.errors).toHaveLength(0)
  })

  it('ok=false при наличии хотя бы одной ошибки', () => {
    const db = baseSnapshot()
    db.actors.push({ id: 10, categoryId: 1, parentId: null, name: 'Dup', description: '', color: '#fff' })

    const result = validateDatabase(db)

    expect(result.ok).toBe(false)
  })
})

describe('validateDatabase — уникальность ID', () => {
  it('сообщает об одном дубликате actorResource один раз, сохраняя проверку обеих ссылок', () => {
    const db = baseSnapshot()
    db.resources.push({ id: 32, resourceType: 'diffuse', lifecycle: 'resident', path: 'a.png' })
    db.actorResource.push({ id: 5, actorId: 10, resourceId: 32 }, { id: 5, actorId: 99, resourceId: 88 })
    const messages = validateDatabase(db).errors.filter(e => e.collection === 'actorResource').map(e => e.message)
    expect(messages).toEqual([
      'Duplicate id 5 in "actorResource"',
      expect.stringContaining('actorId=99'),
      expect.stringContaining('resourceId=88')
    ])
  })

  it('ловит дубль id в акторах', () => {
    const db = baseSnapshot()
    db.actors.push({ id: 10, categoryId: 1, parentId: null, name: 'Dup', description: '', color: '#fff' })

    const result = validateDatabase(db)

    expect(result.errors.some((e) => /Duplicate id 10/.test(e.message))).toBe(true)
  })

  it('ловит дубль id в orbits', () => {
    const db = baseSnapshot()
    db.actors.push(planet(11, 10), planet(12, 10))
    db.orbits.push(
      {
        id: 1,
        actorId: 11,
        semiMajorAxis: 1,
        eccentricity: 0,
        inclination: 0,
        argOfPeriapsis: 0,
        ascendingNode: 0,
        meanAnomalyAtEpoch: 0,
        epoch: 2451545,
        period: 0
      },
      {
        id: 1,
        actorId: 12,
        semiMajorAxis: 1,
        eccentricity: 0,
        inclination: 0,
        argOfPeriapsis: 0,
        ascendingNode: 0,
        meanAnomalyAtEpoch: 0,
        epoch: 2451545,
        period: 0
      }
    )

    const result = validateDatabase(db)

    expect(result.errors.some((e) => e.collection === 'orbits' && /Duplicate/.test(e.message))).toBe(true)
  })
})

describe('validateDatabase — внешние ключи', () => {
  it('ловит висячий categoryId', () => {
    const db = baseSnapshot()
    db.actors.push({ id: 11, categoryId: 999, parentId: 10, name: 'X', description: '', color: '#fff' })

    const result = validateDatabase(db)

    expect(result.errors.some((e) => /categoryId=999/.test(e.message))).toBe(true)
  })

  it.each(['planet', 'wormhole', '2'])('отклоняет строковый categoryId=%s из нетипизированных данных', (categoryId) => {
    const db = baseSnapshot()
    db.actors.push({
      id: 11,
      // Как при загрузке старого JSON: типы TS не защищают runtime-вход.
      categoryId: categoryId as unknown as number,
      parentId: 10,
      name: 'X',
      description: '',
      color: '#fff'
    })

    const result = validateDatabase(db)

    expect(result.ok).toBe(false)
    expect(result.errors).toContainEqual(expect.objectContaining({
      collection: 'actors', entity: 11, message: expect.stringMatching(/categoryId.*numeric/)
    }))
  })

  it('ловит висячий parentId', () => {
    const db = baseSnapshot()
    db.actors.push({ id: 11, categoryId: 4, parentId: 777, name: 'X', description: '', color: '#fff' })

    const result = validateDatabase(db)

    expect(result.errors.some((e) => /parentId=777/.test(e.message))).toBe(true)
  })

  it('ловит висячий actorId в orbit', () => {
    const db = baseSnapshot()
    db.orbits.push({
      id: 1,
      actorId: 555,
      semiMajorAxis: 1,
      eccentricity: 0,
      inclination: 0,
      argOfPeriapsis: 0,
      ascendingNode: 0,
      meanAnomalyAtEpoch: 0,
      epoch: 2451545,
      period: 0
    })

    const result = validateDatabase(db)

    expect(result.errors.some((e) => e.collection === 'orbits' && /actorId=555/.test(e.message))).toBe(true)
  })
})

describe('validateDatabase — pivot actor_resource', () => {
  it('ловит висячий actorId в пивоте', () => {
    const db = baseSnapshot()
    db.resources.push({ id: 90, resourceType: 'diffuse', lifecycle: 'resident', path: 'x.png' })
    db.actorResource.push({ id: 1, actorId: 999, resourceId: 90 })
    const result = validateDatabase(db)
    expect(result.errors.some((e) => e.collection === 'actorResource' && /actorId=999/.test(e.message))).toBe(true)
  })

  it('ловит висячий resourceId в пивоте', () => {
    const db = baseSnapshot()
    db.actorResource.push({ id: 1, actorId: 10, resourceId: 888 })
    const result = validateDatabase(db)
    expect(result.errors.some((e) => /resourceId=888/.test(e.message))).toBe(true)
  })

  it('валидная связь пивота не даёт ошибок', () => {
    const db = baseSnapshot()
    db.resources.push({ id: 90, resourceType: 'diffuse', lifecycle: 'resident', path: 'x.png' })
    db.actorResource.push({ id: 1, actorId: 10, resourceId: 90 })
    const result = validateDatabase(db)
    expect(result.errors.filter((e) => e.collection === 'actorResource')).toHaveLength(0)
  })
})

describe('validateDatabase — физика', () => {
  function orbitSnapshot(parentMass: number, selfMass: number, period = 0, semiMajorAxis = 1): DatabaseSnapshot {
    const db = baseSnapshot()
    db.actors.push({ ...db.actors[0], id: 11, parentId: 10 })
    db.physicalObjects = [parentMass, selfMass].map((mass, index) => ({
      id: index + 1, actorId: index + 10, parentId: null, mass, radius: 1,
      axialTilt: 0, rotationPeriod: 1, temperature: 0
    }))
    db.orbits.push({ id: 1, actorId: 11, semiMajorAxis, eccentricity: 0, inclination: 0,
      argOfPeriapsis: 0, ascendingNode: 0, meanAnomalyAtEpoch: 0, epoch: 2451545, period })
    return db
  }

  it.each([
    [-2, 1, 0, 1], [1, -2, 0, 1],
    [Number.MAX_VALUE, Number.MAX_VALUE, 0, 1],
    [1, 1, 0, 1e-120],
    // An explicit period cannot make a negative-mu velocity safe for L4/L5 consumers.
    [-2, 1, 10, 1],
    [1, 1, Number.MIN_VALUE, 1]
  ])('rejects invalid orbital gravity/rate with parent=%s self=%s period=%s a=%s', (parent, self, period, a) => {
    expect(validateDatabase(orbitSnapshot(parent, self, period, a)).errors).toContainEqual(expect.objectContaining({
      collection: 'orbits', entity: 1, message: expect.stringMatching(/gravitational parameter|mean motion/)
    }))
  })

  it.each([
    [1e30, 1e24, 0, 1], [0, 0, 0, 1], [0, 0, 10, 1], [-2, 1, 0, 0]
  ])('preserves supported orbital defaults parent=%s self=%s period=%s a=%s', async (parent, self, period, a) => {
    const db = orbitSnapshot(parent, self, period, a)
    expect(validateDatabase(db).ok).toBe(true)
    const { database } = await import('@/config/database')
    const { Actor } = await import('@/core/models/Actor')
    const { KeplerianModel } = await import('@/core/libs/KeplerianModel')
    const tables = ['actors', 'physicalObjects', 'orbits'] as const
    const saved = tables.map(table => database.get(table)!)
    try {
      for (const table of tables) database.set(table, db[table])
      const state = new KeplerianModel(Actor.find(11)!).getStateByEpoch(2451546)
      expect([...state.position.toArray(), ...state.velocity.toArray()].every(Number.isFinite)).toBe(true)
    } finally { tables.forEach((table, index) => database.set(table, saved[index])) }
  })

  it('rejects all four L4/L5 placements on a stationary Thalorn, but allows fixed coordinates', async () => {
    const snapshot = await shippedSnapshot()
    const db = { ...snapshot, orbits: snapshot.orbits.map(orbit =>
      orbit.id === 75 ? { ...orbit, semiMajorAxis: 0, eccentricity: 0 } : orbit
    ) }
    const result = validateDatabase(db)
    expect(result.errors).toEqual([1, 2, 3, 4].map(entity => expect.objectContaining({
      collection: 'placements', entity, message: expect.stringMatching(/lagrange [45].*orbits#75/i)
    })))

    const fixed = db.placements.map(({ id, actorId }) => ({ id, actorId, x: 1, y: 0, z: 0 }))
    expect(validateDatabase({ ...db, placements: fixed }).errors).toEqual([])
  })

  it('preserves the zero-gravity default when physical models are absent', () => {
    const db = orbitSnapshot(0, 0)
    db.physicalObjects = []
    expect(validateDatabase(db).ok).toBe(true)
  })

  it('blocks the negative TOI-519 parent mass that makes the real scene node non-finite', async () => {
    const snapshot = await shippedSnapshot()
    const db = { ...snapshot, physicalObjects: snapshot.physicalObjects.map(row => ({ ...row })) }
    const parent = db.physicalObjects.find(row => row.actorId === 55)!
    const originalMass = parent.mass
    parent.mass = -7.408242518e29
    expect(validateDatabase(db).ok).toBe(false)

    const { database } = await import('@/config/database')
    const { Actor } = await import('@/core/models/Actor')
    const { DynamicNode } = await import('@/core/renderables/utils/DynamicNode')
    const { PerspectiveCamera } = await import('three')
    const original = database.get('physicalObjects')!
    const position = (): number[] => {
      const node = new DynamicNode(Actor.find(57)!)
      node.updateObject({ epoch: 2451545, delta: 0, elapsed: 0, camera: new PerspectiveCamera() })
      return node.position.toArray()
    }
    try {
      database.set('physicalObjects', db.physicalObjects)
      expect(position().every(Number.isNaN)).toBe(true)
      database.set('physicalObjects', original)
      parent.mass = originalMass
      expect(validateDatabase(db).ok).toBe(true)
      expect(position().every(Number.isFinite)).toBe(true)
    } finally { database.set('physicalObjects', original) }
  })

  it('масса <= 0 даёт warning', () => {
    const db = baseSnapshot()
    db.actors.push(planet(11, 10))
    db.physicalObjects.push({
      id: 1,
      actorId: 11,
      parentId: null,
      mass: 0,
      radius: 1,
      axialTilt: 0,
      rotationPeriod: 1,
      temperature: 0
    })
    const result = validateDatabase(db)
    expect(result.ok).toBe(true) // warning, не error
    expect(result.warnings.some((w) => /non-positive mass/.test(w.message))).toBe(true)
  })
})

describe('validateDatabase — black hole scale', () => {
  it.each([0, -1, Number.MIN_VALUE, 1e-10, 2e70, Number.MAX_VALUE])(
    'blocks an unusable mass for Sgr A*: %s', async mass => {
      const db = await shippedSnapshot()
      const physicalObjects = db.physicalObjects.map(row => row.id === 40 ? { ...row, mass } : row)
      expect(validateDatabase({ ...db, physicalObjects }).errors).toContainEqual(expect.objectContaining({
        collection: 'physicalObjects', entity: 40, message: expect.stringMatching(/mass/i)
      }))
    }
  )

  it.each([{ visualScale: 0 }, { visualScale: 'invalid' }, { visualScale: 1e36 }, { simulationRadius: 1e46 }])(
    'reports an invalid radius override on its rendering row: %j', async data => {
      const db = await shippedSnapshot()
      const renderingObjects = [...db.renderingObjects, { id: 1000, actorId: 43, data }]
      expect(validateDatabase({ ...db, renderingObjects }).errors).toContainEqual(expect.objectContaining({
        collection: 'renderingObjects', entity: 1000, message: expect.stringMatching(/radius|visualScale/i)
      }))
    }
  )

  it('accepts a usable scale, including a clamped disk radius', async () => {
    const db = await shippedSnapshot()
    const data = { visualScale: 2, diskInnerRadius: 1, diskOuterRadius: 2 }
    const renderingObjects = [...db.renderingObjects, { id: 1000, actorId: 43, data }]
    expect(validateDatabase({ ...db, renderingObjects }).errors).toEqual([])
  })
})

describe('validateDatabase — дерево акторов', () => {
  it('ловит самоссылку parentId === id', () => {
    const db = baseSnapshot()
    db.actors.push({ id: 11, categoryId: 4, parentId: 11, name: 'Self', description: '', color: '#fff' })

    const result = validateDatabase(db)

    expect(result.errors.some((e) => /its own parent/.test(e.message))).toBe(true)
  })

  it('ловит цикл из двух акторов', () => {
    const db = baseSnapshot()
    db.actors.push(
      { id: 11, categoryId: 4, parentId: 12, name: 'A', description: '', color: '#fff' },
      { id: 12, categoryId: 4, parentId: 11, name: 'B', description: '', color: '#fff' }
    )

    const result = validateDatabase(db)

    expect(result.errors.some((e) => /Cycle in actor tree/.test(e.message))).toBe(true)
  })
})

describe('validateDatabase — кардинальность hasOne', () => {
  it('ловит два orbit на одного актора', () => {
    const db = baseSnapshot()
    db.actors.push(planet(11, 10))
    db.orbits.push(
      {
        id: 1,
        actorId: 11,
        semiMajorAxis: 1,
        eccentricity: 0,
        inclination: 0,
        argOfPeriapsis: 0,
        ascendingNode: 0,
        meanAnomalyAtEpoch: 0,
        epoch: 2451545,
        period: 0
      },
      {
        id: 2,
        actorId: 11,
        semiMajorAxis: 2,
        eccentricity: 0,
        inclination: 0,
        argOfPeriapsis: 0,
        ascendingNode: 0,
        meanAnomalyAtEpoch: 0,
        epoch: 2451545,
        period: 0
      }
    )

    const result = validateDatabase(db)

    expect(result.errors.some((e) => e.collection === 'orbits' && /expected at most 1/.test(e.message))).toBe(true)
  })

  it('один orbit на актора — норма', () => {
    const db = baseSnapshot()
    db.actors.push(planet(11, 10))
    db.orbits.push({
      id: 1,
      actorId: 11,
      semiMajorAxis: 1,
      eccentricity: 0,
      inclination: 0,
      argOfPeriapsis: 0,
      ascendingNode: 0,
      meanAnomalyAtEpoch: 0,
      epoch: 2451545,
      period: 0
    })

    const result = validateDatabase(db)

    expect(result.errors.filter((e) => e.collection === 'orbits')).toHaveLength(0)
  })
})

describe('validateDatabase — полнота данных', () => {
  it.each([
    ['ring', 39], ['atmosphere', 47], ['nebula', 109], ['asteroidBelt', 127]
  ] as const)('%s нельзя сохранить без обязательного renderingObject', async (_alias, actorId) => {
    const db = await shippedSnapshot()
    const row = db.renderingObjects.find((entry) => entry.actorId === actorId)!
    expect(row).toBeDefined()
    const edited = { ...db, renderingObjects: db.renderingObjects.filter((entry) => entry.actorId !== actorId) }

    const result = validateDatabase(edited)

    expect(result.ok).toBe(false)
    expect(result.errors).toEqual([
      expect.objectContaining({ collection: 'actors', entity: actorId, message: expect.stringContaining('no renderingObject') })
    ])
    expect(validateDatabase({ ...edited, renderingObjects: [...edited.renderingObjects, row] }).ok).toBe(true)
  })

  it('планета без physical блокирует сохранение, отсутствие rendering/orbit остаётся предупреждением', () => {
    const db = baseSnapshot()
    db.actors.push(planet(11, 10))

    const result = validateDatabase(db)

    expect(result.ok).toBe(false)
    expect(result.errors).toEqual([
      expect.objectContaining({ collection: 'actors', entity: 11, message: expect.stringContaining('no physicalObject') })
    ])
    expect(result.warnings.some((w) => /no renderingObject/.test(w.message))).toBe(true)
    expect(result.warnings.some((w) => /no orbit/.test(w.message))).toBe(true)
  })

  it('анкор (barycenter) без связей не даёт warnings', () => {
    const result = validateDatabase(baseSnapshot())

    expect(result.warnings).toHaveLength(0)
  })

  it('центральное тело (star) без orbit не предупреждается об орбите', () => {
    const db = baseSnapshot()
    db.actors.push({ id: 11, categoryId: 3, parentId: 10, name: 'Sun', description: '', color: '#ff0' })
    // дадим ему physical+rendering, чтобы остались только потенциальный orbit-warning
    db.physicalObjects.push({
      id: 1,
      actorId: 11,
      parentId: null,
      mass: 1,
      radius: 1,
      axialTilt: 0,
      rotationPeriod: 1,
      temperature: 5000
    })
    db.renderingObjects.push({ id: 1, actorId: 11, data: {} })

    const result = validateDatabase(db)

    expect(result.warnings.some((w) => /no orbit/.test(w.message))).toBe(false)
  })
})

describe('validateDatabase — ссылки сценариев', () => {
  it('rejects a star as the shipped TOI-519 scenario root and accepts its restoration', async () => {
    const { Scenarios } = await import('@/config/scenarios')
    const snapshot = await shippedSnapshot()
    const db = { ...snapshot, actors: snapshot.actors.map(actor => ({ ...actor })) }
    const root = db.actors.find(actor => actor.id === 55)!
    const categoryId = root.categoryId
    root.categoryId = 3

    expect(validateDatabase(db, Scenarios).errors).toContainEqual(expect.objectContaining({
      collection: 'actors', entity: 55, message: expect.stringMatching(/scenario.*root.*barycenter/)
    }))

    root.categoryId = categoryId
    expect(validateDatabase(db, Scenarios).ok).toBe(true)
  })

  it('rejects a parent on the shipped Solar scenario root and accepts its restoration', async () => {
    const { Scenarios } = await import('@/config/scenarios')
    const snapshot = await shippedSnapshot()
    const db = { ...snapshot, actors: snapshot.actors.map(actor => ({ ...actor })) }
    const root = db.actors.find(actor => actor.id === 1)!
    root.parentId = 42

    expect(validateDatabase(db, Scenarios).errors).toContainEqual(expect.objectContaining({
      collection: 'actors', entity: 1, message: expect.stringMatching(/scenario.*root.*parentId/)
    }))

    root.parentId = null
    expect(validateDatabase(db, Scenarios).ok).toBe(true)
  })

  it('permits ordinary nested actors under a scenario root', () => {
    const db = baseSnapshot()
    db.actors.push({ ...db.actors[0], id: 11, parentId: 10 }, { ...db.actors[0], id: 12, parentId: 11 })
    expect(validateDatabase(db, [{ id: 1, rootId: 10, lightSources: [], skybox: [] }]).ok).toBe(true)
  })

  it('ловит rootId, указывающий на несуществующего актора', () => {
    const scenarios: ScenarioRefs[] = [{ id: 1, rootId: 999, lightSources: [], skybox: [] }]

    const result = validateDatabase(baseSnapshot(), scenarios)

    expect(result.errors.some((e) => e.collection === 'scenarios' && /rootId=999/.test(e.message))).toBe(true)
  })

  it('ловит skybox, ссылающийся на несуществующий ресурс', () => {
    const scenarios: ScenarioRefs[] = [{ id: 1, rootId: 10, lightSources: [], skybox: [9999] }]

    const result = validateDatabase(baseSnapshot(), scenarios)

    expect(result.errors.some((e) => /skybox\[\]=9999/.test(e.message))).toBe(true)
  })
})

describe('validateDatabase — режимы позиционирования', () => {
  it.each([92, 47].flatMap(actorId =>
    [null, 'nebula', 'asteroidBelt', 'ring', 'atmosphere'].map(parentCategory => ({ actorId, parentCategory }))
  ))('rejects attached actor $actorId under $parentCategory and accepts restoration', async ({ actorId, parentCategory }) => {
    const snapshot = await shippedSnapshot()
    const db = { ...snapshot, actors: snapshot.actors.map(actor => ({ ...actor })) }
    const actor = db.actors.find(row => row.id === actorId)!
    const parentId = actor.parentId
    const categoryId = db.categories.find(row => row.alias === parentCategory)?.id
    actor.parentId = parentCategory === null ? null : db.actors.find(row => row.categoryId === categoryId && row.id !== actorId)!.id

    expect(validateDatabase(db).errors).toContainEqual(expect.objectContaining({
      collection: 'actors', entity: actorId, message: expect.stringMatching(/parent.*keplerian/)
    }))

    actor.parentId = parentId
    expect(validateDatabase(db).ok).toBe(true)
  })

  it.each(['barycenter', 'star', 'planet', 'blackHole', 'brownDwarf', 'whiteDwarf', 'giantStar', 'pulsar'])(
    'permits components under a %s parent', async alias => {
      const snapshot = await shippedSnapshot()
      const db = { ...snapshot, actors: snapshot.actors.map(actor => ({ ...actor })) }
      const categoryId = db.categories.find(row => row.alias === alias)!.id
      // Keep the physical radius consistent with the existing atmosphere config.
      const parent = db.actors.find(row => row.id === 7)!
      parent.categoryId = categoryId
      for (const actorId of [92, 47]) db.actors.find(row => row.id === actorId)!.parentId = parent.id
      expect(validateDatabase(db).errors).toEqual([])
    }
  )

  /** Снимок с полным набором категорий, включая статическую туманность */
  function positioningSnapshot(): DatabaseSnapshot {
    const db = baseSnapshot()
    db.categories.push({ id: 5, alias: 'atmosphere', name: 'Atmosphere' }, { id: 7, alias: 'nebula', name: 'Nebula' })
    // планета (кеплерова), туманность (статическая), атмосфера (примонтированная)
    db.actors.push(
      planet(11, 10),
      { id: 12, categoryId: 7, parentId: 10, name: 'Neb', description: '', color: '#fff' },
      { id: 13, categoryId: 5, parentId: 11, name: 'Atm', description: '', color: '#fff' }
    )
    db.renderingObjects.push({ id: 1, actorId: 12, data: { size: 100 } })
    return db
  }

  it('placements у туманности — легальны', () => {
    const db = positioningSnapshot()
    db.placements.push({ id: 1, actorId: 12, x: 0, y: 0, z: 0 })

    const result = validateDatabase(db)

    expect(result.errors.filter((e) => e.collection === 'placements')).toEqual([])
  })

  it('placements у планеты — ошибка: позиция будет перетёрта кеплеровой моделью', () => {
    const db = positioningSnapshot()
    db.placements.push({ id: 1, actorId: 11, x: 1, y: 0, z: 0 })

    const result = validateDatabase(db)

    expect(result.errors.some((e) => e.collection === 'placements' && /keplerian/.test(e.message))).toBe(true)
  })

  it('placements у атмосферы — ошибка: своей позиции у неё нет', () => {
    const db = positioningSnapshot()
    db.placements.push({ id: 1, actorId: 13, x: 1, y: 0, z: 0 })

    const result = validateDatabase(db)

    expect(result.errors.some((e) => e.collection === 'placements' && /attached/.test(e.message))).toBe(true)
  })

  it('orbits у туманности — ошибка: статический актор не ходит по орбите', () => {
    const db = positioningSnapshot()
    db.orbits.push({
      id: 1,
      actorId: 12,
      semiMajorAxis: 1,
      eccentricity: 0,
      inclination: 0,
      argOfPeriapsis: 0,
      ascendingNode: 0,
      meanAnomalyAtEpoch: 0,
      epoch: 2451545,
      period: 0
    })

    const result = validateDatabase(db)

    expect(result.errors.some((e) => e.collection === 'orbits' && /placed/.test(e.message))).toBe(true)
  })

  it('orbits у планеты — легальны', () => {
    const db = positioningSnapshot()
    db.orbits.push({
      id: 1,
      actorId: 11,
      semiMajorAxis: 1,
      eccentricity: 0,
      inclination: 0,
      argOfPeriapsis: 0,
      ascendingNode: 0,
      meanAnomalyAtEpoch: 0,
      epoch: 2451545,
      period: 0
    })

    const result = validateDatabase(db)

    expect(result.errors.filter((e) => e.collection === 'orbits')).toEqual([])
  })
})

describe('validateDatabase — ожидания по категориям', () => {
  function snapshotWithCategory(alias: string, categoryId: number): DatabaseSnapshot {
    const db = baseSnapshot()
    if (!db.categories.some((category) => category.id === categoryId)) {
      db.categories.push({ id: categoryId, alias: alias as never, name: alias })
    }
    db.actors.push({ id: 20, categoryId, parentId: 10, name: 'X', description: '', color: '#fff' })
    return db
  }

  it.each([
    ['planet', 4], ['star', 3], ['blackHole', 2], ['brownDwarf', 8],
    ['whiteDwarf', 9], ['giantStar', 10], ['pulsar', 12]
  ] as const)(
    '%s нельзя сохранить без обязательной физической записи, восстановление записи снимает ошибку', (alias, categoryId) => {
      const db = snapshotWithCategory(alias, categoryId)

      const result = validateDatabase(db)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual([
        expect.objectContaining({ collection: 'actors', entity: 20, message: expect.stringContaining('no physicalObject') })
      ])

      db.physicalObjects.push({
        id: 1, actorId: 20, parentId: null, mass: 1, radius: 1,
        axialTilt: 0, rotationPeriod: 1, temperature: 5000
      })
      expect(validateDatabase(db).ok).toBe(true)
    }
  )

  it.each([
    ['barycenter', 1], ['atmosphere', 5], ['ring', 6], ['nebula', 7], ['asteroidBelt', 11]
  ] as const)(
    '%s можно сохранить без собственной физической записи', async (_alias, categoryId) => {
      const db = await shippedSnapshot()
      const actor = db.actors.find((row) => row.categoryId === categoryId)!
      expect(actor).toBeDefined()
      const result = validateDatabase({ ...db, physicalObjects: db.physicalObjects.filter((row) => row.actorId !== actor.id) })

      expect(result.ok).toBe(true)
      expect(result.errors).toEqual([])
    }
  )

  it('туманности не нужны ни physicalObject, ни orbit', () => {
    const db = snapshotWithCategory('nebula', 7)
    db.renderingObjects.push({ id: 1, actorId: 20, data: { size: 100 } })

    const warnings = validateDatabase(db).warnings.filter((w) => w.entity === 20)

    expect(warnings).toEqual([])
  })

  it('туманности нужен renderingObject', () => {
    const result = validateDatabase(snapshotWithCategory('nebula', 7))

    expect(result.ok).toBe(false)
    expect(result.errors).toContainEqual(expect.objectContaining({ entity: 20, message: expect.stringContaining('no renderingObject') }))
  })

  it('атмосфере не нужны ни physicalObject, ни orbit — своей позиции и массы у неё нет', () => {
    const db = snapshotWithCategory('atmosphere', 5)
    db.renderingObjects.push({ id: 1, actorId: 20, data: {} })

    const warnings = validateDatabase(db).warnings.filter((w) => w.entity === 20)

    expect(warnings).toEqual([])
  })

  it('планете по-прежнему нужны все три связи', () => {
    const result = validateDatabase(snapshotWithCategory('planet', 4))

    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].message).toContain('physicalObject')
    expect(result.warnings.filter((w) => w.entity === 20)).toHaveLength(2)
  })

  it('барицентр по-прежнему не требует ничего', () => {
    const warnings = validateDatabase(snapshotWithCategory('barycenter', 1)).warnings.filter((w) => w.entity === 20)

    expect(warnings).toEqual([])
  })

  it('звезде не нужна orbit, но нужны physical и rendering', () => {
    const result = validateDatabase(snapshotWithCategory('star', 3))
    const warnings = result.warnings.filter((w) => w.entity === 20)

    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].message).toContain('physicalObject')
    expect(warnings).toHaveLength(1)
    expect(warnings.some((w) => /orbit/.test(w.message))).toBe(false)
  })
})

describe('validateDatabase — форма конфига туманности', () => {
  /** Валидная строка туманности для мутаций */
  const nebulaRow = () => ({
    id: 1,
    actorId: 12,
    data: {
      preset: 'emission',
      seed: 5120,
      size: 360.11263,
      shape: 'disk',
      axisRatios: [1, 0.5, 1],
      edgeFalloff: 0.6,
      density: 0.5,
      palette: { stops: [{ t: 0, color: '#06141c' }], secondary: '#5aa0d8' },
      dust: { color: '#05090c' }
    } as Record<string, unknown>
  })

  function snapshotWith(row: ReturnType<typeof nebulaRow>): DatabaseSnapshot {
    const db = baseSnapshot()
    db.categories.push({ id: 7, alias: 'nebula', name: 'Nebula' })
    db.actors.push({ id: 12, categoryId: 7, parentId: 10, name: 'Neb', description: '', color: '#fff' })
    db.renderingObjects.push(row)
    return db
  }

  it('валидная строка проходит без ошибок формы', () => {
    const result = validateDatabase(snapshotWith(nebulaRow()))

    expect(result.errors.filter((e) => /nebula/i.test(e.message))).toEqual([])
  })

  it.each([
    ['lobes[8]', { lobes: Array(9).fill({}) }],
    ['cavities[8]', { cavities: Array(9).fill({}) }],
    ['palette.stops[4]', { palette: { stops: [0, 0.2, 0.5, 0.8, 1].map(t => ({ t, color: '#ffffff' })) } }],
    ['palette.stops[1].t', { palette: { stops: [0.4, 0.4].map(t => ({ t, color: '#ffffff' })) } }],
    ['palette.stops[1].t', { palette: { stops: [1, 0].map(t => ({ t, color: '#ffffff' })) } }],
    ['noise.filamentFrequency', { noise: { filamentFrequency: 0 } }],
    ['noise.filamentStrength', { noise: { filamentStrength: 2 } }],
    ['noise.filamentSeed', { noise: { filamentSeed: 1.5 } }],
    ['quality.adaptive', { quality: { adaptive: 'false' } }],
    ['quality.deferBelowPx', { quality: { deferBelowPx: -1 } }]
  ] as const)('reports the unsupported nebula field %s', (path, patch) => {
    const row = nebulaRow()
    Object.assign(row.data, patch)
    expect(validateDatabase(snapshotWith(row)).errors.some(e => e.message.includes(`data.${path}`))).toBe(true)
  })

  it('ловит отсутствующий size', () => {
    const row = nebulaRow()
    delete row.data.size

    expect(validateDatabase(snapshotWith(row)).errors.some((e) => /data\.size/.test(e.message))).toBe(true)
  })

  it('ловит неположительный size', () => {
    const row = nebulaRow()
    row.data.size = 0

    expect(validateDatabase(snapshotWith(row)).errors.some((e) => /data\.size/.test(e.message))).toBe(true)
  })

  it('ловит неизвестную форму', () => {
    const row = nebulaRow()
    row.data.shape = 'banana'

    expect(validateDatabase(snapshotWith(row)).errors.some((e) => /data\.shape/.test(e.message))).toBe(true)
  })

  it('ловит неизвестный preset', () => {
    const row = nebulaRow()
    row.data.preset = 'neon'

    expect(validateDatabase(snapshotWith(row)).errors.some((e) => /data\.preset/.test(e.message))).toBe(true)
  })

  it('ловит axisRatios не из трёх положительных чисел', () => {
    const row = nebulaRow()
    row.data.axisRatios = [1, 0, 1]

    expect(validateDatabase(snapshotWith(row)).errors.some((e) => /data\.axisRatios/.test(e.message))).toBe(true)
  })

  it('ловит цвет не в формате #rrggbb', () => {
    const row = nebulaRow()
    row.data.dust = { color: 'teal' }

    expect(validateDatabase(snapshotWith(row)).errors.some((e) => /dust\.color/.test(e.message))).toBe(true)
  })

  it('ловит позицию стопа палитры вне [0, 1]', () => {
    const row = nebulaRow()
    row.data.palette = { stops: [{ t: 1.5, color: '#06141c' }] }

    expect(validateDatabase(snapshotWith(row)).errors.some((e) => /palette\.stops/.test(e.message))).toBe(true)
  })

  it.each(['lobes', 'cavities', 'palette.stops'])('rejects malformed %s arrays and entries', (field) => {
    for (const value of [null, {}, 7, 'bad', false, [null], [1], ['bad'], [false], [[]]]) {
      const row = nebulaRow()
      if (field === 'palette.stops') row.data.palette = { stops: value }
      else row.data[field] = value

      const result = validateDatabase(snapshotWith(row))
      expect(result.errors.some((e) => e.message.includes(`data.${field}`)), JSON.stringify(value)).toBe(true)
    }
  })

  it.each([null, [], 3, 'bad', false].map((value) => [value]))('rejects a malformed palette group: %j', (palette) => {
    const row = nebulaRow()
    row.data.palette = palette
    expect(validateDatabase(snapshotWith(row)).errors.some((e) => e.message.includes('data.palette'))).toBe(true)
  })

  it.each(['lobes', 'cavities'])('validates finite centers and numeric fields in %s', (field) => {
    const malformed: Record<string, unknown>[] = [
      { center: null }, { center: [0, 1] }, { center: [0, '1', 0] }, { center: [0, Infinity, 0] },
      { radius: '1' }, { radius: null }, { radius: NaN },
      ...(field === 'lobes' ? [{ weight: false }, { seed: Infinity }] : [{ strength: '1' }])
    ]
    for (const entry of malformed) {
      const row = nebulaRow()
      row.data[field] = [entry]
      const key = Object.keys(entry)[0]
      expect(validateDatabase(snapshotWith(row)).errors.some((e) =>
        e.message.includes(`data.${field}[0].${key}`)), String(entry[key])).toBe(true)
    }
  })

  it.each([{}, { t: 0 }, { t: 0, color: null }, { t: 0, color: 'red' }])(
    'requires a finite position and hex color for palette stops: %j', (stop) => {
      const row = nebulaRow()
      row.data.palette = { stops: [stop] }
      expect(validateDatabase(snapshotWith(row)).errors.some((e) => e.message.includes('data.palette.stops[0]'))).toBe(true)
    })

  it.each([
    { size: 30 },
    { size: 30, lobes: [], cavities: [], palette: { stops: [] } },
    { size: 30, lobes: [{}, { center: [0, -1, 0], weight: 0, seed: 0 }], cavities: [{}, { strength: 0 }] }
  ])('accepts omitted arrays, empty arrays and partial entries: %j', (data) => {
    expect(validateDatabase(snapshotWith({ ...nebulaRow(), data })).errors).toEqual([])
  })

  it('строки других категорий этой проверкой не трогаются', () => {
    const db = baseSnapshot()
    db.actors.push(planet(11, 10))
    // у планеты нет ни size, ни shape — это не повод ругаться
    db.renderingObjects.push({ id: 1, actorId: 11, data: { emission: 1, bumpScale: 0 } })

    expect(validateDatabase(db).errors.filter((e) => /nebula/i.test(e.message))).toEqual([])
  })
})

/**
 * Базлайн: реальные данные приложения ДОЛЖНЫ проходить без ошибок.
 * Этот тест фиксирует текущее состояние как валидное и будет красным,
 * если будущая правка данных порвёт целостность (та самая боль с ID).
 *
 * warnings не проверяем на ноль — в реальных данных могут быть осознанные
 * пропуски (анкоры и т.п. уже отфильтрованы, но контент дополняется).
 */
describe('validateDatabase — лунки колец', () => {
  const moonlet = { radiusKm: 106620, azimuthDeg: 40, sizeKm: 60, gapKm: 360, model: 'pandora' }

  function ringSnapshot(m: Record<string, unknown>): DatabaseSnapshot {
    const db = baseSnapshot()
    db.categories.push({ id: 6, alias: 'ring', name: 'Ring' })
    db.actors.push(planet(11, 10), {
      id: 12,
      categoryId: 6,
      parentId: 11,
      name: 'Ring',
      description: '',
      color: '#fff'
    })
    db.renderingObjects.push({ id: 1, actorId: 12, data: { innerRadius: 75000, outerRadius: 126000, moonlets: [m] } })
    return db
  }

  it('годная лунка — без ошибок у строки кольца', () => {
    const errors = validateDatabase(ringSnapshot(moonlet)).errors.filter((e) => e.collection === 'renderingObjects')

    expect(errors).toEqual([])
  })

  it('радиус лунки вне кольца — ошибка с именем поля moonlets[0].radiusKm', () => {
    const errors = validateDatabase(ringSnapshot({ ...moonlet, radiusKm: 130000 })).errors

    expect(
      errors.some(
        (e) => e.collection === 'renderingObjects' && e.entity === 1 && e.message.includes('moonlets[0].radiusKm')
      )
    ).toBe(true)
  })
})

describe('validateDatabase — обязательные числа', () => {
  // Форма редактора пишет пустое поле как null, мусор — как NaN; генератор
  // сериализует не-конечное в null — тело с такой орбитой пропадает со сцены
  const orbit = (patch: Record<string, unknown> = {}) => ({
    id: 1,
    actorId: 11,
    semiMajorAxis: 1,
    eccentricity: 0,
    inclination: 0,
    argOfPeriapsis: 0,
    ascendingNode: 0,
    meanAnomalyAtEpoch: 0,
    epoch: 2451545,
    period: 0,
    ...patch
  })

  function withOrbit(patch: Record<string, unknown>): DatabaseSnapshot {
    const db = baseSnapshot()
    db.actors.push(planet(11, 10))
    db.orbits.push(orbit(patch) as unknown as DatabaseSnapshot['orbits'][number])
    return db
  }

  it.each([
    ['null (пустое поле формы)', null],
    ['NaN (мусор в поле)', NaN],
    ['Infinity', Infinity],
    ['строка', '1']
  ])('%s в обязательном поле орбиты — ошибка, сохранение блокируется', (_name: string, value: unknown) => {
    const result = validateDatabase(withOrbit({ semiMajorAxis: value }))

    expect(result.ok).toBe(false)
    expect(
      result.errors.some((e) => e.collection === 'orbits' && /semiMajorAxis must be a finite number/.test(e.message))
    ).toBe(true)
  })

  it('конечные числа во всех обязательных полях — ошибок формы чисел нет', () => {
    const result = validateDatabase(withOrbit({}))

    expect(result.errors.filter((e) => /must be a finite number/.test(e.message))).toHaveLength(0)
  })

  it.each([
    ['parabolic eccentricity', { semiMajorAxis: 1, eccentricity: 1 }, /eccentricity must be less than 1 or greater than 1/],
    ['negative eccentricity', { semiMajorAxis: 1, eccentricity: -0.01 }, /eccentricity must be non-negative/],
    ['negative axis for ellipse', { semiMajorAxis: -1, eccentricity: 0.5 }, /semiMajorAxis must be positive for an ellipse/],
    ['positive axis for hyperbola', { semiMajorAxis: 1, eccentricity: 1.5 }, /semiMajorAxis must be negative for a hyperbola/],
    ['zero axis with nonzero eccentricity', { semiMajorAxis: 0, eccentricity: 0.5 }, /zero semiMajorAxis requires zero eccentricity/],
    ['negative axis for circle', { semiMajorAxis: -1, eccentricity: 0 }, /semiMajorAxis must be positive for an ellipse/]
  ])('rejects unsupported orbit domain: %s', (_name, patch, errorPattern) => {
    const result = validateDatabase(withOrbit(patch))

    expect(result.ok).toBe(false)
    expect(result.errors.some((issue) => issue.collection === 'orbits' && issue.entity === 1 && errorPattern.test(issue.message))).toBe(true)
  })

  it.each([
    ['stationary NullOrbit default', { semiMajorAxis: 0, eccentricity: 0 }],
    ['ellipse approaching parabolic boundary', { semiMajorAxis: 1, eccentricity: 1 - Number.EPSILON }],
    ['hyperbola approaching parabolic boundary', { semiMajorAxis: -1, eccentricity: 1 + Number.EPSILON }]
  ])('accepts supported orbit domain: %s', (_name, patch) => {
    const result = validateDatabase(withOrbit(patch))

    expect(result.errors.filter((issue) => issue.collection === 'orbits')).toHaveLength(0)
  })

  it('ловит null в физобъекте, вращении и размещении', () => {
    const db = baseSnapshot()
    db.actors.push(planet(11, 10))
    db.physicalObjects.push({
      id: 1,
      actorId: 11,
      parentId: null,
      mass: 1,
      radius: null as unknown as number,
      axialTilt: 0,
      rotationPeriod: 1,
      temperature: 0
    })
    db.rotationObjects.push({ id: 1, actorId: 11, meridianAngle: 0, ascendingNode: 0, inclination: NaN, period: 1 })
    db.placements.push({ id: 1, actorId: 10, x: 0, y: null as unknown as number, z: 0 })

    const messages = validateDatabase(db).errors.map((e) => e.message)

    expect(messages).toContain('physicalObjects#1.radius must be a finite number, got null')
    expect(messages).toContain('rotationObjects#1.inclination must be a finite number, got NaN')
    expect(messages).toContain('placements#1.y must be a finite number, got null')
  })
})

describe('validateDatabase — реальный database (базлайн)', () => {
  it('текущие данные приложения валидны (0 errors)', async () => {
    const { Scenarios } = await import('@/config/scenarios')

    const snapshot: DatabaseSnapshot = await shippedSnapshot()

    const scenarioRefs: ScenarioRefs[] = Scenarios.map((s) => ({
      id: s.id,
      rootId: s.rootId,
      lightSources: s.lightSources,
      skybox: s.skybox
    }))

    const result = validateDatabase(snapshot, scenarioRefs)

    // если упадёт — в сообщении будут перечислены конкретные нарушения
    if (!result.ok) {
      console.error('Integrity errors:\n' + result.errors.map((e) => '  - ' + e.message).join('\n'))
    }

    expect(result.errors).toHaveLength(0)
  })
})

describe('validateDatabase — rendering JSON boundary', () => {
  it.each([null, true, false, 1, 0, 'text', '', [], [1, 2]].map((data) => ({ data })))(
    'reports non-object rendering data $data without throwing', ({ data }) => {
      const db = baseSnapshot()
      // Valid JSON can come from the editor without satisfying the TS model.
      db.renderingObjects.push({ id: 1, actorId: 10, data: data as never })

      const result = validateDatabase(db)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual(expect.arrayContaining([
        expect.objectContaining({ collection: 'renderingObjects', entity: 1, message: expect.stringMatching(/data.*object/i) })
      ]))
    }
  )

  it('accepts an object containing nested arrays, booleans and null', () => {
    const db = baseSnapshot()
    db.renderingObjects.push({ id: 1, actorId: 10, data: { values: [0, false, null, { value: 'text' }] } })

    expect(validateDatabase(db).ok).toBe(true)
  })

  it.each([
    { text: '{"emission":1e400}', path: 'data.emission' },
    { text: '{"surface":{"layers":[{"strength":-1e400}]}}', path: 'data.surface.layers[0].strength' }
  ])('rejects overflowing JSON numbers at $path', ({ text, path }) => {
    const db = baseSnapshot()
    db.renderingObjects.push({ id: 1, actorId: 10, data: JSON.parse(text) })

    const result = validateDatabase(db)

    expect(result.ok).toBe(false)
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ collection: 'renderingObjects', entity: 1,
        message: expect.stringContaining(`${path} must be a finite number`) })
    ]))
  })
})
