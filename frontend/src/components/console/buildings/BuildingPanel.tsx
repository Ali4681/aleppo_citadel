'use client';
/**
 * Building detail panel and edit form (DESIGN.md §11, §12): one accordion (identity, location, condition and damage,
 * heritage, cost, sources, history) in view and edit mode, with expand all / collapse all. Docked beside the table at
 * 1280px and up; a full-height sheet from the inline-end edge below that. What can be edited follows the permissions:
 * every field with buildings.edit, only the cost or heritage fields for those roles (the others stay read-only in the
 * form), and field engineers start an assessment instead. The API refuses anything else again.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import styles from '../register/register.module.css';
import {
  Badge,
  Banner,
  Collapsible,
  DamageChip,
  DamageMeter,
  Empty,
  ExpandAll,
  Icon,
  IconButton,
  Skeleton,
  button,
  cx,
  ui,
  useCopy,
  useFocusTrap,
} from '../ui';
import { Select } from '../Select';
import { DatePicker } from '../DatePicker';
import { PAST_DATE_FIELDS } from '../../admin/model';
import { useStoredState } from '../storage';
import type { Can, Request } from '../session';
import type { AssessmentTarget } from '../assessments/AssessmentSheet';
import {
  ALL_FIELDS,
  FIELDS,
  SECTIONS,
  centroid,
  editableFields,
  fieldLabel,
  recordTitle,
  toPayload,
  toValues,
  validate,
  type Building,
  type BuildingField,
  type SectionId,
} from './fields';
import { ConfirmDialog } from '../../admin/Dialog';
import { DATA_EDIT_FIELDS, EditBanner, changedFields, proposalValues, saveEdit, useOpenEdit } from '../edits/data-edit';
import ServicesSection from './ServicesSection';
import EstimateBox from '../estimate/EstimateBox';
import type { BuildingEstimate } from '@/lib/estimate';
import { DEFAULT_BUILDING_COLOR } from '@/lib/map/scene-palette';
import { parseDamagePercent } from '@/lib/damage';
import { useI18n } from '@/i18n/react';
import { dataLabel, type MessageKey } from '@/i18n/translate';
import { Money } from '../Money';
import { formatDate, formatDateTime, formatNumber, formatPercent, isolate, parseLocalizedNumber, todayIsoDay, toLatinDigits } from '@/i18n/format';

type AuditEntry = {
  id: string;
  action: string;
  createdAt: string;
  actor?: string | null;
  actorName?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
};
export const statusTone = (record: Building) =>
  record.deletedAt
    ? ('neutral' as const)
    : record.status === 'ACTIVE'
      ? ('success' as const)
      : record.status === 'DAMAGED' || record.status === 'DESTROYED'
        ? ('danger' as const)
        : record.status === 'UNDER_MAINTENANCE' || record.status === 'PLANNED'
          ? ('warning' as const)
          : ('neutral' as const);
const SKIP_DIFF = new Set(['updatedAt', 'createdAt', 'geometry', 'minLongitude', 'maxLongitude', 'minLatitude', 'maxLatitude', 'id']);

export default function BuildingPanel({
  building: initial,
  request,
  can,
  docked,
  startInEdit,
  prefill,
  onAssess,
  onShowOnMap,
  onEditShape,
  onClose,
  onSaved,
  onRemoved,
}: {
  building: Building;
  request: Request;
  can: Can;
  docked: boolean;
  startInEdit?: boolean;
  onAssess?: (target: AssessmentTarget) => void;
  /** Form values to start the edit form with ("Use estimate" from the review queue: repairCost and costCurrency). */
  prefill?: Record<string, string>;
  /** Opens the 3D map on this building (Services → Show on map). */
  onShowOnMap?: (building: Building) => void;
  /** Data editors: opens the 3D map on this building with its footprint ready to edit. */
  onEditShape?: (building: Building) => void;
  onClose: () => void;
  onSaved: (building: Building, message: string) => void;
  onRemoved: (building: Building, message: string) => void;
}) {
  const { t, language } = useI18n();
  const [building, setBuilding] = useState<Building>(initial);
  const [editing, setEditing] = useState(Boolean(startInEdit));
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...toValues(initial), ...prefill }));
  const [errors, setErrors] = useState<Record<string, { key: MessageKey; params?: Record<string, number> } | null>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<AuditEntry[] | null>(null);
  const [historyState, setHistoryState] = useState<'loading' | 'ready' | 'forbidden' | 'error'>('loading');
  const [confirming, setConfirming] = useState(false);
  const [openSections, setOpenSections] = useStoredState<Record<string, boolean>>('console.building.sections', {
    identity: true,
    location: true,
    condition: true,
    heritage: false,
    cost: true,
    sources: false,
    history: false,
  });
  const panel = useRef<HTMLElement>(null);
  const { copied, copy } = useCopy();
  useFocusTrap(!docked, panel);
  // A data editor proposes changes to the data fields; a reviewer applies them (edits/data-edit.tsx). Damage, condition,
  // cost and heritage protection are not part of that work, so they are not shown either.
  const dataOnly = can('edits.submit') && !can('buildings.edit');
  const editable = dataOnly ? new Set(DATA_EDIT_FIELDS.building) : editableFields(can);
  const { edit: openEdit, reload: reloadEdit } = useOpenEdit(request, 'building', initial.id, dataOnly);
  const waiting = openEdit?.status === 'SUBMITTED';
  const intent = useRef<'draft' | 'submit'>('submit');
  const startEditing = () => {
    if (dataOnly) {
      const proposal = proposalValues(openEdit);
      const proposed = toValues({ ...building, ...proposal } as Building);
      setValues({ ...toValues(building), ...Object.fromEntries(Object.keys(proposal).map((key) => [key, proposed[key]])) });
    }
    setEditing(true);
  };
  const sections = dataOnly ? SECTIONS.filter((section) => section.id !== 'condition' && section.id !== 'cost' && section.id !== 'history') : SECTIONS;
  const canEdit = editable === 'all' || editable.size > 0;
  const mayEdit = (key: string) => editable === 'all' || editable.has(key);
  const readsLog = can('audit.view') || can('audit.view_own');
  const [pendingReview, setPendingReview] = useState(false);
  useEffect(() => {
    if (!can('assessments.submit') && !can('assessments.approve')) return;
    let cancelled = false;
    request<{ meta: { total: number } }>(`/assessments?status=SUBMITTED&entityType=building&entityId=${encodeURIComponent(initial.id)}&limit=1`)
      .then((result) => {
        if (!cancelled) setPendingReview(result.meta.total > 0);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [can, initial.id, request]);

  // A fresh copy of the record, then its change history (administrators only).
  useEffect(() => {
    setBuilding(initial);
    setValues({ ...toValues(initial), ...prefill });
    setErrors({});
    setError('');
    setEditing(Boolean(startInEdit) && canEdit);
    let cancelled = false;
    request<Building>(`/assets/buildings/${encodeURIComponent(initial.id)}`)
      .then((fresh) => {
        if (!cancelled) {
          setBuilding(fresh);
          setValues({ ...toValues(fresh), ...prefill });
        }
      })
      .catch(() => {
        /* keep the list copy */
      });
    if (!readsLog) {
      setHistoryState('forbidden');
      setHistory(null);
      return () => {
        cancelled = true;
      };
    }
    setHistoryState('loading');
    const term = initial.externalId || initial.nameAr || initial.name || '';
    if (!term) {
      setHistory([]);
      setHistoryState('ready');
      return () => {
        cancelled = true;
      };
    }
    request<{ data: AuditEntry[] }>(`/assets/audit?page=1&limit=10&entityType=building&search=${encodeURIComponent(String(term))}`)
      .then((result) => {
        if (!cancelled) {
          setHistory(result.data.filter((entry) => (entry as { entityId?: string }).entityId === initial.id || !('entityId' in entry)));
          setHistoryState('ready');
        }
      })
      .catch((reason: Error & { status?: number }) => {
        if (!cancelled) setHistoryState(reason.status === 403 ? 'forbidden' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [canEdit, readsLog, initial, request, startInEdit]); // eslint-disable-line react-hooks/exhaustive-deps -- prefill only seeds the form

  // The latest automatic estimate (cost estimators, reviewers, editors): shown in the cost section beside the official cost.
  const readsEstimate = can('costs.edit') || can('assessments.approve') || can('buildings.edit');
  const [estimate, setEstimate] = useState<{ state: 'loading' | 'ready' | 'error'; data: BuildingEstimate | null }>({ state: 'loading', data: null });
  const [estimateUsed, setEstimateUsed] = useState(false);
  useEffect(() => {
    if (!readsEstimate) return;
    let cancelled = false;
    setEstimate({ state: 'loading', data: null });
    setEstimateUsed(false);
    request<BuildingEstimate>(`/cost-estimates/buildings/${encodeURIComponent(initial.id)}`)
      .then((data) => {
        if (!cancelled) setEstimate({ state: 'ready', data });
      })
      .catch(() => {
        if (!cancelled) setEstimate({ state: 'error', data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [initial.id, readsEstimate, request]);
  /** Pre-fills the official cost; it is saved (and logged) only through the form's own save. */
  const applyEstimate = (amount: number, currency: string) => {
    if (!editing) setEditing(true);
    setValues((old) => ({ ...old, repairCost: String(amount), costCurrency: currency }));
    setErrors((old) => ({ ...old, repairCost: null, costCurrency: null }));
    setOpenSections((old) => ({ ...old, cost: true }));
    setEstimateUsed(true);
    window.requestAnimationFrame(() => document.getElementById('building-repairCost')?.focus());
  };

  // Sheet (below 1280px): focus moves in, Escape closes, focus returns to the row that opened it.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    window.requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('h2')?.focus());
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy && !confirming && !document.querySelector('[role=dialog][aria-modal=true]:not([data-building-panel])')) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [busy, confirming, onClose]);

  const title = recordTitle(building, language, t('map.info.unnamedBuilding'));
  const percent = parseDamagePercent(editing ? (values.damagePercent === '' ? null : values.damagePercent) : building.damagePercent);
  const allOpen = sections.every((section) => openSections[section.id]);
  const setAll = (open: boolean) => setOpenSections(Object.fromEntries(sections.map((section) => [section.id, open])));
  const setValue = (key: string, value: string) => {
    setValues((old) => ({ ...old, [key]: value }));
    if (errors[key]) setErrors((old) => ({ ...old, [key]: null }));
  };
  const blur = (field: BuildingField) => setErrors((old) => ({ ...old, [field.key]: validate(field, values[field.key] ?? '') }));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const found = Object.fromEntries(ALL_FIELDS.map((field) => [field.key, validate(field, values[field.key] ?? '')]));
    setErrors(found);
    const firstInvalid = ALL_FIELDS.find((field) => found[field.key]);
    if (firstInvalid) {
      const section = (Object.keys(FIELDS) as Exclude<SectionId, 'history'>[]).find((id) => FIELDS[id].some((field) => field.key === firstInvalid.key));
      if (section) setOpenSections((old) => ({ ...old, [section]: true }));
      window.requestAnimationFrame(() => document.getElementById(`building-${firstInvalid.key}`)?.focus());
      return;
    }
    setBusy(true);
    setError('');
    if (dataOnly) {
      try {
        const changes = changedFields('building', toPayload(values), toPayload(toValues(building)));
        if (!Object.keys(changes).length && !openEdit?.changes.geometry) {
          setError(t('edits.noChanges'));
          return;
        }
        const submit = intent.current === 'submit';
        await saveEdit(request, { entity: 'building', entityId: building.id, open: openEdit, changes, submit });
        reloadEdit();
        setEditing(false);
        setValues(toValues(building));
        onSaved(building, t(submit ? 'edits.notice.submitted' : 'edits.notice.saved'));
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : t('admin.error.saveBuilding'));
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      // Only the fields this role may change, and only those that changed (the API names any other field it refuses).
      const payload = toPayload(values),
        original = toPayload(toValues(building));
      const body =
        editable === 'all'
          ? payload
          : Object.fromEntries(Object.entries(payload).filter(([key, value]) => mayEdit(key) && JSON.stringify(value) !== JSON.stringify(original[key])));
      const saved = await request<Building>(`/assets/buildings/${encodeURIComponent(building.id)}`, { method: 'PATCH', body: JSON.stringify(body) });
      const next = { ...building, ...saved };
      setBuilding(next);
      setValues(toValues(next));
      setEditing(false);
      onSaved(next, t('admin.notice.buildingSaved'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.saveBuilding'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await request(`/assets/buildings/${encodeURIComponent(building.id)}`, { method: 'DELETE' });
      setConfirming(false);
      onRemoved(building, t('admin.notice.deleted', { name: title }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.action'));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  const shown = (value: unknown) => (value == null || value === '' ? <Empty /> : toLatinDigits(String(value)));
  const enumValue = (value: unknown) => (value == null || value === '' ? shown(value) : dataLabel('admin.enum', String(value)));
  const center = centroid(building);
  const area = parseLocalizedNumber(building.footprintAreaSqm),
    levels = parseLocalizedNumber(building.levels) || 1;
  const cost = building.repairCost == null || building.repairCost === '' ? null : parseLocalizedNumber(building.repairCost);

  /** View mode: a value for each field; numbers, dates and IDs in mono. */
  const valueOf = (field: BuildingField): React.ReactNode => {
    const value = building[field.key];
    let content: React.ReactNode;
    if (field.key === 'damagePercent') content = <DamageChip value={value} />;
    else if (field.type === 'select') content = enumValue(value);
    else if (field.type === 'boolean') content = t(value === true ? 'common.yes' : 'common.no');
    else if (field.type === 'date') content = value ? <span className={styles.date}>{formatDate(String(value))}</span> : shown(null);
    else if (field.type === 'number')
      content =
        value == null || value === '' ? (
          shown(null)
        ) : (
          <bdi className={ui.figure} dir="ltr">
            {formatNumber(String(value))}
          </bdi>
        );
    else if (field.ltr)
      content = value ? (
        <code className={styles.code} dir="ltr">
          {toLatinDigits(String(value))}
        </code>
      ) : (
        shown(null)
      );
    else content = shown(value);
    return content;
  };
  const view = (field: BuildingField) => (
    <div key={field.key} className={cx(styles.item, field.wide && styles.itemWide)}>
      <dt>{t(field.label)}</dt>
      <dd>{valueOf(field)}</dd>
    </div>
  );

  /** Edit mode, a field this role cannot change: shown as a labelled value, not an input. */
  const readOnly = (field: BuildingField) => (
    <div key={field.key} className={cx(ui.field, field.wide && styles.itemWide)} data-readonly="true">
      <span className={ui.fieldLabel}>{t(field.label)}</span>
      <div>{valueOf(field)}</div>
    </div>
  );

  /** Edit mode: label above, helper or error below, LTR for IDs and numbers. */
  const control = (field: BuildingField) => {
    const id = `building-${field.key}`,
      problem = errors[field.key];
    const base = {
      id,
      value: values[field.key] ?? '',
      'aria-invalid': problem ? true : undefined,
      'aria-describedby': problem ? `${id}-error` : undefined,
      onBlur: () => blur(field),
    } as const;
    const common = { ...base, className: ui.input } as const;
    let input: React.ReactNode;
    if (field.type === 'select')
      input = (
        <Select
          {...base}
          onChange={(event) => setValue(field.key, event.target.value)}
          placeholder={field.key !== 'costCurrency' ? t('admin.form.choose') : undefined}
          options={(field.options ?? []).map((option) => ({
            value: option,
            label:
              field.key === 'costCurrency'
                ? t('admin.damage.currencyOption', { name: dataLabel('admin.currency', option), code: option })
                : dataLabel('admin.enum', option),
          }))}
        />
      );
    else if (field.type === 'boolean')
      input = (
        <Select
          {...base}
          onChange={(event) => setValue(field.key, event.target.value)}
          options={[
            { value: 'false', label: t('common.no') },
            { value: 'true', label: t('common.yes') },
          ]}
        />
      );
    else if (field.type === 'textarea')
      input = <textarea {...common} rows={3} maxLength={4000} onChange={(event) => setValue(field.key, event.target.value)} />;
    else if (field.type === 'date')
      input = (
        <DatePicker {...base} max={PAST_DATE_FIELDS.has(field.key) ? todayIsoDay() : undefined} onChange={(event) => setValue(field.key, event.target.value)} />
      );
    else
      input = (
        <input
          {...common}
          type="text"
          dir={field.ltr ? 'ltr' : undefined}
          inputMode={field.type === 'number' ? (field.integer ? 'numeric' : 'decimal') : undefined}
          onChange={(event) => setValue(field.key, event.target.value)}
        />
      );
    return (
      <div key={field.key} className={cx(ui.field, field.wide && styles.itemWide)}>
        <label htmlFor={id}>{t(field.label)}</label>
        {input}
        <small id={`${id}-error`} data-error={problem ? '' : undefined}>
          {problem ? t(problem.key, problem.params) : field.key === 'damagePercent' ? t('console.building.damageHelp') : ''}
        </small>
      </div>
    );
  };

  const sectionBody = (id: Exclude<SectionId, 'history'>) => {
    const fields = FIELDS[id];
    const extra =
      id === 'location' ? (
        <>
          {(() => {
            const coordinates = center ? (
              <code className={styles.code} dir="ltr">
                {formatNumber(center[1], { maximumFractionDigits: 6, minimumFractionDigits: 6 })},{' '}
                {formatNumber(center[0], { maximumFractionDigits: 6, minimumFractionDigits: 6 })}
              </code>
            ) : (
              shown(null)
            );
            // In edit mode the section is a form grid, not a <dl>, so the read-only value is a labelled field there.
            return editing ? (
              <div className={ui.field}>
                <span className={ui.fieldLabel}>{t('console.building.coordinates')}</span>
                {coordinates}
              </div>
            ) : (
              <div className={styles.item}>
                <dt>{t('console.building.coordinates')}</dt>
                <dd>{coordinates}</dd>
              </div>
            );
          })()}
          {editing && mayEdit('displayColor') ? (
            <div className={cx(ui.field, styles.itemWide)}>
              <label htmlFor="building-color">{t('admin.building.color')}</label>
              <div className={styles.colorRow}>
                <input
                  id="building-color"
                  type="color"
                  value={values.displayColor || DEFAULT_BUILDING_COLOR}
                  onChange={(event) => setValue('displayColor', event.target.value)}
                />
                <code dir="ltr" className={styles.code}>
                  {(values.displayColor || DEFAULT_BUILDING_COLOR).toUpperCase()}
                </code>
                {values.displayColor ? (
                  <button type="button" className={button('ghost', 'sm')} onClick={() => setValue('displayColor', '')}>
                    {t('admin.building.useOriginalColor')}
                  </button>
                ) : (
                  <span className={ui.muted}>{t('admin.building.originalColor')}</span>
                )}
              </div>
              <small>{t('admin.building.colorHelp', { percent: isolate(formatPercent(0)) })}</small>
            </div>
          ) : (
            <div className={styles.item}>
              <dt>{t('admin.building.color')}</dt>
              <dd>
                {building.displayColor ? (
                  <span className={styles.colorValue}>
                    <i style={{ background: String(building.displayColor) }} aria-hidden="true" />
                    <code dir="ltr" className={styles.code}>
                      {String(building.displayColor).toUpperCase()}
                    </code>
                  </span>
                ) : (
                  t('admin.building.originalColor')
                )}
              </dd>
            </div>
          )}
        </>
      ) : id === 'cost' && !editing && cost != null && Number.isFinite(cost) && area > 0 ? (
        <div className={cx(styles.item, styles.itemWide)}>
          <dt>{t('console.building.costPerArea')}</dt>
          <dd>
            <Money className={ui.figure} amount={cost / (area * levels)} currency={String(building.costCurrency || 'USD')} />
          </dd>
        </div>
      ) : id === 'sources' && !editing && building.properties ? (
        <div className={cx(styles.item, styles.itemWide)}>
          <dt>{t('map.info.sourceData')}</dt>
          <dd>
            <dl className={styles.tags}>
              {Object.entries(building.properties)
                .filter(([key]) => !key.startsWith('_'))
                .map(([key, value]) => (
                  <div key={key}>
                    <dt dir="ltr">{key}</dt>
                    <dd dir="ltr">{toLatinDigits(String(value))}</dd>
                  </div>
                ))}
            </dl>
          </dd>
        </div>
      ) : null;
    const estimateBox =
      id === 'cost' && readsEstimate ? (
        <div className={cx(styles.itemWide, styles.estimateSlot)}>
          <EstimateBox
            loading={estimate.state === 'loading'}
            error={estimate.state === 'error'}
            result={
              estimate.data?.estimate
                ? { available: true, estimate: estimate.data.estimate }
                : estimate.data?.missing
                  ? { available: false, missing: estimate.data.missing }
                  : null
            }
            source={
              estimate.data?.assessment
                ? t('estimate.from', {
                    name: isolate(estimate.data.assessment.author.name),
                    date: estimate.data.assessment.submittedAt ? formatDate(estimate.data.assessment.submittedAt) : '',
                  })
                : undefined
            }
            onUse={mayEdit('repairCost') && !building.deletedAt ? applyEstimate : undefined}
          />
          {estimateUsed && (
            <p className={ui.muted} role="status">
              {t('estimate.used')}
            </p>
          )}
        </div>
      ) : null;
    if (id === 'cost' && !editing) {
      return (
        <>
          {estimateBox}
          <dl className={styles.grid}>
            <div className={cx(styles.item, styles.itemWide)}>
              <dt>{t('map.info.repairCost')}</dt>
              <dd>
                {cost != null && Number.isFinite(cost) ? (
                  <Money className={cx(ui.figure, styles.bigFigure)} amount={cost} currency={String(building.costCurrency || 'USD')} />
                ) : (
                  shown(null)
                )}
              </dd>
            </div>
            {extra}
          </dl>
        </>
      );
    }
    // Data editors: the structure fields they maintain (material, floors, height), not the heritage protection ones.
    const visible = fields.filter((field) => (field.key !== 'editorNote' || can('notes.view')) && (!dataOnly || id !== 'heritage' || mayEdit(field.key)));
    return editing ? (
      <div className={styles.formGrid}>
        {id === 'cost' && estimateBox}
        {visible.map((field) => (mayEdit(field.key) ? control(field) : readOnly(field)))}
        {extra}
      </div>
    ) : (
      <dl className={styles.grid}>
        {visible.map(view)}
        {extra}
      </dl>
    );
  };

  const diff = (entry: AuditEntry) => {
    const before = entry.before ?? {},
      after = entry.after ?? {};
    return Object.keys({ ...before, ...after }).filter(
      (key) => !SKIP_DIFF.has(key) && JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null),
    );
  };
  const historyBody =
    historyState === 'loading' ? (
      <div className={styles.historySkeleton}>
        <Skeleton width="60%" />
        <Skeleton width="40%" />
      </div>
    ) : historyState === 'forbidden' ? (
      <p className={ui.muted}>{t('console.building.historyAdminOnly')}</p>
    ) : historyState === 'error' ? (
      <p className={ui.muted}>{t('console.building.historyError')}</p>
    ) : !history?.length ? (
      <p className={ui.muted}>{t('console.building.historyEmpty')}</p>
    ) : (
      <ol className={styles.history}>
        {history.map((entry) => {
          const changed = diff(entry);
          return (
            <li key={entry.id}>
              <Collapsible
                id={`history-${entry.id}`}
                level={4}
                defaultOpen={false}
                title={
                  <span className={styles.historyTitle}>
                    <Badge tone={entry.action === 'DELETE' ? 'danger' : entry.action === 'CREATE' ? 'success' : 'neutral'}>
                      {dataLabel('admin.enum', entry.action)}
                    </Badge>
                    <span>{entry.actorName || entry.actor || t('console.recent.system')}</span>
                  </span>
                }
                meta={
                  <time dateTime={entry.createdAt} className={styles.date}>
                    {formatDateTime(entry.createdAt)}
                  </time>
                }
              >
                {changed.length ? (
                  <table className={styles.diff}>
                    <thead>
                      <tr>
                        <th scope="col">{t('console.building.diffField')}</th>
                        <th scope="col">{t('console.building.diffBefore')}</th>
                        <th scope="col">{t('console.building.diffAfter')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {changed.map((key) => {
                        const label = fieldLabel(key);
                        const format = (value: unknown) =>
                          value == null || value === '' ? <Empty /> : typeof value === 'object' ? JSON.stringify(value) : toLatinDigits(String(value));
                        return (
                          <tr key={key}>
                            <th scope="row">{label ? t(label) : <code dir="ltr">{key}</code>}</th>
                            <td dir="auto">
                              <del>{format(entry.before?.[key])}</del>
                            </td>
                            <td dir="auto">
                              <ins>{format(entry.after?.[key])}</ins>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <p className={ui.muted}>{t('console.building.diffNone')}</p>
                )}
              </Collapsible>
            </li>
          );
        })}
      </ol>
    );

  const count = (id: SectionId) =>
    id === 'history' && history?.length ? <span className={styles.sectionCount}>{formatNumber(history.length)}</span> : undefined;

  return (
    <>
      {!docked && (
        <div
          className={styles.sheetScrim}
          role="presentation"
          onClick={() => {
            if (!busy) onClose();
          }}
        />
      )}
      <aside
        ref={panel}
        className={cx(styles.panel, docked ? styles.docked : styles.sheet)}
        aria-labelledby="building-title"
        data-building-panel
        role={docked ? 'complementary' : 'dialog'}
        aria-modal={docked ? undefined : true}
      >
        <header className={styles.panelHead}>
          <div className={styles.panelTitle}>
            <h2 id="building-title" tabIndex={-1}>
              {title}
            </h2>
            <div className={styles.idRow}>
              <code dir="ltr" className={styles.code}>
                {toLatinDigits(String(building.externalId || building.id))}
              </code>
              <IconButton
                icon={copied ? 'check' : 'copy'}
                label={t(copied ? 'console.copied' : 'console.copyId')}
                onClick={() => void copy(String(building.externalId || building.id))}
                size="sm"
                side="bottom"
              />
            </div>
          </div>
          <div className={styles.panelActions}>
            {!editing && !building.deletedAt && can('assessments.submit') && onAssess && (
              <button
                type="button"
                className={button(canEdit ? 'secondary' : 'primary', 'sm')}
                onClick={() => onAssess({ entityType: 'building', entity: building })}
                disabled={pendingReview}
              >
                <Icon name="edit" />
                {t('access.assessment.new')}
              </button>
            )}
            {dataOnly && !editing && !building.deletedAt && onEditShape && !waiting && (
              <button type="button" className={button('secondary', 'sm')} onClick={() => onEditShape(building)}>
                <Icon name="map" />
                {t('edits.action.editShape')}
              </button>
            )}
            {dataOnly && !editing && !building.deletedAt && (
              <button type="button" className={button('primary', 'sm')} onClick={startEditing} disabled={waiting}>
                <Icon name="edit" />
                {t('edits.action.propose')}
              </button>
            )}
            {!dataOnly && !editing && !building.deletedAt && canEdit && (
              <button type="button" className={button('secondary', 'sm')} onClick={() => setEditing(true)}>
                <Icon name="edit" />
                {t(editable === 'all' ? 'admin.action.edit' : editable.has('repairCost') ? 'access.building.editCost' : 'access.building.editHeritage')}
              </button>
            )}
            <IconButton icon="close" label={t('console.building.close')} onClick={onClose} side="bottom-end" disabled={busy} />
          </div>
        </header>

        <div className={styles.panelSummary}>
          {!dataOnly && (
            <div className={styles.summaryRow}>
              <DamageChip value={editing ? values.damagePercent : building.damagePercent} />
              <Badge tone={statusTone(building)}>{building.deletedAt ? t('admin.status.deleted') : enumValue(building.status)}</Badge>
            </div>
          )}
          {!dataOnly && percent !== null && <DamageMeter percent={percent} />}
          {pendingReview && <Banner tone="info">{t('access.building.pendingReview')}</Banner>}
          {dataOnly && <EditBanner edit={openEdit} />}
          {editing && dataOnly && <Banner tone="info">{t('edits.reviewNote')}</Banner>}
          {editing && !dataOnly && editable !== 'all' && <Banner tone="info">{t('access.building.limitedEdit')}</Banner>}
        </div>

        <form className={styles.panelForm} onSubmit={save} noValidate>
          <div className={styles.panelTools}>
            <span className={ui.muted}>
              {t(editing ? 'console.building.editing' : 'console.building.updated', {
                date: building.updatedAt ? formatDate(building.updatedAt) : t('console.notRecorded'),
              })}
            </span>
            <ExpandAll allOpen={allOpen} onChange={setAll} />
          </div>
          <div className={styles.panelBody}>
            {can('networks.view') && !editing && !building.deletedAt && (
              <ServicesSection
                buildingId={building.id}
                request={request}
                version={building.updatedAt}
                onShowOnMap={onShowOnMap && can('map.view') ? () => onShowOnMap(building) : undefined}
              />
            )}
            {sections.map((section) => (
              <Collapsible
                key={section.id}
                id={`building-${section.id}`}
                variant="section"
                title={t(dataOnly && section.id === 'heritage' ? 'console.building.section.structure' : section.label)}
                meta={count(section.id)}
                open={Boolean(openSections[section.id])}
                onOpenChange={(open) => setOpenSections((old) => ({ ...old, [section.id]: open }))}
              >
                {section.id === 'history' ? historyBody : sectionBody(section.id)}
              </Collapsible>
            ))}
          </div>
          {error && (
            <div className={styles.panelError}>
              <Banner tone="danger" onDismiss={() => setError('')}>
                {error}
              </Banner>
            </div>
          )}
          {editing && (
            <footer className={styles.panelFoot}>
              {can('records.delete') && (
                <button type="button" className={button('dangerGhost')} onClick={() => setConfirming(true)} disabled={busy}>
                  <Icon name="trash" />
                  {t('admin.kind.buildings.delete')}
                </button>
              )}
              <span className={styles.footSpacer} />
              <button
                type="button"
                className={button('secondary')}
                onClick={() => {
                  setEditing(false);
                  setValues(toValues(building));
                  setErrors({});
                }}
                disabled={busy}
              >
                {t('common.cancel')}
              </button>
              {dataOnly ? (
                <>
                  <button type="submit" className={button('secondary')} disabled={busy} onClick={() => (intent.current = 'draft')}>
                    {t('edits.action.saveDraft')}
                  </button>
                  <button type="submit" className={button('primary')} disabled={busy} aria-busy={busy} onClick={() => (intent.current = 'submit')}>
                    {busy ? t('common.saving') : t('edits.action.submit')}
                  </button>
                </>
              ) : (
                <button type="submit" className={button('primary')} disabled={busy} aria-busy={busy}>
                  {busy ? t('common.saving') : t('admin.form.saveChanges')}
                </button>
              )}
            </footer>
          )}
        </form>
      </aside>
      <ConfirmDialog
        open={confirming}
        busy={busy}
        title={t('admin.confirm.deleteTitle', { name: title })}
        body={t('admin.confirm.deleteBody')}
        confirmLabel={t('admin.kind.buildings.delete')}
        tone="danger"
        onConfirm={() => void remove()}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
