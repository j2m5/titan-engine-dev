import { cpSync, lstatSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { loadEnv, type Plugin } from 'vite'

const localArchive = 'images/textures'

/**
 * Vite при копировании public проходит по ссылке на локальный архив.
 * Для S3 оставляем в сборке обычные файлы public без этого каталога.
 */
export function cloudPublicAssetsPlugin(): Plugin {
  return {
    name: 'titan-cloud-public-assets',
    apply(config, { command, mode }) {
      if (command !== 'build' || config.build?.copyPublicDir === false) return false
      const publicDir = config.publicDir ?? 'public'
      if (!publicDir) return false
      const root = resolve(config.root ?? '.')
      // Диск с архивом может быть отключён. Проверяем саму ссылку без перехода к её цели.
      if (!lstatSync(resolve(root, publicDir, localArchive), { throwIfNoEntry: false })) return false
      const envDir = config.envDir === false ? false : resolve(root, config.envDir ?? '.')
      return loadEnv(mode, envDir, 'VITE_FS_DRIVER').VITE_FS_DRIVER === 's3'
    },
    config: () => ({ build: { copyPublicDir: false } }),
    generateBundle({ dir }, _bundle, isWrite) {
      if (!isWrite || !dir) return
      const { publicDir } = this.environment.config
      const archive = resolve(publicDir, localArchive)
      cpSync(publicDir, dir, {
        recursive: true,
        dereference: true,
        filter: file => relative(archive, file) !== ''
      })
    }
  }
}
