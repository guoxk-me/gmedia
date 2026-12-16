import js from '@eslint/js'
import vue from 'eslint-plugin-vue'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import vueParser from 'vue-eslint-parser'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig(
  globalIgnores(['**/dist/**', '**/.turbo/**', '**/.vitepress/cache/**', 'test-results/**', 'playwright-report/**', '.agents/**']),
  { files: ['**/*.{js,mjs,cjs}'], extends: [js.configs.recommended], languageOptions: { globals: globals.node } },
  { files: ['**/*.ts'], extends: [tseslint.configs.recommended] },
  vue.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    extends: [tseslint.configs.recommended],
    languageOptions: { parser: vueParser, parserOptions: { parser: tseslint.parser, extraFileExtensions: ['.vue'] } },
  },
)
