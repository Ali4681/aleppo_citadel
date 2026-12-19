// ESLint flat config (Next.js 16 removed `next lint`; see node_modules/next/dist/docs/01-app/03-api-reference/05-config/03-eslint.md).
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    // These three react-hooks rules check code for the React Compiler, which this app does not enable (next.config.ts).
    // They flag working patterns (state set from an effect after a fetch, the latest callback kept in a ref) that only
    // break once compiled, so they warn instead of failing; turn them back into errors before enabling the compiler.
    rules: {
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
    },
  },
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    'coverage/**',
    'playwright-report/**',
    'test-results/**',
    '.browser-test/**',
    'public/**',
    'processing/**',
    'qgis/**',
    'Aleppo_Castle-6f129c1d/**',
  ]),
]);
