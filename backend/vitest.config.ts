import { defineConfig } from 'vitest/config';

/** Unit tests: no database, no network. Beside the code as *.spec.ts (src/, prisma/, scripts/). */
export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts', 'prisma/**/*.spec.ts', 'scripts/**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'text', 'lcov'],
      // The pure logic the unit suite must keep covered (thresholds fail the run below them).
      include: [
        'src/estimate/estimate.math.ts',
        'src/telecom/coverage.math.ts',
        'src/networks/outage/graph.ts',
        'src/auth/password-policy.ts',
        'src/networks/districts.ts',
        'src/ai/damage-classes.ts',
        'src/access/access.ts',
        'src/access/catalog.ts',
      ],
      thresholds: { statements: 95, branches: 88, functions: 95, lines: 95 },
    },
  },
});
