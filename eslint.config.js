import tseslint from 'typescript-eslint'
import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'

export default defineConfig([
  globalIgnores(['target/', 'web/*.js', 'web/pdf-assets/', 'site/*.js', 'sdk/', 'packages/']),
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
    files: ['src/**/*.ts', 'tests/types/**/*.ts'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: ['*.mjs', 'eslint.config.js', 'examples/**/*.mjs', 'tests/**/*.mjs'],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    files: ['tests/**/*.mjs', 'examples/draw-art.mjs'],
    languageOptions: { globals: globals.browser },
  },
])
