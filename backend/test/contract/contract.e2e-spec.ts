/**
 * HTTP contract of every route, as the system administrator (who passes every guard), on the test database:
 *   400  every route with a request body refuses an unknown field (and multipart routes refuse a missing file);
 *   404  every route with an id in its path answers 404 for an unknown id (writes get a valid body, built from the
 *        OpenAPI schema, so it is the id and not the body that is refused);
 *   200  every GET route answers 2xx with real ids, and the shape of its JSON (keys and value types, two levels deep)
 *        matches the committed snapshot (__snapshots__/contract.e2e-spec.ts.snap; update with -u after a deliberate change).
 * The 401 contract is in app.e2e-spec.ts, the 403 contract in rbac/rbac.e2e-spec.ts.
 */
import { resolve } from 'node:path';
import type { OpenAPIObject } from '@nestjs/swagger';
import { createTestApp, bearer, ZERO_ID, type TestApp } from '../support/app.js';
import { concrete, discoverRoutes, type Route } from '../support/routes.js';
import { openApiDocument } from '../../src/app.setup.js';
import { exampleBody } from './example-body.js';
import { ExportsService } from '../../src/exports/exports.service.js';
import { GET_QUERY, NOT_FOUND_EXCEPTIONS, NO_BODY_400 } from './contract-table.js';

const PHOTO = resolve(import.meta.dirname, '../fixtures/photos/building-partial-1.jpg');
const openApiPath = (path: string) => path.replace(/:([a-zA-Z]+)/g, '{$1}');

/** The shape of a JSON value: keys and value types, `depth` levels deep; arrays by their first element. */
function shape(value: unknown, depth = 2): unknown {
  if (value === null) return 'null';
  if (Array.isArray(value)) return value.length ? [shape(value[0], depth)] : [];
  if (typeof value === 'object') {
    if (depth === 0) return 'object';
    return Object.fromEntries(
      Object.keys(value as object)
        .sort()
        .map((key) => [key, shape((value as Record<string, unknown>)[key], depth - 1)]),
    );
  }
  return typeof value;
}

describe('HTTP contract of every route', () => {
  let t: TestApp;
  let routes: Route[];
  let doc: OpenAPIObject;
  let admin: Record<string, string>;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
    routes = discoverRoutes(t.app);
    doc = await openApiDocument(t.app);
    admin = bearer(await t.token('system_admin'));
    const p = t.prisma;
    const building = await p.building.findFirstOrThrow({ where: { deletedAt: null, district: 'القلعة' }, orderBy: { id: 'asc' } });
    const field = bearer(await t.token('field_engineer'));
    const created = await t
      .http()
      .post('/api/v1/assessments')
      .set(field)
      .send({ entityType: 'building', entityId: building.id, changes: { damagePercent: 30 }, submit: true });
    if (created.status !== 201) throw new Error(`could not create the contract assessment: ${created.status} ${JSON.stringify(created.body)}`);
    Object.assign(ids, {
      building: building.id,
      buildingExternal: building.externalId ?? '',
      road: (await p.road.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { id: 'asc' } })).id,
      roadExternal: (await p.road.findFirstOrThrow({ where: { deletedAt: null, externalId: { not: null } }, orderBy: { id: 'asc' } })).externalId ?? '',
      network: (await p.utilityNetwork.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { id: 'asc' } })).id,
      node: (await p.networkNode.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { id: 'asc' } })).id,
      segment: (await p.networkSegment.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { id: 'asc' } })).id,
      tower: (await p.telecomTower.findFirstOrThrow({ where: { deletedAt: null }, orderBy: { id: 'asc' } })).id,
      assessment: created.body.id as string,
    });
    // A finished export (a small OSM file), for GET /exports/:id and its file.
    const exported = await t
      .http()
      .post('/api/v1/exports')
      .set(admin)
      .send({ kind: 'osm', format: 'osm', area: 'district', district: 'القلعة', layers: ['roads'] });
    if (exported.status !== 202) throw new Error(`could not start the contract export: ${exported.status} ${JSON.stringify(exported.body)}`);
    const job = await t.app.get(ExportsService).settled(exported.body.id as string);
    Object.assign(ids, { exportJob: job!.id, exportFile: job!.files[0].name });
  });
  afterAll(async () => t?.close());

  const idsFor = (route: Route): Record<string, string> => {
    const p = route.path;
    if (p.includes('/exports/')) return { id: ids.exportJob, name: ids.exportFile };
    const id = p.includes('/assessments/')
      ? ids.assessment
      : p.includes('/roads/')
        ? ids.road
        : p.includes('/network-nodes/')
          ? ids.node
          : p.includes('/network-segments/')
            ? ids.segment
            : p.includes('/networks/') && p.includes('/assets/')
              ? ids.network
              : p.includes('/towers/')
                ? ids.tower
                : ids.building;
    return { id, nodeId: ids.node };
  };

  it('refuses an unknown body field with 400 on every route that takes a body', async () => {
    const wrong: string[] = [];
    for (const route of routes.filter((item) => item.policy?.kind !== 'public' && item.method !== 'GET' && item.method !== 'DELETE')) {
      const operation = doc.paths[openApiPath(route.path)]?.[route.method.toLowerCase() as 'post'];
      if (!operation?.requestBody && !NO_BODY_400.has(route.key)) continue;
      const multipart = Boolean((operation?.requestBody as { content?: Record<string, unknown> } | undefined)?.content?.['multipart/form-data']);
      const call = t
        .http()
        [route.method.toLowerCase() as 'post'](concrete(route.path, idsFor(route)))
        .set(admin);
      const response = multipart ? await call : await call.send({ __contractProbe: true });
      if (response.status !== 400 || typeof response.body?.message === 'undefined') wrong.push(`${route.key} → ${response.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('answers 404 for an unknown id on every route with an id in its path', async () => {
    const wrong: string[] = [];
    for (const route of routes.filter((item) => /:(id|nodeId)\b/.test(item.path) && item.policy?.kind !== 'public')) {
      if (route.key in NOT_FOUND_EXCEPTIONS) continue;
      const operation = doc.paths[openApiPath(route.path)]?.[route.method.toLowerCase() as 'post'];
      let call = t
        .http()
        [route.method.toLowerCase() as 'post'](concrete(route.path, {}, ZERO_ID) + (GET_QUERY[route.key] ?? ''))
        .set(admin);
      const content = (operation?.requestBody as { content?: Record<string, unknown> } | undefined)?.content;
      if (content?.['multipart/form-data']) call = call.attach(route.path.endsWith('/logo') ? 'logo' : 'photo', PHOTO, 'probe.jpg');
      else {
        const body = operation?.requestBody ? exampleBody(doc, operation.requestBody) : undefined;
        if (body !== undefined) call = call.send(body as object);
      }
      const response = await call;
      if (response.status !== 404) wrong.push(`${route.key} → ${response.status} ${JSON.stringify(response.body?.message ?? '').slice(0, 160)}`);
    }
    expect(wrong).toEqual([]);
  });

  it('answers 2xx on every GET route with real ids, in the committed shape', async () => {
    const shapes: Record<string, unknown> = {};
    const wrong: string[] = [];
    for (const route of routes.filter((item) => item.method === 'GET' && item.policy?.kind !== 'public')) {
      const query = (GET_QUERY[route.key] ?? '')
        .replace('{externalId}', encodeURIComponent(ids.buildingExternal))
        .replace('{roadExternalId}', encodeURIComponent(ids.roadExternal));
      const response = await t
        .http()
        .get(concrete(route.path, idsFor(route)) + query)
        .set(admin);
      if (response.status < 200 || response.status >= 300) {
        wrong.push(`${route.key} → ${response.status} ${JSON.stringify(response.body?.message ?? '').slice(0, 160)}`);
        continue;
      }
      const type = String(response.headers['content-type'] ?? '');
      shapes[route.key] = type.includes('json') ? shape(response.body) : type.split(';')[0];
    }
    expect(wrong).toEqual([]);
    expect(shapes).toMatchSnapshot();
  });
});
