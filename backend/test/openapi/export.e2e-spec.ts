/**
 * Writes the OpenAPI document of the running app to openapi/openapi.json (committed). Runs only on request:
 *   npm run openapi:export
 * check-openapi.mjs compares the committed file with the base branch's and fails on breaking changes, and
 * check:generated fails when the committed file differs from a fresh export.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createTestApp } from '../support/app.js';
import { openApiDocument } from '../../src/app.setup.js';

const sortKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sortKeys)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => [k, sortKeys(v)]),
        )
      : value;

describe.runIf(process.env.OPENAPI_EXPORT === '1')('OpenAPI export', () => {
  it('writes openapi/openapi.json', async () => {
    const t = await createTestApp();
    const document = await openApiDocument(t.app);
    writeFileSync(resolve(import.meta.dirname, '../../openapi/openapi.json'), JSON.stringify(sortKeys(document), null, 2) + '\n');
    await t.close();
  });
});
