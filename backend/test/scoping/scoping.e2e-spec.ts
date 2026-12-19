/**
 * Area scoping and utility scoping, through the HTTP API on the test database.
 *   Area: the field engineer test account works in القلعة only (seed-test-users); the fixture boundaries put buildings,
 *     roads and network parts in القلعة and حي الكلاسة. It must never see, open or assess records of another district.
 *   Utility: each company sees and changes only its own network types; no company but telecom sees towers; a company
 *     asking for another network by name gets 403 (UTILITY_FORBIDDEN), by id gets 404 (nothing is revealed).
 */
import { createTestApp, bearer, COMPANY_ROLES, type TestApp, type RoleKey } from '../support/app.js';

const HOME = 'القلعة',
  OTHER = 'حي الكلاسة';
const OWN: Record<(typeof COMPANY_ROLES)[number], string[]> = {
  water_company: ['WATER'],
  electricity_company: ['ELECTRICITY'],
  wastewater_company: ['WASTEWATER', 'STORMWATER'],
  telecom_company: ['TELECOMMUNICATIONS'],
};
const ALL_TYPES = ['WATER', 'WASTEWATER', 'STORMWATER', 'ELECTRICITY', 'TELECOMMUNICATIONS'];

describe('scoping', () => {
  let t: TestApp;
  const as = async (role: RoleKey) => bearer(await t.token(role));

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => t?.close());

  describe('area scoping (field engineer limited to القلعة)', () => {
    it('lists only buildings, roads and network parts of its district', async () => {
      const auth = await as('field_engineer');
      for (const path of ['/api/v1/assets/buildings', '/api/v1/assets/roads', '/api/v1/assets/network-nodes', '/api/v1/assets/network-segments']) {
        const first = await t.http().get(`${path}?limit=100`).set(auth).expect(200);
        expect(first.body.data.length, path).toBeGreaterThan(0);
        expect(new Set(first.body.data.map((row: { district: string }) => row.district)), path).toEqual(new Set([HOME]));
      }
      const total = (await t.http().get('/api/v1/assets/buildings?limit=1').set(auth).expect(200)).body.meta.total;
      expect(total).toBe(await t.prisma.building.count({ where: { district: HOME, deletedAt: null } }));
    });

    it('cannot open, look up or assess a building of another district, and sees no building without a district', async () => {
      const auth = await as('field_engineer');
      const other = await t.prisma.building.findFirstOrThrow({ where: { district: OTHER } });
      const none = await t.prisma.building.findFirstOrThrow({ where: { district: null } });
      for (const id of [other.id, none.id]) {
        expect([403, 404]).toContain((await t.http().get(`/api/v1/assets/buildings/${id}`).set(auth)).status);
        expect([403, 404]).toContain((await t.http().get(`/api/v1/field/buildings/${id}`).set(auth)).status);
        const assess = await t
          .http()
          .post('/api/v1/assessments')
          .set(auth)
          .send({ entityType: 'building', entityId: id, changes: { damagePercent: 10 } });
        expect([403, 404]).toContain(assess.status);
      }
      const field = await t.http().get('/api/v1/field/buildings?limit=100').set(auth).expect(200);
      const rows = (field.body.data ?? field.body) as { district?: string }[];
      expect(rows.every((row) => row.district === undefined || row.district === HOME)).toBe(true);
    });

    it('sees only its own neighbourhood in the neighbourhood list and field areas', async () => {
      const auth = await as('field_engineer');
      const list = (await t.http().get('/api/v1/neighborhoods').set(auth).expect(200)).body as { name: string }[];
      expect(list.map((area) => area.name)).toEqual([HOME]);
      const all = (
        await t
          .http()
          .get('/api/v1/neighborhoods')
          .set(await as('system_admin'))
          .expect(200)
      ).body as { name: string }[];
      expect(all.map((area) => area.name)).toEqual(expect.arrayContaining([HOME, OTHER]));
    });

    it('a staff role with every area sees both districts', async () => {
      const response = await t
        .http()
        .get('/api/v1/assets/buildings?limit=1')
        .set(await as('reviewer'))
        .expect(200);
      expect(response.body.meta.total).toBe(await t.prisma.building.count({ where: { deletedAt: null } }));
    });
  });

  describe('utility scoping (each company sees only its own network)', () => {
    it.each(COMPANY_ROLES)('%s lists only its own networks and network parts', async (role) => {
      const auth = await as(role);
      const networks = (await t.http().get('/api/v1/assets/networks?limit=100').set(auth).expect(200)).body.data as { utilityType: string }[];
      expect(networks.length).toBeGreaterThan(0);
      expect(networks.every((network) => OWN[role].includes(network.utilityType))).toBe(true);
      for (const path of ['/api/v1/assets/network-nodes', '/api/v1/assets/network-segments']) {
        const rows = (await t.http().get(`${path}?limit=100`).set(auth).expect(200)).body.data as { network: { utilityType: string } }[];
        expect(rows.length, path).toBeGreaterThan(0);
        expect(
          rows.every((row) => OWN[role].includes(row.network.utilityType)),
          path,
        ).toBe(true);
      }
      const geojson = await t.http().get('/api/v1/networks/geojson?bbox=37.14,36.18,37.18,36.21').set(auth).expect(200);
      const body = typeof geojson.body === 'object' && geojson.body.features ? geojson.body : JSON.parse(geojson.text);
      const types = new Set(
        (body.features as { properties: Record<string, unknown> }[]).map((feature) => feature.properties.utilityType ?? feature.properties.networkType),
      );
      for (const type of types) expect(OWN[role], `geojson type ${String(type)}`).toContain(type);
    });

    it.each(COMPANY_ROLES)('%s gets 403 for another network by type and 404 for its parts by id', async (role) => {
      const auth = await as(role);
      for (const type of ALL_TYPES.filter((item) => !OWN[role].includes(item))) {
        const response = await t.http().get(`/api/v1/networks/outage/current?type=${type}`).set(auth);
        expect(response.status, type).toBe(403);
        expect(response.body.code).toBe('UTILITY_FORBIDDEN');
      }
      const foreign = await t.prisma.networkSegment.findFirstOrThrow({ where: { network: { utilityType: { notIn: OWN[role] as never } } } });
      expect((await t.http().get(`/api/v1/assets/network-segments/${foreign.id}`).set(auth)).status).toBe(404);
      const patch = await t.http().patch(`/api/v1/assets/network-segments/${foreign.id}`).set(auth).send({ status: 'DAMAGED' });
      expect([403, 404]).toContain(patch.status);
      expect((await t.prisma.networkSegment.findUniqueOrThrow({ where: { id: foreign.id } })).status).toBe(foreign.status);
    });

    it.each(COMPANY_ROLES)('%s outage overview lists only its own networks', async (role) => {
      const response = await t
        .http()
        .get('/api/v1/networks/outage')
        .set(await as(role))
        .expect(200);
      const rows = (Array.isArray(response.body) ? response.body : (response.body.networks ?? response.body.data)) as { utilityType?: string; type?: string }[];
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(OWN[role]).toContain(row.utilityType ?? row.type);
    });

    it('only the telecom company (and staff with towers.view) sees towers', async () => {
      for (const role of ['water_company', 'electricity_company', 'wastewater_company'] as const) {
        expect(
          (
            await t
              .http()
              .get('/api/v1/telecom/towers')
              .set(await as(role))
          ).status,
        ).toBe(403);
        expect(
          (
            await t
              .http()
              .get('/api/v1/telecom/coverage')
              .set(await as(role))
          ).status,
        ).toBe(403);
      }
      const towers = await t
        .http()
        .get('/api/v1/telecom/towers')
        .set(await as('telecom_company'))
        .expect(200);
      expect((towers.body.data ?? towers.body.towers ?? towers.body).length).toBeGreaterThan(0);
    });

    it('a company sees no buildings register, damage, costs or accounts', async () => {
      for (const role of COMPANY_ROLES) {
        const auth = await as(role);
        for (const path of [
          '/api/v1/assets/buildings',
          '/api/v1/assessments',
          '/api/v1/assets/worklists/costs',
          '/api/v1/admin/users',
          '/api/v1/assets/export/costs.csv',
        ])
          expect((await t.http().get(path).set(auth)).status, `${role} ${path}`).toBe(403);
      }
    });
  });
});
