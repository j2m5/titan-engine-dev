import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      'dist',
      '**/.superpowers/**',
      '**/.claude/**',
      'storage/local/textures/**',
      'tmpscreenshots/**',
      'playwright-report/**',
      'test-results/**',
      'benchmark-results/**'
    ]
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-explicit-any': 'error',
      // Параметр с префиксом `_` — намеренно неиспользуемый: сигнатура диктуется
      // контрактом базового класса, выкинуть его нельзя
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }]
    }
  },
  {
    files: ['src/core/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/ui', '@/ui/*', '@/ui/**'],
              message: 'Ядро (src/core) не должно зависеть от UI-слоя. Используйте порт или сервис ядра.'
            }
          ]
        }
      ]
    }
  }
)
