/**
 * Writes a draft RBAC table (test/rbac/matrix.draft.txt, gitignored) from the routes' decorators and the system
 * roles' default permissions. Runs only on request:  RBAC_DRAFT=1 npm run test:e2e -- test/rbac/draft.e2e-spec.ts
 * Use the draft to start a row for a new route; matrix.ts is the reviewed expectation, and rbac.e2e-spec.ts compares
 * the running app against it, so a decorator change not mirrored in matrix.ts fails.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createTestApp } from '../support/app.js';
import { discoverRoutes } from '../support/routes.js';
import { SYSTEM_ROLES } from '../../src/access/catalog.js';

describe.runIf(process.env.RBAC_DRAFT === '1')('RBAC draft', () => {
  it('writes matrix.draft.txt', async () => {
    const t = await createTestApp();
    const lines: string[] = [];
    for (const route of discoverRoutes(t.app)) {
      const policy = route.policy!;
      let value: string;
      if (policy.kind === 'public') value = `PUBLIC`;
      else if (policy.kind === 'signed-in') value = `SIGNED_IN`;
      else {
        const allowed = SYSTEM_ROLES.filter((role) =>
          policy.kind === 'all' ? policy.permissions.every((p) => role.permissions.includes(p)) : policy.permissions.some((p) => role.permissions.includes(p)),
        ).map((role) => role.key);
        value = allowed.length === SYSTEM_ROLES.length ? `EVERY_ROLE` : `[${allowed.join(', ')}]`;
      }
      lines.push(`'${route.key}': ${value},`);
    }
    writeFileSync(resolve(import.meta.dirname, 'matrix.draft.txt'), lines.join('\n') + '\n');
    await t.close();
  });
});
