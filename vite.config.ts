/// <reference types="vitest/config" />
import { defineConfig, normalizePath } from 'vite'
import react from '@vitejs/plugin-react'
import * as path from 'path'
import { dbEditorPlugin } from './vite/dbEditorPlugin'
import { cloudPublicAssetsPlugin } from './vite/cloudPublicAssetsPlugin'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), dbEditorPlugin({ writableRoot: 'storage/database' }), cloudPublicAssetsPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@public': path.resolve(__dirname, './public'),
      '@storage': path.resolve(__dirname, './storage'),
      '@titanui': path.resolve(__dirname, './src/ui/TitanUI')
    }
  },
  // воркер постройки патчей — ES-модуль (new Worker(..., { type: 'module' }))
  worker: { format: 'es' },
  build: {
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        cloudLab: path.resolve(__dirname, 'cloud-lab.html'),
        earthCloudLab: path.resolve(__dirname, 'earth-cloud-lab.html')
      }
    }
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    // Только тесты проекта: копии в worktree/scratch используют чужой корневой @ alias.
    include: ['tests/**/*.{test,spec}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/.claude/**', '**/.superpowers/**'],
    /**
     * `.env` не отслеживается git, поэтому значения оттуда у каждого свои, и
     * прогон, зависящий от них, воспроизводится по-разному на разных машинах.
     * Закрепляем настройки из `src/config`, включая выбор шейдеров неба.
     * Отключаем панель статистики, которой нужен отсутствующий в jsdom 2D-контекст.
     * Значения намеренно нерабочие: если тест начнёт зависеть от реального
     * хранилища, это станет видно сразу, а не превратится в тихий сетевой вызов.
     */
    env: {
      VITE_SHOW_STATS_PANEL: 'false',
      VITE_SKY_SOURCE: 'gaia',
      VITE_APP_NAME: 'Titan Engine (test)',
      VITE_FS_DRIVER: 'local',
      VITE_FILE_BUCKET: 'test-bucket',
      VITE_S3_URL: 'https://s3.invalid'
    }
  },
  server: {
    host: '127.0.0.1',
    port: 8085,
    strictPort: true,
    watch: {
      // Привязка к корню сохраняет HMR, если сам проект открыт в рабочей копии внутри .superpowers.
      ignored: ['.superpowers', '.claude', 'tmpscreenshots', 'playwright-report', 'benchmark-results']
        .map(dir => `${normalizePath(path.resolve(__dirname, dir))}/**`)
    }
  }
})
