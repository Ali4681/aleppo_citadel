import { defineConfig, devices } from '@playwright/test';

/**
 * Browser checks per role (e2e/). They run against a running console and API: E2E_BASE_URL (default
 * http://127.0.0.1:3000) with its API, and the seeded test accounts (backend prisma/seed-test-users.ts):
 *   E2E_PASSWORD               the test accounts' password (TEST_USERS_PASSWORD when they were seeded)
 *   E2E_DATA_EDITOR_PASSWORD   the data editor's, when it differs (default: E2E_PASSWORD)
 *   E2E_ADMIN_PASSWORD         system.admin's, used only to put back the shape the flow test changed
 *   E2E_API_URL                the API, for that clean-up (default http://localhost:8010/api/v1)
 * The API allows 10 sign-ins a minute per client, so the tests run one after another. The tests sign in through the
 * API (e2e/support/session.ts), so no password reaches the browser or its traces; after the run, every artifact is
 * searched for the passwords and any file holding one is deleted and fails the run (e2e/support/artifact-check.ts).
 *
 *   npx playwright test
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir: '.browser-test/playwright',
  globalTeardown: './e2e/support/artifact-check.ts',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000',
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
