import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { roleKeys, type Actor } from '../access/access.js';

export const SECURITY_EVENT_TYPES = [
  'LOGIN_SUCCEEDED',
  'LOGIN_FAILED',
  'ACCOUNT_LOCKED',
  'LOGIN_BLOCKED',
  'PASSWORD_CHANGED',
  'PASSWORD_RESET',
  'ACCOUNT_UNLOCKED',
  'USER_CREATED',
  'USER_UPDATED',
  'USER_SUSPENDED',
  'USER_REACTIVATED',
  'ROLE_CREATED',
  'ROLE_UPDATED',
  'ROLE_DELETED',
  'USER_ROLES_CHANGED',
  'USER_AREAS_CHANGED',
  'ROLE_PERMISSIONS_CHANGED',
  'NEIGHBORHOOD_CREATED',
  'NEIGHBORHOOD_UPDATED',
  'NEIGHBORHOOD_DELETED',
  'SETTINGS_UPDATED',
] as const;
export type SecurityEventType = (typeof SECURITY_EVENT_TYPES)[number];

/**
 * Groups of event types the security log can be filtered by. "access": who gained or lost a role or a neighbourhood,
 * and every change to a role (created, renamed, its permissions edited, deleted). These events carry a `change`
 * with the target, what was added and removed, and the lists before and after (src/security/access-changes.ts).
 */
export const SECURITY_EVENT_CATEGORIES = {
  access: ['USER_ROLES_CHANGED', 'USER_AREAS_CHANGED', 'ROLE_CREATED', 'ROLE_UPDATED', 'ROLE_PERMISSIONS_CHANGED', 'ROLE_DELETED'],
} as const satisfies Record<string, readonly SecurityEventType[]>;
export type SecurityEventCategory = keyof typeof SECURITY_EVENT_CATEGORIES;
export const SECURITY_CATEGORY_KEYS = Object.keys(SECURITY_EVENT_CATEGORIES) as SecurityEventCategory[];

export type SecurityContext = { ipAddress?: string; userAgent?: string };

/** Writes the security log. A failure to log never blocks the action itself; it is reported in the server log. */
@Injectable()
export class SecurityLogService {
  private readonly logger = new Logger(SecurityLogService.name);
  constructor(private readonly prisma: PrismaService) {}

  async record(
    type: SecurityEventType,
    entry: {
      actor?: Actor | null;
      actorId?: string | null;
      actorEmail?: string | null;
      targetId?: string | null;
      email?: string | null;
      details?: Record<string, unknown>;
    } & SecurityContext,
    tx?: Prisma.TransactionClient,
  ) {
    try {
      await (tx ?? this.prisma).securityEvent.create({
        data: {
          type,
          actorId: entry.actor?.id ?? entry.actorId ?? null,
          actorEmail: entry.actor?.email ?? entry.actorEmail ?? null,
          actorRole: entry.actor ? roleKeys(entry.actor) : null,
          targetId: entry.targetId ?? null,
          email: entry.email ?? null,
          ipAddress: entry.ipAddress ?? null,
          userAgent: entry.userAgent?.slice(0, 400) ?? null,
          details: (entry.details ?? undefined) as Prisma.InputJsonValue | undefined,
        },
      });
    } catch (error) {
      if (tx) throw error;
      this.logger.error(`Could not write the security log (${type}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async list(query: { page: number; limit: number; type?: string; category?: SecurityEventCategory; search?: string; from?: string; to?: string }) {
    const clauses: Prisma.SecurityEventWhereInput[] = [];
    if (query.type) clauses.push({ type: query.type });
    if (query.category) clauses.push({ type: { in: [...SECURITY_EVENT_CATEGORIES[query.category]] } });
    const term = query.search?.trim();
    if (term)
      clauses.push({
        OR: [
          { email: { contains: term, mode: 'insensitive' } },
          { actorEmail: { contains: term, mode: 'insensitive' } },
          { ipAddress: { contains: term } },
          // The role an event is about (role events have no e-mail): an access change's target, or the role itself.
          ...(['key', 'nameEn', 'nameAr'] as const).flatMap((field) => [
            { details: { path: ['change', 'target', field], string_contains: term } },
            { details: { path: ['after', field], string_contains: term } },
            { details: { path: ['before', field], string_contains: term } },
          ]),
        ],
      });
    if (query.from) clauses.push({ createdAt: { gte: new Date(`${query.from.slice(0, 10)}T00:00:00+03:00`) } });
    if (query.to) clauses.push({ createdAt: { lte: new Date(`${query.to.slice(0, 10)}T23:59:59.999+03:00`) } });
    const where: Prisma.SecurityEventWhereInput = clauses.length ? { AND: clauses } : {};
    const [data, total] = await Promise.all([
      this.prisma.securityEvent.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit }),
      this.prisma.securityEvent.count({ where }),
    ]);
    return { data, meta: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit) } };
  }
}
