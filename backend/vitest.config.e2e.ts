import { databaseTestConfig } from './test/support/vitest-base.js';

/** HTTP contract and RBAC matrix: every route of the real app, on the test database. */
export default databaseTestConfig(['test/**/*.e2e-spec.ts']);
