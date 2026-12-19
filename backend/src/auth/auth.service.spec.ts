import { HttpException, UnauthorizedException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AccessService } from '../access/access.service.js';
import type { SecurityLogService } from '../security/security-log.service.js';
import { AuthService, LOCKOUT_MINUTES, MAX_FAILED_LOGINS } from './auth.service.js';

type Row = {
  id: string;
  email: string;
  name: string;
  isActive: boolean;
  passwordHash: string;
  tokenVersion: number;
  failedLoginCount: number;
  lockedUntil: Date | null;
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
};

/** Sign-in: lockout after five wrong passwords, forced password change below the policy, and the security log. */
describe('AuthService.login', () => {
  let auth: AuthService;
  let row: Row;
  const events: string[] = [];

  beforeEach(async () => {
    process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-bytes-long';
    events.length = 0;
    const prisma = {
      user: {
        findUnique: async ({ where }: { where: { email: string } }) => (where.email === row.email ? { ...row } : null),
        update: async ({ data }: { data: Partial<Row> }) => Object.assign(row, data),
      },
    };
    const access = {
      load: async () => ({
        id: row.id,
        email: row.email,
        name: row.name,
        roles: [],
        permissions: [],
        allAreas: false,
        districts: [],
        mustChangePassword: row.mustChangePassword,
        landing: 'dashboard',
        tokenVersion: row.tokenVersion,
      }),
    };
    const security = {
      record: async (type: string) => {
        events.push(type);
      },
    };
    auth = new AuthService(prisma as unknown as PrismaService, access as unknown as AccessService, security as unknown as SecurityLogService);
    row = {
      id: 'u1',
      email: 'eng@aleppo.local',
      name: 'Engineer',
      isActive: true,
      passwordHash: await auth.hash('Olive-grove-at-dawn-17'),
      tokenVersion: 0,
      failedLoginCount: 0,
      lockedUntil: null,
      mustChangePassword: false,
      lastLoginAt: null,
    };
  });

  it('locks the account for 15 minutes on the fifth wrong password and logs every attempt', async () => {
    for (let attempt = 1; attempt < MAX_FAILED_LOGINS; attempt++) {
      await expect(auth.login({ email: row.email, password: 'wrong' })).rejects.toBeInstanceOf(UnauthorizedException);
    }
    expect(row.failedLoginCount).toBe(MAX_FAILED_LOGINS - 1);
    const locked = await auth.login({ email: row.email, password: 'wrong' }).catch((error: HttpException) => error);
    expect(locked).toBeInstanceOf(HttpException);
    expect((locked as HttpException).getStatus()).toBe(423);
    expect(((locked as HttpException).getResponse() as { code: string }).code).toBe('ACCOUNT_LOCKED');
    const minutes = (row.lockedUntil!.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(LOCKOUT_MINUTES - 0.1);
    expect(minutes).toBeLessThanOrEqual(LOCKOUT_MINUTES);
    // The right password does not help while the account is locked.
    const blocked = await auth.login({ email: row.email, password: 'Olive-grove-at-dawn-17' }).catch((error: HttpException) => error);
    expect((blocked as HttpException).getStatus()).toBe(423);
    expect(events).toEqual(['LOGIN_FAILED', 'LOGIN_FAILED', 'LOGIN_FAILED', 'LOGIN_FAILED', 'LOGIN_FAILED', 'ACCOUNT_LOCKED', 'LOGIN_BLOCKED']);
  });

  it('signs in again once the lock has expired, and resets the failure count', async () => {
    row.lockedUntil = new Date(Date.now() - 1000);
    row.failedLoginCount = 3;
    const result = await auth.login({ email: row.email, password: 'Olive-grove-at-dawn-17' });
    expect(result.passwordChangeRequired).toBe(false);
    expect(row).toMatchObject({ failedLoginCount: 0, lockedUntil: null });
    expect(events).toEqual(['LOGIN_SUCCEEDED']);
  });

  it('lets an older short password sign in but requires a change before anything else', async () => {
    row.passwordHash = await auth.hash('abc123');
    const result = await auth.login({ email: row.email, password: 'abc123' });
    expect(result.passwordChangeRequired).toBe(true);
    expect(row.mustChangePassword).toBe(true);
    expect(auth.verify(result.accessToken).id).toBe('u1');
  });

  it('gives the same answer for an unknown e-mail and a suspended account, and logs both', async () => {
    await expect(auth.login({ email: 'nobody@aleppo.local', password: 'x' })).rejects.toThrow('Email or password is incorrect.');
    row.isActive = false;
    await expect(auth.login({ email: row.email, password: 'Olive-grove-at-dawn-17' })).rejects.toThrow('Email or password is incorrect.');
    expect(events).toEqual(['LOGIN_FAILED', 'LOGIN_FAILED']);
  });
});
