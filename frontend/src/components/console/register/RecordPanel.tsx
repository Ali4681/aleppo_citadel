'use client';
/**
 * Detail panel and edit form for roads, utility networks, network nodes and segments (DESIGN.md §11): the sections of
 * the record model (src/components/admin/model.ts) as an accordion, in view and edit mode, with expand all, validation
 * on blur, the record's history and delete. Buildings use BuildingPanel, which adds damage, cost and map colour.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import styles from './register.module.css';
import { Badge, Banner, Collapsible, Empty, ExpandAll, Icon, IconButton, Skeleton, button, cx, ui, useCopy, useFocusTrap } from '../ui';
import { Select, type SelectOption } from '../Select';
import { DatePicker } from '../DatePicker';
import { useStoredState } from '../storage';
import type { Can, Request } from '../session';
import type { AssessmentTarget } from '../assessments/AssessmentSheet';
import { ConfirmDialog } from '../../admin/Dialog';
import ClosuresSection from './ClosuresSection';
import { DATA_EDIT_FIELDS, EditBanner, changedFields, proposalValues, saveEdit, useOpenEdit } from '../edits/data-edit';
import {
  BOOLEAN_FIELDS,
  ENDPOINTS,
  FIELDS,
  SECTIONS,
  SECTION_LABEL,
  clean,
  kindCopy,
  optionLabel,
  recordCentre,
  PAST_DATE_FIELDS,
  networkOption,
  recordTitle,
  statusTone,
  valueLabel,
  type Field,
} from '../../admin/model';
import type { Asset, EditableKind } from '../../admin/api';
import { useI18n } from '@/i18n/react';
import { dataLabel, type MessageKey, type MessageParams } from '@/i18n/translate';
import { formatDate, formatDateTime, formatNumber, parseLocalizedNumber, todayIsoDay, toLatinDigits } from '@/i18n/format';

type AuditEntry = {
  id: string;
  action: string;
  createdAt: string;
  entityId?: string | null;
  actor?: string | null;
  actorName?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
};
const AUDIT_TYPE: Record<EditableKind, string> = {
  buildings: 'building',
  roads: 'road',
  networks: 'network',
  'network-nodes': 'networkNode',
  'network-segments': 'networkSegment',
};
const SKIP_DIFF = new Set(['updatedAt', 'createdAt', 'geometry', 'minLongitude', 'maxLongitude', 'minLatitude', 'maxLatitude', 'id']);
type Problem = { key: MessageKey; params?: MessageParams } | null;

/** Form values as strings: dates trimmed to YYYY-MM-DD, booleans as 'true'/'false', digits normalised to 0-9. */
export function recordValues(kind: EditableKind, record: Asset): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of FIELDS[kind]) {
    const value = record[field.key];
    values[field.key] = value == null ? (BOOLEAN_FIELDS.includes(field.key) ? 'false' : '') : field.type === 'date' ? String(value).slice(0, 10) : clean(value);
  }
  return values;
}

export function validateField(field: Field, raw: string, label: string): Problem {
  const value = toLatinDigits(raw).trim();
  if (field.required && !value) return { key: field.type === 'select' ? 'admin.validation.choose' : 'admin.validation.enter', params: { field: label } };
  if (field.type !== 'number' || value === '') return null;
  const number = parseLocalizedNumber(value);
  if (!Number.isFinite(number)) return { key: 'console.validation.number' };
  if (field.integer && !Number.isInteger(number)) return { key: 'console.validation.integer' };
  if (field.min != null && field.max != null && (number < field.min || number > field.max))
    return { key: 'console.validation.range', params: { min: field.min, max: field.max } };
  if (field.min != null && number < field.min) return { key: 'console.validation.min', params: { min: field.min } };
  return null;
}

/** The PATCH payload of the previous console: empty values are left out, booleans and numbers are typed. */
export function recordPayload(kind: EditableKind, values: Record<string, string>) {
  const payload: Record<string, unknown> = {};
  for (const field of FIELDS[kind]) {
    const raw = toLatinDigits(values[field.key] ?? '').trim();
    if (raw === '') continue;
    payload[field.key] = field.type === 'number' ? parseLocalizedNumber(raw) : BOOLEAN_FIELDS.includes(field.key) ? raw === 'true' : raw;
  }
  return payload;
}

export default function RecordPanel({
  kind,
  record: initial,
  request,
  can,
  utilityTypes,
  docked,
  startInEdit,
  onAssess,
  onEditShape,
  onClose,
  onSaved,
  onRemoved,
}: {
  kind: Exclude<EditableKind, 'buildings'>;
  record: Asset;
  request: Request;
  can: Can;
  /** The network types the person may work on (the type select lists only these). */ utilityTypes: readonly string[];
  docked: boolean;
  startInEdit?: boolean;
  onAssess?: (target: AssessmentTarget) => void;
  /** Data editors: opens the 3D map on this road with its line ready to edit. */
  onEditShape?: (record: Asset) => void;
  onClose: () => void;
  onSaved: (record: Asset, message: string) => void;
  onRemoved: (record: Asset, message: string) => void;
}) {
  const { t, language } = useI18n();
  const [record, setRecord] = useState<Asset>(initial);
  const [editing, setEditing] = useState(Boolean(startInEdit));
  const [values, setValues] = useState<Record<string, string>>(() => recordValues(kind, initial));
  const [errors, setErrors] = useState<Record<string, Problem>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<AuditEntry[] | null>(null);
  const [historyState, setHistoryState] = useState<'loading' | 'ready' | 'forbidden' | 'error'>('loading');
  const [confirming, setConfirming] = useState(false);
  const [networks, setNetworks] = useState<Asset[]>([]);
  const [nodes, setNodes] = useState<Asset[]>([]);
  // A data editor proposes changes to a road's data and line (edits/data-edit.tsx); condition and history are not part of it.
  const dataOnly = kind === 'roads' && can('edits.submit') && !can('roads.edit');
  const allowed = new Set<string>(dataOnly ? DATA_EDIT_FIELDS.road : []);
  const { edit: openEdit, reload: reloadEdit } = useOpenEdit(request, 'road', String(initial.id ?? ''), dataOnly);
  const waiting = openEdit?.status === 'SUBMITTED';
  const intent = useRef<'draft' | 'submit'>('submit');
  const sections = [
    ...SECTIONS[kind]
      .filter((section) => section.fields.length && !(dataOnly && section.id === 'condition'))
      .map((section) => ({ ...section, fields: section.fields.filter((key) => key !== 'editorNote' || can('notes.view')) })),
    ...(dataOnly ? [] : [{ id: 'history' as const, fields: [] as string[] }]),
  ];
  const [openSections, setOpenSections] = useStoredState<Record<string, boolean>>(
    `console.${kind}.sections`,
    Object.fromEntries(sections.map((section, index) => [section.id, index < 3])),
  );
  const panel = useRef<HTMLElement>(null);
  const { copied, copy } = useCopy();
  const copyText = kindCopy(kind);
  useFocusTrap(!docked, panel);
  const canEdit = can(kind === 'roads' ? 'roads.edit' : 'networks.edit');
  const readsLog = can('audit.view') || can('audit.view_own');
  const assessable = kind === 'roads' ? 'road' : kind === 'network-nodes' ? 'networkNode' : kind === 'network-segments' ? 'networkSegment' : null;

  useEffect(() => {
    setRecord(initial);
    setValues(recordValues(kind, initial));
    setErrors({});
    setError('');
    setEditing(Boolean(startInEdit) && canEdit);
    let cancelled = false;
    if (initial.id)
      request<Asset>(`/assets/${ENDPOINTS[kind]}/${encodeURIComponent(initial.id)}`)
        .then((fresh) => {
          if (!cancelled) {
            setRecord(fresh);
            setValues(recordValues(kind, fresh));
          }
        })
        .catch(() => {
          /* keep the list copy */
        });
    if (kind === 'network-nodes' || kind === 'network-segments') {
      request<{ data: Asset[] }>('/assets/networks?page=1&limit=100')
        .then((result) => {
          if (!cancelled) setNetworks(result.data);
        })
        .catch(() => {});
      if (kind === 'network-segments')
        request<{ data: Asset[] }>('/assets/network-nodes?page=1&limit=100')
          .then((result) => {
            if (!cancelled) setNodes(result.data);
          })
          .catch(() => {});
    }
    if (!readsLog) {
      setHistoryState('forbidden');
      return () => {
        cancelled = true;
      };
    }
    setHistoryState('loading');
    const term = kind === 'roads' ? String(initial.externalId || initial.nameAr || initial.name || '') : '';
    request<{ data: AuditEntry[] }>(`/assets/audit?page=1&limit=100&entityType=${AUDIT_TYPE[kind]}${term ? `&search=${encodeURIComponent(term)}` : ''}`)
      .then((result) => {
        if (!cancelled) {
          setHistory(result.data.filter((entry) => entry.entityId === initial.id).slice(0, 10));
          setHistoryState('ready');
        }
      })
      .catch((reason: Error & { status?: number }) => {
        if (!cancelled) setHistoryState(reason.status === 403 ? 'forbidden' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [canEdit, readsLog, initial, kind, request, startInEdit]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    window.requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('h2')?.focus());
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy && !confirming) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [busy, confirming, onClose]);

  const title = recordTitle(t, language, kind, record);
  const fieldOf = (key: string) => FIELDS[kind].find((field) => field.key === key)!;
  const allOpen = sections.every((section) => openSections[section.id]);
  const setAll = (open: boolean) => setOpenSections(Object.fromEntries(sections.map((section) => [section.id, open])));
  const setValue = (key: string, value: string) => {
    setValues((old) => ({ ...old, [key]: value }));
    if (errors[key]) setErrors((old) => ({ ...old, [key]: null }));
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const found = Object.fromEntries(FIELDS[kind].map((field) => [field.key, validateField(field, values[field.key] ?? '', t(field.label))]));
    setErrors(found);
    const first = FIELDS[kind].find((field) => found[field.key]);
    if (first) {
      const section = SECTIONS[kind].find((item) => item.fields.includes(first.key));
      if (section) setOpenSections((old) => ({ ...old, [section.id]: true }));
      window.requestAnimationFrame(() => document.getElementById(`record-${first.key}`)?.focus());
      return;
    }
    setBusy(true);
    setError('');
    if (dataOnly) {
      try {
        const changes = changedFields('road', recordPayload(kind, values), recordPayload(kind, recordValues(kind, record)));
        if (!Object.keys(changes).length && !openEdit?.changes.geometry) {
          setError(t('edits.noChanges'));
          return;
        }
        const submit = intent.current === 'submit';
        await saveEdit(request, { entity: 'road', entityId: String(record.id), open: openEdit, changes, submit });
        reloadEdit();
        setEditing(false);
        setValues(recordValues(kind, record));
        onSaved(record, t(submit ? 'edits.notice.submitted' : 'edits.notice.saved'));
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : t('admin.error.save'));
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      const saved = await request<Asset>(`/assets/${ENDPOINTS[kind]}/${encodeURIComponent(String(record.id))}`, {
        method: 'PATCH',
        body: JSON.stringify(recordPayload(kind, values)),
      });
      const next = { ...record, ...saved };
      setRecord(next);
      setValues(recordValues(kind, next));
      setEditing(false);
      onSaved(next, t('admin.notice.saved'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.save'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await request(`/assets/${ENDPOINTS[kind]}/${encodeURIComponent(String(record.id))}`, { method: 'DELETE' });
      setConfirming(false);
      onRemoved(record, t('admin.notice.deleted', { name: title }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.action'));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  const display = (field: Field) => {
    const value = record[field.key];
    if (value == null || value === '') return <Empty />;
    if (field.key === 'networkId') return toLatinDigits(String((record.network as Asset | undefined)?.name ?? value));
    if (field.key === 'fromNodeId' || field.key === 'toNodeId')
      return (
        <code className={styles.code} dir="ltr">
          {toLatinDigits(String(value))}
        </code>
      );
    if (field.type === 'select')
      return BOOLEAN_FIELDS.includes(field.key) ? t(value === true || value === 'true' ? 'common.yes' : 'common.no') : valueLabel(t, value);
    if (field.type === 'date') return <span className={styles.date}>{formatDate(String(value))}</span>;
    if (field.type === 'number')
      return (
        <bdi className={ui.figure} dir="ltr">
          {formatNumber(String(value))}
        </bdi>
      );
    if (field.key === 'externalId')
      return (
        <code className={styles.code} dir="ltr">
          {toLatinDigits(String(value))}
        </code>
      );
    return toLatinDigits(String(value));
  };

  const control = (field: Field) => {
    const id = `record-${field.key}`,
      problem = errors[field.key];
    const base = {
      id,
      value: values[field.key] ?? '',
      'aria-invalid': problem ? true : undefined,
      'aria-describedby': problem || field.help ? `${id}-help` : undefined,
      onBlur: () => setErrors((old) => ({ ...old, [field.key]: validateField(field, values[field.key] ?? '', t(field.label)) })),
    } as const;
    const common = { ...base, className: ui.input } as const;
    let input: React.ReactNode;
    if (field.type === 'select') {
      const options =
        field.key === 'networkId'
          ? networks.map((network) => networkOption(t, language, network))
          : field.key === 'fromNodeId' || field.key === 'toNodeId'
            ? nodes
                .filter((node) => !values.networkId || node.networkId === values.networkId)
                .map((node) => ({ value: String(node.id), label: recordTitle(t, language, 'network-nodes', node) }))
            : (field.options ?? [])
                .filter((option) => field.key !== 'utilityType' || utilityTypes.includes(option))
                .map((option): SelectOption => ({ value: option, label: optionLabel(t, option) }));
      input = (
        <Select
          {...base}
          onChange={(event) => setValue(field.key, event.target.value)}
          required={field.required}
          placeholder={BOOLEAN_FIELDS.includes(field.key) ? undefined : t('admin.form.choose')}
          options={options}
        />
      );
    } else if (field.type === 'textarea')
      input = <textarea {...common} rows={3} maxLength={4000} onChange={(event) => setValue(field.key, event.target.value)} />;
    else if (field.type === 'date')
      input = (
        <DatePicker
          {...base}
          required={field.required}
          max={PAST_DATE_FIELDS.has(field.key) ? todayIsoDay() : undefined}
          onChange={(event) => setValue(field.key, event.target.value)}
        />
      );
    else
      input = (
        <input
          {...common}
          type="text"
          dir={field.type === 'number' || field.key === 'externalId' ? 'ltr' : undefined}
          inputMode={field.type === 'number' ? (field.integer ? 'numeric' : 'decimal') : undefined}
          onChange={(event) => setValue(field.key, event.target.value)}
        />
      );
    return (
      <div key={field.key} className={cx(ui.field, field.wide && styles.itemWide)}>
        <label htmlFor={id}>
          {t(field.label)}
          {field.required && <span className={ui.muted}> {t('admin.form.required')}</span>}
        </label>
        {input}
        <small id={`${id}-help`} data-error={problem ? '' : undefined}>
          {problem ? t(problem.key, problem.params) : field.help ? t(field.help) : ''}
        </small>
      </div>
    );
  };

  const centre = recordCentre(record);
  const sectionBody = (fields: string[], id: string) => {
    const list = fields.map(fieldOf);
    const extra =
      id === 'location' && !editing ? (
        <div className={styles.item}>
          <dt>{t('console.building.coordinates')}</dt>
          <dd>
            {centre ? (
              <code className={styles.code} dir="ltr">
                {formatNumber(centre[1], { maximumFractionDigits: 6, minimumFractionDigits: 6 })},{' '}
                {formatNumber(centre[0], { maximumFractionDigits: 6, minimumFractionDigits: 6 })}
              </code>
            ) : (
              <Empty />
            )}
          </dd>
        </div>
      ) : null;
    return editing ? (
      <div className={styles.formGrid}>
        {list.map((field) =>
          !dataOnly || allowed.has(field.key) ? (
            control(field)
          ) : (
            <div key={field.key} className={cx(ui.field, field.wide && styles.itemWide)}>
              <span className={ui.fieldLabel}>{t(field.label)}</span>
              <span>{display(field)}</span>
            </div>
          ),
        )}
      </div>
    ) : (
      <dl className={styles.grid}>
        {list.map((field) => (
          <div key={field.key} className={cx(styles.item, field.wide && styles.itemWide)}>
            <dt>{t(field.label)}</dt>
            <dd>{display(field)}</dd>
          </div>
        ))}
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
  const format = (value: unknown) =>
    value == null || value === '' ? <Empty /> : typeof value === 'object' ? JSON.stringify(value) : toLatinDigits(String(value));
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
      <p className={ui.muted}>{t('console.record.historyEmpty')}</p>
    ) : (
      <ol className={styles.history}>
        {history.map((entry) => (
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
              {diff(entry).length ? (
                <table className={styles.diff}>
                  <thead>
                    <tr>
                      <th scope="col">{t('console.building.diffField')}</th>
                      <th scope="col">{t('console.building.diffBefore')}</th>
                      <th scope="col">{t('console.building.diffAfter')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diff(entry).map((key) => {
                      const field = FIELDS[kind].find((item) => item.key === key);
                      return (
                        <tr key={key}>
                          <th scope="row">{field ? t(field.label) : <code dir="ltr">{key}</code>}</th>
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
        ))}
      </ol>
    );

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
        aria-labelledby="record-title"
        role={docked ? 'complementary' : 'dialog'}
        aria-modal={docked ? undefined : true}
      >
        <header className={styles.panelHead}>
          <div className={styles.panelTitle}>
            <h2 id="record-title" tabIndex={-1}>
              {title}
            </h2>
            <div className={styles.idRow}>
              <code dir="ltr" className={styles.code}>
                {toLatinDigits(String(record.externalId || record.id))}
              </code>
              <IconButton
                icon={copied ? 'check' : 'copy'}
                label={t(copied ? 'console.copied' : 'console.copyId')}
                onClick={() => void copy(String(record.externalId || record.id))}
                size="sm"
              />
            </div>
          </div>
          <div className={styles.panelActions}>
            {!editing && !record.deletedAt && assessable && can('assessments.submit') && onAssess && (
              <button
                type="button"
                className={button(canEdit ? 'secondary' : 'primary', 'sm')}
                onClick={() => onAssess({ entityType: assessable, entity: record as AssessmentTarget['entity'] })}
              >
                <Icon name="edit" />
                {t('access.assessment.new')}
              </button>
            )}
            {(dataOnly || (kind === 'roads' && can('roads.edit'))) && !editing && !record.deletedAt && onEditShape && !waiting && (
              <button type="button" className={button('secondary', 'sm')} onClick={() => onEditShape(record)}>
                <Icon name="map" />
                {t('edits.action.editLine')}
              </button>
            )}
            {dataOnly && !editing && !record.deletedAt && (
              <button
                type="button"
                className={button('primary', 'sm')}
                disabled={waiting}
                onClick={() => {
                  const proposal = proposalValues(openEdit);
                  const proposed = recordValues(kind, { ...record, ...proposal } as Asset);
                  setValues({ ...recordValues(kind, record), ...Object.fromEntries(Object.keys(proposal).map((key) => [key, proposed[key]])) });
                  setEditing(true);
                }}
              >
                <Icon name="edit" />
                {t('edits.action.propose')}
              </button>
            )}
            {!editing && !record.deletedAt && canEdit && (
              <button type="button" className={button('secondary', 'sm')} onClick={() => setEditing(true)}>
                <Icon name="edit" />
                {t('admin.action.edit')}
              </button>
            )}
            <IconButton icon="close" label={t('console.building.close')} onClick={onClose} side="bottom-end" disabled={busy} />
          </div>
        </header>
        <div className={styles.panelSummary}>
          <div className={styles.summaryRow}>
            <span className={ui.muted}>
              {valueLabel(
                t,
                kind === 'roads' ? record.roadClass : kind === 'networks' ? record.utilityType : kind === 'network-nodes' ? record.nodeKind : record.assetKind,
              )}
            </span>
            <Badge tone={record.deletedAt ? 'neutral' : statusTone(record.status, record.condition)}>
              {record.deletedAt ? t('admin.status.deleted') : valueLabel(t, record.status || 'UNKNOWN')}
            </Badge>
          </div>
          {dataOnly && <EditBanner edit={openEdit} />}
          {editing && dataOnly && <Banner tone="info">{t('edits.reviewNote')}</Banner>}
        </div>
        <form className={styles.panelForm} onSubmit={save} noValidate>
          <div className={styles.panelTools}>
            <span className={ui.muted}>
              {t(editing ? 'console.building.editing' : 'console.building.updated', {
                date: record.updatedAt ? formatDate(record.updatedAt) : t('console.notRecorded'),
              })}
            </span>
            <ExpandAll allOpen={allOpen} onChange={setAll} />
          </div>
          <div className={styles.panelBody}>
            {sections.map((section) => (
              <Collapsible
                key={section.id}
                id={`${kind}-${section.id}`}
                variant="section"
                title={t(
                  section.id === 'history'
                    ? 'console.building.section.history'
                    : section.id === 'condition'
                      ? 'admin.form.section.conditionOnly'
                      : SECTION_LABEL[section.id],
                )}
                meta={section.id === 'history' && history?.length ? <span className={styles.sectionCount}>{formatNumber(history.length)}</span> : undefined}
                open={Boolean(openSections[section.id])}
                onOpenChange={(open) => setOpenSections((old) => ({ ...old, [section.id]: open }))}
              >
                {section.id === 'history' ? historyBody : sectionBody(section.fields, section.id)}
              </Collapsible>
            ))}
            {kind === 'roads' && record.id && !editing && <ClosuresSection roadId={String(record.id)} request={request} can={can} version={record.updatedAt} />}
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
                  {t(copyText.delete)}
                </button>
              )}
              <span className={styles.footSpacer} />
              <button
                type="button"
                className={button('secondary')}
                onClick={() => {
                  setEditing(false);
                  setValues(recordValues(kind, record));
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
        confirmLabel={t(copyText.delete)}
        tone="danger"
        onConfirm={() => void remove()}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
