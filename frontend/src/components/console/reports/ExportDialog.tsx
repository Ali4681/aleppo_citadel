'use client';
/**
 * Options for a 3D model or OpenStreetMap export, shared by Reports & exports and the 3D map's Export button.
 * The API builds the file in the background (POST /exports); this sheet shows the size estimate first (with a warning
 * for a large file such as the 1 m whole city), then the progress, then the download links. Only the content the
 * person may export is offered; the API checks every choice again. A running export survives closing the sheet: its
 * ID is kept for the tab (sessionStorage) and picked up when the sheet opens again.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Dialog from '../../admin/Dialog';
import { Banner, Icon, button } from '../ui';
import { Select } from '../Select';
import type { Request } from '../session';
import styles from './ExportDialog.module.css';
import { useI18n } from '@/i18n/react';
import type { MessageKey } from '@/i18n/translate';
import { formatNumber, formatPercent } from '@/i18n/format';

export type ExportKind = 'model' | 'osm';
type Format = 'glb' | 'gltf' | 'obj' | 'osm';
type Layer = 'buildings' | 'ground' | 'green' | 'roads' | 'citadel' | 'mosque' | 'networks' | 'towers';
type Area = 'all' | 'bbox' | 'district';
type Job = {
  id: string;
  status: 'queued' | 'running' | 'ready' | 'failed' | 'cancelled';
  progress: number;
  stage: string;
  files: { name: string; bytes: number; type: string }[];
  error: string | null;
  summary: { skipped?: { layer: Layer; reason: string }[] } | null;
};
type Estimate = { buildings: number; estimatedBytes: number; large: boolean };

const MODEL_LAYERS: Layer[] = ['buildings', 'ground', 'green', 'roads', 'citadel', 'mosque', 'networks', 'towers'];
const OSM_LAYERS: Layer[] = ['buildings', 'roads', 'networks', 'towers'];
const FORMATS: Record<ExportKind, Format[]> = { model: ['glb', 'gltf', 'obj'], osm: ['osm'] };
const STAGES = new Set(['queued', 'reading', 'building', 'buildings', 'ground', 'green', 'roads', 'networks', 'towers', 'models', 'writing']);
const JOB_KEY = 'aleppo-export-job';

/** The permission each layer needs (the API enforces the same, plus utility types). */
const LAYER_NEEDS: Record<Layer, string[]> = {
  buildings: ['buildings.view'],
  ground: [],
  green: [],
  roads: ['roads.view'],
  citadel: ['buildings.view'],
  mosque: ['buildings.view'],
  networks: ['networks.view'],
  towers: ['towers.view'],
};

export type ExportDialogProps = {
  open: boolean;
  onClose: () => void;
  kind: ExportKind;
  /** Offer a choice between the 3D model and the OSM file (the 3D map's Export button). */
  switchable?: boolean;
  request: Request;
  download: (path: string, filename: string) => Promise<void>;
  can: (permission: string) => boolean;
  /** The 3D map's current view (minLon, minLat, maxLon, maxLat), which adds the "current view" area. */
  view?: [number, number, number, number] | null;
  /** The 3D map's voxel size, the default resolution. */
  resolution?: 1 | 2 | 5;
};

export function useByteSize() {
  const { t } = useI18n();
  return useCallback(
    (bytes: number) =>
      bytes >= 1e6
        ? t('exports.size.mb', { value: formatNumber(bytes / 1e6, { maximumFractionDigits: 1 }) })
        : t('exports.size.kb', { value: formatNumber(Math.max(1, Math.round(bytes / 1e3)), { maximumFractionDigits: 0 }) }),
    [t],
  );
}

export default function ExportDialog({
  open,
  onClose,
  kind: initialKind,
  switchable,
  request,
  download,
  can,
  view,
  resolution: mapResolution,
}: ExportDialogProps) {
  const [kind, setKind] = useState<ExportKind>(initialKind);
  useEffect(() => {
    if (open) setKind(initialKind);
  }, [open, initialKind]);
  const { t } = useI18n();
  const size = useByteSize();
  const ids = useId();
  const layersAllowed = useMemo(() => (kind === 'model' ? MODEL_LAYERS : OSM_LAYERS).filter((layer) => LAYER_NEEDS[layer].every((p) => can(p))), [kind, can]);
  const [format, setFormat] = useState<Format>(FORMATS[kind][0]);
  const [layers, setLayers] = useState<Set<Layer>>(() => new Set(layersAllowed));
  const [resolution, setResolution] = useState<1 | 2 | 5>(mapResolution ?? 2);
  const [damageColors, setDamageColors] = useState(true);
  const [area, setArea] = useState<Area>(view ? 'bbox' : 'all');
  const [district, setDistrict] = useState('');
  const [districts, setDistricts] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const approver = can('assessments.approve');

  // A fresh form each time the sheet opens for another kind or view.
  useEffect(() => {
    if (!open) return;
    setFormat(FORMATS[kind][0]);
    setLayers(new Set(layersAllowed));
    setArea(view ? 'bbox' : 'all');
    setResolution(mapResolution ?? 2);
    setError('');
  }, [open, kind, layersAllowed, view, mapResolution]);

  useEffect(() => {
    if (!open) return;
    request<{ name: string }[]>('/neighborhoods')
      .then((rows) => setDistricts(rows.map((row) => row.name)))
      .catch(() => setDistricts([]));
  }, [open, request]);

  const body = useMemo(
    () => ({
      kind,
      format,
      area,
      ...(area === 'bbox' && view ? { bbox: view.map((v) => v.toFixed(6)).join(',') } : {}),
      ...(area === 'district' ? { district } : {}),
      layers: [...layers],
      ...(kind === 'model' ? { resolution, damageColors } : {}),
      includePending: approver && pending,
    }),
    [kind, format, area, view, district, layers, resolution, damageColors, approver, pending],
  );
  const ready = layers.size > 0 && (area !== 'district' || district !== '') && (area !== 'bbox' || Boolean(view));

  // The size estimate, a moment after the options settle.
  useEffect(() => {
    if (!open || !ready || job) return;
    let current = true;
    setEstimating(true);
    const timer = window.setTimeout(() => {
      request<Estimate>('/exports/estimate', { method: 'POST', body: JSON.stringify(body) })
        .then((value) => current && setEstimate(value))
        .catch(() => current && setEstimate(null))
        .finally(() => current && setEstimating(false));
    }, 350);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [open, ready, job, body, request]);

  // Picks up an export still running from before the sheet was closed.
  useEffect(() => {
    if (!open || job) return;
    const saved = sessionStorage.getItem(JOB_KEY);
    if (!saved) return;
    request<Job>(`/exports/${saved}`)
      .then((value) => setJob(value))
      .catch(() => sessionStorage.removeItem(JOB_KEY));
  }, [open, job, request]);

  // Polls a running export.
  const polling = job && (job.status === 'queued' || job.status === 'running');
  const jobId = job?.id;
  useEffect(() => {
    if (!polling || !jobId) return;
    const timer = window.setInterval(() => {
      request<Job>(`/exports/${jobId}`)
        .then((value) => setJob(value))
        .catch((reason: unknown) => {
          setError(reason instanceof Error ? reason.message : t('exports.status.failed'));
          setJob(null);
          sessionStorage.removeItem(JOB_KEY);
        });
    }, 1200);
    return () => window.clearInterval(timer);
  }, [polling, jobId, request, t]);

  const start = async () => {
    setStarting(true);
    setError('');
    try {
      const started = await request<Job>('/exports', { method: 'POST', body: JSON.stringify(body) });
      sessionStorage.setItem(JOB_KEY, started.id);
      setJob(started);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('exports.error'));
    } finally {
      setStarting(false);
    }
  };
  const cancel = async () => {
    if (!job) return;
    await request(`/exports/${job.id}`, { method: 'DELETE' }).catch(() => undefined);
    sessionStorage.removeItem(JOB_KEY);
    setJob(null);
  };
  const again = () => {
    if (job && job.status !== 'queued' && job.status !== 'running') void request(`/exports/${job.id}`, { method: 'DELETE' }).catch(() => undefined);
    sessionStorage.removeItem(JOB_KEY);
    setJob(null);
  };
  const save = async (name: string) => {
    if (!job) return;
    setError('');
    try {
      await download(`/exports/${job.id}/files/${encodeURIComponent(name)}`, name);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('exports.status.failed'));
    }
  };

  const toggle = (layer: Layer, on: boolean) =>
    setLayers((old) => {
      const next = new Set(old);
      if (on) next.add(layer);
      else next.delete(layer);
      return next;
    });
  const stageLabel = (stage: string) => t(`exports.stage.${STAGES.has(stage) ? stage : 'building'}` as MessageKey);
  const skipped = job?.summary?.skipped ?? [];
  const busy = Boolean(polling) || starting;
  const title = kind === 'model' ? t('exports.dialog.modelTitle') : t('exports.dialog.osmTitle');
  const formatLabel = (value: Format) => t(`exports.format.${value}` as MessageKey);

  return (
    <Dialog open={open} onClose={onClose} title={title} eyebrow={t('exports.dialog.eyebrow')}>
      <div className={styles.sheet}>
        <Banner tone="warning">{t('exports.sampleNote')}</Banner>
        {error && (
          <Banner tone="danger" onDismiss={() => setError('')}>
            {error}
          </Banner>
        )}

        {!job ? (
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              if (ready && !busy) void start();
            }}
          >
            {switchable && (
              <fieldset className={styles.group}>
                <legend>{t('exports.kind.label')}</legend>
                <div className={styles.choices}>
                  {(['model', 'osm'] as const).map((value) => (
                    <label key={value} className={styles.choice}>
                      <input type="radio" name={`${ids}-kind`} checked={kind === value} onChange={() => setKind(value)} />
                      <span>{t(value === 'model' ? 'exports.model.title' : 'exports.osm.title')}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <fieldset className={styles.group}>
              <legend>{t('exports.format.label')}</legend>
              <div className={styles.choices}>
                {FORMATS[kind].map((value) => (
                  <label key={value} className={styles.choice}>
                    <input type="radio" name={`${ids}-format`} value={value} checked={format === value} onChange={() => setFormat(value)} />
                    <span>{formatLabel(value)}</span>
                  </label>
                ))}
              </div>
              {kind === 'osm' && <p className={styles.help}>{t('exports.osm.pbfNote')}</p>}
            </fieldset>

            <fieldset className={styles.group}>
              <legend>{t('exports.content.label')}</legend>
              <div className={styles.checks}>
                {layersAllowed.map((layer) => (
                  <label key={layer} className={styles.choice}>
                    <input type="checkbox" checked={layers.has(layer)} onChange={(event) => toggle(layer, event.target.checked)} />
                    <span>{t(`exports.layer.${layer}` as MessageKey)}</span>
                  </label>
                ))}
              </div>
              {kind === 'model' && layers.has('citadel') && <p className={styles.help}>{t('exports.citadelNote')}</p>}
              {kind === 'model' && layers.has('ground') && <p className={styles.help}>{t('exports.flatNote')}</p>}
            </fieldset>

            {kind === 'model' && (
              <fieldset className={styles.group}>
                <legend>{t('exports.resolution.label')}</legend>
                <div className={styles.choices}>
                  {([1, 2, 5] as const).map((value) => (
                    <label key={value} className={styles.choice}>
                      <input type="radio" name={`${ids}-resolution`} checked={resolution === value} onChange={() => setResolution(value)} />
                      <span>{t(value === 1 ? 'scene.resolution.fine' : value === 2 ? 'scene.resolution.standard' : 'scene.resolution.light')}</span>
                    </label>
                  ))}
                </div>
                {layers.has('buildings') && (
                  <label className={styles.choice}>
                    <input type="checkbox" checked={damageColors} onChange={(event) => setDamageColors(event.target.checked)} />
                    <span>{t('exports.damageColors')}</span>
                  </label>
                )}
              </fieldset>
            )}

            <fieldset className={styles.group}>
              <legend>{t('exports.area.label')}</legend>
              <div className={styles.choices}>
                {(['all', ...(view ? ['bbox'] : []), 'district'] as Area[]).map((value) => (
                  <label key={value} className={styles.choice}>
                    <input type="radio" name={`${ids}-area`} checked={area === value} onChange={() => setArea(value)} />
                    <span>{t(value === 'all' ? 'exports.area.all' : value === 'bbox' ? 'exports.area.view' : 'exports.area.district')}</span>
                  </label>
                ))}
              </div>
              {area === 'district' && (
                <div className={styles.field}>
                  <span aria-hidden="true">{t('exports.district.label')}</span>
                  <Select
                    aria-label={t('exports.district.label')}
                    value={district}
                    placeholder={t('exports.district.placeholder')}
                    options={districts.map((name) => ({ value: name, label: name }))}
                    onChange={(event) => setDistrict(event.target.value)}
                  />
                </div>
              )}
            </fieldset>

            {approver && (
              <fieldset className={styles.group}>
                <legend>{t('exports.values.label')}</legend>
                <div className={styles.choices}>
                  <label className={styles.choice}>
                    <input type="radio" name={`${ids}-values`} checked={!pending} onChange={() => setPending(false)} />
                    <span>{t('exports.values.approved')}</span>
                  </label>
                  <label className={styles.choice}>
                    <input type="radio" name={`${ids}-values`} checked={pending} onChange={() => setPending(true)} />
                    <span>{t('exports.values.pending')}</span>
                  </label>
                </div>
              </fieldset>
            )}

            <p className={styles.estimate} aria-live="polite">
              {!ready
                ? ''
                : estimating
                  ? t('exports.estimating')
                  : estimate
                    ? t('exports.estimate', { count: estimate.buildings, size: size(estimate.estimatedBytes) })
                    : ''}
            </p>
            {estimate?.large && !estimating && <Banner tone="warning">{t('exports.large', { size: size(estimate.estimatedBytes) })}</Banner>}

            <div className={styles.actions}>
              <button type="submit" className={button('primary')} disabled={!ready || busy} aria-busy={starting}>
                <Icon name="download" />
                {t('exports.start')}
              </button>
            </div>
          </form>
        ) : (
          <section className={styles.job} aria-live="polite">
            {(job.status === 'queued' || job.status === 'running') && (
              <>
                <p className={styles.status}>
                  {job.status === 'queued'
                    ? t('exports.status.queued')
                    : t('exports.status.running', { percent: formatPercent(Math.round(job.progress * 100)) })}
                </p>
                <progress className={styles.progress} max={1} value={job.progress} aria-label={t('exports.progress')} />
                <p className={styles.help}>{stageLabel(job.stage)}</p>
                <div className={styles.actions}>
                  <button type="button" className={button('secondary')} onClick={() => void cancel()}>
                    {t('exports.cancel')}
                  </button>
                </div>
              </>
            )}
            {job.status === 'ready' && (
              <>
                <p className={styles.status} data-tone="success">
                  {t('exports.status.ready')}
                </p>
                <ul className={styles.files}>
                  {job.files.map((file, index) => (
                    <li key={file.name}>
                      <button type="button" className={button(index === 0 ? 'primary' : 'secondary')} onClick={() => void save(file.name)}>
                        <Icon name="download" />
                        <span>{index === 0 ? t('exports.download', { name: file.name }) : t('exports.placement')}</span>
                      </button>
                      <span className={styles.size}>{size(file.bytes)}</span>
                    </li>
                  ))}
                </ul>
                {skipped.length > 0 && (
                  <p className={styles.help}>
                    {t('exports.skipped', { list: skipped.map((item) => t(`exports.layer.${item.layer}` as MessageKey)).join('، ') })}
                  </p>
                )}
                <p className={styles.help}>{t('exports.kept')}</p>
              </>
            )}
            {(job.status === 'failed' || job.status === 'cancelled') && (
              <Banner tone={job.status === 'failed' ? 'danger' : 'info'}>
                {job.error ?? t(job.status === 'failed' ? 'exports.status.failed' : 'exports.status.cancelled')}
              </Banner>
            )}
            {job.status !== 'queued' && job.status !== 'running' && (
              <div className={styles.actions}>
                <button type="button" className={button('secondary')} onClick={again}>
                  {t('exports.again')}
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </Dialog>
  );
}
