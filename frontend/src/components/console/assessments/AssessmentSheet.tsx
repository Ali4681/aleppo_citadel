'use client';
/**
 * A damage assessment (field engineers, assessments.submit): a slide-over that proposes changes to one record in the
 * engineer's neighbourhoods. The record itself does not change until a reviewer approves. Buildings: damage, condition,
 * status, notes, inspection date, photos and a corrected location; roads and network parts: condition, status and the
 * inspection date. The form starts from the record's current values and sends only what changed, as a draft or
 * straight for review. Opening without a record asks for the building first. Photos are scaled down in the browser.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import styles from '../register/register.module.css';
import access from '../access/access.module.css';
import type { Request } from '../session';
import { Banner, DamageChip, Icon, IconButton, button, cx, ui } from '../ui';
import { Select } from '../Select';
import { DatePicker } from '../DatePicker';
import { PAST_DATE_FIELDS } from '../../admin/model';
import Dialog from '../../admin/Dialog';
import { CONDITIONS, STATUSES } from '../buildings/fields';
import { useI18n } from '@/i18n/react';
import { dataLabel, type MessageKey } from '@/i18n/translate';
import { formatNumber, parseLocalizedNumber, todayIsoDay, toLatinDigits } from '@/i18n/format';

export type AssessableType = 'building' | 'road' | 'networkNode' | 'networkSegment';
type Entity = Record<string, unknown> & {
  id: string;
  name?: string | null;
  nameAr?: string | null;
  externalId?: string | null;
  district?: string | null;
  geometry?: unknown;
};
type Photo = { dataUrl: string; name?: string; addedAt?: string };
export type AssessmentTarget = { entityType: AssessableType; entity: Entity; assessmentId?: string };
type Assessment = {
  id: string;
  entityType: AssessableType;
  entityId: string;
  status: string;
  changes: Record<string, unknown>;
  rejectionReason: string | null;
  record: Entity | null;
};

const FIELDS: Record<AssessableType, string[]> = {
  building: ['damagePercent', 'condition', 'status', 'inspectionDate', 'damageNotes'],
  road: ['condition', 'status', 'lastInspectedAt'],
  networkNode: ['condition', 'status', 'lastInspectedAt'],
  networkSegment: ['condition', 'status', 'lastInspectedAt'],
};
const LABEL: Record<string, MessageKey> = {
  damagePercent: 'map.info.damage',
  condition: 'admin.field.structuralCondition',
  status: 'admin.field.status',
  inspectionDate: 'admin.field.lastInspection',
  lastInspectedAt: 'admin.field.lastInspection',
  damageNotes: 'admin.field.damageNotes',
};
const MAX_PHOTOS = 6;

const dateOf = (value: unknown) => (value ? String(value).slice(0, 10) : '');
const valuesOf = (type: AssessableType, record: Entity, changes: Record<string, unknown> = {}) =>
  Object.fromEntries(
    FIELDS[type].map((key) => {
      const value = key in changes ? changes[key] : record[key];
      return [key, value == null ? '' : key.endsWith('Date') || key === 'lastInspectedAt' ? dateOf(value) : toLatinDigits(String(value))];
    }),
  );
function centre(geometry: unknown): [number, number] | null {
  const points: number[][] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node) && typeof node[0] === 'number') points.push(node as number[]);
    else if (Array.isArray(node)) node.forEach(walk);
  };
  walk((geometry as { coordinates?: unknown } | null)?.coordinates);
  if (!points.length) return null;
  const lon = points.map((p) => p[0]),
    lat = points.map((p) => p[1]);
  return [(Math.min(...lon) + Math.max(...lon)) / 2, (Math.min(...lat) + Math.max(...lat)) / 2];
}
/** The same shape moved so that its centre lands on the corrected point. */
function moved(geometry: unknown, to: [number, number]) {
  const from = centre(geometry);
  if (!from) return null;
  const dx = to[0] - from[0],
    dy = to[1] - from[1];
  const shift = (node: unknown): unknown =>
    Array.isArray(node) && typeof node[0] === 'number'
      ? [Number((node[0] + dx).toFixed(8)), Number((node[1] + dy).toFixed(8)), ...node.slice(2)]
      : Array.isArray(node)
        ? node.map(shift)
        : node;
  return { ...(geometry as object), coordinates: shift((geometry as { coordinates: unknown }).coordinates) };
}
/** A photo scaled to at most 1600 px and saved as JPEG, so an assessment stays well under the API's size limit. */
function shrink(file: File): Promise<Photo> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('image'));
      image.onload = () => {
        const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
        const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
        canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve({ dataUrl: canvas.toDataURL('image/jpeg', 0.82), name: file.name.slice(0, 160), addedAt: new Date().toISOString() });
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export default function AssessmentSheet({
  target,
  request,
  onClose,
  onSaved,
}: {
  target: AssessmentTarget | null;
  request: Request;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { t, language } = useI18n();
  const [type, setType] = useState<AssessableType>(target?.entityType ?? 'building');
  const [record, setRecord] = useState<Entity | null>(target?.entity ?? null);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [values, setValues] = useState<Record<string, string>>(() => (target ? valuesOf(target.entityType, target.entity) : {}));
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [location, setLocation] = useState({ longitude: '', latitude: '' });
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<Entity[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'draft' | 'submit' | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const original = record ? centre(record.geometry) : null;

  const start = (entityType: AssessableType, entity: Entity, changes: Record<string, unknown> = {}) => {
    setType(entityType);
    setRecord(entity);
    setValues(valuesOf(entityType, entity, changes));
    setPhotos(Array.isArray(changes.photos) ? (changes.photos as Photo[]) : []);
    const point = centre(changes.geometry ?? entity.geometry);
    setLocation(point ? { longitude: point[0].toFixed(6), latitude: point[1].toFixed(6) } : { longitude: '', latitude: '' });
  };
  useEffect(() => {
    if (!target) return;
    if (target.assessmentId) {
      request<Assessment>(`/assessments/${target.assessmentId}`)
        .then((loaded) => {
          setAssessment(loaded);
          if (loaded.record) start(loaded.entityType, loaded.record, loaded.changes);
        })
        .catch((reason) => setError(reason instanceof Error ? reason.message : t('admin.error.server')));
    } else start(target.entityType, target.entity);
  }, [target, request, t]);

  useEffect(() => {
    if (record || !search.trim()) {
      setFound([]);
      return;
    }
    const timer = window.setTimeout(() => {
      request<{ data: Entity[] }>(`/assets/buildings?page=1&limit=8&search=${encodeURIComponent(toLatinDigits(search).trim())}`)
        .then((result) => setFound(result.data))
        .catch(() => setFound([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [record, request, search]);

  const title = (entity: Entity) =>
    toLatinDigits(
      String((language === 'en' ? entity.name || entity.nameAr : entity.nameAr || entity.name) || entity.externalId || t('map.info.unnamedBuilding')),
    );
  const check = (key: string, value: string) => {
    if (key !== 'damagePercent' || value.trim() === '') return '';
    const number = parseLocalizedNumber(value);
    return Number.isInteger(number) && number >= 0 && number <= 100 ? '' : t('console.validation.range', { min: 0, max: 100 });
  };

  /** Only what differs from the record now. */
  const changes = () => {
    if (!record) return {};
    const result: Record<string, unknown> = {};
    for (const key of FIELDS[type]) {
      const raw = toLatinDigits(values[key] ?? '').trim();
      const now = valuesOf(type, record)[key] ?? '';
      if (raw === now || raw === '') continue;
      result[key] = key === 'damagePercent' ? Math.round(parseLocalizedNumber(raw)) : raw;
    }
    if (type === 'building' && photos.length) result.photos = photos;
    const lon = parseLocalizedNumber(location.longitude),
      lat = parseLocalizedNumber(location.latitude);
    if (
      type === 'building' &&
      original &&
      Number.isFinite(lon) &&
      Number.isFinite(lat) &&
      (Math.abs(lon - original[0]) > 1e-7 || Math.abs(lat - original[1]) > 1e-7)
    ) {
      const geometry = moved(record.geometry, [lon, lat]);
      if (geometry) result.geometry = geometry;
    }
    return result;
  };

  const save = async (event: FormEvent | null, submit: boolean) => {
    event?.preventDefault();
    if (!record) return;
    const problems = Object.fromEntries(FIELDS[type].map((key) => [key, check(key, values[key] ?? '')]));
    setErrors(problems);
    const first = FIELDS[type].find((key) => problems[key]);
    if (first) {
      document.getElementById(`assess-${first}`)?.focus();
      return;
    }
    const body = changes();
    if (!Object.keys(body).length) {
      setError(t('access.assessment.noChanges'));
      return;
    }
    setBusy(submit ? 'submit' : 'draft');
    setError('');
    try {
      if (assessment) await request(`/assessments/${assessment.id}`, { method: 'PATCH', body: JSON.stringify({ changes: body, submit }) });
      else await request('/assessments', { method: 'POST', body: JSON.stringify({ entityType: type, entityId: record.id, changes: body, submit }) });
      onSaved(t(submit ? 'access.assessment.submitted' : 'access.assessment.drafted', { name: title(record) }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.save'));
    } finally {
      setBusy(null);
    }
  };

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    const room = MAX_PHOTOS - photos.length;
    try {
      const added = await Promise.all(
        [...files]
          .filter((file) => file.type.startsWith('image/'))
          .slice(0, room)
          .map(shrink),
      );
      setPhotos((old) => [...old, ...added]);
    } catch {
      setError(t('access.assessment.photoError'));
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const control = (key: string) => {
    const id = `assess-${key}`,
      problem = errors[key];
    const update = (value: string) => {
      setValues((old) => ({ ...old, [key]: value }));
      if (problem) setErrors((old) => ({ ...old, [key]: '' }));
    };
    const field = {
      id,
      value: values[key] ?? '',
      'aria-invalid': problem ? true : undefined,
      'aria-describedby': `${id}-help`,
      onBlur: () => setErrors((old) => ({ ...old, [key]: check(key, values[key] ?? '') })),
    };
    const common = {
      ...field,
      className: ui.input,
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update(event.target.value),
    };
    const input =
      key === 'condition' || key === 'status' ? (
        <Select
          {...field}
          onChange={(event) => update(event.target.value)}
          placeholder={t('admin.form.choose')}
          options={(key === 'condition' ? CONDITIONS : STATUSES).map((option) => ({ value: option, label: dataLabel('admin.enum', option) }))}
        />
      ) : key === 'damageNotes' ? (
        <textarea {...common} rows={3} maxLength={4000} dir="auto" />
      ) : key === 'damagePercent' ? (
        <input {...common} type="text" dir="ltr" inputMode="numeric" />
      ) : (
        <DatePicker {...field} max={PAST_DATE_FIELDS.has(key) ? todayIsoDay() : undefined} onChange={(event) => update(event.target.value)} />
      );
    return (
      <div key={key} className={cx(ui.field, key === 'damageNotes' && styles.itemWide)}>
        <label htmlFor={id}>{t(LABEL[key])}</label>
        {input}
        <small id={`${id}-help`} data-error={problem ? '' : undefined}>
          {problem || (key === 'damagePercent' ? t('console.building.damageHelp') : '')}
        </small>
      </div>
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      busy={busy !== null}
      size="md"
      title={t(assessment ? 'access.assessment.editTitle' : 'access.assessment.title')}
      eyebrow={record ? title(record) : undefined}
    >
      {!record ? (
        <div className={styles.sheetForm}>
          <div className={ui.field}>
            <label htmlFor="assess-search">{t('access.assessment.pick')}</label>
            <input
              id="assess-search"
              className={ui.input}
              type="search"
              dir="auto"
              data-autofocus
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-describedby="assess-search-help"
            />
            <small id="assess-search-help">{t('access.assessment.pickHelp')}</small>
          </div>
          <ul className={styles.history}>
            {found.map((entity) => (
              <li key={entity.id}>
                <button type="button" className={cx(button('ghost'), styles.rowLink)} onClick={() => start('building', entity)}>
                  <span>{title(entity)}</span>
                  {entity.district && <small className={ui.muted}>{entity.district}</small>}
                  <DamageChip value={entity.damagePercent} compact />
                </button>
              </li>
            ))}
          </ul>
          {search.trim() && !found.length && <p className={ui.muted}>{t('access.assessment.noMatch')}</p>}
        </div>
      ) : (
        <form className={styles.sheetForm} onSubmit={(event) => void save(event, true)} noValidate>
          {assessment?.status === 'REJECTED' && assessment.rejectionReason && (
            <div className={access.reason}>
              <strong>{t('access.assessment.rejectedBecause')}</strong>
              {assessment.rejectionReason}
            </div>
          )}
          <Banner tone="info">{t('access.assessment.waitsForReview')}</Banner>
          <div className={styles.formGrid}>{FIELDS[type].map(control)}</div>
          {type === 'building' && (
            <>
              <fieldset className={access.area}>
                <legend>{t('access.assessment.location')}</legend>
                <div className={styles.formGrid}>
                  <div className={ui.field}>
                    <label htmlFor="assess-lat">{t('admin.geometry.latitude')}</label>
                    <input
                      id="assess-lat"
                      className={ui.input}
                      dir="ltr"
                      inputMode="decimal"
                      value={location.latitude}
                      onChange={(event) => setLocation((old) => ({ ...old, latitude: event.target.value }))}
                    />
                  </div>
                  <div className={ui.field}>
                    <label htmlFor="assess-lon">{t('admin.geometry.longitude')}</label>
                    <input
                      id="assess-lon"
                      className={ui.input}
                      dir="ltr"
                      inputMode="decimal"
                      value={location.longitude}
                      onChange={(event) => setLocation((old) => ({ ...old, longitude: event.target.value }))}
                    />
                  </div>
                </div>
                <small className={ui.muted}>
                  {original
                    ? t('access.assessment.locationHelp', {
                        latitude: formatNumber(original[1], { maximumFractionDigits: 6 }),
                        longitude: formatNumber(original[0], { maximumFractionDigits: 6 }),
                      })
                    : t('console.notRecorded')}
                </small>
              </fieldset>
              <fieldset className={access.area}>
                <legend>{t('access.assessment.photos', { count: photos.length, max: MAX_PHOTOS })}</legend>
                <div className={access.photos}>
                  {photos.map((photo, index) => (
                    <figure key={`${photo.addedAt}-${index}`} className={access.photo}>
                      <img src={photo.dataUrl} alt={photo.name || t('access.assessment.photoAlt', { index: index + 1 })} />
                      <IconButton
                        icon="close"
                        size="sm"
                        label={t('access.assessment.removePhoto', { index: index + 1 })}
                        onClick={() => setPhotos((old) => old.filter((_, i) => i !== index))}
                      />
                    </figure>
                  ))}
                </div>
                <input
                  ref={fileRef}
                  id="assess-photos"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  hidden
                  onChange={(event) => void addPhotos(event.target.files)}
                />
                <button type="button" className={button('secondary', 'sm')} onClick={() => fileRef.current?.click()} disabled={photos.length >= MAX_PHOTOS}>
                  <Icon name="camera" />
                  {t('access.assessment.addPhotos')}
                </button>
              </fieldset>
            </>
          )}
          {error && (
            <Banner tone="danger" onDismiss={() => setError('')}>
              {error}
            </Banner>
          )}
          <div className={styles.sheetActions}>
            <button type="button" className={button('ghost')} onClick={onClose} disabled={busy !== null}>
              {t('common.cancel')}
            </button>
            <button type="button" className={button('secondary')} onClick={() => void save(null, false)} disabled={busy !== null}>
              {busy === 'draft' ? t('common.saving') : t('access.assessment.saveDraft')}
            </button>
            <button type="submit" className={button('primary')} disabled={busy !== null} aria-busy={busy === 'submit'}>
              {busy === 'submit' ? t('common.saving') : t('access.assessment.submit')}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
