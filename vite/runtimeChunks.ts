import type { Rollup } from 'vite'

type ModuleGraph = Parameters<Rollup.GetManualChunk>[1]

// В таком порядке каждый слой забирает только ещё не распределённые зависимости.
// Разделение просто по каталогам создаёт циклы между материалами, рельефом и объектами.
const layers = {
  'surface-previews': ['textures/surfacePreview.ts'],
  materials: ['materials/'],
  environment: ['terrain/', 'graphic/', 'clouds/'],
  objects: ['renderables/']
}

function groupModules({ getModuleIds, getModuleInfo }: ModuleGraph): Map<string, string> {
  const groups = new Map<string, string>()
  const ids = [...getModuleIds()]
  const simulation = ids.find((id) => id.endsWith('/src/ui/runtime/simulationRuntime.tsx'))
  if (!simulation) return groups

  // Динамические импорты остаются отдельными точками входа.
  function dependencies(roots: string[]): Set<string> {
    const seen = new Set(roots)
    for (const id of seen) {
      const info = getModuleInfo(id)
      if (!info) continue
      // Исключённый EXRLoader не должен связывать библиотеку распаковки с лабораториями.
      // В исходниках обходим и промежуточные реэкспорты, чтобы не разрывать циклы.
      if (id.includes('/node_modules/') && info.isIncluded === false) continue
      for (const child of info.importedIds) seen.add(child)
    }
    return seen
  }

  const ui = ids.filter((id) => /\/node_modules\/(react|react-dom|mobx|mobx-react-lite|dayjs)\//.test(id))
  for (const id of dependencies(ui)) groups.set(id, 'ui-framework')

  const runtime = dependencies([simulation])
  const shared = dependencies(
    ids.filter((id) => {
      const info = getModuleInfo(id)
      // Вложенный импорт не должен выносить общие части симуляции в новые запросы.
      return id !== simulation && (info?.isEntry || info?.dynamicImporters.some(parent => !runtime.has(parent)))
    })
  )
  const page = (file: string) => dependencies(ids.filter((id) => id.endsWith('/' + file) && getModuleInfo(id)?.isEntry))
  const home = page('index.html')
  const jupiter = page('cloud-lab.html')
  const earth = page('earth-cloud-lab.html')

  // Не затягиваем симуляцию на главную и в лаборатории через общие импорты.
  for (const id of shared) {
    if (home.has(id)) {
      if (jupiter.has(id) || earth.has(id) || id.includes('/src/core/helpers/')) groups.set(id, 'shared')
    } else if (runtime.has(id) && id.includes('/src/')) {
      if (jupiter.has(id)) groups.set(id, 'clouds')
      else if (earth.has(id)) groups.set(id, 'earth')
    }
  }

  const exclusive = [...runtime].filter((id) => !shared.has(id))
  for (const [chunk, paths] of Object.entries(layers)) {
    const roots = exclusive.filter((id) => paths.some((path) => id.includes('/src/core/' + path)))
    for (const id of dependencies(roots)) {
      if (!shared.has(id) && !groups.has(id)) groups.set(id, chunk)
    }
  }
  return groups
}

// Rollup передаёт один объект на граф вывода, в том числе при пересборке в watch.
const byGraph = new WeakMap<ModuleGraph, Map<string, string>>()

export const runtimeChunk: Rollup.GetManualChunk = (id, graph) => {
  // Vite использует один помощник для отложенных импортов главной и сценариев.
  if (id === '\0vite/preload-helper.js') return 'shared'

  if (id.endsWith('/node_modules/three/build/three.core.js')) return 'three-core'
  if (id.endsWith('/node_modules/three/build/three.module.js')) return 'three-renderer'
  if (id.includes('/node_modules/@takram/') || id.includes('/node_modules/postprocessing/')) return 'graphics-effects'

  let groups = byGraph.get(graph)
  if (!groups) {
    groups = groupModules(graph)
    byGraph.set(graph, groups)
  }
  return groups.get(id)
}
