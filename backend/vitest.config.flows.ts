import { databaseTestConfig } from './test/support/vitest-base.js';

/** End-to-end business flows through the HTTP API (the Karate flows, as Vitest + supertest scenarios). */
export default databaseTestConfig(['test/flows/**/*.flow-spec.ts']);
