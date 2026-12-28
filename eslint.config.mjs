import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/.next/**', '**/node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['apps/api/assets/*.js'],
    languageOptions: {
      globals: Object.fromEntries(
        ['document', 'window', 'localStorage', 'fetch', 'setTimeout', 'clearTimeout', 'URL', 'Event'].map(
          (name) => [name, 'readonly'],
        ),
      ),
    },
  },
  {
    files: ['apps/web/*.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: { module: 'readonly' } },
  },
  {
    files: ['scripts/**/*.mjs', 'scripts/**/*.cjs', 'deploy/portable/configure.mjs'],
    languageOptions: {
      globals: Object.fromEntries(
        [
          'process', 'fetch', 'URL', 'URLSearchParams', 'setTimeout', 'clearTimeout',
          'console', 'Buffer', 'AbortSignal', 'FormData', 'Response', 'Blob',
          'structuredClone', 'performance',
        ].map((name) => [name, 'readonly']),
      ),
    },
  },
  {
    files: ['scripts/**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { require: 'readonly', __dirname: 'readonly', global: 'readonly' },
    },
  },
  // Standalone Node CommonJS scripts use require. Browser acceptance scripts
  // keep their existing inline directives so they do not become redundant.
  {
    files: [['scripts/**/*.cjs', '!scripts/acceptance-*.cjs']],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // Browser globals used by Playwright evaluation callbacks.
    files: ['scripts/**/*.mjs', 'scripts/**/*.cjs'],
    languageOptions: {
      globals: Object.fromEntries(
        [
          'document', 'window', 'location', 'localStorage', 'getComputedStyle',
          'innerWidth', 'innerHeight', 'HTMLElement',
        ].map((name) => [name, 'readonly']),
      ),
    },
  },
);
