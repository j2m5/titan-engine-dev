# Облака планет и погружение в гиганты — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Сохранить узнаваемые фронты с орбиты, раскрыть их при сближении в отдельные облака и дать игроку погружаться в непрозрачную атмосферу гигантов без видимой поверхности.

**Architecture:** Один неподвижный рисунок на вращающемся теле задаёт до четырёх ярусов. Объём и тени используют общую плотность, дальний вид — ту же карту. У гигантов вид глубины и допустимый радиус полёта определяются даже без загруженных облаков, а детальный объём остаётся общим с Землёй.

**Tech Stack:** TypeScript, Three.js, WebGL2, GLSL, `@takram/three-clouds` 0.7.6, `@takram/three-atmosphere` 0.19.1, postprocessing, Vite, Vitest, Playwright, sharp.

**Spec:** [Согласованный проект от 17 декабря](../specs/2026-12-17-planetary-clouds-design.md), коммит `fa7c9ff7`. Исходный рендер — `67d60916`. Перед работой прочитать оба документа.

## Global Constraints

- Погода закреплена за телом. Пауза, время, кадр, качество, вращение и повторная загрузка сохраняют рисунок. Меняются ракурс, освещение и тени. Ветер, симуляция и редактор отложены.
- Крупные структуры задаёт карта. Процедурные группы, высоты и эрозия сохраняют ясные участки. Один активный детальный объём, общая подготовка для лабораторий и сцены, без глобальной 3D-сетки.
- Low, Medium и High сохраняют все ярусы. Не снижать разрешение ради соблюдения бюджета. Вода, рельеф, атмосфера, кольца, затмения, линза и существующие одиночные профили сохраняют свои функции.
- Только тела 10, 11, 12, 13, 44, 57, 63, 64, 82, 90, 120, 130 допускают погружение. R — прежний радиус каталога. Глубина D от 500 до 1000 км, сначала 500 км. Единицы каталога и оптики — км, облаков — м, сцены — через `SpaceScale`.
- Полная темнота наступает до контакта. Скорость, колесо, ориентация и управление остаются у игрока. Граница на R − D ограничивает только движение внутрь. Жидкие недра исключены.
- Контрольные ориентиры роста времени полного кадра на GPU — до 5% на Low и Medium, до 15% на High, отдельно для медианы и 95-го процентиля. Дополнительная видеопамять — до 16 МиБ на активную планету после прогрева. Сравнивать только сопоставимые маршруты.

## Review Focus

1. Вход на 100 000 км/с с началом точно на границе и конечной точкой за центром. Камера не проходит насквозь, при обратном вводе сразу поднимается (§10).
2. Первый кадр после скачка в глубину, отказа объёма или восстановления WebGL. Никаких звёзд, старого светлого следа, бликов или видимой сферы (§8).
3. Подмена карты только второго яруса во время подготовки. Устаревший результат освобождается, общая текстура остаётся жива (§4).
4. Переход через шов карты и полюс при вращении планеты. Волокна не обрываются и тени остаются на своих местах (§5).
5. Короткая шкала высоты Sgr A* I при D = 1000 км. Коэффициенты остаются конечными в Float32, плотность выше R сохраняется (§7).

---

## Порядок и границы работы

| Этап | Ответственность и результат |
| --- | --- |
| §1 | Снять исходные показатели и зафиксировать камеры до изменения визуала |
| §2–6 | Конфигурация, подготовка, шейдер, тени и первый маршрут через два яруса Земли |
| §7–10 | Оптика, упрощённый вид, Юпитер и только затем изменение полёта |
| §11–13 | Проверить характер остальных гигантов, плотных атмосфер и Явина IV |
| §14 | Сопоставить результаты в основной сцене, измерить стоимость и зафиксировать ограничения |

Границы модулей указаны у каждой задачи. В списках файлов пути относительно корня. Числа после имени обозначают строки исходной версии. Имена в блоках проверок — названия тестов Vitest или обязательных случаев GPU. Для GPU расширять `requiredCases` в `tests/clouds/scene/probe.ts` и добавлять имя в отчёт только после проверки пикселей или состояния. Во всех задачах сначала увидеть отказ по указанной причине, затем повторить ту же команду до кода выхода 0. Ошибка загрузки окружения не подтверждает воспроизведение дефекта.

Перед коммитом каждой задачи добавить через `git add --` только перечисленные изменённые пути и проверить `git diff --cached --check`. Снимки, исходные текстуры и локальные отчёты оставлять вне Git. Фиксировать версию, параметры камеры, свет и качество рядом с кадром.

Для проверок `test:clouds:*` запустить локально `npm.cmd run dev -- --host 127.0.0.1 --port 8086 --strictPort`. При занятом порте использовать существующий сервер проекта или назначить URL через `SCENE_CLOUD_PROBE_URL`, `EARTH_CLOUD_LAB_URL` и `CLOUD_LAB_URL` для страниц `/tests/clouds/scene/probe.html`, `/earth-cloud-lab.html` и `/cloud-lab.html` соответственно. У `benchmark:clouds` свой сервер. См. [условия измерений и формат отчётов](../../clouds/scene-clouds.md).

При подготовке плана отсутствовали `storage/images/textures/planets` и `public/images/textures`. В частности, для генерации карты Явина IV нужен файл высот 152. Сначала сверить [подключение архива](../../../README.md). Лабораторные карты Земли и Юпитера входят в проект. Если архива по-прежнему нет, продолжать тесты с фикстурами, сохранить коммит §1 для парного прогона и отметить пропущенные измерения. Приёмка внешнего вида остаётся открытой до проверки на настоящих данных.

### Task 1. Сохранить сопоставимую исходную сцену

**Файлы**

* Изменить `scripts/benchmark-scene-clouds.mjs`, `scripts/lib/scene-cloud-benchmark.mjs`, `tests/clouds/scene/benchmark.gpu.ts:154-258`
* Проверить `tests/clouds/cloudBenchmarkOptions.spec.mjs`, `tests/clouds/scene/benchmarkTiming.spec.ts`

**Интерфейсы**

Сохранить `prepare(quality: CloudQuality)`. Расширить результат `parseCloudBenchmarkOptions(args: string[])` полем `body: "earth" | "jupiter"` и передавать его в `setCase(quality: CloudQuality, view: View, target: "earth" | "jupiter" = "earth")`. Возвращать существующий отчёт с `actorId: number` и фактической позой.

- [ ] **1.** Добавить тест `selects benchmark body without moving the Earth baseline`.

```ts
expect(parseCloudBenchmarkOptions([]).body).toBe('earth')
expect(parseCloudBenchmarkOptions(['--body=jupiter']).body).toBe('jupiter')
expect(() => parseCloudBenchmarkOptions(['--body=83'])).toThrow(/Invalid/)
```

- [ ] **2.** Запустить `npm.cmd exec --no -- vitest run tests/clouds/cloudBenchmarkOptions.spec.mjs tests/clouds/scene/benchmarkTiming.spec.ts --maxWorkers=2 --reporter=dot`. Ожидается отсутствие `body` и отказ обработать новый ключ.

- [ ] **3.** В парсере и CLI добавить `--body`, справку и имя тела в идентификатор серии. В `benchmark.gpu.ts` выбирать тело из `cloudRegistry`, обновлять `session.body` до `settle()` и убрать предположение о Земле из проверок готовности и метаданных. Для Юпитера заменить ожидание земного рельефа и воды на проверку активного владельца 10 и его карты 32. В обоих случаях ждать 120 стабильных кадров.

- [ ] **4.** Оставить Землю на высотах 12 и 6 км. Для Юпитера зафиксировать одну освещённую кромку пояса в координатах тела на 40 и 20 км с наклонами 8° и 0°. Земная UV остаётся (0.488525390625, 0.68408203125). Сохранить UV, эпоху 2451545, положение, FOV, размер буферов, хеш карты и контрольный кадр. Расширить `snapshot()` полем `bytes: number`. Оценить выделение по форматам, размерам, слоям и mip-уровням текстур и целей рендера, учитывая общие объекты один раз. Снять значения до активации, в пике, после прогрева и после ухода.

- [ ] **5.** Повторить команду шага 2. Обе конфигурации принимаются, старые параметры и отказ при недостоверном таймере сохранены.

- [ ] **6.** На доступных исходниках снять серии `npm.cmd run benchmark:clouds -- --body=earth --width=1920 --height=1080`. Повторить с `--body=jupiter` и для обоих тел при `--width=2560 --height=1440`. Ожидать 60 интервалов на запуск при 512 отсчётах и двух повторах. До изменения шейдера сохранить пять ракурсов Земли и вид Юпитера из `npm.cmd run test:clouds:earth:gpu` и `npm.cmd run test:clouds:gpu` в отдельную папку для §14.

- [ ] **7.** Создать коммит `git commit -m "test(clouds): закрепить маршруты сравнения Земли и Юпитера"`.

### Task 2. Описать ярусы и источник дальнего вида

**Файлы**

* Изменить `src/core/clouds/CloudConfig.ts:18-44`, `src/core/clouds/SceneCloudConfig.ts`, `src/core/clouds/validateCloudConfig.ts:137-222`, `src/core/clouds/resolveSceneClouds.ts:6-37`
* Проверить `tests/clouds/CloudConfig.spec.ts`, `tests/clouds/scene/SceneCloudConfig.spec.ts`

**Интерфейсы**

В `CloudConfig.ts` добавить `CloudForm = "cumulus" | "stratocumulus" | "cirrus" | "deck" | "band"`, `CloudLayerConfig.form?: CloudForm`, `detail.stretch?: number`, `detail.bearingRadians?: number` и `EnabledCloudConfig.farMap?: SurfaceCloudMap`. Определение `SurfaceCloudMap` перенести туда же с реэкспортом из `SceneCloudConfig.ts`. Сигнатура `resolveSceneClouds(actorId: number, value: unknown, availableResourceIds: ReadonlySet<number>): SceneCloudDescriptor` сохраняется.

- [ ] **1.** Добавить тест `requires an explicit far mask for a stack`. В существующем тесте с двумя слоями маски 37 заменить ожидание молчаливого `far: null` на диагностику. Использовать его `config` и `ids`.

```ts
expect(resolveSceneClouds(7, config, ids)).toMatchObject({ state: 'invalid', volume: null })
const farMap = { pattern: config.layers[0].pattern, color: config.layers[0].color, mapping: config.mapping }
expect(resolveSceneClouds(7, { ...config, farMap }, ids).far).toEqual(farMap)
expect(resolveSceneClouds(7, { ...config, farMap, layers: Array.from({ length: 5 }, (_, i) =>
  ({ ...config.layers[0], id: String(i) })) }, ids).state).toBe('invalid')
```

- [ ] **2.** Запустить `npm.cmd exec --no -- vitest run tests/clouds/CloudConfig.spec.ts tests/clouds/scene/SceneCloudConfig.spec.ts --maxWorkers=2 --reporter=dot`. Двусмысленный набор сейчас получает `configured`.

- [ ] **3.** В `validateCloudConfig.ts` проверять 1–4 уникальных идентификатора, известные формы, конечный угол, растяжение ≥ 1 и все ссылки карт. Без `form` сохранять прежнюю огибающую. Проверять дальнюю карту через `resolveSurfaceCloudMap`.

- [ ] **4.** В `resolveSceneClouds.ts` оставить приоритет `off` и явной конфигурации. Для нескольких масок требовать `farMap` или `preset.far` с тем же преобразованием координат. Для `base-texture` дальний рисунок задаёт материал тела. При ошибке публиковать `issues`, пустой объём и только валидный запасной вид.

- [ ] **5.** Повторить команду шага 2. Корректные наборы из 1–4 слоёв проходят. Дубли, неизвестная форма и пятый ярус дают `invalid`. Сохранены `off`, `unconfigured` и приоритет явного переопределения.

- [ ] **6.** Создать коммит `git commit -m "feat(clouds): определить ярусы и явный дальний рисунок"`.

### Task 3. Подготовить одно состояние погоды в RGBA

**Файлы**

* Создать `src/core/clouds/appearance/cloudWeather.ts`, `src/core/clouds/appearance/cloudWeatherPreparation.ts`, `tests/clouds/scene/cloudWeather.spec.ts`
* Изменить `src/core/clouds/appearance/prepareCloudSource.ts:12-49`, `src/core/clouds/appearance/prepareCloudSourceAsync.ts:52-170`, `src/core/clouds/appearance/cloudAppearance.ts:8-17`
* Проверить `tests/clouds/scene/prepareCloudSourceAsync.spec.ts`, `tests/clouds/cloudAppearance.spec.ts`

**Интерфейсы**

`cloudWeather.ts` экспортирует `CloudWeather = Readonly<{ revision: number, layerIds: readonly string[], mask: DataTexture }>` и `splitCoverage(c: number, weights: readonly number[]): number[]`. В `cloudWeatherPreparation.ts` определить `createWeatherSteps(config: EnabledCloudConfig, resolve: CloudTextureResolver): Generator<void, PreparedCloudSource, void>`. Там же экспортировать `type PreparedCloudSource = { config: EnabledCloudConfig, textures: CloudAppearanceTextures, weather: CloudWeather, dispose(): void }`. `weather.mask` и `textures.weather` ссылаются на одну текстуру.

- [ ] **1.** Добавить тест `splits optical depth instead of multiplying opacity` и сверку байтов синхронного и асинхронного результата на общей карте 2×1 с чёрным и белым пикселями. Взять `validCloudConfig()`, два разных `id` и одинаковый `coverageRange: [0,1]`. Подготовить `syncResult` и `asyncResult` через `prepareCloudSource` и `await prepareCloudSourceAsync` с одним и тем же резолвером.

```ts
expect(splitCoverage(0, [1, 1])).toEqual([0, 0])
expect(splitCoverage(0.75, [1, 1])).toEqual([0.5, 0.5])
expect(splitCoverage(1, [1, 0])).toEqual([1, 0])
expect(asyncResult.weather.mask.image.data).toEqual(syncResult.weather.mask.image.data)
expect(syncResult.weather.mask).toBe(syncResult.textures.weather)
```

- [ ] **2.** Запустить `npm.cmd exec --no -- vitest run tests/clouds/scene/cloudWeather.spec.ts tests/clouds/scene/prepareCloudSourceAsync.spec.ts tests/clouds/cloudAppearance.spec.ts --maxWorkers=2 --reporter=dot`. Нет функции разделения, подготовка нескольких ярусов отвергается.

- [ ] **3.** В `cloudWeather.ts` распределить оптическую толщину общей маски по нормированным весам `w` через `1 − (1 − c)^w`. Для нулевого веса возвращать 0. При полном покрытии выделить непрозрачное ядро максимальному весу и ограничить остальные вкладом при `c = 254/255`. Разные исходные маски декодировать независимо.

- [ ] **4.** В `cloudWeatherPreparation.ts` группировать по источнику и декодеру. Использовать `compileCloudByteCoverage`, `createCloudReduction` и существующее чтение изображений. После уменьшения строить веса из плавного поля на единичной сфере по `detail.seed` и форме. Копировать в каналы по порядку `layerIds`, лишние обнулить. Сохранять старый формат для одиночных карт и занулять их неиспользуемые каналы при чтении в GLSL. Сохранять `NoColorSpace`, повтор по долготе, ограничение у полюсов и mip-уровни.

- [ ] **5.** Провести обе подготовки через одни шаги, асинхронно сохранять `yield`, `signal`, нарезку чтения и редукции, измерения и подготовку jitter. Номер ревизии выдавать при завершении, исключить его из пространственного зерна. Держать преобразование полей в `createWeatherSteps` отдельно от рендера. Позже здесь можно будет выдавать новую ревизию на эпоху симуляции. В этой версии никаких часов и вычислений движения. Не менять исходные объекты. Разделить проверку допустимости исходников и привязку к материалам. До §4 разрешить несколько слоёв только в подготовке, сохранить защиту `bindCloudAppearance` от частичного вывода.

- [ ] **6.** Повторить команду шага 2. Одинаковые байты для RGB, линейной маски и `appearance`, включая разные размеры и поворот по долготе. Для одиночного слоя сравнивать прежний красный канал. При отмене освобождаются только созданные ресурсы.

- [ ] **7.** Создать коммит `git commit -m "feat(clouds): собрать статичные маски ярусов в одной текстуре"`.

### Task 4. Подключить ярусы к сцене и теням как единое целое

**Файлы**

* Изменить `src/core/clouds/SceneCloudRuntime.ts:283-421`, `src/core/clouds/scene/cloudSelection.ts:13-35`, `src/core/clouds/takram/planetCloudAdapter.ts:36-52`, `src/core/clouds/takram/SceneCloudBackend.ts:127-148`, `src/core/clouds/appearance/cloudAppearance.ts:21-118`, `src/core/clouds/appearance/cloudAppearanceShader.ts:37-46`
* Проверить `tests/clouds/scene/SceneCloudRuntime.spec.ts`, `tests/clouds/scene/SceneCloudBackend.spec.ts`, `tests/clouds/scene/cloudSelection.spec.ts`, `tests/clouds/cloudAppearance.spec.ts`, `tests/clouds/scene/CloudSources.spec.ts`

**Интерфейсы**

Сохранить `applyPlanetCloudLayer(clouds: CloudsEffect, config: EnabledCloudConfig): void`. В `planetCloudAdapter.ts` добавить `cloudLayersAtBottom(config: EnabledCloudConfig, datumMeters: number, bottomMeters: number): EnabledCloudConfig`. В `SceneCloudRuntime.ts` собрать `cloudResourceIds(config: EnabledCloudConfig): number[]` для всех масок и цветов.

- [ ] **1.** Добавить тест `invalidates pending upper mask only`. Создать `const f = fixture(true)`. До `begin()` заменить `f.body.resourcePaths` копией с путём 27, клонировать второй слой с маской 27, зарегистрировать `upper: DataTexture` с этим именем. Установить наблюдатель `vi.spyOn(upper, "dispose")`. В фикстуре сохранять отдельный `resolve` и результат каждого вызова подготовки. Изменение `upper.needsUpdate` должно обнаружиться через `poll` в следующем кадре.

```ts
const stale = vi.spyOn(f.prepared, 'dispose')
expect(f.begin()).toBeNull()
upper.needsUpdate = true
f.begin()
expect(f.prepare).toHaveBeenCalledTimes(2)
expect(f.createBackend).not.toHaveBeenCalled()
```

- [ ] **2.** Запустить `npm.cmd exec --no -- vitest run tests/clouds/scene/SceneCloudRuntime.spec.ts tests/clouds/scene/SceneCloudBackend.spec.ts tests/clouds/scene/cloudSelection.spec.ts tests/clouds/cloudAppearance.spec.ts tests/clouds/scene/CloudSources.spec.ts --maxWorkers=2 --reporter=dot`. Текущая проверка зависимостей ограничена первым ярусом.

- [ ] **3.** Завершить сначала старую работу и дождаться микрозадачи. Проверить `expect(stale).toHaveBeenCalledOnce()` и `expect(upper.dispose).not.toHaveBeenCalled()`. Завершить вторую, дождаться публикации и проверить `expect(f.begin()).not.toBeNull()`.

- [ ] **4.** В `SceneCloudRuntime.ts` читать все уникальные зависимости через `CloudSources.read` даже при отсутствии одной. Повторно проверять штампы перед публикацией. Использовать текущие отмену, поколение, сброс истории и владение текстурами. В `cloudSelection.ts` при высоте между нижней и верхней границами стека сохранять детальный вид даже при широком пустом промежутке.

- [ ] **5.** В адаптере скопировать слои и вызвать `cloudLayerAltitude` для каждого. Назначить каналы `rgba`, коэффициент рассеяния взять равным максимуму `extinctionPerMeter`, `densityScale` — отношению к нему. В backend отдавать тень, если её создаёт хотя бы один слой.

- [ ] **6.** В `assertCloudAppearanceSupport` и `bindCloudAppearance` принять поддерживаемые пары для всех каналов, обновить тест прежнего запрета. В `cloudAppearanceShader.ts` читать RGBA с масками активных и затеняющих слоёв. В `bindCloudAppearance` привязать поканальные цвета и силы к обоим материалам по назначению. Общую цветную карту читать один раз, смешивать альбедо по `media.weight`, защищая нулевую сумму. Отдельные неподдержанные сочетания разных цветных карт диагностировать при проверке профиля. Восстанавливать материалы при ошибке и освобождении.

- [ ] **7.** Повторить команду шага 2. Подмена верхней маски отменяет прежнюю подготовку. Для четырёх слоёв с тенью только у последнего проверить канал A, нули неактивных каналов, порядок, высоту каждого яруса и отсутствие мутаций исходника.

- [ ] **8.** Создать коммит `git commit -m "feat(clouds): связать все ярусы с подготовкой и тенями"`.

### Task 5. Построить силуэты, сохраняющиеся при изменении ракурса

**Файлы**

* Создать `src/core/clouds/appearance/cloudFormsShader.ts`, `tests/clouds/scene/cloudForms.gpu.ts`
* Изменить `src/core/clouds/appearance/cloudAppearanceShader.ts`, `src/core/clouds/appearance/cloudAppearance.ts`, `src/core/clouds/takram/sceneCloudDensitySampling.ts`, `src/core/clouds/takram/sceneCloudStationaryWeather.ts`, `tests/clouds/scene/lighting.gpu.ts`, `tests/clouds/scene/probe.ts`
* Проверить `tests/clouds/cloudAppearance.spec.ts`, `tests/clouds/scene/planetRotation.gpu.ts`, `tests/clouds/scene/emptyDensityDetail.gpu.ts`, `tests/clouds/scene/samplerBudget.gpu.ts`

**Интерфейсы**

`cloudFormsShader.ts` экспортирует `cloudFormsGLSL: string` с функцией `vec4 cloudFormDensity(vec3 planetMeters, vec4 heights, vec4 coverage, float mipLevel)`. Параметры каждого канала берутся из §2. `cloudForms.gpu.ts` экспортирует `run(): Promise<SceneCloudProbeReport>`, включить результат в `lighting`.

- [ ] **1.** Добавить случай `forms-seam-shadow` для двух проходов на одной фиксированной сетке точек. Сравнить пары направлений на долготах ±(π − 10⁻⁶), сходящиеся у полюсов, и после общего поворота камеры с телом. Считать максимальную абсолютную разность в линейной маске.

```ts
check(maxSeamDelta <= 2 / 255 && maxPoleDelta <= 2 / 255, 'continuous groups')
check(rotatedDelta <= 2 / 255 && shadowDelta <= 2 / 255, 'planet-fixed density')
check(emptyMax === 0 && gapMax === 0 && thinMax > 0, 'gaps and thin cirrus')
check(cumulusPeak > fieldPeak && cirrusAspect > fieldAspect, 'distinct silhouettes')
```

- [ ] **2.** Запустить `npm.cmd run test:clouds:scene:gpu -- --probe=lighting`. До реализации одинаковая маска при разных `form` даёт один силуэт, проверка `distinct silhouettes` должна упасть.

- [ ] **3.** В `cloudFormsShader.ts` вычислять координаты от направления на сфере, радиуса и зерна слоя. Для кучевых использовать деформированные группы ячеек с общим основанием и куполами разной ширины, для слоисто-кучевых — пологие гряды с разрывами. Перистые вытянуть вдоль касательной с плавным изгибом. Для `deck` модулировать высоту сплошного покрова, для `band` ориентировать складки по сглаженному контуру карты. У полюса плавно заменить вырождающуюся касательную.

- [ ] **4.** Подключить эту функцию в общем `sampleMedia` до эрозии для камеры, света и карты теней. Исключить пустые каналы до выборок. Использовать масштаб и зерно каждого слоя, убрать мелкий шум раньше крупных контуров при росте mip. Сохранить путь одиночного слоя без формы, пропуск пустой плотности и специализацию неподвижной погоды. Подгонять только точные места вставки через `replaceExactlyOnce`.

- [ ] **5.** Повторить команду шага 2. Компилируются оба материала на трёх качествах, совпадает плотность при одинаковом масштабе выборки. Сравнить высоту куполов и отношение длины к ширине волокон на срезах одинакового масштаба.

- [ ] **6.** Выполнить `npm.cmd run test:clouds:scene:gpu -- --probe=pipeline`. Ожидать успешную компиляцию и соблюдение бюджета сэмплеров WebGL2. Проверить совпадение освещённых краёв и теней при повороте камеры.

- [ ] **7.** Создать коммит `git commit -m "feat(clouds): формировать разные силуэты в общем расчёте плотности"`.

### Task 6. Проверить сочетание низких и высоких облаков на Земле

**Файлы**

* Изменить `src/core/clouds/profiles/earthCloudProfile.ts`, `src/labs/earth-clouds/earthCloudViews.ts`, `src/labs/earth-clouds/EarthCloudLab.ts:249-274`, `tests/clouds/earth/earthLab.gpu.ts`, `tests/clouds/earth/EarthCloudAdapter.spec.ts`, `tests/clouds/earth/earthCloudViews.spec.ts`, `tests/clouds/scene/lighting.gpu.ts`, `tests/clouds/scene/pipeline.gpu.ts`, `tests/clouds/scene/probe.ts`
* Проверить `tests/clouds/scene/SceneCloudConfig.spec.ts`, `tests/clouds/earth/earthCloudTextures.spec.ts`, `tests/clouds/scene/prepareCloudSourceAsync.spec.ts`

**Интерфейсы**

`createEarthCloudProfile(): EnabledCloudConfig` сохраняет ресурс 26 и привязку долгот. В `earthCloudViews.ts` добавить `earthFormViews: Readonly<Record<"A" | "B" | "V" | "G" | "clear" | "overcast", { u: number, v: number, altitudeKm: number, pitchDeg: number }>>` для воспроизводимых положений камеры.

- [ ] **1.** Добавить тест `Earth keeps the upper deck clear of the lower groups` в `EarthCloudAdapter.spec.ts`.

```ts
const layers = createEarthCloudProfile().layers
expect(layers.map(l => l.form)).toEqual(['cumulus', 'stratocumulus', 'cirrus'])
expect(layers.map(l => [l.baseAltitudeMeters, l.thicknessMeters]))
  .toEqual([[1000, 3000], [1500, 1500], [8000, 4000]])
```

- [ ] **2.** Запустить `npm.cmd exec --no -- vitest run tests/clouds/earth tests/clouds/scene/SceneCloudConfig.spec.ts tests/clouds/scene/prepareCloudSourceAsync.spec.ts --maxWorkers=2 --reporter=dot`. Сейчас один слой 4000–8000 м.

- [ ] **3.** Задать три канала с разными весами по районам, не сдвигая дальнюю карту. Выделить локальные высокие купола внутри нижней оболочки. В GPU-проверках заменить фиксированную высоту первого слоя и переключение его единственной тени проверками всех каналов. Сохранить отдельную фикстуру одиночного слоя.

- [ ] **4.** Зафиксировать координаты А, Б, В, Г, ясного и пасмурного участков по встроенной карте. В `EarthCloudLab` добавить `setFormView(key: keyof typeof earthFormViews): void` для повторения этих поз в `earthLab.gpu.ts`. Сохранить старые ракурсы и добавить боковой пролёт на 6 км. Проверить Г в одном боковом кадре, затем раздельно вверх и вниз. В основной сцене проверить границу тени на воде, рельефе и сфере.

- [ ] **5.** Повторить команду шага 2. Оба яруса видны из промежутка. Маска 26, долгота и настройки качества сохраняются.

- [ ] **6.** Запустить `npm.cmd run test:clouds:earth:gpu` и `npm.cmd run test:clouds:scene:gpu -- --probe=pipeline`. Проверить орбиту, 110, 12, 6 и 2 км, возврат к фронту без двойного облака и сохранение просветов. Записать сравнение со снимками §1 до тиражирования формы.

- [ ] **7.** Создать коммит `git commit -m "feat(clouds): разделить низкие и перистые облака Земли"`.

### Task 7. Опустить расчётную границу атмосферы без переполнения

**Файлы**

* Создать `src/config/giantDescent.ts`, `src/core/renderables/Atmosphere/giantFloor.ts`, `tests/atmosphere/GiantFloor.spec.ts`
* Изменить `src/core/renderables/Atmosphere/BrunetonAtmosphere.ts:36-74`, `src/core/renderables/Atmosphere/AtmosphereConfig.ts`, `src/core/renderables/Atmosphere/atmosphere.ts`, `src/core/renderables/Atmosphere/atmosphereParametric.ts`, `src/core/renderables/Atmosphere/AtmosphereLUTGenerator.ts`, `src/core/graphic/effects/atmosphere/AtmosphereEffect.ts`, `src/core/graphic/effects/atmosphere/atmosphereSlotShader.ts`, `src/core/clouds/takram/sceneCloudAerial.ts`, `src/core/clouds/takram/sceneCloudLighting.ts`, `tests/clouds/scene/lighting.gpu.ts`, `tests/clouds/scene/probe.ts`
* Проверить `tests/atmosphere/GiantAtmosphereExtent.spec.ts`, `tests/atmosphere/TerrainFloorAdjust.spec.ts`, `tests/clouds/scene/sceneCloudAerial.spec.ts`

**Интерфейсы**

`giantDescent.ts` экспортирует `GiantDescent = Readonly<{ limitKm: number, deckKm: number, darkKm: number }>` и `giantDescent(actorId: number): GiantDescent | null`. В `giantFloor.ts` определить `withGiantFloor(source: AtmosphereConfig, profile: GiantDescent): AtmosphereConfig`. В `AtmosphereConfig` добавить `densityOriginKm?: number` с нулём по умолчанию.

- [ ] **1.** Добавить тест `Sgr A I retains a finite one-kilometre Mie profile`. Для `source` взять данные `RenderingObjects` с id 21, для `p` — `giantDescent(44)!`. В GPU-случае `giant-density-origin` сравнить плотности исходного и расширенного профиля на R, R + 1 и R + 20 км.

```ts
const deep = withGiantFloor(source, { ...p, limitKm: 1000 })
expect(deep.bottomRadius).toBe(source.bottomRadius - 1001)
expect(deep.topRadius).toBe(source.topRadius)
expect(deep.densityOriginKm).toBe(1001)
expect(Number.isFinite(Math.fround(deep.mieDensity[1].expTerm))).toBe(true)
expect(giantDescent(83)).toBeNull()
```

- [ ] **2.** Запустить `npm.cmd exec --no -- vitest run tests/atmosphere/ tests/clouds/scene/sceneCloudAerial.spec.ts --maxWorkers=2 --reporter=dot`. Нет профиля глубины. Перенос старой формулой умножил бы амплитуду на `exp(1001)`.

- [ ] **3.** Завести явную таблицу 12 тел с `{ limitKm: 500, deckKm: 100, darkKm: 350 }`. Проверять `0 < deckKm < darkKm < limitKm`, диапазон D и положительный внутренний радиус. В `BrunetonAtmosphere.__setup` использовать `parentId`. Выбрать ровно одну коррекцию нижней границы, сохранить `topRadius` и общий конфиг LUT и реестра.

- [ ] **4.** У гигантов опустить дно на D + 1 км. Передавать смещение исходных профилей в километрах через `AtmosphereParameters` во все конструкторы GLSL, генератор и слоты. Только для вычисления плотности отсчитывать высоту от прежнего R, ниже продолжать плотность на R. Сохранить реальные радиусы, точки пересечения и координаты камеры. В извлечённом ядре `sceneCloudAerial` передать тот же сдвиг отдельным uniform, не менять структуру Takram в зависимостях.

- [ ] **5.** Повторить команду шага 2. На всех 12 профилях при D = 500 и 1000 км значения конечны в Float32. Земля, Венера, Титан и Явин IV используют прежние правила.

- [ ] **6.** Запустить `npm.cmd run test:clouds:scene:gpu -- --probe=lighting`. В `giant-density-origin` требовать `check(maxDensityError < 1e-5 && finiteLut, "giant profiles")`. Сверить яркость диска и ширину края с исходным видом.

- [ ] **7.** Создать коммит `git commit -m "feat(atmosphere): сохранить оптику гигантов при расширении вниз"`.

### Task 8. Скрыть геометрию гиганта и закрыть фон даже без готового объёма

**Файлы**

* Создать `src/core/graphic/clouds/giantView.ts`, `src/core/graphic/effects/atmosphere/giantMediumShader.ts`, `tests/clouds/scene/giantView.spec.ts`, `tests/clouds/scene/giantView.gpu.ts`
* Изменить `src/core/services/CloudRegistry.ts`, `src/core/renderables/RenderableFactory.ts:558-611`, `src/core/clouds/SceneCloudRuntime.ts`, `src/core/graphic/Postprocessing.ts:311-356`, `src/core/graphic/clouds/SceneCloudComposition.ts`, `src/core/graphic/effects/atmosphere/AtmosphereEffect.ts`, `src/core/graphic/effects/atmosphere/atmosphereSlotShader.ts`, `src/core/clouds/takram/sceneCloudLighting.ts`, `tests/clouds/scene/pipeline.gpu.ts`, `tests/clouds/scene/probe.ts`
* Проверить `tests/clouds/scene/SceneCloudDepth.spec.ts`, `tests/clouds/scene/SceneCloudComposition.spec.ts`, `tests/graphic/PostprocessingCloudLifecycle.spec.ts`

**Интерфейсы**

У `CloudBodyEntry` добавить `surfaceLod?: Object3D` для группы сферы и импостора. В `giantView.ts` определить `GiantView = { body: CloudBodyEntry, centerKm: Vector3, depthKm: number, profile: GiantDescent, nearWeight: number, black: boolean }`, `captureGiantView(bodies: readonly CloudBodyEntry[], camera: PerspectiveCamera): GiantView | null` и `withoutGiantSurface<T>(view: GiantView, render: () => T): T`. В `SceneCloudRuntime` добавить `giantView(camera: PerspectiveCamera): GiantView | null`, в `AtmosphereEffect` — `setGiantView(view: GiantView | null): void`.

- [ ] **1.** Добавить случай `giant-first-dark-frame` в `pipeline` с яркой звездой, цветной сферой, импостором и контролем без источников света. После светлого кадра прыгнуть к глубинам 350 и 500 км. Повторить с `showClouds=false`, без LUT, с активной линзой, при прогреве, ошибке и восстановлении WebGL.

```ts
check(hdrMax === 0 && maxDeltaFromDarkControl <= 1 / 255, 'first dark frame')
check(volumePasses === 0 && shadowPasses === 0, 'skip opaque interior')
check(surfaceDraws === 0 && impostorDraws === 0 && farDepth === 1, 'no shell')
check(restoredVisibility && skyVisibleOnExit, 'restore and ascend')
```

- [ ] **2.** Запустить `npm.cmd run test:clouds:scene:gpu -- --probe=pipeline`. Старая сфера участвует в глубине, а при отказе детального прохода возвращается дальний рисунок.

- [ ] **3.** В `RenderableFactory` сохранить ссылку на `lod`. До `beginFrame` вычислить вид от центра тела в координатах камеры даже при `off` и `invalid`. Начать переход на расстоянии отсечки профиля от верхнего яруса, закончить на расстоянии полной детализации. Для отсутствующего профиля использовать границы встроенного гиганта. Ниже верхнего яруса всегда `nearWeight = 1`.

- [ ] **4.** В `giantMediumShader.ts` создать `giantMediumGLSL: string`. Определить отрезок луча в плотной среде до ближайшей реальной геометрии, учесть касание, путь к светилу и поглощение на пути к камере. При отсутствии текстуры использовать непрерывное поле глубины и цвет освещения. Включать покров около 100 км, плавно довести вклад внешнего света до нуля к 350 км. Не закрывать выходящие наружу лучи над покровом.

- [ ] **5.** В `atmosphereSlotShader.ts` поместить покров под верхний объём активного тела, учитывать дополнительное поглощение один раз на сегмент. Передавать ослабление света облакам в `sceneCloudLighting.ts`. Выполнять упрощённый путь и при `uCount == 0`. В `giantView.gpu.ts` использовать `run(): Promise<SceneCloudProbeReport>` и присоединить его случаи к `pipeline`. В полной темноте возвращать чёрный HDR до бликов, свечения и цветокоррекции.

- [ ] **6.** Оборачивать подготовку глубины и ближний рендер в `withoutGiantSurface` с `try/finally`. Отключать только группу поверхности, сохранять узел, кольца и спутники. Смешивать два завершённых HDR-вида один раз через существующий `CloudBlendPass`. Если подробный вид недоступен, ближним служит дешёвый покров. На полной близости и отказе второго композитора выводить его непосредственно в основной проход.

- [ ] **7.** В `Postprocessing` разделить вес приближения и готовность деталей. Для обоих композиторов перед рендером задать `setGiantView`, после него восстановить `null` в `finally`. При прогреве проявлять детали поверх покрова через существующий интервал 0,6 с, исключить вклад дальнего диска вблизи. На скачке или пересечении границы темноты очистить историю. В темноте пропускать объём и его тени, сохраняя управление, интерфейс и обновление состояния сцены.

- [ ] **8.** Повторить команду шага 2. Контрольный цвет достигается во всех направлениях уже на первом кадре. Проверить и выход из темноты, неполное смешивание, снимок экрана и восстановление видимости после исключения.

- [ ] **9.** Выполнить `npm.cmd exec --no -- vitest run tests/clouds/scene tests/graphic/PostprocessingCloudLifecycle.spec.ts --maxWorkers=2 --reporter=dot`. Ожидать зелёные проверки глубины, видимости и жизненного цикла.

- [ ] **10.** Создать коммит `git commit -m "feat(atmosphere): закрыть поверхность гиганта глубокой облачной средой"`.

### Task 9. Привязать высотные пояса и башни Юпитера к карте 32

**Файлы**

* Изменить `src/core/clouds/profiles/jupiterCloudProfile.ts`, `src/core/clouds/validateCloudConfig.ts`, `src/core/clouds/resolveSceneClouds.ts`, `src/core/clouds/cloudLod.ts`, `src/core/clouds/scene/cloudSelection.ts`, `src/core/clouds/takram/SceneCloudBackend.ts`, `src/labs/jupiter-clouds/JupiterCloudAdapter.ts`, `src/labs/jupiter-clouds/JupiterCloudLab.ts`, `src/labs/jupiter-clouds/cloudDistance.ts`, `tests/clouds/scene/pipeline.gpu.ts`
* Проверить `tests/clouds/JupiterCloudAdapter.spec.ts`, `tests/clouds/cloudLod.spec.ts`, `tests/clouds/cloudDistance.spec.ts`, `tests/clouds/scene/SceneCloudConfig.spec.ts`

**Интерфейсы**

`resolveCloudConfig(value: unknown, availableResourceIds: ReadonlySet<number>, minBaseMeters = 0): CloudConfigResult` и `cloudShellDistance(altitudeMeters: number, layers: readonly Pick<CloudLayerConfig, "baseAltitudeMeters" | "thicknessMeters">[], minBaseMeters = 0): number`. Только для разрешённых тел передавать `-1000 * limitKm`. `createJupiterCloudProfile(): EnabledCloudConfig` возвращает стек в исходной системе R.

- [ ] **1.** Добавить тест `accepts negative bases only on giants` с ресурсом 32.

```ts
const config = createJupiterCloudProfile()
expect(config.layers.map(l => l.baseAltitudeMeters)).toEqual([10000, -20000, -90000])
expect(resolveSceneClouds(10, config, new Set([32])).state).toBe('configured')
expect(resolveSceneClouds(6, config, new Set([32])).state).toBe('invalid')
expect(cloudShellDistance(-50000, config.layers, -500000)).toBe(0)
```

- [ ] **2.** Запустить `npm.cmd exec --no -- vitest run tests/clouds/JupiterCloudAdapter.spec.ts tests/clouds/cloudLod.spec.ts tests/clouds/cloudDistance.spec.ts tests/clouds/scene/SceneCloudConfig.spec.ts --maxWorkers=2 --reporter=dot`. Отсутствуют нижние ярусы, высоты ниже R отвергаются.

- [ ] **3.** Включить ограничение глубины при выборе тела и в лаборатории. После преобразования §4 проверять границы всех слоёв относительно действительных `bottomRadius` и `topRadius`. При нарушении выводить диагностику и среду §8.

- [ ] **4.** В профиле задать верхние полосы от +10 до +30 км, башни от −20 до +18 км и переменный нижний ярус от −90 до −40 км. Взять направление складок из контуров карты 32, не переносить тёмные полосы в сквозные отверстия. Ограничить башни возмущёнными районами.

- [ ] **5.** В лаборатории применить `withGiantFloor` к конфигу оптики. Использовать R для меша, положения центра, смены ракурса и высоты полёта. Через `cloudLayersAtBottom` перевести ярусы в координаты оптики только при привязке. Проверять общий рисунок верхних ярусов. Для пересечения R и полной глубины использовать основной рендер и управляемую тестовую камеру §8.

- [ ] **6.** Повторить команду шага 2. Слои в адаптере совпадают с профилем, просвет между ними не включает дальний диск. На землеподобных телах отрицательное основание недопустимо.

- [ ] **7.** Выполнить `npm.cmd run test:clouds:gpu` и `npm.cmd run test:clouds:scene:gpu -- --probe=pipeline`. Сопоставить одну границу вихря с орбиты, сбоку, сверху и под верхними облаками.

- [ ] **8.** Создать коммит `git commit -m "feat(clouds): придать поясам Юпитера глубину и вертикальную структуру"`.

### Task 10. Разрешить погружение с полностью ручной скоростью

**Файлы**

* Изменить `src/core/services/CameraCollision.ts:17-122` и `src/core/services/CameraCollision.ts:250-428`, `tests/services/cameraCollisionStubs.ts`, `tests/clouds/scene/flight.gpu.ts`, `tests/clouds/scene/probe.ts`
* Проверить `tests/services/CameraCollision.spec.ts`, `tests/clouds/scene/giantView.spec.ts`

**Интерфейсы**

Сохранить `collectColliders(objects: Object3D[]): Collider[]`, `CameraCollision.resolve(): void` и `nearestSurface(): SurfaceProbe | null`. В `ModelStub` добавить необязательное `getAttribute?(key: string): unknown`. Применять `giantDescent` из §7 к id тела.

- [ ] **1.** Добавить тест `stops an inward sweep from exact giant contact`. Для `makeBody("planet", 69911)` задать через `makeModel` id 10. Установить камеру в `(0,0,r)` через `makeCollision([body], start)`, где `r = toThreeJSUnits(69911 - 500)`. Проверить начальный контакт, целый диаметр и подъём.

```ts
expect(collectColliders([body])[0].radius).toBe(r)
collision.resolve()
camera.position.z = -2 * r
collision.resolve()
expect(camera.position.z / r).toBeCloseTo(1, 6)
const before = camera.position.z
camera.position.z += toThreeJSUnits(1)
collision.resolve()
expect((camera.position.z - before) / toThreeJSUnits(1)).toBeCloseTo(1, 6)
```

- [ ] **2.** Запустить `npm.cmd exec --no -- vitest run tests/services/CameraCollision.spec.ts tests/clouds/scene/giantView.spec.ts --maxWorkers=2 --reporter=dot`. Сейчас действует R + 1 км. При точном контакте `containsPoint` пропускает даже движение внутрь.

- [ ] **3.** В `collectColliders` для гиганта без рельефа установить радиус `toThreeJSUnits(R - limitKm)` без старого зазора. Пометить коллайдер через `giant?: boolean`. Сохранить выбор по фактической высоте и прежние правила остальных тел.

- [ ] **4.** В `CameraCollision.ts` в методе `findNearestHit` для гигантов различить начало внутри, на границе и снаружи. На границе и при движении внутрь вернуть контакт при t = 0. Начало внутри исправлять до длинного перемещения. В `sweep` отсекать только отрицательную нормальную часть остатка. Сохранить касательную, `pushOut`, перенос системы отсчёта и непрерывность `nearestSurface` через R.

- [ ] **5.** Повторить команду шага 2. Пройдены контакт с обеих сторон, движение по касательной, центр, перемещение родителя, повторный вход и прежние тесты суши, воды и скал.

- [ ] **6.** В `flight.gpu.ts` добавить `giant-manual-speed`. При 100 000 км/с проверить `assert(speedAfter === speedBefore && pathErrorKm < 0.01, "manual speed")` для пути до границы, сравнить с контрольным вводом. Отдельно проверить спуск за 5 мс, длинный шаг, отсутствие дрожания и немедленный подъём при слежении. Запуск `npm.cmd run test:clouds:scene:gpu -- --probe=flight`.

- [ ] **7.** Создать коммит `git commit -m "feat(camera): разрешить ручное погружение в атмосферы гигантов"`.

### Task 11. Настроить облачность остальных одиннадцати гигантов

**Файлы**

* Создать `src/core/clouds/profiles/giantCloudLayers.ts`
* Изменить `src/core/clouds/profiles/saturnCloudProfile.ts`, `src/core/clouds/profiles/uranusCloudProfile.ts`, `src/core/clouds/profiles/neptuneCloudProfile.ts`, `src/core/clouds/profiles/extrasolarGiantCloudProfiles.ts:164-203`, `tests/clouds/scene/flight.gpu.ts`, `tests/clouds/scene/probe.ts`
* Проверить `tests/clouds/scene/CatalogCloudProfiles.spec.ts`, `tests/clouds/scene/SceneCloudConfig.spec.ts`

**Интерфейсы**

`giantCloudLayers.ts` экспортирует `giantCloudLayers(actorId: number, upper: CloudLayerConfig): CloudLayerConfig[]`. Использовать явную таблицу настроек для каждого id, с отдельными зерном, высотами, контрастом и вытяжкой. Сохранить прежние фабрики, декодеры и пути.

- [ ] **1.** Добавить тест `shares images without sharing weather` в каталоге. В существующей таблице для каждой пары `actorId, resourceId` из списка гигантов проверить источник, дополнительный ярус и уникальные id.

```ts
const a = resolveSceneClouds(44, undefined, new Set([92])).volume!
const b = resolveSceneClouds(57, undefined, new Set([92])).volume!
expect(a.layers.some(l => l.baseAltitudeMeters < 0)).toBe(true)
expect(a.layers.map(l => l.detail.seed)).not.toEqual(b.layers.map(l => l.detail.seed))
expect(resolveSceneClouds(13, undefined, new Set([37])).far?.pattern.map.resourceId).toBe(37)
```

- [ ] **2.** Запустить `npm.cmd exec --no -- vitest run tests/clouds/scene/CatalogCloudProfiles.spec.ts tests/clouds/scene/SceneCloudConfig.spec.ts --maxWorkers=2 --reporter=dot`. Внесолнечные гиганты сейчас имеют только верхнюю оболочку.

- [ ] **3.** На Сатурне (33) задать мягкие длинные полосы, на Уране (35) — малоконтрастные верхние слои. На Нептуне (37) оставить маску ярких полос только сверху. Более глубокий непрерывный покров приходит из §8 независимо от значения маски 37.

- [ ] **4.** Сохранить соответствия 44/57 → 92, 63/120 → 95, 64/130 → 96, 82 → 109, 90 → 114. Переиспользовать преобразование §9. Проверить Явин Прайм отдельно от Явина IV, свечение края, кольца Сатурна, их тени и отсутствие детального прохода при активной линзе Sgr A* I.

- [ ] **5.** Повторить команду шага 2. Для всех 12 гигантов загрузка и полёт используют один D, собственный профиль и валидный дальний вид. На Нептуне просвет верхнего яруса открывает глубину.

- [ ] **6.** В `flight.gpu.ts` расширить `planet-profile-*` проверками вида вбок, к звезде и вниз на глубинах 0, 100, 350 и 500 км с возвратом. В `real-lens-scenario` проверить упрощённый покров и темноту на теле 44. Выполнить `npm.cmd run test:clouds:scene:gpu -- --probe=flight` во всех содержащих эти тела сценариях.

- [ ] **7.** Создать коммит `git commit -m "feat(clouds): настроить ярусы газовых и ледяных гигантов"`.

### Task 12. Отделить покров Венеры, дымку Титана и одиночный слой Коррибана

**Файлы**

* Изменить `src/core/clouds/profiles/venusCloudProfile.ts`, `src/core/clouds/profiles/titanCloudProfile.ts`, `src/core/materials/PlanetSurfaceMaterial.ts`, `src/core/materials/shaders/lib/chunks/PlanetSurfaceCommon.ts`, `tests/clouds/scene/receivers.gpu.ts`, `tests/clouds/scene/probe.ts`
* Проверить `tests/clouds/scene/CatalogCloudProfiles.spec.ts`, `tests/clouds/scene/TitanCloudProfile.spec.ts`, `tests/clouds/scene/SceneCloudReceiver.spec.ts`

**Интерфейсы**

Сохранить `createVenusCloudProfile(): EnabledCloudConfig`, `createTitanCloudProfile(): EnabledCloudConfig`. В `PlanetSurfaceMaterial` задавать `VENUS_CLOUD_TOPS` только для id 6. В `PlanetSurfaceCommon` читать его совместно с `SCENE_CLOUD_NEAR`.

- [ ] **1.** Добавить случай `venus-no-duplicate-deck` в `receivers`. Отрисовать один склон с двумя контрастными картами 22 при фиксированном освещении и отключённой тени, отдельно для дальнего и ближнего материала.

```ts
check(farDelta > 0.05 && nearGroundDelta <= 1 / 255, 'Venus ground')
check(nearReliefContrast > 0 && otherPlanetDelta === 0, 'terrain retained')
```

- [ ] **2.** Запустить `npm.cmd run test:clouds:scene:gpu -- --probe=receivers`. На Венере рисунок меняется сразу на покрове и на грунте.

- [ ] **3.** Сохранить карту 22 и диапазон 50–70 км. Задать `deck`, широкие волны и перепады высот. В ближнем материале Венеры заменить только вклад цветной карты облачных верхушек постоянным тоном грунта, подобранным по среднему цвету карты 22, сохранить рельеф 172, наклоны 173, детали и тени. В дальнем виде оставить карту.

- [ ] **4.** На Титане использовать маску 248 для локальных групп и сохранить существующую дымку атмосферы. Проверить прежнюю линейную декодировку. Оставить Коррибан с единственным ярусом 26–31 км и маской 113 как проверку совместимости.

- [ ] **5.** Повторить команду шага 2. Под покровом виден собственный грунт. На других телах материал работает как прежде.

- [ ] **6.** Выполнить `npm.cmd exec --no -- vitest run tests/clouds/scene tests/planet/ResourcesIntegrity.spec.ts --maxWorkers=2 --reporter=dot`. Проверить три профиля и отдельно сравнить кадры с верхней и нижней стороны облаков в §14.

- [ ] **7.** Создать коммит `git commit -m "feat(clouds): различить покров Венеры и локальные облака Титана"`.

### Task 13. Дать Явину IV собственные облачные системы

**Файлы**

* Создать `scripts/lib/yavinCloudCoverage.ts`, `scripts/build-yavin-clouds.ts`, `src/core/clouds/profiles/yavinCloudProfile.ts`, `tests/scripts/yavinCloudCoverage.spec.ts`, `tests/clouds/scene/YavinCloudProfile.spec.ts`
* Изменить `package.json`, `storage/database/resources.ts`, `storage/database/actorResource.ts`, `src/config/clouds.ts`, `tests/clouds/scene/flight.gpu.ts`, `tests/clouds/scene/probe.ts`
* Проверить `tests/planet/ResourcesIntegrity.spec.ts`

**Интерфейсы**

`createYavinCloudCoverage(map: HeightMapData, width = 2048): { width: number, height: number, data: Uint8Array }` в `yavinCloudCoverage.ts`. В профиле экспортировать `createYavinCloudProfile(): EnabledCloudConfig` и `yavinCloudMap: SurfaceCloudMap`. Скрипт `build:yavin-clouds` вызывает `vite-node scripts/build-yavin-clouds.ts`.

- [ ] **1.** Добавить тест `anchors Yavin groups to slopes and repeats the seed`. Взять синтетическую карту 64 × 32 с берегом и хребтом, клон `flat` без хребта, одинаковые пределы высот.

```ts
const a = createYavinCloudCoverage(ridge, 64)
expect(a).toEqual(createYavinCloudCoverage(ridge, 64))
expect(a.data).not.toEqual(createYavinCloudCoverage(flat, 64).data)
expect(a.data).toHaveLength(64 * 32)
expect(resolveSceneClouds(83, undefined, new Set([256])).far?.pattern.map.resourceId).toBe(256)
```

- [ ] **2.** Запустить `npm.cmd exec --no -- vitest run tests/scripts/yavinCloudCoverage.spec.ts tests/clouds/scene/YavinCloudProfile.spec.ts tests/planet/ResourcesIntegrity.spec.ts --maxWorkers=2 --reporter=dot`. Генератор отсутствует, тело 83 пока не получает профиль.

- [ ] **3.** В скрипте разобрать `planets/StarWars/yavin/iv/yavin4_height.raw` (152) через `parseHeightMap`. Вычислить поле на сфере с фиксированным зерном `0x59415634`, усилить подъём групп у склонов по локальному градиенту, оставить ясные области над лесом и водой. Использовать уровень воды −667,2 м. Проверить шов долготы, полюса и ошибку повреждённого заголовка.

- [ ] **4.** Через sharp записывать только производную линейную PNG 2048 × 1024 в `storage/images/textures/planets/StarWars/yavin/iv/yavin4_coverage.png`. Зарегистрировать ресурс 256 как `cloud`, `streamable`, `colorSpace: ""`, `wrapS: 1000`, связь 522 → актор 83. В `src/config/clouds.ts` привязать к телу 83 дальнюю карту с линейным каналом R, нижние кучевые группы, высокие башни и тонкий верхний ярус. Проверить в сценарии 5. Генератор не импортировать в приложение.

- [ ] **5.** Повторить команду шага 2. На фикстурах воспроизведены и ясные, и плотные области. В отсутствие карты работает обычное ожидание ресурса, геометрия рельефа остаётся непроходимой.

- [ ] **6.** При наличии высот выполнить `npm.cmd run build:yavin-clouds` дважды, сравнить SHA-256 PNG и выполнить `npm.cmd run cloud:manifest -- --check` с полным архивом. Включить `planet-profile-83` в пролёт по сценарию 5. Запустить `npm.cmd run test:clouds:scene:gpu -- --probe=flight`. Проверить просветы, закрытие луча ближним склоном, тени на воде и переход между 82 и 83.

- [ ] **7.** Создать коммит `git commit -m "feat(clouds): привязать облака Явина IV к рельефу"`.

### Task 14. Проверить весь маршрут, переходы и затраты в основной сцене

**Файлы**

* Создать `tests/clouds/scene/cloudBudget.ts`, `tests/clouds/scene/cloudBudget.spec.ts`
* Изменить `tests/clouds/scene/flight.gpu.ts`, `tests/clouds/scene/benchmark.gpu.ts`, `tests/clouds/scene/probe.ts`, `docs/clouds/scene-clouds.md`
* Проверить `tests/clouds/scene/benchmarkTiming.spec.ts`, `tests/clouds/cloudBenchmarkOptions.spec.mjs`

**Интерфейсы**

В `cloudBudget.ts` определить `type FrameCost = { p50: number, p95: number, bytes: number }` и `compareCloudCost(quality: CloudQuality, before: FrameCost, after: FrameCost): { exceeded: ("p50" | "p95" | "bytes")[] }`. Время в мс, память по уникальным выделенным ресурсам. Использовать в `cloudBudget.spec.ts` также для проверки реальных парных `report.json`. Дополнительный тест запускается при заданных путях `CLOUD_BEFORE` и `CLOUD_AFTER` к отчётам.

- [ ] **1.** Добавить тест `tracks p95 independently from the median`.

```ts
const before = { p50: 10, p95: 20, bytes: 0 }
const after = { p50: 10.5, p95: 21.2, bytes: 16 * 1024 ** 2 }
expect(compareCloudCost('low', before, after).exceeded).toEqual(['p95'])
expect(compareCloudCost('high', before, after).exceeded).toEqual([])
expect(compareCloudCost('high', before, { ...after, bytes: after.bytes + 1 }).exceeded).toEqual(['bytes'])
```

- [ ] **2.** Запустить `npm.cmd exec --no -- vitest run tests/clouds/scene/cloudBudget.spec.ts tests/clouds/scene/benchmarkTiming.spec.ts tests/clouds/cloudBenchmarkOptions.spec.mjs --maxWorkers=2 --reporter=dot`. Нет раздельной проверки бюджетов.

- [ ] **3.** Сравнить время через `after > before * (1 + limit)` для обоих процентилей, память — по приросту в байтах. Сопоставлять интервалы `frame` по телу, ракурсу, качеству и повтору. Проверять равенство GPU, браузера, позы, размеров буферов и исходных карт. Хеш производной RGBA может измениться. Сохранять отдельные результаты по каждому повтору. Отбрасывать ошибочные GPU-запросы и повторять серию. Подготовку, объём, тени и полный кадр показывать раздельно.

- [ ] **4.** В `flight.gpu.ts` собрать 17 профилей с исходными ресурсами. Снять одинаковые ракурсы при паузе, после вращения, смены качества и возврата в систему, включая день, ночь, терминатор и быстрый переход между телами. Проверить счётчиками один активный объём, отсутствие детальных проходов на орбите и в полной темноте, возврат памяти при уходе.

- [ ] **5.** Повторить команду шага 2. Граничные значения разрешены. Замедление только редких кадров или превышение только по памяти выявляется отдельно.

- [ ] **6.** Выполнить `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd exec --no -- vitest run --maxWorkers=2 --reporter=dot` и `npm.cmd run build`. Все команды должны завершиться с кодом 0. Отдельно перечислить пропуски тестов с внешними данными.

- [ ] **7.** Выполнить `npm.cmd run test:clouds:earth:gpu`, `npm.cmd run test:clouds:gpu` и `npm.cmd run test:clouds:scene:gpu -- --probe=all` с полным маршрутом без ограничения `SCENE_CLOUD_FLIGHT_START=peak`. Проверить `resourcesReleased`, отсутствие новых ошибок WebGL и пропущенных обязательных случаев. Сопоставить парные кадры Земли и Юпитера с §1. Сохранить исходные и итоговые снимки в разных каталогах.

- [ ] **8.** Повторить четыре серии §1 на той же машине. Для каждой пары задать `CLOUD_BEFORE` и `CLOUD_AFTER`, запустить `npm.cmd exec --no -- vitest run tests/clouds/scene/cloudBudget.spec.ts` и приложить обе таблицы процентилей. Ориентир — RTX 5070 Ti, аппаратный WebGL2 Chrome, DPR 1. Сопоставить одинаковые координаты и отдельно близкую долю облаков в кадре. Для глубин ниже R и Явина IV в `flight.gpu.ts` измерить полные кадры через `collectGpuSamples` из `benchmarkTiming.ts` вне захвата снимков. Записать абсолютное время в мс и пиковую память. При повторном превышении указать причину, профиль затрат и варианты исправления с кадрами.

- [ ] **9.** В `docs/clouds/scene-clouds.md` обновить описание профилей, генерации, условий и результатов. Чётко разделить реальные маршруты, лаборатории и пропущенные измерения. Завершить проверкой `git diff --check` и просмотром списка изменённых файлов.

- [ ] **10.** Создать коммит `git commit -m "test(clouds): проверить планетные маршруты и стоимость кадра"`.
