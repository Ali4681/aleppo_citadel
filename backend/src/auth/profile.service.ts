import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AccessService } from '../access/access.service.js';
import type { Actor } from '../access/access.js';
import { SecurityLogService, type SecurityContext } from '../security/security-log.service.js';
import { AuthService, SESSION_SECONDS } from './auth.service.js';
import { passwordProblem } from './password-policy.js';
import { ChangeOwnPasswordDto, READABLE_NAME, UNREADABLE_NAME_MESSAGE, UpdateProfileDto } from './auth.dto.js';

/** Fields of the signed-in user's own profile. Never the password hash or the token version. */
const PROFILE = {
  id: true,
  email: true,
  name: true,
  isActive: true,
  allAreas: true,
  mustChangePassword: true,
  lastLoginAt: true,
  passwordChangedAt: true,
  createdAt: true,
  updatedAt: true,
  roles: { select: { role: { select: { key: true, nameAr: true, nameEn: true } } } },
  areas: { select: { neighborhood: { select: { id: true, name: true, nameEn: true } } } },
} as const;

type ProfileRow = {
  roles: { role: { key: string; nameAr: string; nameEn: string } }[];
  areas: { neighborhood: { id: string; name: string; nameEn: string | null } }[];
} & Record<string, unknown>;
const present = ({ roles, areas, ...user }: ProfileRow) => ({
  ...user,
  roles: roles.map(({ role }) => role),
  neighborhoods: areas.map(({ neighborhood }) => neighborhood),
});

/**
 * The signed-in user's own account (GET/PATCH /me, POST /me/change-password). Every method takes the id from the
 * verified access token, so nobody can read or edit another person's profile here; roles stay with the admin routes.
 * A wrong current password is a 400, not a 401, so clients do not treat it as an expired session.
 */
@Injectable()
export class ProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly access: AccessService,
    private readonly security: SecurityLogService,
  ) {}

  async get(id: string) {
    const user = await this.prisma.user.findFirst({ where: { id, isActive: true }, select: PROFILE });
    if (!user) throw new UnauthorizedException('This account is inactive.');
    return present(user);
  }

  async update(id: string, dto: UpdateProfileDto) {
    const user = await this.prisma.user.findFirst({ where: { id, isActive: true } });
    if (!user) throw new UnauthorizedException('This account is inactive.');
    const data: { name?: string; email?: string } = {};
    if (dto.name !== undefined) {
      const name = dto.name.normalize('NFC').trim();
      if (name.length < 2 || !READABLE_NAME.test(name)) throw new BadRequestException(UNREADABLE_NAME_MESSAGE);
      if (name !== user.name) data.name = name;
    }
    if (dto.email !== undefined) {
      const email = dto.email.trim().toLowerCase();
      if (email !== user.email) {
        if (!dto.currentPassword) throw new BadRequestException('Enter your current password to change the e-mail address.');
        if (!(await this.auth.passwordMatches(dto.currentPassword, user.passwordHash))) throw new BadRequestException('The current password is incorrect.');
        if (await this.prisma.user.findUnique({ where: { email }, select: { id: true } })) throw new ConflictException('This email is already registered.');
        data.email = email;
      }
    }
    if (!Object.keys(data).length) return this.get(id);
    return present(await this.prisma.user.update({ where: { id }, data, select: PROFILE }));
  }

  /**
   * Checks the current password and the policy, stores the new one with the same scrypt hashing as every account,
   * clears a required password change, and raises the token version so every other session signs out. The caller's
   * own session continues with the token returned here.
   */
  async changePassword(actor: Actor, dto: ChangeOwnPasswordDto, context: SecurityContext = {}) {
    if (dto.newPassword !== dto.confirmPassword) throw new BadRequestException('The new password and its confirmation do not match.');
    const user = await this.prisma.user.findFirst({ where: { id: actor.id, isActive: true } });
    if (!user) throw new UnauthorizedException('This account is inactive.');
    if (!(await this.auth.passwordMatches(dto.currentPassword, user.passwordHash))) throw new BadRequestException('The current password is incorrect.');
    if (dto.currentPassword === dto.newPassword) throw new ConflictException('Choose a new password different from the current one.');
    const problem = passwordProblem(dto.newPassword, user);
    if (problem) throw new BadRequestException(problem);
    const updated = await this.prisma.user.update({
      where: { id: actor.id },
      data: { passwordHash: await this.auth.hash(dto.newPassword), passwordChangedAt: new Date(), mustChangePassword: false, tokenVersion: { increment: 1 } },
      select: { id: true, email: true, tokenVersion: true },
    });
    await this.security.record('PASSWORD_CHANGED', {
      ...context,
      actor,
      email: user.email,
      targetId: user.id,
      details: user.mustChangePassword ? { required: true } : undefined,
    });
    const me = await this.access.load(actor.id);
    const { tokenVersion: _version, ...signedIn } = me!;
    return {
      changed: true,
      otherSessionsSignedOut: true,
      accessToken: this.auth.issueToken(updated, updated.tokenVersion),
      tokenType: 'Bearer',
      expiresIn: SESSION_SECONDS,
      user: signedIn,
      profile: await this.get(actor.id),
    };
  }
}
