import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { SYSTEM_ROLES, type Permission } from '../access/catalog.js';
import type { Actor, RequestActor } from '../access/access.js';
import { OPERATOR_COLORS } from './operator-colors.js';
import { OperatorsService, logoTypeOf, presentOperator } from './operators.service.js';

const role = (key: string) => SYSTEM_ROLES.find((item) => item.key === key)!;
const actorOf = (permissions: readonly Permission[]): Actor => ({
  id: 'u',
  email: 'u@x',
  name: 'U',
  roles: [],
  permissions: [...permissions],
  allAreas: true,
  districts: [],
  mustChangePassword: false,
  landing: 'dashboard',
});
const request: RequestActor = { actor: 'u@x', actorId: 'u', actorRole: [], ipAddress: '127.0.0.1', userAgent: 'test' } as unknown as RequestActor;
const ADMIN = actorOf(['towers.view', 'utility.telecom', 'operators.manage', 'records.delete']);

const row = (extra: Record<string, unknown> = {}) => ({
  id: 'op-1',
  nameEn: 'Op',
  nameAr: 'مشغل',
  code: 'OP',
  color: 'blue',
  logo: null,
  logoType: null,
  status: 'ACTIVE' as const,
  sortOrder: 1,
  notes: null,
  createdById: null,
  createdBy: null,
  updatedById: null,
  updatedBy: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  deletedAt: null,
  ...extra,
});

/** A Prisma stand-in with just what OperatorsService uses; $transaction runs the callback on the same object. */
function prismaWith(state: { operators: ReturnType<typeof row>[]; towers: { id: string; operatorId: string; deletedAt: Date | null }[] }) {
  const audit: unknown[] = [];
  const prisma: Record<string, unknown> = {
    auditEvent: {
      create: async (args: unknown) => {
        audit.push(args);
      },
    },
    telecomOperator: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        state.operators.find(
          (item) =>
            (where.id === undefined || item.id === where.id || (typeof where.id === 'object' && (where.id as { not: string }).not !== item.id)) &&
            (where.deletedAt === undefined || (where.deletedAt === null ? !item.deletedAt : Boolean(item.deletedAt))) &&
            (where.code === undefined || item.code.toLowerCase() === (where.code as { equals: string }).equals.toLowerCase()),
        ) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) => state.operators.find((item) => item.id === where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const item = state.operators.find((o) => o.id === where.id)!;
        Object.assign(item, data);
        return item;
      },
      aggregate: async () => ({ _max: { sortOrder: 2 } }),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const item = row({ id: 'op-new', ...data });
        state.operators.push(item);
        return item;
      },
    },
    telecomTower: {
      count: async ({ where }: { where: { operatorId: string } }) =>
        state.towers.filter((tower) => tower.operatorId === where.operatorId && !tower.deletedAt).length,
      findMany: async ({ where }: { where: { operatorId: string } }) =>
        state.towers
          .filter((tower) => tower.operatorId === where.operatorId)
          .map((tower) => ({
            ...tower,
            name: tower.id,
            nameAr: null,
            status: 'ACTIVE',
            longitude: 0,
            latitude: 0,
            groundElevationM: null,
            antennaHeightM: 30,
            technologies: [],
            sectors: [],
            district: null,
            notes: null,
            source: 'manual',
            createdBy: null,
            updatedBy: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          })),
      update: async ({ where, data }: { where: { id: string }; data: { operatorId: string } }) => {
        const tower = state.towers.find((item) => item.id === where.id)!;
        tower.operatorId = data.operatorId;
        return {
          ...tower,
          name: tower.id,
          nameAr: null,
          status: 'ACTIVE',
          longitude: 0,
          latitude: 0,
          groundElevationM: null,
          antennaHeightM: 30,
          technologies: [],
          sectors: [],
          district: null,
          notes: null,
          source: 'manual',
          createdBy: null,
          updatedBy: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      },
    },
  };
  prisma.$transaction = async (callback: (tx: unknown) => unknown) => callback(prisma);
  const refresh = vi.fn(async () => undefined);
  return { service: new OperatorsService(prisma as never, { refresh } as never), audit, refresh };
}

describe('telecom operators', () => {
  it('allowed colours are never red, violet, green or amber', () => {
    expect(OPERATOR_COLORS.some((color) => /red|violet|purple|green|amber|yellow/.test(color))).toBe(false);
  });

  it('only the telecom company (and system admin) may manage operators; directors only read them', () => {
    expect(role('telecom_company').permissions).toContain('operators.manage');
    expect(role('director').permissions).not.toContain('operators.manage');
  });

  it('refuses to manage without operators.manage, and to delete without records.delete', async () => {
    const { service } = prismaWith({ operators: [row()], towers: [] });
    await expect(service.update('op-1', { nameEn: 'X' }, actorOf(['towers.view', 'utility.telecom']), request)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.remove('op-1', actorOf(['towers.view', 'utility.telecom', 'operators.manage']), request)).rejects.toBeInstanceOf(ForbiddenException);
    // A role that cannot see towers at all gets the utility 403 first.
    await expect(service.list({}, actorOf(['operators.manage']))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks deleting while towers use the operator; after reassigning, deletes and logs every change', async () => {
    const state = {
      operators: [row(), row({ id: 'op-2', code: 'TWO' })],
      towers: [
        { id: 't1', operatorId: 'op-1', deletedAt: null },
        { id: 't2', operatorId: 'op-1', deletedAt: new Date() },
      ],
    };
    const { service, audit, refresh } = prismaWith(state);
    await expect(service.remove('op-1', ADMIN, request)).rejects.toBeInstanceOf(ConflictException);
    const moved = await service.reassign('op-1', 'op-2', ADMIN, request);
    expect(moved.moved).toBe(2);
    expect(state.towers.every((tower) => tower.operatorId === 'op-2')).toBe(true);
    const deleted = await service.remove('op-1', ADMIN, request);
    expect(deleted.deletedAt).toBeInstanceOf(Date);
    expect(audit.map((entry) => (entry as { data: { entityType: string; action: string } }).data).map((data) => `${data.entityType}:${data.action}`)).toEqual([
      'tower:UPDATE',
      'tower:UPDATE',
      'operator:DELETE',
    ]);
    expect(refresh).toHaveBeenCalled();
    await expect(service.reassign('op-2', 'op-2', ADMIN, request)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps codes unique (case-insensitive) and stores them in capitals', async () => {
    const { service } = prismaWith({ operators: [row()], towers: [] });
    await expect(service.create({ nameEn: 'Other', nameAr: 'آخر', code: 'op', color: 'teal' }, ADMIN, request)).rejects.toBeInstanceOf(ConflictException);
    const created = await service.create({ nameEn: 'Other', nameAr: 'آخر', code: 'new1', color: 'teal' }, ADMIN, request);
    expect(created.code).toBe('NEW1');
    expect(created.sortOrder).toBe(3);
  });

  it('accepts PNG, JPEG and WebP logos by their bytes, never SVG, and serves them as data URLs', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    expect(logoTypeOf(png)).toBe('image/png');
    expect(logoTypeOf(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(logoTypeOf(Buffer.from('RIFF0000WEBPVP8 ', 'latin1'))).toBe('image/webp');
    expect(logoTypeOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    const { service } = prismaWith({ operators: [row()], towers: [] });
    await expect(service.setLogo('op-1', { buffer: Buffer.from('<svg/>'), size: 6 }, ADMIN, request)).rejects.toBeInstanceOf(BadRequestException);
    const saved = await service.setLogo('op-1', { buffer: png, size: png.length }, ADMIN, request);
    expect(saved.logo).toMatch(/^data:image\/png;base64,/);
    expect(presentOperator(row()).logo).toBeNull();
  });
});
