import { HttpException, HttpStatus, Injectable, Logger, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { PrismaService } from '../prisma/prisma.service.js';
import { SYSTEM_ADMIN } from '../access/catalog.js';
import { AccessService } from '../access/access.service.js';
import { SecurityLogService, type SecurityContext } from '../security/security-log.service.js';
import { accessChange, userTarget } from '../security/access-changes.js';
import { passwordProblem } from './password-policy.js';
import { LoginDto, READABLE_NAME } from './auth.dto.js';

const scrypt = promisify(scryptCallback);
type TokenPayload = { id: string; email: string; tokenVersion: number; iat: number; exp: number };

/** Five wrong passwords in a row lock the account for fifteen minutes. */
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;
export const SESSION_SECONDS = 8 * 60 * 60;

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);
  private readonly jwtSecret = process.env.JWT_SECRET;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly security: SecurityLogService,
  ) {
    if (!this.jwtSecret || Buffer.byteLength(this.jwtSecret) < 32) {
      throw new Error('JWT_SECRET must be at least 32 bytes. Add a unique random secret to backend/.env.');
    }
  }

  /** Provisions the first system administrator from ADMIN_EMAIL / ADMIN_PASSWORD when no active one exists. */
  async onModuleInit() {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    let name = process.env.ADMIN_NAME?.trim() || 'City administrator';
    if (!READABLE_NAME.test(name)) {
      this.logger.warn('ADMIN_NAME has no readable letters (was it set through a non-UTF-8 console?). Using "City administrator".');
      name = 'City administrator';
    }
    if (!email && !password) return;
    if (!email || !password) throw new Error('Set both ADMIN_EMAIL and ADMIN_PASSWORD to provision the first administrator.');
    const provisioned = await this.prisma.user.findUnique({ where: { email }, select: { id: true, name: true } });
    if (provisioned && !READABLE_NAME.test(provisioned.name)) {
      await this.prisma.user.update({ where: { id: provisioned.id }, data: { name } });
      this.logger.log(`Repaired the unreadable name of ${email}; rename it in the console under Users.`);
    }
    const role = await this.prisma.role.findUnique({ where: { key: SYSTEM_ADMIN }, select: { id: true, key: true, nameAr: true, nameEn: true } });
    if (!role) {
      this.logger.warn('The system_admin role is missing; run the migrations.');
      return;
    }
    if (await this.prisma.user.count({ where: { isActive: true, roles: { some: { roleId: role.id } } } })) return;
    if (provisioned) return;
    const weak = passwordProblem(password) !== null;
    if (weak) this.logger.warn('ADMIN_PASSWORD does not meet the password policy; the administrator must change it at first sign-in.');
    const created = await this.prisma.user.create({
      data: { email, name, passwordHash: await this.hashPassword(password), mustChangePassword: weak, roles: { create: { roleId: role.id } } },
      select: { id: true, email: true, name: true },
    });
    // Like every role assignment, the first administrator's is in the security log (no actor: the server set it up).
    await this.security.record('USER_ROLES_CHANGED', {
      targetId: created.id,
      email: created.email,
      details: { change: accessChange('roles', userTarget(created), [], [role], { cause: 'ADMIN_PROVISIONED' }) },
    });
  }

  hash(password: string) {
    return this.hashPassword(password);
  }
  passwordMatches(password: string, stored: string) {
    return this.verifyPassword(password, stored);
  }
  issueToken(user: { id: string; email: string }, tokenVersion: number) {
    return this.sign({ id: user.id, email: user.email, tokenVersion });
  }

  private async hashPassword(password: string) {
    const salt = randomBytes(16);
    const hash = (await scrypt(password, salt, 64)) as Buffer;
    return `${salt.toString('hex')}:${hash.toString('hex')}`;
  }

  private async verifyPassword(password: string, stored: string) {
    const [saltHex, hashHex] = stored.split(':');
    if (!saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = (await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length)) as Buffer;
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  private sign(payload: { id: string; email: string; tokenVersion: number }) {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const iat = Math.floor(Date.now() / 1000);
    const body = Buffer.from(JSON.stringify({ ...payload, iat, exp: iat + SESSION_SECONDS })).toString('base64url');
    const unsigned = `${header}.${body}`;
    const signature = createHmac('sha256', this.jwtSecret!).update(unsigned).digest('base64url');
    return `${unsigned}.${signature}`;
  }

  verify(token: string): TokenPayload {
    const parts = token.split('.');
    if (parts.length !== 3) throw new UnauthorizedException('Invalid access token.');
    const unsigned = `${parts[0]}.${parts[1]}`;
    const expected = createHmac('sha256', this.jwtSecret!).update(unsigned).digest();
    let actual: Buffer;
    try {
      actual = Buffer.from(parts[2], 'base64url');
    } catch {
      throw new UnauthorizedException('Invalid access token.');
    }
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new UnauthorizedException('Invalid access token.');
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as TokenPayload;
      if (!payload.id || !payload.email || !Number.isInteger(payload.tokenVersion)) throw new UnauthorizedException('Invalid access token.');
      if (payload.exp <= Math.floor(Date.now() / 1000)) throw new UnauthorizedException('Access token has expired.');
      return payload;
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException('Invalid access token.');
    }
  }

  /**
   * Sign-in. Five wrong passwords in a row lock the account for fifteen minutes; every attempt, success or not, is
   * written to the security log. A correct password that is below the current policy signs in with
   * passwordChangeRequired, and the API answers only the password-change routes until it is changed.
   */
  async login(dto: LoginDto, context: SecurityContext = {}) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    const now = new Date();
    if (user?.lockedUntil && user.lockedUntil > now) {
      const minutes = Math.max(1, Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60_000));
      await this.security.record('LOGIN_BLOCKED', { ...context, email, targetId: user.id, details: { lockedUntil: user.lockedUntil.toISOString() } });
      throw new HttpException(
        {
          message: `Too many failed sign-ins. Try again in ${minutes} minutes.`,
          code: 'ACCOUNT_LOCKED',
          retryAfterMinutes: minutes,
          lockedUntil: user.lockedUntil,
        },
        HttpStatus.LOCKED,
      );
    }
    const passwordOk = Boolean(user) && (await this.verifyPassword(dto.password, user!.passwordHash));
    if (!user || !passwordOk || !user.isActive) {
      if (user && !passwordOk) {
        const failures = user.failedLoginCount + 1;
        const locked = failures >= MAX_FAILED_LOGINS;
        const lockedUntil = locked ? new Date(now.getTime() + LOCKOUT_MINUTES * 60_000) : null;
        await this.prisma.user.update({ where: { id: user.id }, data: locked ? { failedLoginCount: 0, lockedUntil } : { failedLoginCount: failures } });
        await this.security.record('LOGIN_FAILED', { ...context, email, targetId: user.id, details: { reason: 'wrong-password', failures } });
        if (locked) {
          await this.security.record('ACCOUNT_LOCKED', {
            ...context,
            email,
            targetId: user.id,
            details: { lockedUntil: lockedUntil!.toISOString(), minutes: LOCKOUT_MINUTES },
          });
          throw new HttpException(
            {
              message: `Too many failed sign-ins. Try again in ${LOCKOUT_MINUTES} minutes.`,
              code: 'ACCOUNT_LOCKED',
              retryAfterMinutes: LOCKOUT_MINUTES,
              lockedUntil,
            },
            HttpStatus.LOCKED,
          );
        }
      } else {
        await this.security.record('LOGIN_FAILED', { ...context, email, targetId: user?.id, details: { reason: user ? 'suspended' : 'unknown-account' } });
      }
      throw new UnauthorizedException('Email or password is incorrect.');
    }
    const belowPolicy = passwordProblem(dto.password, user) !== null;
    const mustChangePassword = user.mustChangePassword || belowPolicy;
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now, failedLoginCount: 0, lockedUntil: null, mustChangePassword } });
    const actor = await this.access.load(user.id);
    if (!actor) throw new UnauthorizedException('Email or password is incorrect.');
    const { tokenVersion, ...me } = actor;
    await this.security.record('LOGIN_SUCCEEDED', {
      ...context,
      actor: me,
      email,
      targetId: user.id,
      details: mustChangePassword ? { passwordChangeRequired: true } : undefined,
    });
    return {
      accessToken: this.issueToken(user, tokenVersion),
      tokenType: 'Bearer',
      expiresIn: SESSION_SECONDS,
      passwordChangeRequired: mustChangePassword,
      user: me,
    };
  }
}
