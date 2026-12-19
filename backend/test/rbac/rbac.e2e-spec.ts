/**
 * RBAC matrix: every route × every system role (12 seeded test accounts) against matrix.ts.
 *   - a role outside the row must get exactly 403;
 *   - a role in the row must get through the guard: not 401/403, and never a 5xx.
 * Requests are built so that an allowed call writes nothing: an unknown UUID in the path (404) and, for writes, a body
 * with an unknown field (400 from the validation pipe, which runs after the guard). The change log and the user,
 * building and tower tables are compared before and after, so a probe that wrote anyway fails the test.
 */
import { createTestApp, bearer, ROLE_KEYS, type TestApp, type RoleKey } from '../support/app.js';
import { concrete, discoverRoutes, type Route } from '../support/routes.js';
import { RBAC_MATRIX, type Expected } from './matrix.js';

/** Query strings that let a GET reach its handler: each role asks for a network it may see (utility scoping is tested in scoping.e2e-spec.ts). */
const OWN_TYPE: Partial<Record<RoleKey, string>> = {
  water_company: 'WATER',
  electricity_company: 'ELECTRICITY',
  wastewater_company: 'WASTEWATER',
  telecom_company: 'TELECOMMUNICATIONS',
};
const NEEDS_TYPE = new Set(['GET /api/v1/networks/outage/current', 'GET /api/v1/networks/outage/critical', 'GET /api/v1/networks/outage/affected']);
const query = (key: string, role: RoleKey) => (NEEDS_TYPE.has(key) ? `?type=${OWN_TYPE[role] ?? 'WATER'}` : '');

const allows = (expected: Expected, role: RoleKey) => expected === 'public' || expected === 'signed-in' || expected.includes(role);

async function snapshot(t: TestApp) {
  const [audit, users, buildings, towers, settings] = await Promise.all([
    t.prisma.auditEvent.count(),
    t.prisma.user.findMany({ select: { id: true, isActive: true, tokenVersion: true, passwordHash: true }, orderBy: { id: 'asc' } }),
    t.prisma.building.count({ where: { deletedAt: null } }),
    t.prisma.telecomTower.count({ where: { deletedAt: null } }),
    t.prisma.setting.findMany({ orderBy: { key: 'asc' } }),
  ]);
  return { audit, users, buildings, towers, settings };
}

describe('RBAC matrix (every route × every role)', () => {
  let t: TestApp;
  let routes: Route[];

  beforeAll(async () => {
    t = await createTestApp();
    routes = discoverRoutes(t.app);
  });
  afterAll(async () => t?.close());

  it('has exactly one row per route (a new route without a row fails here)', () => {
    const live = routes.map((route) => route.key);
    expect(live.filter((key) => !(key in RBAC_MATRIX))).toEqual([]);
    expect(Object.keys(RBAC_MATRIX).filter((key) => !live.includes(key))).toEqual([]);
  });

  it('matches the matrix for all 12 roles, without writing anything', async () => {
    const before = await snapshot(t);
    const wrong: string[] = [];
    let checked = 0;
    for (const route of routes) {
      const expected = RBAC_MATRIX[route.key];
      if (!expected || expected === 'public') continue;
      for (const role of ROLE_KEYS) {
        const path = concrete(route.path) + query(route.key, role);
        let call = t
          .http()
          [route.method.toLowerCase() as 'get'](path)
          .set(bearer(await t.token(role)));
        if (route.method !== 'GET' && route.method !== 'DELETE') call = call.send({ __rbacProbe: true });
        const { status } = await call;
        checked += 1;
        if (allows(expected, role) ? status === 401 || status === 403 || status >= 500 : status !== 403) wrong.push(`${route.key} as ${role} → ${status}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(checked).toBeGreaterThan(1000);
    expect(await snapshot(t)).toEqual(before);
  });
});
