import { Controller, Get, INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthService } from '../auth/auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SecurityLogService } from '../security/security-log.service.js';
import { Public, Requires, RequiresAny, SignedIn, type Actor } from './access.js';
import { AccessGuard } from './access.guard.js';
import { AccessService } from './access.service.js';
import type { Permission } from './catalog.js';

@Controller()
class ProbeController {
  @Get('open') @Public() open() {
    return 'open';
  }
  @Get('none') none() {
    return 'none';
  }
  @Get('signed-in') @SignedIn() signedIn() {
    return 'signed-in';
  }
  @Get('password') @SignedIn({ duringPasswordChange: true }) password() {
    return 'password';
  }
  @Get('export') @Requires('export') exportData() {
    return 'export';
  }
  @Get('both') @Requires('export', 'audit.view') both() {
    return 'both';
  }
  @Get('either') @RequiresAny('costs.edit', 'heritage.edit') either() {
    return 'either';
  }
}

/** The global guard decides by permission keys loaded from the database, never by role names. */
describe('AccessGuard', () => {
  let app: INestApplication;
  let auth: AuthService;
  let actor: (Actor & { tokenVersion: number }) | null;
  const as = (permissions: Permission[], extra: Partial<Actor> = {}) => {
    actor = {
      id: 'u1',
      email: 'u1@aleppo.local',
      name: 'U1',
      roles: [{ id: 'r', key: 'any_custom_role', nameAr: '', nameEn: '', landing: 'dashboard' }],
      permissions,
      allAreas: true,
      districts: [],
      mustChangePassword: false,
      landing: 'dashboard',
      tokenVersion: 3,
      ...extra,
    };
    return auth.issueToken({ id: 'u1', email: 'u1@aleppo.local' }, 3);
  };
  const get = (path: string, token?: string) => {
    const call = request(app.getHttpServer()).get(path);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };

  beforeEach(async () => {
    process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-bytes-long';
    delete process.env.ADMIN_EMAIL;
    delete process.env.ADMIN_PASSWORD;
    actor = null;
    const moduleRef = await Test.createTestingModule({
      controllers: [ProbeController],
      providers: [
        AuthService,
        AccessGuard,
        { provide: APP_GUARD, useExisting: AccessGuard },
        { provide: AccessService, useValue: { load: async () => actor } },
        { provide: SecurityLogService, useValue: { record: vi.fn() } },
        { provide: PrismaService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    auth = moduleRef.get(AuthService);
  });
  afterEach(async () => {
    await app.close();
  });

  it('opens only @Public routes without a token', async () => {
    await get('/open').expect(200);
    for (const path of ['/none', '/signed-in', '/password', '/export']) await get(path).expect(401);
  });

  it('refuses a route that declares no access policy, even for a signed-in user', async () => {
    const response = await get('/none', as(['export'])).expect(403);
    expect(response.body.message).toBe('This route has no access policy.');
  });

  it('checks every permission of @Requires and at least one of @RequiresAny', async () => {
    await get('/export', as(['export'])).expect(200);
    await get('/export', as(['audit.view'])).expect(403);
    await get('/both', as(['export'])).expect(403);
    await get('/both', as(['export', 'audit.view'])).expect(200);
    await get('/either', as(['heritage.edit'])).expect(200);
    await get('/either', as(['export'])).expect(403);
  });

  it('follows the permissions, not the role name: a custom role with the permission passes', async () => {
    await get('/export', as(['export'], { roles: [{ id: 'x', key: 'system_admin', nameAr: '', nameEn: '', landing: 'dashboard' }], permissions: [] })).expect(
      403,
    );
    await get('/export', as(['export'], { roles: [{ id: 'y', key: 'archivist', nameAr: '', nameEn: '', landing: 'dashboard' }] })).expect(200);
  });

  it('answers only password-change routes while a password change is required', async () => {
    const token = as(['export'], { mustChangePassword: true });
    await get('/password', token).expect(200);
    const blocked = await get('/export', token).expect(403);
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    await get('/signed-in', token).expect(403);
  });

  it('refuses revoked sessions, suspended accounts and forged tokens', async () => {
    const token = as(['export']);
    actor!.tokenVersion = 4;
    expect((await get('/export', token).expect(401)).body.message).toContain('revoked');
    actor = null;
    await get('/export', token).expect(401);
    await get('/export', `${token.slice(0, -2)}xx`).expect(401);
  });
});
