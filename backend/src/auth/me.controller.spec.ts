import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaService } from '../prisma/prisma.service.js';
import { AccessGuard } from '../access/access.guard.js';
import { AccessService } from '../access/access.service.js';
import { SecurityLogService } from '../security/security-log.service.js';
import { AuthService } from './auth.service.js';
import { MeController } from './me.controller.js';
import { ProfileService } from './profile.service.js';

/**
 * GET/PATCH /me and POST /me/change-password over HTTP, with the real access guard, validation pipe, service and
 * scrypt hashing. Prisma is an in-memory user table, so the tests never touch a database.
 */
type Row = Record<string, unknown> & {
  id: string;
  email: string;
  name: string;
  isActive: boolean;
  tokenVersion: number;
  passwordHash: string;
  mustChangePassword: boolean;
};

function fakePrisma(rows: Row[]) {
  const matches = (row: Row, where: Record<string, unknown>) => Object.entries(where).every(([key, value]) => row[key] === value);
  const pick = (row: Row | undefined, select?: Record<string, unknown>) => {
    if (!row) return null;
    if (!select) return { ...row };
    return Object.fromEntries(
      Object.keys(select)
        .filter((key) => select[key])
        .map((key) => [
          key,
          key === 'roles' ? [{ role: { key: 'field_engineer', nameAr: 'مهندس', nameEn: 'Field engineer' } }] : key === 'areas' ? [] : (row[key] ?? null),
        ]),
    );
  };
  return {
    user: {
      findFirst: async ({ where, select }: { where: Record<string, unknown>; select?: Record<string, unknown> }) =>
        pick(
          rows.find((row) => matches(row, where)),
          select,
        ),
      findUnique: async ({ where, select }: { where: Record<string, unknown>; select?: Record<string, unknown> }) =>
        pick(
          rows.find((row) => matches(row, where)),
          select,
        ),
      update: async ({ where, data, select }: { where: { id: string }; data: Record<string, unknown>; select?: Record<string, unknown> }) => {
        const row = rows.find((candidate) => candidate.id === where.id);
        if (!row) throw new Error('not found');
        for (const [key, value] of Object.entries(data))
          row[key] = value && typeof value === 'object' && 'increment' in value ? Number(row[key]) + Number((value as { increment: number }).increment) : value;
        row.updatedAt = new Date();
        return pick(row, select);
      },
    },
  };
}

describe('MeController (/me)', () => {
  let app: INestApplication;
  let auth: AuthService;
  let rows: Row[];
  let token: string;
  const security = { record: vi.fn(async () => undefined) };
  const api = () => request(app.getHttpServer());
  const strong = 'Olive-grove-at-dawn-17';

  beforeEach(async () => {
    process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-bytes-long';
    delete process.env.ADMIN_EMAIL;
    delete process.env.ADMIN_PASSWORD;
    rows = [];
    security.record.mockClear();
    const access = {
      load: async (id: string) => {
        const row = rows.find((candidate) => candidate.id === id && candidate.isActive);
        return row
          ? {
              id: row.id,
              email: row.email,
              name: row.name,
              tokenVersion: row.tokenVersion,
              roles: [],
              permissions: [],
              allAreas: false,
              districts: [],
              mustChangePassword: row.mustChangePassword,
              landing: 'dashboard',
            }
          : null;
      },
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [MeController],
      providers: [
        AuthService,
        ProfileService,
        AccessGuard,
        { provide: APP_GUARD, useExisting: AccessGuard },
        { provide: AccessService, useValue: access },
        { provide: SecurityLogService, useValue: security },
        { provide: PrismaService, useValue: fakePrisma(rows) },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    );
    await app.init();
    auth = moduleRef.get(AuthService);
    const now = new Date('2026-11-01T10:00:00Z');
    rows.push(
      {
        id: 'u-editor',
        email: 'editor@aleppo.local',
        name: 'Editor',
        isActive: true,
        tokenVersion: 0,
        mustChangePassword: false,
        passwordHash: await auth.hash('old-secret'),
        lastLoginAt: null,
        passwordChangedAt: null,
        allAreas: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'u-other',
        email: 'other@aleppo.local',
        name: 'Other',
        isActive: true,
        tokenVersion: 0,
        mustChangePassword: false,
        passwordHash: await auth.hash('other-secret'),
        lastLoginAt: null,
        passwordChangedAt: null,
        allAreas: false,
        createdAt: now,
        updatedAt: now,
      },
    );
    token = auth.issueToken({ id: 'u-editor', email: 'editor@aleppo.local' }, 0);
  });

  afterEach(async () => {
    await app.close();
  });

  it('requires a bearer token', async () => {
    await api().get('/api/v1/me').expect(401);
  });

  it("returns only the caller's own profile, without secrets", async () => {
    const response = await api().get('/api/v1/me').set('Authorization', `Bearer ${token}`).expect(200);
    expect(response.body).toMatchObject({ id: 'u-editor', email: 'editor@aleppo.local', name: 'Editor', roles: [{ key: 'field_engineer' }] });
    expect(response.body).not.toHaveProperty('passwordHash');
    expect(response.body).not.toHaveProperty('tokenVersion');
  });

  it('saves and returns an Arabic name unchanged (UTF-8 end to end)', async () => {
    const name = 'مدير المدينة القديمة';
    const patch = await api()
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/json; charset=utf-8')
      .send(JSON.stringify({ name }))
      .expect(200);
    expect(patch.body.name).toBe(name);
    expect(rows[0].name).toBe(name);
  });

  it('rejects a name whose letters were lost before reaching the API', async () => {
    const response = await api().patch('/api/v1/me').set('Authorization', `Bearer ${token}`).send({ name: '??????? ????' }).expect(400);
    expect(JSON.stringify(response.body.message)).toContain('readable letters');
  });

  it('cannot change roles or touch another account', async () => {
    await api()
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleIds: ['x'] })
      .expect(400);
    await api().patch('/api/v1/me').set('Authorization', `Bearer ${token}`).send({ id: 'u-other', name: 'Taken over' }).expect(400);
    expect(rows[1].name).toBe('Other');
  });

  it('needs the current password to change the e-mail, and keeps e-mails unique', async () => {
    const missing = await api().patch('/api/v1/me').set('Authorization', `Bearer ${token}`).send({ email: 'new@aleppo.local' }).expect(400);
    expect(missing.body.message).toBe('Enter your current password to change the e-mail address.');
    await api().patch('/api/v1/me').set('Authorization', `Bearer ${token}`).send({ email: 'other@aleppo.local', currentPassword: 'old-secret' }).expect(409);
    const changed = await api()
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: ' New@Aleppo.local ', currentPassword: 'old-secret' })
      .expect(200);
    expect(changed.body.email).toBe('new@aleppo.local');
  });

  it('applies the password policy: 12 characters, not common, not the e-mail, confirmed', async () => {
    const send = (body: object) => api().post('/api/v1/me/change-password').set('Authorization', `Bearer ${token}`).send(body);
    const short = await send({ currentPassword: 'old-secret', newPassword: 'short-pass1', confirmPassword: 'short-pass1' }).expect(400);
    expect(JSON.stringify(short.body.message)).toContain('at least 12 characters');
    const common = await send({ currentPassword: 'old-secret', newPassword: 'Password2024!', confirmPassword: 'Password2024!' }).expect(400);
    expect(JSON.stringify(common.body.message)).toContain('too common');
    const email = await send({ currentPassword: 'old-secret', newPassword: 'editor-river-stone', confirmPassword: 'editor-river-stone' }).expect(400);
    expect(email.body.message).toContain('name or e-mail');
    await send({ currentPassword: 'old-secret', newPassword: strong, confirmPassword: 'different-but-long' }).expect(400);
    // A wrong current password is a 400, not a 401, so the client does not sign the user out.
    await send({ currentPassword: 'wrong-secret', newPassword: strong, confirmPassword: strong }).expect(400);
    expect(rows[0].tokenVersion).toBe(0);
  });

  it('changes the password, signs out other sessions, keeps this one and records it', async () => {
    const otherSession = auth.issueToken({ id: 'u-editor', email: 'editor@aleppo.local' }, 0);
    const response = await api()
      .post('/api/v1/me/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'old-secret', newPassword: strong, confirmPassword: strong })
      .expect(200);
    expect(response.body).toMatchObject({ changed: true, otherSessionsSignedOut: true, tokenType: 'Bearer' });
    expect(rows[0].tokenVersion).toBe(1);
    expect(await auth.passwordMatches(strong, rows[0].passwordHash)).toBe(true);
    expect(security.record).toHaveBeenCalledWith('PASSWORD_CHANGED', expect.objectContaining({ email: 'editor@aleppo.local' }));
    const revoked = await api().get('/api/v1/me').set('Authorization', `Bearer ${otherSession}`).expect(401);
    expect(revoked.body.message).toContain('revoked');
    await api().get('/api/v1/me').set('Authorization', `Bearer ${response.body.accessToken}`).expect(200);
  });

  it('while a password change is required, answers only the password routes and clears the flag after it', async () => {
    rows[0].mustChangePassword = true;
    await api().get('/api/v1/me').set('Authorization', `Bearer ${token}`).expect(200);
    const blocked = await api().patch('/api/v1/me').set('Authorization', `Bearer ${token}`).send({ name: 'New name' }).expect(403);
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    const changed = await api()
      .post('/api/v1/me/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'old-secret', newPassword: strong, confirmPassword: strong })
      .expect(200);
    expect(rows[0].mustChangePassword).toBe(false);
    await api().patch('/api/v1/me').set('Authorization', `Bearer ${changed.body.accessToken}`).send({ name: 'New name' }).expect(200);
  });

  it('refuses an inactive account', async () => {
    rows[0].isActive = false;
    await api().get('/api/v1/me').set('Authorization', `Bearer ${token}`).expect(401);
  });
});
