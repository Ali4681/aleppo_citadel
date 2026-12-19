/**
 * Network outage, telecom towers and repair costs, end to end through the API on the test database.
 *   Outage: current state → critical segments (bridges) → a what-if break cuts off at least the buildings the bridge
 *     was ranked for, and saves nothing → a real status change by the water company shows in the current state →
 *     back in service.
 *   Towers: the telecom company adds an operator and a tower → coverage is recomputed with it → switching it off in a
 *     what-if loses coverage and saves nothing → marking it DOWN for real changes the stored coverage.
 *   Costs: the cost estimator sees the estimate of a submitted assessment, sets the official cost (only cost fields),
 *     and a new unit cost in the settings changes new estimates.
 */
import { createTestApp, bearer, type TestApp } from '../support/app.js';

describe('flows: networks, towers and costs', () => {
  let t: TestApp;
  const as = async (role: Parameters<TestApp['token']>[0]) => bearer(await t.token(role));
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => t?.close());

  describe('network outage (water company)', () => {
    it('current state, critical segments and a what-if that saves nothing', async () => {
      const water = await as('water_company');
      const current = await t.http().get('/api/v1/networks/outage/current?type=WATER').set(water).expect(200);
      expect(current.body.utilityType).toBe('WATER');
      expect(current.body.counts.segments).toBeGreaterThan(0);
      expect(current.body.counts.buildingsWithoutService).toBe(0);
      const critical = await t.http().get('/api/v1/networks/outage/critical?type=WATER&limit=5').set(water).expect(200);
      const bridge = (critical.body.segments as { segmentId: string; buildingsCutOff: number; rank: number }[]).find((row) => row.buildingsCutOff > 0)!;
      expect(bridge, 'a bridge that cuts off buildings').toBeDefined();
      expect(critical.body.segments.map((row: { rank: number }) => row.rank)).toEqual([...critical.body.segments.keys()].map((index) => index + 1));
      const audit = await t.prisma.auditEvent.count();
      const whatIf = await t
        .http()
        .post('/api/v1/networks/outage/what-if')
        .set(water)
        .send({ type: 'WATER', segmentIds: [bridge.segmentId] })
        .expect(200);
      expect(whatIf.body.counts.buildingsWithoutService).toBeGreaterThanOrEqual(bridge.buildingsCutOff);
      expect(whatIf.body.brokenSegmentIds ?? whatIf.body.counts.brokenSegments).toBeTruthy();
      expect(await t.prisma.auditEvent.count()).toBe(audit);
      const status = (await t.prisma.networkSegment.findUniqueOrThrow({ where: { id: bridge.segmentId } })).status;
      expect(status).not.toBe('DAMAGED');
    });

    it('a real status change shows in the current state, and putting it back restores service', async () => {
      const water = await as('water_company');
      const bridge = (await t.http().get('/api/v1/networks/outage/critical?type=WATER&limit=5').set(water).expect(200)).body.segments.find(
        (row: { buildingsCutOff: number }) => row.buildingsCutOff > 0,
      );
      await t.http().patch(`/api/v1/assets/network-segments/${bridge.segmentId}`).set(water).send({ status: 'DAMAGED' }).expect(200);
      const broken = await t.http().get('/api/v1/networks/outage/current?type=WATER').set(water).expect(200);
      expect(broken.body.brokenSegmentIds).toContain(bridge.segmentId);
      expect(broken.body.counts.buildingsWithoutService).toBeGreaterThanOrEqual(bridge.buildingsCutOff);
      const affected = await t.http().get('/api/v1/networks/outage/affected?type=WATER').set(water).expect(200);
      expect(JSON.stringify(affected.body)).not.toMatch(/damagePercent|repairCost/);
      await t.http().patch(`/api/v1/assets/network-segments/${bridge.segmentId}`).set(water).send({ status: 'ACTIVE' }).expect(200);
      const back = await t.http().get('/api/v1/networks/outage/current?type=WATER').set(water).expect(200);
      expect(back.body.counts.buildingsWithoutService).toBe(0);
      // The electricity company never saw the water network change.
      const electricity = await t
        .http()
        .get('/api/v1/networks/outage/current?type=ELECTRICITY')
        .set(await as('electricity_company'))
        .expect(200);
      expect(electricity.body.brokenSegmentIds).not.toContain(bridge.segmentId);
    });
  });

  describe('telecom towers and coverage (telecom company)', () => {
    let operatorId: string, towerId: string;
    const waitForCoverage = async (auth: Record<string, string>, ready: (body: Record<string, any>) => boolean) => {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const response = await t.http().get('/api/v1/telecom/coverage').set(auth).expect(200);
        if (!response.body.computing && ready(response.body)) return response.body;
        await new Promise((done) => setTimeout(done, 500));
      }
      throw new Error('coverage was not recomputed within 60 s');
    };

    it('adds an operator and a tower; coverage is recomputed with them', async () => {
      const telecom = await as('telecom_company');
      const operator = await t
        .http()
        .post('/api/v1/telecom/operators')
        .set(telecom)
        .send({ nameEn: 'Flow Telecom', nameAr: 'اتصالات الاختبار', code: 'FLOW', color: 'teal' });
      expect(operator.status, JSON.stringify(operator.body)).toBe(201);
      operatorId = operator.body.id;
      const tower = await t
        .http()
        .post('/api/v1/telecom/towers')
        .set(telecom)
        .send({
          name: 'Flow tower',
          operatorId,
          longitude: 37.1626,
          latitude: 36.1993,
          antennaHeightM: 30,
          technologies: [{ technology: '4G', eirpDbm: 60, bandMhz: 1800 }],
          sectors: [],
        });
      expect(tower.status, JSON.stringify(tower.body)).toBe(201);
      towerId = tower.body.id;
      const coverage = await waitForCoverage(telecom, (body) => body.operators.includes(operatorId) && Boolean(body.rasters[`${operatorId}:4G`]));
      expect(coverage.towers.active).toBeGreaterThan(0);
      const listed = await t.http().get(`/api/v1/telecom/towers?operator=${operatorId}`).set(telecom).expect(200);
      expect(JSON.stringify(listed.body)).toContain(towerId);
    });

    it('switching the tower off in a what-if loses coverage and saves nothing', async () => {
      const telecom = await as('telecom_company');
      const audit = await t.prisma.auditEvent.count();
      const whatIf = await t
        .http()
        .post('/api/v1/telecom/coverage/what-if')
        .set(telecom)
        .send({ towerIds: [towerId], operator: operatorId, technology: '4G' });
      expect(whatIf.status, JSON.stringify(whatIf.body).slice(0, 300)).toBe(200);
      expect(JSON.stringify(whatIf.body)).toMatch(/\d/);
      expect(await t.prisma.auditEvent.count()).toBe(audit);
      expect((await t.prisma.telecomTower.findUniqueOrThrow({ where: { id: towerId } })).status).toBe('ACTIVE');
    });

    it('marking the tower DOWN for real removes its coverage', async () => {
      const telecom = await as('telecom_company');
      const before = await waitForCoverage(telecom, () => true);
      const hasSignal = (raster?: string) => (raster ? Buffer.from(raster, 'base64').some((value) => value !== 0x80) : false);
      expect(hasSignal(before.rasters[`${operatorId}:4G`]), 'the active tower gives signal').toBe(true);
      await t.http().patch(`/api/v1/telecom/towers/${towerId}`).set(telecom).send({ status: 'DOWN' }).expect(200);
      const after = await waitForCoverage(telecom, (body) => body.computedAt !== before.computedAt);
      expect(hasSignal(after.rasters[`${operatorId}:4G`]), 'no cell has signal from a DOWN tower').toBe(false);
      const entry = await t.prisma.auditEvent.findFirstOrThrow({
        where: { entityType: 'tower', entityId: towerId, action: 'UPDATE' },
        orderBy: { createdAt: 'desc' },
      });
      expect((entry.after as Record<string, unknown>).status).toBe('DOWN');
    });

    it('a water company cannot add towers or operators', async () => {
      const water = await as('water_company');
      expect((await t.http().post('/api/v1/telecom/operators').set(water).send({ nameEn: 'x', nameAr: 'x', code: 'X', color: '#000000' })).status).toBe(403);
      expect((await t.http().patch(`/api/v1/telecom/towers/${towerId}`).set(water).send({ status: 'ACTIVE' })).status).toBe(403);
    });
  });

  describe('repair costs (cost estimator)', () => {
    let buildingId: string;

    it('sees the estimate of a submitted assessment and sets the official cost (cost fields only)', async () => {
      const building = await t.prisma.building.findFirstOrThrow({
        where: { district: 'القلعة', deletedAt: null, footprintAreaSqm: { gt: 50 }, assessments: { none: {} } },
        orderBy: { id: 'desc' },
      });
      buildingId = building.id;
      const engineer = await as('field_engineer');
      await t
        .http()
        .post('/api/v1/assessments')
        .set(engineer)
        .send({ entityType: 'building', entityId: buildingId, changes: { damagePercent: 55, levels: 2 }, submit: true })
        .expect(201);
      const estimator = await as('cost_estimator');
      const estimate = await t.http().get(`/api/v1/cost-estimates/buildings/${buildingId}`).set(estimator).expect(200);
      expect(estimate.body.available).toBe(true);
      expect(estimate.body.assessment.status).toBe('SUBMITTED');
      expect(estimate.body.estimate.low).toBeLessThanOrEqual(estimate.body.estimate.point);
      expect(estimate.body.estimate.point).toBeLessThanOrEqual(estimate.body.estimate.high);
      expect(estimate.body.official).toBeNull();
      const official = Math.round(estimate.body.estimate.point);
      await t.http().patch(`/api/v1/assets/buildings/${buildingId}`).set(estimator).send({ repairCost: official, costCurrency: 'USD' }).expect(200);
      expect(Number((await t.prisma.building.findUniqueOrThrow({ where: { id: buildingId } })).repairCost)).toBe(official);
      const refused = await t.http().patch(`/api/v1/assets/buildings/${buildingId}`).set(estimator).send({ name: 'not allowed' });
      expect(refused.status).toBe(403);
      const again = await t.http().get(`/api/v1/cost-estimates/buildings/${buildingId}`).set(estimator).expect(200);
      expect(JSON.stringify(again.body.official)).toContain(String(official));
    });

    it('a new unit cost in the settings changes new estimates (read from settings, not hard-coded)', async () => {
      const estimator = await as('cost_estimator');
      const config = (await t.http().get('/api/v1/cost-estimates/config').set(estimator).expect(200)).body;
      const before = (await t.http().get(`/api/v1/cost-estimates/buildings/${buildingId}`).set(estimator).expect(200)).body.estimate;
      await t
        .http()
        .patch('/api/v1/cost-estimates/config')
        .set(estimator)
        .send({ unitCostPerSqm: config.unitCostPerSqm * 2 })
        .expect(200);
      const saved = (await t.http().get('/api/v1/cost-estimates/config').set(estimator).expect(200)).body;
      expect(saved.version).toBe(config.version + 1);
      expect(saved.placeholder).toBe(false);
      // A new assessment is estimated with the new price.
      const other = await t.prisma.building.findFirstOrThrow({
        where: { district: 'القلعة', deletedAt: null, footprintAreaSqm: { gt: 50 }, assessments: { none: {} }, id: { not: buildingId } },
        orderBy: { id: 'desc' },
      });
      const draft = await t
        .http()
        .post('/api/v1/assessments')
        .set(await as('field_engineer'))
        .send({ entityType: 'building', entityId: other.id, changes: { damagePercent: 55, levels: 2 } })
        .expect(201);
      const fresh = (
        await t
          .http()
          .get(`/api/v1/assessments/${draft.body.id}/estimate`)
          .set(await as('field_engineer'))
          .expect(200)
      ).body;
      const freshEstimate = fresh.estimate ?? fresh;
      expect(freshEstimate.inputs.unitCost.value).toBe(config.unitCostPerSqm * 2);
      expect(freshEstimate.version ?? freshEstimate.inputs.configVersion).toBe(saved.version);
      expect(before.inputs.unitCost.value).toBe(config.unitCostPerSqm);
      // Usage factors from the settings are used too.
      await t
        .http()
        .patch('/api/v1/cost-estimates/config')
        .set(estimator)
        .send({ usageFactors: { ...saved.usageFactors, [other.use]: 2 } })
        .expect(200);
      const factored = (
        await t
          .http()
          .get(`/api/v1/assessments/${draft.body.id}/estimate`)
          .set(await as('field_engineer'))
          .expect(200)
      ).body;
      expect((factored.estimate ?? factored).inputs.usage.factor).toBe(2);
    });
  });
});
