import { databaseTestConfig } from './test/support/vitest-base.js';

/** Database rules: constraints, cascades, soft delete, change log, idempotent seeds (test database only). */
export default databaseTestConfig(['test/db/**/*.db-spec.ts']);
