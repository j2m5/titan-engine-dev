import process from 'node:process'
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util'

/**
 * Значение флага `--name` из argv оффлайн-скриптов.
 *
 * Известная особенность: флаг без значения возвращает следующий флаг строкой
 * («--width --height 5» даст width = '--height») — вызывающие скрипты ловят
 * это валидацией Number.isFinite на числовых флагах.
 */
export function argument(name: string): string | undefined {
  const index: number = process.argv.indexOf(`--${name}`)

  return index === -1 ? undefined : process.argv[index + 1]
}

// В пакетной сборке отсутствие --only или --out-dir меняет набор записываемых
// файлов. Проверяем всю команду, включая опечатки и пропущенные значения.
function terrainOptions<const T extends ParseArgsOptionsConfig>(args: string[], options: T) {
  // vite-node сохраняет разделитель перед аргументами скрипта.
  const { values, tokens } = parseArgs({ args: args[0] === '--' ? args.slice(1) : args, options, tokens: true })
  const seen = new Set<string>()

  for (const token of tokens) {
    if (token.kind !== 'option') continue
    if (seen.has(token.name)) throw new Error(`Повтор флага --${token.name}`)
    if (token.value !== undefined && !token.value.trim()) throw new Error(`Пустое значение --${token.name}`)
    seen.add(token.name)
  }

  return values
}

export function heightmapBatchArguments(args = process.argv.slice(2)) {
  return terrainOptions(args, {
    only: { type: 'string' },
    'out-dir': { type: 'string' },
    'pluto-dem': { type: 'string' }
  })
}

export function basinArguments(args = process.argv.slice(2)) {
  return terrainOptions(args, {
    only: { type: 'string' },
    dir: { type: 'string' },
    json: { type: 'boolean' }
  })
}
