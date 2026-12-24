# Titan Local Glare Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Воспроизвести B на 100% вокруг ярких видимых источников без засветки от планет.

**Architecture:** Внутри LensFlareEffect собрать малую карту видимых источников и фона, используя готовый результат Kawase. Применить её при существующем сведении HDR. Кадры независимы.

**Tech Stack:** TypeScript, Three.js, postprocessing, GLSL ES, Vitest, Playwright.

**Spec:** [Локальная засветка](../specs/2026-12-24-local-glare-design.md)

## Global Constraints

- Сила 1 соответствует B, 0 возвращает A и пропускает расчёт. Сохранить Gaia 70/100, экспозицию, bloom, блики, интерфейс и материалы.
- Только видимый свет текущего кадра. Без привязки к объектам. Радиус пропорционален высоте изображения.

## Review Focus

1. Скрытый источник, одиночная звезда и обычная поверхность не оставляют засветки.
2. У диска теряют контраст мелкие точки, сохраняются фактура и цвет источника.
3. Свет на границе кадра не дублируется и не попадает на противоположную сторону.
4. Размер и поведение сохраняются при смене DPR, размера окна и после движения источника.
5. Нулевой коэффициент отключает дополнительные проходы. Временные ресурсы освобождаются.

---

### Task 1. Карта засветки

**Files** · Создать `src/core/graphic/effects/lensflare/LocalGlarePass.ts` и `tests/graphic/LocalGlarePass.spec.ts`.

**Interfaces** · `new LocalGlarePass(prefiltered: Texture)` наследует Pass. Поля `core` и `scatter` типа WebGLRenderTarget. Методы `render(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget): void`, `setSize(width: number, height: number): void` и штатная инициализация.

- [ ] Написать проверки сетки, адресов трёх записей, ресайза и освобождения собственных ресурсов. Входные текстуры остаются у владельца.

```ts
pass.setSize(1600, 900)
expect([pass.core.width, pass.core.height]).toEqual([256, 144])
expect(writes).toEqual([pass.core, expect.any(WebGLRenderTarget), pass.scatter])
expect(disposed).toHaveBeenCalledTimes(3)
expect(releasedInput).not.toHaveBeenCalled()
```

- [ ] Запустить `npm.cmd exec --no -- vitest run tests/graphic/LocalGlarePass.spec.ts --maxWorkers=2`. Ожидается ошибка отсутствующего модуля.
- [ ] Сделать три half-float буфера без глубины, 144 строки, ширина по аспекту. В ядре усреднить 3×3 пробы предразмытой яркости с плавным допуском 0,12–0,6 и потолком 16. Альфа хранит среднюю яркость исходного фона с ограничением каждой пробы 0,135.
- [ ] Применить разделимое нормированное размытие Гаусса с σ 0,061 высоты, соседними выборками попарно через линейную фильтрацию и нулём за границей. Передать владение внутренними проходами и буферами штатному dispose.
- [ ] Повторить тесты карты, ожидать PASS. Создать локальный коммит `feat(graphics): собрать карту локальной засветки`.

### Task 2. Сведение в HDR

**Files** · Изменить `src/config/lensFlare.ts`, `src/core/graphic/Postprocessing.ts`, `src/core/graphic/effects/lensflare/LensFlareEffect.ts`, `tests/graphic/LensFlareContract.spec.ts`, `tests/browser/gpu.e2e.ts`. Создать `tests/graphic/localGlare.gpu.ts`.

**Interfaces** · Использовать LocalGlarePass из задачи 1. Передать `lensFlare.glareStrength: number` в одноимённый параметр и свойство LensFlareEffect. Зарегистрировать `checkLocalGlare(): object` в WebGL-пробах.

- [ ] Проверить значение 1, ранний пропуск при 0 и независимость от призраков. В GPU-пробе сравнить HDR до и после для диска, слабых точек, фона, перекрытия и смещения к кромке при DPR 1 и 2.

```ts
expect(effect.glareStrength).toBe(1)
expect(glareRender).not.toHaveBeenCalled() // при нуле
// GPU, яркость за пределами источника и контраст соседней точки
nearGain > 0 && nearContrast < referenceContrast && coreError < 0.002
farError < 0.001 && hiddenError === 0 && repeatError === 0
edgeGain <= centeredGain * 1.1 && dprRatio > 0.75 && dprRatio < 1.25
```

- [ ] Запустить `npm.cmd exec --no -- vitest run tests/graphic/LensFlareContract.spec.ts --maxWorkers=2` и `npm.cmd run test:browser -- tests/browser/gpu.e2e.ts --grep "local glare"`. Ожидаются отсутствующий коэффициент и отсутствие прибавки.
- [ ] Вызвать карту после preBlurPass до пропуска призраков. В композите применить к исходной сцене профиль B. Яркость рассеянного света y задаёт вес smoothstep(0,001…0,012), яркое ядро гасит поправку на 0,06…0,65. Добавка равна цвету карты × 0,17 × вес / (1 + 4y). Остаток пиков над 1,10 локального фона масштабировать на (1 + 9y) в степени −1,29 × вес, с защитой поверхностей на 0,038…0,106. Сохранить альфу и прежнее сложение бликов.
- [ ] Повторить графические тесты и WebGL-пробы local glare, stellar bloom, lens flare, frame grading, terminal HDR. Сверить 11 зафиксированных HDR-кадров с B, отключённый эффект с A. Запустить `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run build` и `npm.cmd test -- --run --maxWorkers=2 --reporter=dot`. Ожидается код 0.
- [ ] Создать локальный коммит `feat(graphics): смягчить контраст рядом с яркими источниками` и провести одну независимую проверку всей работы.
