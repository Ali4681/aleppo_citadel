/**
 * No anonymous access: every route of the real application, found by scanning its controllers, answers 401 without
 * a token, except sign-in and the photo route, which a signed link protects instead. Also checks that every route
 * declares an access policy, and that CORS lets the browser use every HTTP method the API has. Runs on the test
 * database (test/support/env.ts).
 */
import { createTestApp, ZERO_ID, type TestApp } from './support/app.js';
import { concrete, discoverRoutes, type Route } from './support/routes.js';
import { CORS_METHODS } from '../src/app.setup.js';

const PUBLIC_ROUTES = ['POST /api/v1/auth/login', 'GET /api/v1/files/assessment-photos/:id/:kind'];

describe('Access to every route (e2e)', () => {
  let t: TestApp;
  let routes: Route[];

  beforeAll(async () => {
    t = await createTestApp();
    routes = discoverRoutes(t.app);
  });
  afterAll(async () => t?.close());

  it("found the application's routes", () => {
    expect(routes.length).toBeGreaterThan(100);
  });

  it('declares an access policy on every route, and only sign-in and signed photo links are public', () => {
    expect(routes.filter((route) => !route.policy).map((route) => route.key)).toEqual([]);
    expect(routes.filter((route) => route.policy?.kind === 'public').map((route) => route.key)).toEqual([...PUBLIC_ROUTES].sort());
  });

  it('refuses photo links that are unsigned, wrongly signed or expired', async () => {
    const path = `/api/v1/files/assessment-photos/${ZERO_ID}/image`;
    const future = Math.floor(Date.now() / 1000) + 3600;
    await t.http().get(path).expect(404);
    await t.http().get(`${path}?exp=${future}`).expect(404);
    await t
      .http()
      .get(`${path}?exp=${future}&sig=${'0'.repeat(64)}`)
      .expect(404);
    await t
      .http()
      .get(`${path}?exp=1&sig=${'0'.repeat(64)}`)
      .expect(404);
  });

  it('answers 401 to anonymous requests and to a forged token on every other route, the 3D map data included', async () => {
    const open: string[] = [];
    for (const route of routes.filter((item) => item.policy?.kind !== 'public')) {
      const path = concrete(route.path);
      const anonymous = await t.http()[route.method.toLowerCase() as 'get'](path);
      if (anonymous.status !== 401) open.push(`${route.key} → ${anonymous.status}`);
      const forged = await t.http()[route.method.toLowerCase() as 'get'](path).set('Authorization', 'Bearer not.a.token');
      if (forged.status !== 401) open.push(`${route.key} (forged token) → ${forged.status}`);
    }
    expect(open).toEqual([]);
    await t.http().get('/api/v1/map/assets.geojson?bbox=37.14,36.18,37.2,36.22').expect(401);
    await t.http().get('/api/v1/networks/geojson?bbox=37.14,36.18,37.2,36.22').expect(401);
  });

  it('lets the browser preflight every HTTP method a route uses (CORS)', async () => {
    const origin = (process.env.CORS_ORIGIN ?? 'http://localhost:3000').split(',')[0].trim();
    for (const method of new Set(routes.map((route) => route.method))) {
      expect(CORS_METHODS).toContain(method);
      const response = await t.http().options('/api/v1/auth/me').set('Origin', origin).set('Access-Control-Request-Method', method);
      expect(response.headers['access-control-allow-methods'] ?? '').toContain(method);
    }
  });
});
