# Titan Frame Grading Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Воспроизвести вариант C с постоянной кривой в полёте и балансом Gaia 70/100.

**Architecture:** Общий SkySample разделяет звёзды и галактику. Кривая до AgX и S-кривая в sRGB используют два действующих прохода цветокоррекции.

**Tech Stack:** TypeScript, Three.js, postprocessing, GLSL ES, Vitest, Playwright.

**Spec:** [Свет и цвет кадра](../specs/2026-12-24-frame-grading-design.md)

## Global Constraints

- Звёзды Gaia 70%, Млечный Путь 100%. Кубмапа и материалы объектов сохраняются.
- Bloom 0,36 с порогом 1, блики 0,046, насыщенность 0,975. Сохраняются AgX, sRGB, заключительный дизеринг.
- Нет адаптации во времени, поправок для отдельных объектов или дополнительных проходов.

## Review Focus

1. Уровни Gaia с усреднёнными звёздами соблюдают баланс.
2. При смене контекста и в линзе звёзды сохраняют яркость.
3. На чёрном фоне нет засветки, серая шкала монотонна.
4. Яркие цветные участки сохраняют соотношение каналов при ограничении пика.
5. Поворот камеры не меняет яркость одинаковых входных пикселей.

---

### Task 1. Независимая яркость звёзд

**Files** · `src/config/background.ts`, `src/core/sky/gaiaSkyUniforms.ts`, `src/core/materials/shaders/lib/chunks/SkySample.ts`, `tests/background/SkySample.spec.ts`, `tests/sky/GaiaSky.spec.ts`, `tests/sky/contextRecovery.gpu.ts`.

**Interfaces** · `createGaiaSkyUniforms(): GaiaSkyUniforms` передаёт `background.gaia.starGain: number` в общий `uGaiaStarGain: Uniform<number>`.

- [ ] Проверить коэффициент и проводку в Vitest. В цветовой пробе Gaia сравнить обе детализации при множителях 1 и 0,7 до восстановления контекста.

```ts
expect(uniforms.uGaiaStarGain.value).toBe(0.7)
expect(uniforms.uGaiaExposure.value).toBe(2 ** -5)
expect(createSkyUniforms('gaia').uGaiaStarGain).toBe(gaiaSkyUniforms.uGaiaStarGain)
expect(buildSkySampleFunctions('gaia')).toContain('uGaiaExposure * uGaiaStarGain')
// GPU, для каждой грани и каждого уровня
Math.abs(tuned.mean[0] - full.mean[0]) <= 1e-6
Math.abs(tuned.mean[starChannel] / full.mean[starChannel] - 0.7) <= 1e-4
```

- [ ] Запустить `npm.cmd exec --no -- vitest run tests/background tests/sky --maxWorkers=2`. До изменения ожидается отсутствие множителя.
- [ ] Передать произведение экспозиции и starGain в `gaiaStars`. Сохранить исходные биты для вычисления позиций, масштабировать поток до gaiaCeiling и обе выборки использовать из общего sampleSkyLensed.
- [ ] Повторить Vitest и GPU-пробы `gaia context restoration`, `black hole background sampling`. Обе группы проходят.
- [ ] Создать коммит `feat(sky): приглушить звёзды Gaia с сохранением яркости Млечного Пути`.

### Task 2. Постоянная характеристика камеры

**Files** · `src/config/{grading,lensFlare}.ts`, `src/core/graphic/Postprocessing.ts`, `src/core/graphic/effects/grading/{ExposureEffect,ColorGradeEffect}.ts`, `src/core/graphic/effects/lensflare/LensFlareEffect.ts`, `tests/graphic/GradingContract.spec.ts`, `tests/graphic/stellarBloom.gpu.ts`, новая `tests/graphic/grading.gpu.ts` и её запись в `tests/browser/gpu.e2e.ts`.

**Interfaces** · `ExposureEffectOptions` получает необязательные числовые `midtoneExposure`, `highlightExposure` в EV, по умолчанию нули. `ColorGradeEffect.contrast` задаёт наклон на 0,5. `checkGrading(): object` проверяет проходы на WebGL2.

- [ ] Обновить тесты контракта и добавить GPU-проверку серой шкалы, насыщенного цвета и повтора после светлого кадра.

```ts
expect([bloom.intensity, flare.intensity, grade.saturation, grade.contrast]).toEqual([0.36, 0.046, 0.975, 1.33])
expect([grading.grading.midtoneExposure, grading.grading.highlightExposure]).toEqual([0.26, -1.25])
// GPU с отключёнными бликами и bloom
black === 0 && monotone && sameAfterBrightFrame && maxCodeError < 1 && maxHueError < 1 / 255
```

- [ ] Запустить `npm.cmd exec --no -- vitest run tests/graphic --maxWorkers=2` и новую GPU-пробу. Исходные параметры и линейный контраст не совпадут с ожидаемыми.
- [ ] Перед AgX поднять средние тона на плавном интервале линейной яркости 0,02–0,08. Смешать с поправкой светов на интервале от −1 до +2 по log2 яркости. Общий gain RGB равен двум в степени поправки.
- [ ] Установить параметры C. На экранной яркости y применить множитель `1 + 2(contrast − 1) smoothstep(0.015, 0.22, y) (2y − 1) (1 − y)`. Ограничить по максимуму RGB до насыщенности. Сохранить нейтральные конструкторы и изменить калибровочный комментарий bloom.
- [ ] Повторить Vitest, `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run build` и `npm.cmd run test:browser -- tests/browser/gpu.e2e.ts --grep "frame grading|stellar bloom|gaia context|terminal HDR|black hole background|lens flare"`. Проверить девять ракурсов из демо в движке. Ожидаются успешные тесты, сохранённый фон и читаемые детали в светах.
- [ ] Создать коммит `feat(graphics): настроить тон кадра и смягчить свечение и блики`.
