/**
 * The export options sheet: only the content the person may export, a size estimate with a warning for a large
 * file, the request the API documents (MSW checks every body against the OpenAPI spec), progress, then downloads.
 * Arabic and English.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ExportDialog, { type ExportKind } from '@/components/console/reports/ExportDialog';
import { translate } from '@/i18n/translate';
import type { Language } from '@/i18n/registry';
import { route } from '../support/api';
import { userFor } from '../support/fixtures';
import { renderSignedIn } from '../support/render';
import { server } from '../support/server';
import { rolePermissions } from '../support/roles';

const JOB = '3f1a2b4c-5d6e-4f70-8192-a3b4c5d6e7f8';
type Job = { status: string; progress: number; stage: string; files: { name: string; bytes: number; type: string }[]; summary: unknown };

function setup(
  options: {
    language?: Language;
    role?: string;
    permissions?: string[];
    kind?: ExportKind;
    large?: boolean;
    view?: [number, number, number, number];
    switchable?: boolean;
  } = {},
) {
  const language = options.language ?? 'en';
  const permissions = options.permissions ?? rolePermissions()[options.role ?? 'director'];
  const sent: { path: string; body: unknown }[] = [];
  let job: Job = { status: 'running', progress: 0.4, stage: 'buildings', files: [], summary: null };
  server.use(
    route('get', '/neighborhoods', () => [{ id: 'n1', name: 'القلعة' }]),
    route('post', '/exports/estimate', ({ body }) => {
      sent.push({ path: '/exports/estimate', body });
      return {
        buildings: 16016,
        roads: 810,
        segments: 17886,
        towers: 16,
        estimatedBytes: options.large ? 71_100_000 : 4_200_000,
        large: Boolean(options.large),
      };
    }),
    route('post', '/exports', ({ body }) => {
      sent.push({ path: '/exports', body });
      return {
        id: JOB,
        kind: 'model',
        format: 'glb',
        status: 'queued',
        progress: 0,
        stage: 'queued',
        files: [],
        error: null,
        createdAt: '',
        finishedAt: null,
        expiresAt: null,
        summary: null,
      };
    }),
    route('get', '/exports/{id}', () => ({ id: JOB, kind: 'model', format: 'glb', error: null, createdAt: '', finishedAt: null, expiresAt: null, ...job })),
  );
  const download = vi.fn(async () => {});
  const onClose = vi.fn();
  const rendered = renderSignedIn(language, userFor(options.role ?? 'director'), (request) => (
    <ExportDialog
      open
      kind={options.kind ?? 'model'}
      switchable={options.switchable}
      onClose={onClose}
      request={request}
      download={download}
      can={(permission) => permissions.includes(permission)}
      view={options.view}
    />
  ));
  return { ...rendered, sent, download, onClose, finish: (value: Partial<Job>) => (job = { ...job, ...value }), language };
}

const label = (language: Language, key: Parameters<typeof translate>[1]) => translate(language, key);

describe('ExportDialog', () => {
  it('offers every layer to a director, warns that networks are sample data, and starts a GLB at 2 m', async () => {
    const { user, sent } = setup();
    expect(screen.getByText(label('en', 'exports.sampleNote'))).toBeInTheDocument();
    for (const layer of ['buildings', 'ground', 'green', 'roads', 'citadel', 'mosque', 'networks', 'towers'] as const)
      expect(screen.getByRole('checkbox', { name: label('en', `exports.layer.${layer}`) })).toBeChecked();
    await waitFor(() => expect(sent.some((s) => s.path === '/exports/estimate')).toBe(true));
    await user.click(screen.getByRole('button', { name: label('en', 'exports.start') }));
    await waitFor(() => expect(sent.some((s) => s.path === '/exports')).toBe(true));
    expect(sent.find((s) => s.path === '/exports')!.body).toEqual({
      kind: 'model',
      format: 'glb',
      area: 'all',
      layers: ['buildings', 'ground', 'green', 'roads', 'citadel', 'mosque', 'networks', 'towers'],
      resolution: 2,
      damageColors: true,
      includePending: false,
    });
  });

  it('warns before a large export (the 1 m whole city)', async () => {
    const { user } = setup({ large: true });
    await user.click(screen.getByRole('radio', { name: label('en', 'scene.resolution.fine') }));
    expect(await screen.findByText(translate('en', 'exports.large', { size: translate('en', 'exports.size.mb', { value: '71.1' }) }))).toBeInTheDocument();
  });

  it('a utility company sees only its own content: no buildings, roads or towers', () => {
    setup({ permissions: [...rolePermissions().water_company, 'export'], role: 'water_company', kind: 'osm' });
    expect(screen.queryByRole('checkbox', { name: label('en', 'exports.layer.buildings') })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: label('en', 'exports.layer.roads') })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: label('en', 'exports.layer.towers') })).toBeNull();
    expect(screen.getByRole('checkbox', { name: label('en', 'exports.layer.networks') })).toBeChecked();
    // OSM is XML only (no .osm.pbf), and says why.
    expect(screen.getByText(label('en', 'exports.osm.pbfNote'))).toBeInTheDocument();
  });

  it('submitted values are offered to approvers only', () => {
    setup({ role: 'director' });
    expect(screen.getByRole('radio', { name: label('en', 'exports.values.pending') })).toBeInTheDocument();
  });

  it('no pending choice without assessments.approve', () => {
    setup({ permissions: ['export', 'buildings.view', 'roads.view', 'networks.view', 'utilities.all', 'areas.all'] });
    expect(screen.queryByRole('radio', { name: label('en', 'exports.values.pending') })).toBeNull();
  });

  it('from the map: the current view is the default area and is sent as a bbox; the OSM file can be chosen instead', async () => {
    const { user, sent } = setup({ view: [37.15, 36.19, 37.16, 36.2], switchable: true });
    expect(screen.getByRole('radio', { name: label('en', 'exports.area.view') })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: label('en', 'exports.osm.title') }));
    expect(screen.queryByRole('checkbox', { name: label('en', 'exports.layer.ground') })).toBeNull();
    await user.click(screen.getByRole('button', { name: label('en', 'exports.start') }));
    await waitFor(() => expect(sent.some((s) => s.path === '/exports')).toBe(true));
    expect(sent.find((s) => s.path === '/exports')!.body).toMatchObject({
      kind: 'osm',
      format: 'osm',
      area: 'bbox',
      bbox: '37.150000,36.190000,37.160000,36.200000',
    });
  });

  it('shows progress, then the files with their sizes; downloads the chosen file', async () => {
    const { user, download, finish } = setup();
    await user.click(screen.getByRole('button', { name: label('en', 'exports.start') }));
    expect(await screen.findByRole('progressbar', { name: label('en', 'exports.progress') })).toBeInTheDocument();
    finish({
      status: 'ready',
      progress: 1,
      stage: 'writing',
      files: [
        { name: 'aleppo-map-2026-12-19.glb', bytes: 54_700_000, type: 'model/gltf-binary' },
        { name: 'aleppo-map-2026-12-19.placement.json', bytes: 1200, type: 'application/json' },
      ],
      summary: { skipped: [{ layer: 'citadel', reason: 'licence' }] },
    });
    const ready = await screen.findByText(label('en', 'exports.status.ready'), undefined, { timeout: 3000 });
    const section = ready.closest('section')!;
    expect(within(section).getByText(translate('en', 'exports.size.mb', { value: '54.7' }))).toBeInTheDocument();
    expect(within(section).getByText(translate('en', 'exports.skipped', { list: label('en', 'exports.layer.citadel') }))).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: translate('en', 'exports.download', { name: 'aleppo-map-2026-12-19.glb' }) }));
    expect(download).toHaveBeenCalledWith(`/exports/${JOB}/files/aleppo-map-2026-12-19.glb`, 'aleppo-map-2026-12-19.glb');
  });

  it('in Arabic: labels and the estimate in Arabic, with Latin digits (the project rule, src/i18n/format.ts)', async () => {
    setup({ language: 'ar' });
    expect(screen.getByRole('heading', { name: label('ar', 'exports.dialog.modelTitle') })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: label('ar', 'exports.layer.buildings') })).toBeInTheDocument();
    const estimate = await screen.findByText((text) => text.startsWith('نحو'));
    expect(estimate.textContent).toContain('16,016');
    expect(estimate.textContent).not.toMatch(new RegExp(`[${String.fromCodePoint(0x660)}-${String.fromCodePoint(0x669)}]`));
  });
});
