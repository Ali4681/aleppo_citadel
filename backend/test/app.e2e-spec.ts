import 'dotenv/config';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, RequestMethod, ValidationPipe } from '@nestjs/common';
import { DiscoveryModule, DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants.js';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { ACCESS_KEY } from '../src/access/access.js';

/**
 * No anonymous access: every route of the real application, found by scanning its controllers, answers 401 without
 * a token, except sign-in and the photo route, which a signed link protects instead. Also checks that every route declares an access policy. Needs the database in
 * backend/.env (the app connects at start; nothing is written).
 */
const ID = '00000000-0000-4000-8000-000000000000';

/** Routes open without a token. The photo route is loaded by <img src>, so it checks the signed link (exp + sig). */
const PUBLIC_ROUTES = ['POST /api/v1/auth/login', `GET /api/v1/files/assessment-photos/${ID}/${ID}`];

describe('Access to every route (e2e)', () => {
  let app: INestApplication<App>;
  const routes: { method: string; path: string; policy: unknown }[] = [];

  beforeAll(async () => {
    process.env.SKIP_ACCESS_SYNC = '1';
    delete process.env.ADMIN_EMAIL; delete process.env.ADMIN_PASSWORD;
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule, DiscoveryModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    const discovery = app.get(DiscoveryService), scanner = app.get(MetadataScanner), reflector = app.get(Reflector);
    for (const wrapper of discovery.getControllers()) {
      const instance = wrapper.instance as object, prototype = Object.getPrototypeOf(instance);
      const base = String(reflector.get(PATH_METADATA, wrapper.metatype as object) ?? '');
      for (const name of scanner.getAllMethodNames(prototype)) {
        const handler = prototype[name];
        const path = reflector.get(PATH_METADATA, handler);
        if (path === undefined) continue;
        const method = RequestMethod[reflector.get(METHOD_METADATA, handler) as number];
        const policy = reflector.getAllAndOverride(ACCESS_KEY, [handler, wrapper.metatype as object]);
        routes.push({ method, path: `/api/v1/${[base, String(path)].filter(Boolean).join('/')}`.replace(/\/+/g, '/').replace(/:([a-zA-Z]+)/g, ID), policy });
      }
    }
  });

  afterAll(async () => { await app.close(); });

  it('found the application\'s routes', () => {
    expect(routes.length).toBeGreaterThan(60);
  });

  it('declares an access policy on every route, and only sign-in and signed photo links are public', () => {
    expect(routes.filter((route) => !route.policy).map((route) => `${route.method} ${route.path}`)).toEqual([]);
    expect(routes.filter((route) => (route.policy as { kind: string }).kind === 'public').map((route) => `${route.method} ${route.path}`).sort()).toEqual([...PUBLIC_ROUTES].sort());
  });

  it('refuses photo links that are unsigned, wrongly signed or expired', async () => {
    const path = `/api/v1/files/assessment-photos/${ID}/image`;
    const future = Math.floor(Date.now() / 1000) + 3600;
    await request(app.getHttpServer()).get(path).expect(404);
    await request(app.getHttpServer()).get(`${path}?exp=${future}`).expect(404);
    await request(app.getHttpServer()).get(`${path}?exp=${future}&sig=${'0'.repeat(64)}`).expect(404);
    await request(app.getHttpServer()).get(`${path}?exp=1&sig=${'0'.repeat(64)}`).expect(404);
  });

  it('answers 401 to anonymous requests on every other route, the 3D map data included', async () => {
    const open: string[] = [];
    for (const route of routes.filter((item) => (item.policy as { kind: string }).kind !== 'public')) {
      const call = (request(app.getHttpServer()) as unknown as Record<string, (path: string) => request.Test>)[route.method.toLowerCase()](route.path);
      const response = await call;
      if (response.status !== 401) open.push(`${route.method} ${route.path} → ${response.status}`);
    }
    expect(open).toEqual([]);
    await request(app.getHttpServer()).get('/api/v1/map/assets.geojson?bbox=37.14,36.18,37.2,36.22').expect(401);
    await request(app.getHttpServer()).get('/api/v1/networks/geojson?bbox=37.14,36.18,37.2,36.22').expect(401);
  });
});
