import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService } from '../auth/auth.service.js';
import { ACCESS_KEY, type AccessPolicy, type AuthRequest } from './access.js';
import { AccessService } from './access.service.js';

/**
 * The one guard for every route (registered as APP_GUARD). There is no anonymous access: a route opens without a
 * token only when it is marked @Public() (sign-in), and a route with no policy at all is refused, so a new endpoint
 * cannot be published by accident. While a password change is required, only routes marked
 * @SignedIn({ duringPasswordChange: true }) answer.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext) {
    if (context.getType() !== 'http') return true;
    const policy = this.reflector.getAllAndOverride<AccessPolicy | undefined>(ACCESS_KEY, [context.getHandler(), context.getClass()]);
    if (policy?.kind === 'public') return true;
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const header = request.get('authorization');
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Sign in to continue.');
    const payload = this.auth.verify(header.slice(7));
    const actor = await this.access.load(payload.id);
    if (!actor) throw new UnauthorizedException('This account is inactive.');
    if (actor.tokenVersion !== payload.tokenVersion) throw new UnauthorizedException('This session has been revoked. Sign in again.');
    const { tokenVersion: _version, ...user } = actor;
    request.user = user;
    if (!policy) throw new ForbiddenException({ message: 'This route has no access policy.', code: 'FORBIDDEN' });
    if (user.mustChangePassword && !(policy.kind === 'signed-in' && policy.duringPasswordChange)) {
      throw new ForbiddenException({ message: 'Update your password to continue.', code: 'PASSWORD_CHANGE_REQUIRED' });
    }
    if (policy.kind === 'signed-in') return true;
    const allowed =
      policy.kind === 'all'
        ? policy.permissions.every((key) => user.permissions.includes(key))
        : policy.permissions.some((key) => user.permissions.includes(key));
    if (!allowed) throw new ForbiddenException({ message: 'Your role does not allow this.', code: 'FORBIDDEN', permissions: policy.permissions });
    return true;
  }
}
