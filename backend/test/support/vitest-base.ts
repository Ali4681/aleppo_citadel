import { defineConfig } from 'vitest/config';

/** Shared settings of the database-backed suites: one fresh test database per run, files one after another. */
export const databaseTestConfig = (include: string[]) =>
  defineConfig({
    resolve: { tsconfigPaths: true },
    test: {
      globals: true,
      root: './',
      include,
      globalSetup: ['./test/support/global-setup.ts'],
      setupFiles: ['./test/support/setup-env.ts'],
      fileParallelism: false,
      testTimeout: 60_000,
      hookTimeout: 180_000,
    },
  });
