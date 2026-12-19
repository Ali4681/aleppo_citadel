// Vitest globalSetup: a fresh copy of the seeded test database for this run (see test-db.ts).
import { prepareTestDatabase } from './test-db.js';

export default async function setup() {
  await prepareTestDatabase();
}
