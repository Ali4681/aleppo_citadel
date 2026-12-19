/**
 * Database rules on the test database: unique keys, cascade / restrict / set-null rules of the foreign keys, soft
 * delete and restore, and a change-log entry for every kind of write. Constraint checks run inside a transaction that
 * is always rolled back, so they leave nothing behind; API writes use records created by this file.
 */
import { createTestApp, bearer, type TestApp } from '../support/app.js';

const ROLLBACK = new Error('rollback');
/** Runs `work` in a transaction and rolls it back; returns the error the work threw (or null). */
async function inRollback(t: TestApp, work: (tx: TestApp['prisma']) => Promise<unknown>): Promise<unknown> {
  let failure: unknown = null;
  await t.prisma
    .$transaction(async (tx) => {
      try {
        await work(tx as TestApp['prisma']);
      } catch (error) {
        failure = error;
      }
      throw ROLLBACK;
    })
    .catch((error) => {
      if (error !== ROLLBACK) throw error;
    });
  return failure;
}
const code = (error: unknown) => (error as { code?: string } | null)?.code;
const square = (lon: number, lat: number, d = 0.00005) => ({
  type: 'Polygon',
  coordinates: [
    [
      [lon, lat],
      [lon + d, lat],
      [lon + d, lat + d],
      [lon, lat + d],
      [lon, lat],
    ],
  ],
});

describe('database rules', () => {
  let t: TestApp;
  let admin: Record<string, string>;
  beforeAll(async () => {
    t = await createTestApp();
    admin = bearer(await t.token('system_admin'));
  });
  afterAll(async () => t?.close());

  describe('unique keys', () => {
    it('refuses a second user with the same e-mail, role key, neighbourhood name or building external id', async () => {
      const user = await t.prisma.user.findFirstOrThrow();
      expect(code(await inRollback(t, (tx) => tx.user.create({ data: { email: user.email, name: 'dup', passwordHash: 'x' } })))).toBe('P2002');
      expect(code(await inRollback(t, (tx) => tx.role.create({ data: { key: 'director', nameAr: 'x', nameEn: 'x' } })))).toBe('P2002');
      expect(code(await inRollback(t, (tx) => tx.neighborhood.create({ data: { name: 'القلعة' } })))).toBe('P2002');
      const { id: _id, ...building } = await t.prisma.building.findFirstOrThrow({ where: { externalId: { not: null } } });
      expect(code(await inRollback(t, (tx) => tx.building.create({ data: building as never })))).toBe('P2002');
    });
    it('refuses a duplicate node external id within one network, and allows it in another', async () => {
      const { id: _id, ...node } = await t.prisma.networkNode.findFirstOrThrow({ where: { externalId: { not: null } } });
      const other = await t.prisma.utilityNetwork.findFirstOrThrow({ where: { id: { not: node.networkId } } });
      expect(code(await inRollback(t, (tx) => tx.networkNode.create({ data: node as never })))).toBe('P2002');
      expect(await inRollback(t, (tx) => tx.networkNode.create({ data: { ...node, networkId: other.id } as never }))).toBeNull();
    });
  });

  describe('foreign keys: cascade, restrict, set null', () => {
    it('restricts deleting a network that has nodes, a node that segments use, an operator that has towers and a role in use', async () => {
      const segment = await t.prisma.networkSegment.findFirstOrThrow({ where: { fromNodeId: { not: null } } });
      const tower = await t.prisma.telecomTower.findFirstOrThrow();
      const assignment = await t.prisma.userRoleAssignment.findFirstOrThrow();
      for (const [label, work] of [
        ['network', (tx: TestApp['prisma']) => tx.utilityNetwork.delete({ where: { id: segment.networkId } })],
        ['node', (tx: TestApp['prisma']) => tx.networkNode.delete({ where: { id: segment.fromNodeId! } })],
        ['operator', (tx: TestApp['prisma']) => tx.telecomOperator.delete({ where: { id: tower.operatorId } })],
        ['role', (tx: TestApp['prisma']) => tx.role.delete({ where: { id: assignment.roleId } })],
      ] as const)
        expect(code(await inRollback(t, work)), label).toMatch(/P2003|P2014/);
    });

    it('deleting a user removes its role and area assignments; an author of assessments cannot be deleted', async () => {
      const engineer = await t.prisma.user.findFirstOrThrow({ where: { email: 'field.engineer@test.aleppo.local' }, include: { roles: true, areas: true } });
      expect(engineer.roles.length).toBeGreaterThan(0);
      expect(engineer.areas.length).toBeGreaterThan(0);
      const error = await inRollback(t, async (tx) => {
        await tx.user.delete({ where: { id: engineer.id } });
        expect(await tx.userRoleAssignment.count({ where: { userId: engineer.id } })).toBe(0);
        expect(await tx.userArea.count({ where: { userId: engineer.id } })).toBe(0);
      });
      expect(error).toBeNull();
      const building = await t.prisma.building.findFirstOrThrow({ where: { district: 'القلعة' } });
      expect(
        code(
          await inRollback(t, async (tx) => {
            await tx.assessment.create({
              data: { entityType: 'building', entityId: building.id, buildingId: building.id, authorId: engineer.id, changes: {} } as never,
            });
            await tx.user.delete({ where: { id: engineer.id } });
          }),
        ),
      ).toMatch(/P2003|P2014/);
    });

    it('hard-deleting a building removes its assessments and links, and keeps its change-log rows with the link cleared', async () => {
      const link = await t.prisma.buildingNetworkLink.findFirstOrThrow();
      const author = await t.prisma.user.findFirstOrThrow();
      const error = await inRollback(t, async (tx) => {
        const assessment = await tx.assessment.create({
          data: { entityType: 'building', entityId: link.buildingId, buildingId: link.buildingId, authorId: author.id, changes: {} } as never,
        });
        const audit = await tx.auditEvent.create({
          data: { action: 'UPDATE', entityType: 'building', entityId: link.buildingId, buildingId: link.buildingId },
        });
        await tx.building.delete({ where: { id: link.buildingId } });
        expect(await tx.assessment.count({ where: { id: assessment.id } })).toBe(0);
        expect(await tx.buildingNetworkLink.count({ where: { buildingId: link.buildingId } })).toBe(0);
        expect((await tx.auditEvent.findUniqueOrThrow({ where: { id: audit.id } })).buildingId).toBeNull();
      });
      expect(error).toBeNull();
    });
  });

  describe('soft delete and restore (API)', () => {
    it('hides a deleted building from lists and lookups, keeps it for includeDeleted, and restores it', async () => {
      const created = await t
        .http()
        .post('/api/v1/assets/buildings')
        .set(admin)
        .send({ use: 'RESIDENTIAL', geometry: { type: 'MultiPolygon', coordinates: [square(37.1601, 36.1981).coordinates] }, name: 'db-spec soft delete' });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const id = created.body.id as string;
      await t.http().delete(`/api/v1/assets/buildings/${id}`).set(admin).expect(200);
      expect((await t.prisma.building.findUniqueOrThrow({ where: { id } })).deletedAt).not.toBeNull();
      expect((await t.http().get(`/api/v1/assets/buildings/${id}`).set(admin)).status).toBe(404);
      const search = await t.http().get('/api/v1/assets/buildings?search=db-spec%20soft&limit=10').set(admin).expect(200);
      expect(search.body.data.map((row: { id: string }) => row.id)).not.toContain(id);
      const withDeleted = await t.http().get('/api/v1/assets/buildings?search=db-spec%20soft&limit=10&includeDeleted=true').set(admin).expect(200);
      expect(withDeleted.body.data.map((row: { id: string }) => row.id)).toContain(id);
      await t.http().patch(`/api/v1/assets/buildings/${id}/restore`).set(admin).expect(200);
      expect((await t.prisma.building.findUniqueOrThrow({ where: { id } })).deletedAt).toBeNull();
      await t.http().get(`/api/v1/assets/buildings/${id}`).set(admin).expect(200);
      const actions = (await t.prisma.auditEvent.findMany({ where: { entityId: id }, orderBy: { createdAt: 'asc' } })).map((row) => row.action);
      expect(actions).toEqual(['CREATE', 'DELETE', 'RESTORE']);
    });
  });

  describe('change log', () => {
    const latest = (entityType: string) => t.prisma.auditEvent.findFirst({ where: { entityType }, orderBy: { createdAt: 'desc' } });

    it('writes one entry, with who and before/after, for each kind of write', async () => {
      const director = await t.prisma.user.findFirstOrThrow({ where: { email: 'system.admin@test.aleppo.local' } });
      const segment = await t.prisma.networkSegment.findFirstOrThrow({ where: { deletedAt: null } });
      const operator = await t.prisma.telecomOperator.findFirstOrThrow({ where: { deletedAt: null } });
      const neighbourhoodName = `حي الاختبار ${Date.now()}`;
      const writes: { label: string; entityType: string; action: string; send: () => Promise<{ status: number; body: { id?: string } }> }[] = [
        {
          label: 'road create',
          entityType: 'road',
          action: 'CREATE',
          send: () =>
            t
              .http()
              .post('/api/v1/assets/roads')
              .set(admin)
              .send({
                name: 'db-spec road',
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [37.16, 36.2],
                    [37.1605, 36.2005],
                  ],
                },
              }),
        },
        {
          label: 'segment update',
          entityType: 'networkSegment',
          action: 'UPDATE',
          send: () => t.http().patch(`/api/v1/assets/network-segments/${segment.id}`).set(admin).send({ name: 'db-spec segment' }),
        },
        {
          label: 'operator update',
          entityType: 'operator',
          action: 'UPDATE',
          send: () => t.http().patch(`/api/v1/telecom/operators/${operator.id}`).set(admin).send({ notes: 'db-spec' }),
        },
        {
          label: 'tower create',
          entityType: 'tower',
          action: 'CREATE',
          send: () =>
            t
              .http()
              .post('/api/v1/telecom/towers')
              .set(admin)
              .send({
                name: 'db-spec tower',
                operatorId: operator.id,
                longitude: 37.163,
                latitude: 36.2,
                antennaHeightM: 30,
                technologies: [{ technology: '4G', eirpDbm: 60, bandMhz: 1800 }],
                sectors: [{ azimuthDeg: 0, beamwidthDeg: 65 }],
              }),
        },
        {
          label: 'cost settings',
          entityType: 'cost_estimate_config',
          action: 'UPDATE',
          send: () => t.http().patch('/api/v1/cost-estimates/config').set(admin).send({ unitCostPerSqm: 310 }),
        },
        {
          label: 'gate threshold',
          entityType: 'building_gate_config',
          action: 'UPDATE',
          send: () => t.http().patch('/api/v1/ai/gate').set(admin).send({ threshold: 0.4 }),
        },
        {
          label: 'neighbourhood create',
          entityType: 'neighborhood',
          action: 'CREATE',
          send: () => t.http().post('/api/v1/admin/neighborhoods').set(admin).send({ name: neighbourhoodName }),
        },
      ];
      const missing: string[] = [];
      for (const write of writes) {
        const before = await t.prisma.auditEvent.count();
        const response = await write.send();
        if (response.status >= 300) {
          missing.push(`${write.label}: HTTP ${response.status} ${JSON.stringify(response.body).slice(0, 200)}`);
          continue;
        }
        const entry = await latest(write.entityType);
        if ((await t.prisma.auditEvent.count()) < before + 1 || !entry || entry.action !== write.action || entry.actorId !== director.id)
          missing.push(`${write.label}: no ${write.action} entry for ${write.entityType} by the admin (latest: ${entry?.action} ${entry?.actorId})`);
        else if (!entry.after && write.action !== 'DELETE') missing.push(`${write.label}: entry has no "after"`);
      }
      expect(missing).toEqual([]);
    });
  });
});
