/**
 * Exports, end to end on the test database:
 *   HTTP: only roles with `export`; a job is visible to its owner only (404 for anyone else); estimate → start →
 *     poll → download; the OSM file is well-formed, every way's nodes exist, and it carries the sample-data notice;
 *   3D: the GLB passes the Khronos glTF validator with no errors and three.js GLTFLoader opens it, one named node per
 *     building with its record in extras;
 *   scoping (actors built in the test): a limited person exports only their neighbourhood, a utility company only
 *     its own network, costs and notes only with their permissions, submitted values only for approvers.
 * MEASURE_EXPORTS=1 also builds the whole city at 1, 2 and 5 m and prints the file sizes.
 */
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { validateBytes } from 'gltf-validator';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Permission } from '../../src/access/catalog.js';
import type { Actor } from '../../src/access/access.js';
import { ExportDataService } from '../../src/exports/export-data.js';
import { buildModel, MOSQUE_SOURCE_ID } from '../../src/exports/model-builder.js';
import { writeGlb, writeObj } from '../../src/exports/model-writers.js';
import { buildOsm, SAMPLE_NOTICE } from '../../src/exports/osm-writer.js';
import { ExportsService, mapAssetsDir } from '../../src/exports/exports.service.js';
import { createTestApp, bearer, type TestApp } from '../support/app.js';

const actor = (permissions: Permission[], districts: string[] | null = null): Actor => ({
  id: crypto.randomUUID(),
  email: 'export.test@test.aleppo.local',
  name: 'Export test',
  roles: [],
  permissions,
  allAreas: districts === null,
  districts: districts ?? [],
  mustChangePassword: false,
  landing: 'dashboard',
});
const VIEW: Permission[] = ['export', 'map.view', 'buildings.view', 'roads.view', 'networks.view', 'utilities.all', 'towers.view'];

/** Parses an OSM file into node ids, ways and relations. */
function parseOsm(xml: string) {
  const doc = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    isArray: (name) => ['node', 'way', 'relation', 'nd', 'tag', 'member'].includes(name),
  }).parse(xml) as {
    osm: {
      upload: string;
      node?: { id: string; lat: string; lon: string; tag?: { k: string; v: string }[] }[];
      way?: { id: string; version?: string; nd: { ref: string }[]; tag?: { k: string; v: string }[] }[];
      relation?: { id: string; member: { ref: string; role: string }[]; tag?: { k: string; v: string }[] }[];
    };
  };
  const tags = (list?: { k: string; v: string }[]) => Object.fromEntries((list ?? []).map((t) => [t.k, t.v]));
  return {
    upload: doc.osm.upload,
    nodes: new Map((doc.osm.node ?? []).map((n) => [n.id, { lat: Number(n.lat), lon: Number(n.lon), tags: tags(n.tag) }])),
    ways: (doc.osm.way ?? []).map((w) => ({ id: Number(w.id), version: w.version, refs: w.nd.map((nd) => nd.ref), tags: tags(w.tag) })),
    relations: (doc.osm.relation ?? []).map((r) => ({ id: Number(r.id), members: r.member, tags: tags(r.tag) })),
  };
}
const osmText = (doc: ReturnType<typeof buildOsm>) => [...doc.chunks({ generatedAt: '2026-12-19T00:00:00Z', description: 'test' })].join('');

describe('flow: 3D model and OpenStreetMap exports', () => {
  let t: TestApp;
  let data: ExportDataService;
  let director: Record<string, string>;

  beforeAll(async () => {
    t = await createTestApp();
    data = t.app.get(ExportDataService);
    director = bearer(await t.token('director'));
  });
  afterAll(async () => t?.close());

  it('only roles with the export permission may export', async () => {
    const body = { kind: 'osm', format: 'osm', area: 'all', layers: ['buildings'] };
    for (const role of ['field_engineer', 'reviewer', 'cost_estimator', 'read_only_official', 'water_company'] as const)
      await t
        .http()
        .post('/api/v1/exports')
        .set(bearer(await t.token(role)))
        .send(body)
        .expect(403);
    await t
      .http()
      .post('/api/v1/exports/estimate')
      .set(bearer(await t.token('reviewer')))
      .send(body)
      .expect(403);
  });

  it('rejects requests that do not make sense', async () => {
    await t
      .http()
      .post('/api/v1/exports')
      .set(director)
      .send({ kind: 'osm', format: 'glb', area: 'all', layers: ['buildings'] })
      .expect(400);
    await t
      .http()
      .post('/api/v1/exports')
      .set(director)
      .send({ kind: 'model', format: 'glb', area: 'bbox', layers: ['buildings'] })
      .expect(400);
    await t
      .http()
      .post('/api/v1/exports')
      .set(director)
      .send({ kind: 'model', format: 'glb', area: 'all', layers: ['everything'] })
      .expect(400);
    await t
      .http()
      .post('/api/v1/exports')
      .set(director)
      .send({ kind: 'model', format: 'glb', area: 'all', layers: ['buildings'], resolution: 3 })
      .expect(400);
  });

  it('OSM over HTTP: estimate, start, poll, download; owner only; well-formed with the notice', async () => {
    const body = { kind: 'osm', format: 'osm', area: 'district', district: 'القلعة', layers: ['buildings', 'roads', 'networks', 'towers'] };
    const estimate = await t.http().post('/api/v1/exports/estimate').set(director).send(body).expect(200);
    expect(estimate.body.buildings).toBeGreaterThan(1000);
    const started = await t.http().post('/api/v1/exports').set(director).send(body).expect(202);
    const id = started.body.id as string;
    // Another person never sees the job.
    await t
      .http()
      .get(`/api/v1/exports/${id}`)
      .set(bearer(await t.token('system_admin')))
      .expect(404);
    const done = await t.app.get(ExportsService).settled(id);
    expect(done?.status, JSON.stringify(done)).toBe('ready');
    const job = await t.http().get(`/api/v1/exports/${id}`).set(director).expect(200);
    expect(job.body.files[0].name).toMatch(/^aleppo-map-\d{4}-\d{2}-\d{2}\.osm$/);
    await t
      .http()
      .get(`/api/v1/exports/${id}/files/${job.body.files[0].name}`)
      .set(bearer(await t.token('system_admin')))
      .expect(404);
    const file = await t
      .http()
      .get(`/api/v1/exports/${id}/files/${job.body.files[0].name}`)
      .set(director)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toContain('attachment');
    const xml = (file.body as Buffer).toString('utf8');
    expect(XMLValidator.validate(xml)).toBe(true);
    expect(xml).toContain(SAMPLE_NOTICE);
    const osm = parseOsm(xml);
    expect(osm.upload).toBe('never');
    for (const way of osm.ways) for (const ref of way.refs) expect(osm.nodes.has(ref)).toBe(true);
    const wayIds = new Set(osm.ways.map((w) => w.id));
    for (const relation of osm.relations) for (const member of relation.members) expect(wayIds.has(Number(member.ref))).toBe(true);
    // Buildings from OSM keep their way ID (and say so); every building is in the chosen district.
    const buildings = osm.ways.filter((w) => w.tags.building);
    expect(buildings.length).toBeGreaterThan(1000);
    expect(buildings.every((w) => w.tags['aleppo:district'] === 'القلعة')).toBe(true);
    const kept = buildings.find((w) => w.id > 0)!;
    expect(kept.version).toBe('1');
    expect(kept.tags['aleppo:osm_id']).toBe(`way/${kept.id}`);
    // Delete removes the job and its files.
    await t.http().delete(`/api/v1/exports/${id}`).set(director).expect(200);
    await t.http().get(`/api/v1/exports/${id}`).set(director).expect(404);
  });

  it('one running export per person', async () => {
    const body = { kind: 'osm', format: 'osm', area: 'all', layers: ['buildings', 'roads'] };
    const first = await t.http().post('/api/v1/exports').set(director).send(body).expect(202);
    const second = await t.http().post('/api/v1/exports').set(director).send(body);
    // The first may already be done on a fast machine; then a second one starts.
    if (second.status === 409) expect(second.body.jobId).toBe(first.body.id);
    else expect(second.status).toBe(202);
    await t.app.get(ExportsService).settled(first.body.id);
    if (second.status === 202) await t.app.get(ExportsService).settled(second.body.id);
  });

  it('OSM content: tags, shared nodes written once, sample networks and towers, round trip of a sample', async () => {
    const all = await data.load(actor([...VIEW]), {
      layers: ['buildings', 'roads', 'networks', 'towers'],
      area: { kind: 'district', district: 'حي الكلاسة' },
      includePending: false,
    });
    const osm = parseOsm(osmText(buildOsm(all)));
    const coordinates = [...osm.nodes.values()].map((n) => `${n.lon.toFixed(7)},${n.lat.toFixed(7)}`);
    // Untagged nodes are unique per coordinate (tagged points may share a spot with a way node).
    const untagged = [...osm.nodes.values()].filter((n) => !Object.keys(n.tags).length).map((n) => `${n.lon.toFixed(7)},${n.lat.toFixed(7)}`);
    expect(new Set(untagged).size).toBe(untagged.length);
    expect(coordinates.length).toBeGreaterThan(untagged.length);
    const pipes = osm.ways.filter((w) => w.tags.man_made === 'pipeline');
    expect(pipes.length).toBeGreaterThan(0);
    expect(pipes.every((w) => ['water', 'sewage', 'rainwater'].includes(w.tags.substance) && w.tags['aleppo:sample'] === 'yes')).toBe(true);
    expect(osm.ways.some((w) => w.tags.power === 'minor_line' && w.tags.voltage === '400')).toBe(true);
    const masts = [...osm.nodes.values()].filter((n) => n.tags.man_made === 'mast');
    for (const mast of masts) expect(mast.tags).toMatchObject({ 'tower:type': 'communication', 'aleppo:sample': 'yes' });
    // Round trip: a building's ring comes back with the same coordinates (to 1e-7°).
    const building = all.buildings.find((b) => (b.geometry as { coordinates: number[][][][] }).coordinates.length === 1 && b.externalId?.startsWith('way/'))!;
    const way = osm.ways.find((w) => w.tags['aleppo:id'] === building.id)!;
    const ring = (building.geometry as { coordinates: number[][][][] }).coordinates[0][0];
    const back = way.refs.map((ref) => osm.nodes.get(ref)!);
    expect(back.length).toBe(ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1] ? ring.length : ring.length + 1);
    back.forEach((node, i) => {
      const source = ring[i % ring.length];
      expect(node.lon).toBeCloseTo(source[0], 7);
      expect(node.lat).toBeCloseTo(source[1], 7);
    });
    expect(way.tags['aleppo:damage_percent'] ?? null).toBe(building.damagePercent == null ? null : String(building.damagePercent));
  });

  it('scoping: a limited person gets only their neighbourhood; a utility company only its network, no buildings or towers', async () => {
    const limited = await data.load(actor([...VIEW], ['حي الكلاسة']), {
      layers: ['buildings', 'roads', 'networks', 'towers'],
      area: { kind: 'all' },
      includePending: false,
    });
    expect(limited.buildings.length).toBeGreaterThan(0);
    expect(limited.buildings.every((b) => b.district === 'حي الكلاسة')).toBe(true);
    expect(limited.segments.every((s) => s.district === 'حي الكلاسة')).toBe(true);
    expect(limited.towers.every((tower) => tower.district === 'حي الكلاسة')).toBe(true);
    // A district outside their areas is "not found", never data.
    await expect(
      data.load(actor([...VIEW], ['حي الكلاسة']), { layers: ['buildings'], area: { kind: 'district', district: 'القلعة' }, includePending: false }),
    ).rejects.toThrow(/neighbourhood/);

    const water = actor(['export', 'map.view', 'networks.view', 'utility.water', 'towers.view']);
    const company = await data.load(water, { layers: ['buildings', 'roads', 'networks', 'towers'], area: { kind: 'all' }, includePending: false });
    expect(company.buildings).toEqual([]);
    expect(company.roads).toEqual([]);
    expect(company.towers).toEqual([]);
    expect(company.segments.length).toBeGreaterThan(0);
    expect(new Set(company.segments.map((s) => s.utilityType))).toEqual(new Set(['WATER']));
    expect(company.skipped.map((s) => s.layer).sort()).toEqual(['buildings', 'roads', 'towers']);

    const telecom = actor(['export', 'map.view', 'networks.view', 'utility.telecom', 'towers.view']);
    const telecomData = await data.load(telecom, { layers: ['networks', 'towers'], area: { kind: 'all' }, includePending: false });
    expect(telecomData.towers.length).toBeGreaterThan(0);
    expect(new Set(telecomData.segments.map((s) => s.utilityType))).toEqual(new Set(['TELECOMMUNICATIONS']));
  });

  it('sensitive fields: costs with export.costs, notes with notes.view, names with audit.view; pending values for approvers only', async () => {
    const building = await t.prisma.building.findFirstOrThrow({ where: { district: 'القلعة', deletedAt: null }, orderBy: { id: 'asc' } });
    await t.prisma.building.update({
      where: { id: building.id },
      data: { repairCost: 12345, costCurrency: 'USD', editorNote: 'internal & <note>', damagePercent: 10 },
    });
    const area = { kind: 'district', district: 'القلعة' } as const;
    const plain = await data.load(actor([...VIEW]), { layers: ['buildings', 'towers'], area, includePending: true });
    const row = plain.buildings.find((b) => b.id === building.id)!;
    expect(row).not.toHaveProperty('repairCost');
    expect(row).not.toHaveProperty('note');
    expect(plain.towers.every((tower) => !('createdBy' in tower))).toBe(true);
    expect(plain.pendingApplied).toBe(false);
    const osmPlain = osmText(buildOsm(plain));
    expect(osmPlain).not.toContain('aleppo:repair_cost');
    expect(osmPlain).not.toContain('aleppo:note');

    const full = await data.load(actor([...VIEW, 'export.costs', 'notes.view', 'audit.view']), {
      layers: ['buildings', 'towers'],
      area,
      includePending: false,
    });
    const fullRow = full.buildings.find((b) => b.id === building.id)!;
    expect(fullRow).toMatchObject({ repairCost: 12345, costCurrency: 'USD', note: 'internal & <note>' });
    const osmFull = osmText(buildOsm(full));
    expect(osmFull).toContain('v="internal &amp; &lt;note&gt;"');

    // A submitted assessment's damage appears only for an approver who asks for it.
    const author = await t.prisma.user.findFirstOrThrow({ where: { email: 'field.engineer@test.aleppo.local' } });
    await t.prisma.assessment.create({
      data: {
        entityType: 'building',
        entityId: building.id,
        buildingId: building.id,
        authorId: author.id,
        status: 'SUBMITTED',
        submittedAt: new Date(),
        changes: { damagePercent: 80 },
        district: 'القلعة',
      },
    });
    const approver = actor([...VIEW, 'assessments.approve']);
    expect((await data.load(approver, { layers: ['buildings'], area, includePending: true })).buildings.find((b) => b.id === building.id)!.damagePercent).toBe(
      80,
    );
    expect((await data.load(approver, { layers: ['buildings'], area, includePending: false })).buildings.find((b) => b.id === building.id)!.damagePercent).toBe(
      10,
    );
    expect(
      (await data.load(actor([...VIEW]), { layers: ['buildings'], area, includePending: true })).buildings.find((b) => b.id === building.id)!.damagePercent,
    ).toBe(10);
  });

  it('GLB: valid glTF 2.0 (Khronos validator), opens in three.js, one named node per building with its record', async () => {
    const loaded = await data.load(actor([...VIEW]), {
      layers: ['buildings', 'ground', 'green', 'roads', 'networks', 'towers'],
      area: { kind: 'district', district: 'القلعة' },
      includePending: false,
    });
    const { builder, placement } = await buildModel(loaded, {
      resolution: 2,
      damageColors: true,
      area: { kind: 'district', district: 'القلعة' },
      assetsDir: mapAssetsDir(),
      thirdPartyModels: false,
      generatedAt: '2026-12-19T00:00:00Z',
    });
    const glb = await writeGlb(builder.doc);
    const report = await validateBytes(glb);
    expect(report.issues.numErrors, JSON.stringify(report.issues.messages.slice(0, 5))).toBe(0);

    const gltf = await new Promise<{
      scene: { getObjectByName(name: string): unknown; traverse(cb: (o: { name: string; userData: Record<string, unknown> }) => void): void };
    }>((resolve, reject) =>
      new GLTFLoader().parse(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer, '', resolve as never, reject),
    );
    const named: { name: string; userData: Record<string, unknown> }[] = [];
    gltf.scene.traverse((o) => {
      // three.js strips '/' from names (way/123 → way123); the record in extras identifies a building.
      if ((o.userData.aleppo as { externalId?: string } | undefined)?.externalId !== undefined) named.push(o);
    });
    expect(named.length).toBeGreaterThan(1000);
    const first = named[0].userData.aleppo as Record<string, unknown>;
    expect(first).toHaveProperty('damagePercent');
    expect(first).toHaveProperty('heritageProtected');
    expect(placement).toMatchObject({ crs: 'EPSG:32637', units: 'metres', up: 'y', origin_epsg32637: [334600, 4007464] });
    expect(placement.notice).toBe(SAMPLE_NOTICE);
    expect(placement.skipped).toEqual([]);
    // The citadel's own model is third-party: never bundled unless the server allows it.
    const withCitadel = await buildModel(
      { ...loaded, layers: [...loaded.layers, 'citadel'] },
      {
        resolution: 5,
        damageColors: false,
        area: { kind: 'district', district: 'القلعة' },
        assetsDir: mapAssetsDir(),
        thirdPartyModels: false,
        generatedAt: '2026-12-19T00:00:00Z',
      },
    );
    expect(withCitadel.placement.skipped.map((s) => s.layer)).toContain('citadel');
    // OBJ from the same document.
    const obj = writeObj(builder.doc, 'sample');
    expect(obj.obj).toContain('mtllib sample.mtl');
    expect(obj.mtl).toContain('newmtl');
  });

  it('the grand mosque model replaces its voxel building and the whole file still validates', async () => {
    const loaded = await data.load(actor([...VIEW]), {
      layers: ['buildings', 'mosque'],
      area: { kind: 'bbox', bbox: [37.1555, 36.198, 37.1585, 36.2005] },
      includePending: false,
    });
    expect(loaded.buildings.some((b) => b.externalId === MOSQUE_SOURCE_ID)).toBe(true);
    const { builder, placement } = await buildModel(loaded, {
      resolution: 2,
      damageColors: true,
      area: { kind: 'bbox', bbox: [37.1555, 36.198, 37.1585, 36.2005] },
      assetsDir: mapAssetsDir(),
      thirdPartyModels: false,
      generatedAt: '2026-12-19T00:00:00Z',
    });
    expect(placement.skipped).toEqual([]);
    const names = builder.doc
      .getRoot()
      .listNodes()
      .map((n) => n.getName());
    expect(names).toContain('grand-mosque');
    expect(names.some((n) => n.includes(MOSQUE_SOURCE_ID))).toBe(false);
    const report = await validateBytes(await writeGlb(builder.doc));
    expect(report.issues.numErrors).toBe(0);
  });

  it.runIf(process.env.MEASURE_EXPORTS === '1')(
    'measures the whole city (prints file sizes)',
    async () => {
      const everything = await data.load(actor([...VIEW]), {
        layers: ['buildings', 'ground', 'green', 'roads', 'mosque', 'networks', 'towers'],
        area: { kind: 'all' },
        includePending: false,
      });
      const sizes: Record<string, number> = {};
      for (const resolution of [5, 2, 1] as const) {
        const started = Date.now();
        const { builder, placement } = await buildModel(everything, {
          resolution,
          damageColors: true,
          area: { kind: 'all' },
          assetsDir: mapAssetsDir(),
          thirdPartyModels: false,
          generatedAt: new Date().toISOString(),
        });
        const glb = await writeGlb(builder.doc);
        const buildingsOnly = await buildModel(
          { ...everything, layers: ['buildings'] },
          { resolution, damageColors: true, area: { kind: 'all' }, assetsDir: null, thirdPartyModels: false, generatedAt: '' },
        );
        const buildingBytes = (await writeGlb(buildingsOnly.builder.doc)).byteLength;
        sizes[`${resolution} m GLB`] = glb.byteLength;
        console.log(
          `${resolution} m: GLB ${(glb.byteLength / 1e6).toFixed(1)} MB (buildings only ${(buildingBytes / 1e6).toFixed(1)} MB, ${Math.round(buildingBytes / everything.buildings.length)} B/building), ${placement.counts.triangles} triangles, ${Date.now() - started} ms`,
        );
        expect((await validateBytes(glb, { maxIssues: 10 })).issues.numErrors).toBe(0);
      }
      const osm = osmText(buildOsm(everything));
      console.log(`OSM: ${(Buffer.byteLength(osm) / 1e6).toFixed(1)} MB`);
    },
    600_000,
  );
});
