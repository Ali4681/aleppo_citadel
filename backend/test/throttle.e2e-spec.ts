/** The rate limiter stays on in this one suite (the others replace it): sign-in allows 10 attempts a minute per client. */
import { createTestApp, type TestApp } from './support/app.js';

describe('rate limiting (e2e)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp({ throttle: true });
  });
  afterAll(async () => t?.close());

  it('answers 429 to the 11th sign-in attempt within a minute', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt += 1) statuses.push((await t.login('nobody@test.aleppo.local', 'wrong-password-123')).status);
    expect(statuses.slice(0, 10).every((status) => status === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
