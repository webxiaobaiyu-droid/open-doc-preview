import tseslint from 'typescript-eslint'
import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'

export default defineConfig([
  globalIgnores(['target/', 'dist/', 'apps/website/dist/', 'packages/*/dist/', 'examples/dist/']),
  js.configs.recommended,
  {
    rules: {
      curly: 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'one-var': ['error', 'never'],
      'prefer-const': 'error',
    },
  },
  {
    files: ['packages/*/src/**/*.ts', 'apps/website/main.ts', 'tests/types/**/*.ts'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { project: './tsconfig.json', tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: [
      'scripts/*.mjs',
      'apps/**/*.mjs',
      'fixtures/**/*.mjs',
      'eslint.config.js',
      'examples/**/*.mjs',
      'tests/**/*.mjs',
    ],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    files: ['tests/**/*.mjs', 'fixtures/art/draw-art.mjs'],
    languageOptions: { globals: globals.browser },
  },
])
