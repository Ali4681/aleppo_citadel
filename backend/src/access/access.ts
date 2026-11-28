import { createParamDecorator, ExecutionContext, ForbiddenException, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { Permission } from './catalog.js';

/** The signed-in person, loaded from the database on every request (permissions apply as soon as a role changes). */
export type Actor = {
  id: string; email: string; name: string;
  roles: { id: string; key: string; nameAr: string; nameEn: string; landing: string }[];
  permissions: Permission[];
  /** Every neighbourhood, including records with no district (the user flag or areas.all). */
  allAreas: boolean;
  /** Assigned neighbourhood names; only used when allAreas is false. */
  districts: string[];
  mustChangePassword: boolean;
  landing: string;
};

export type AuthRequest = Request & { user: Actor };

export const ACCESS_KEY = 'access_policy';
export type AccessPolicy = { kind: 'public' } | { kind: 'signed-in'; duringPasswordChange?: boolean } | { kind: 'all' | 'any'; permissions: Permission[] };

/** No sign-in (only sign-in itself). */
export const Public = () => SetMetadata(ACCESS_KEY, { kind: 'public' } satisfies AccessPolicy);
/** Any signed-in account; `duringPasswordChange` keeps the route open while a password change is required. */
export const SignedIn = (options: { duringPasswordChange?: boolean } = {}) => SetMetadata(ACCESS_KEY, { kind: 'signed-in', ...options } satisfies AccessPolicy);
/** Every listed permission. */
export const Requires = (...permissions: Permission[]) => SetMetadata(ACCESS_KEY, { kind: 'all', permissions } satisfies AccessPolicy);
/** At least one of the listed permissions. */
export const RequiresAny = (...permissions: Permission[]) => SetMetadata(ACCESS_KEY, { kind: 'any', permissions } satisfies AccessPolicy);

export const CurrentActor = createParamDecorator((_data: unknown, context: ExecutionContext): Actor => context.switchToHttp().getRequest<AuthRequest>().user);

export const can = (actor: Pick<Actor, 'permissions'> | null | undefined, permission: Permission) => Boolean(actor?.permissions.includes(permission));
export const canAny = (actor: Pick<Actor, 'permissions'> | null | undefined, ...permissions: Permission[]) => permissions.some((permission) => can(actor, permission));

export function demand(actor: Actor, permission: Permission, message = 'Your role does not allow this action.') {
  if (!can(actor, permission)) throw new ForbiddenException({ message, code: 'FORBIDDEN', permission });
}

/** Neighbourhoods the actor is limited to, or null when they see every neighbourhood. */
export const areaScope = (actor: Actor): string[] | null => (actor.allAreas ? null : actor.districts);

/** Prisma where-clause for a model with a `district` column. A limited actor never sees records without a district. */
export const districtWhere = (actor: Actor): Record<string, unknown> => {
  const scope = areaScope(actor);
  return scope ? { district: { in: scope } } : {};
};

export const inScope = (actor: Actor, district: string | null | undefined) => {
  const scope = areaScope(actor);
  return !scope || (district != null && scope.includes(district.trim()));
};

/** The actor's role keys, comma-separated, as stored with change-log and security-log entries. */
export const roleKeys = (actor: Actor | null | undefined) => (actor?.roles ?? []).map((role) => role.key).join(',');

/** What the change log stores about who acted. */
export type RequestActor = { actor?: string; actorId?: string; actorRole?: string; ipAddress?: string; userAgent?: string };
export const requestActor = (actor: Actor, request: Request, ip: string): RequestActor => ({ actor: actor.email, actorId: actor.id, actorRole: roleKeys(actor), ipAddress: ip, userAgent: request.get('user-agent') });
