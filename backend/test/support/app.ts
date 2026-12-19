/**
 * The real Nest application for HTTP tests, configured exactly as main.ts serves it (configureApp), on the test
 * database. Options:
 *   throttle: keep the rate limiter (off by default: the RBAC matrix sends thousands of requests; one test keeps it on)
 *   realAi:   use the real model services (default: FakeAiService / FakeBuildingGateService, see fake-ai.ts)
 */
import { applyTestEnv } from './env.js';
applyTestEnv();

import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { AiService } from '../../src/ai/ai.service.js';
import { BuildingGateService } from '../../src/ai/building-gate.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { SYSTEM_ROLES } from '../../src/access/catalog.js';
import { testEmail } from '../../prisma/seed-test-users.js';
import { FakeAiService, FakeBuildingGateService } from './fake-ai.js';

export const ROLE_KEYS = SYSTEM_ROLES.map((role) => role.key);
export type RoleKey = (typeof ROLE_KEYS)[number];
export const STAFF_ROLES = [
  'system_admin',
  'director',
  'field_engineer',
  'reviewer',
  'cost_estimator',
  'heritage_specialist',
  'read_only_official',
  'data_editor',
] as const;
export const COMPANY_ROLES = ['water_company', 'electricity_company', 'wastewater_company', 'telecom_company'] as const;
export const ZERO_ID = '00000000-0000-4000-8000-000000000000';

export type TestApp = {
  app: INestApplication;
  prisma: PrismaService;
  http: () => ReturnType<typeof request>;
  /** A bearer token for the seeded account of a role (cached per app). */
  token: (role: RoleKey) => Promise<string>;
  /** Signs in with any e-mail and password and returns the raw response. */
  login: (email: string, password: string) => request.Test;
  close: () => Promise<void>;
};

export async function createTestApp(options: { throttle?: boolean; realAi?: boolean } = {}): Promise<TestApp> {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (!options.throttle) builder = builder.overrideProvider(ThrottlerGuard).useValue({ canActivate: () => true });
  if (!options.realAi)
    builder = builder.overrideProvider(AiService).useClass(FakeAiService).overrideProvider(BuildingGateService).useClass(FakeBuildingGateService);
  const moduleRef = await builder.compile();
  const app = configureApp(moduleRef.createNestApplication({ bodyParser: false }));
  await app.init();
  const server = app.getHttpServer();
  const http = () => request(server);
  const tokens = new Map<string, string>();
  const login = (email: string, password: string) => http().post('/api/v1/auth/login').send({ email, password });
  return {
    app,
    prisma: app.get(PrismaService),
    http,
    login,
    async token(role) {
      if (!tokens.has(role)) {
        const response = await login(testEmail(role), process.env.TEST_USERS_PASSWORD!);
        if (response.status !== 200) throw new Error(`Sign-in as ${role} failed: ${response.status} ${JSON.stringify(response.body)}`);
        tokens.set(role, response.body.accessToken as string);
      }
      return tokens.get(role)!;
    },
    close: () => app.close(),
  };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
