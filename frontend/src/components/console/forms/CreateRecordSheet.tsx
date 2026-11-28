'use client';
/**
 * Create a record (DESIGN.md §8 dialogs, §11): a sheet from the reading-start edge with the record model's sections as
 * an accordion, validation on blur, and a location section where coordinates are typed or picked on an inline 3D map
 * (the map loads only when asked, so no modal is stacked on the sheet). The geometry is the one the previous console
 * sent: a point for networks and nodes, a start-to-end line for roads and segments, a footprint box for buildings.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import styles from '../register/register.module.css';
import formStyles from './forms.module.css';
import { Banner, Collapsible, ExpandAll, Icon, button, cx, ui } from '../ui';
import type { Request } from '../session';
import { recordPayload, validateField } from '../register/RecordPanel';
import Dialog from '../../admin/Dialog';
import { BOOLEAN_FIELDS, CREATE_DEFAULTS, ENDPOINTS, FIELDS, SECTIONS, SECTION_LABEL, kindCopy, optionLabel, recordTitle, type Field } from '../../admin/model';
import type { Asset, EditableKind } from '../../admin/api';
import { useI18n } from '@/i18n/react';
import type { MessageKey, MessageParams } from '@/i18n/translate';
import { formatNumber, parseLocalizedNumber, toLatinDigits } from '@/i18n/format';

type GeometryKey = 'longitude' | 'latitude' | 'width' | 'depth' | 'startLongitude' | 'startLatitude' | 'endLongitude' | 'endLatitude';
const GEOMETRY_LABEL: Record<GeometryKey, MessageKey> = { longitude: 'admin.geometry.longitude', latitude: 'admin.geometry.latitude', width: 'admin.geometry.width', depth: 'admin.geometry.depth', startLongitude: 'admin.geometry.startLongitude', startLatitude: 'admin.geometry.startLatitude', endLongitude: 'admin.geometry.endLongitude', endLatitude: 'admin.geometry.endLatitude' };
const isLine = (kind: EditableKind) => kind === 'roads' || kind === 'network-segments';
const geometryKeys = (kind: EditableKind): GeometryKey[] => kind === 'buildings' ? ['longitude', 'latitude', 'width', 'depth'] : isLine(kind) ? ['startLongitude', 'startLatitude', 'endLongitude', 'endLatitude'] : ['longitude', 'latitude'];
type Problem = { key: MessageKey; params?: MessageParams } | null;

/** The GeoJSON the API expects, built from the typed or picked coordinates. */
function createGeometry(kind: EditableKind, input: Record<GeometryKey, string>) {
  const get = (key: GeometryKey) => parseLocalizedNumber(input[key]);
  if (kind === 'networks' || kind === 'network-nodes') return { type: 'Point', coordinates: [get('longitude'), get('latitude')] };
  if (isLine(kind)) return { type: 'LineString', coordinates: [[get('startLongitude'), get('startLatitude')], [get('endLongitude'), get('endLatitude')]] };
  const x = get('longitude'), y = get('latitude'), w = get('width'), d = get('depth');
  const dx = w / (111320 * Math.cos(y * Math.PI / 180)), dy = d / 111320;
  return { type: 'Polygon', coordinates: [[[x - dx / 2, y - dy / 2], [x + dx / 2, y - dy / 2], [x + dx / 2, y + dy / 2], [x - dx / 2, y + dy / 2], [x - dx / 2, y - dy / 2]]] };
}

function initialValues(kind: EditableKind) {
  const values: Record<string, string> = {};
  for (const field of FIELDS[kind]) values[field.key] = CREATE_DEFAULTS[field.key] ?? (BOOLEAN_FIELDS.includes(field.key) ? 'false' : field.options?.length && field.required ? field.options[0] : '');
  return values;
}
const emptyGeometry = (): Record<GeometryKey, string> => ({ longitude: '', latitude: '', width: '', depth: '', startLongitude: '', startLatitude: '', endLongitude: '', endLatitude: '' });

export default function CreateRecordSheet({ kind, open, request, onClose, onCreated }: { kind: EditableKind; open: boolean; request: Request; onClose: () => void; onCreated: (record: Asset, message: string) => void }) {
  const { t, language } = useI18n();
  const copy = kindCopy(kind);
  const [values, setValues] = useState<Record<string, string>>(() => initialValues(kind));
  const [geometry, setGeometry] = useState<Record<GeometryKey, string>>(emptyGeometry);
  const [errors, setErrors] = useState<Record<string, Problem>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const [pickStep, setPickStep] = useState<'start' | 'end'>('start');
  const [networks, setNetworks] = useState<Asset[]>([]);
  const [nodes, setNodes] = useState<Asset[]>([]);
  const sections = [{ id: 'location' as const, fields: [] as string[] }, ...SECTIONS[kind].filter((section) => section.fields.length && section.id !== 'location')];
  const locationFields = SECTIONS[kind].find((section) => section.id === 'location')?.fields ?? [];
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!open) return;
    setValues(initialValues(kind)); setGeometry(emptyGeometry()); setErrors({}); setError(''); setPicking(false); setPickStep('start');
    setOpenSections(Object.fromEntries(sections.map((section) => [section.id, true])));
    if (kind === 'network-nodes' || kind === 'network-segments') {
      request<{ data: Asset[] }>('/assets/networks?page=1&limit=100').then((result) => setNetworks(result.data)).catch(() => {});
      if (kind === 'network-segments') request<{ data: Asset[] }>('/assets/network-nodes?page=1&limit=100').then((result) => setNodes(result.data)).catch(() => {});
    }
  }, [kind, open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Inline map: switch it to pick mode once it is ready, and take the clicked point (the same messages as before).
  useEffect(() => {
    if (!picking) return;
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === 'ALEPPO_MAP_READY') { frame.current?.contentWindow?.postMessage({ type: 'ALEPPO_MAP_PICK_MODE', enabled: true }, window.location.origin); return; }
      if (event.data?.type !== 'ALEPPO_MAP_LOCATION_PICKED') return;
      const longitude = Number(event.data.longitude), latitude = Number(event.data.latitude);
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || longitude < 20 || longitude > 60 || latitude < 10 || latitude > 50) return;
      const fixed = (value: number) => value.toFixed(7);
      if (isLine(kind)) {
        if (pickStep === 'start') { setGeometry((old) => ({ ...old, startLongitude: fixed(longitude), startLatitude: fixed(latitude) })); setPickStep('end'); return; }
        setGeometry((old) => ({ ...old, endLongitude: fixed(longitude), endLatitude: fixed(latitude) }));
      } else setGeometry((old) => ({ ...old, longitude: fixed(longitude), latitude: fixed(latitude) }));
      setErrors((old) => ({ ...old, geometry: null })); setPicking(false); setPickStep('start');
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [kind, pickStep, picking]);

  const validateGeometry = (): Problem => {
    const keys = geometryKeys(kind);
    if (keys.filter((key) => key !== 'width' && key !== 'depth').some((key) => !Number.isFinite(parseLocalizedNumber(geometry[key])))) return { key: isLine(kind) ? 'admin.validation.pickLine' : 'admin.validation.pickPoint' };
    if (kind === 'buildings' && (!(parseLocalizedNumber(geometry.width) > 0) || !(parseLocalizedNumber(geometry.depth) > 0))) return { key: 'admin.validation.size' };
    return null;
  };
  const setValue = (key: string, value: string) => { setValues((old) => ({ ...old, [key]: value })); if (errors[key]) setErrors((old) => ({ ...old, [key]: null })); };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, Problem> = Object.fromEntries(FIELDS[kind].map((field) => [field.key, validateField(field, values[field.key] ?? '', t(field.label))]));
    found.geometry = validateGeometry();
    setErrors(found);
    const firstField = FIELDS[kind].find((field) => found[field.key]);
    if (found.geometry || firstField) {
      const section = found.geometry ? 'location' : SECTIONS[kind].find((item) => item.fields.includes(firstField!.key))?.id;
      if (section) setOpenSections((old) => ({ ...old, [section]: true }));
      window.requestAnimationFrame(() => document.getElementById(found.geometry ? `create-geo-${geometryKeys(kind)[0]}` : `create-${firstField!.key}`)?.focus());
      return;
    }
    setBusy(true); setError('');
    try {
      const payload = recordPayload(kind, values);
      if (payload.repairCost == null) delete payload.costCurrency; // a currency only travels with an amount, as in the building panel
      const created = await request<Asset>(`/assets/${ENDPOINTS[kind]}`, { method: 'POST', body: JSON.stringify({ ...payload, geometry: createGeometry(kind, geometry) }) });
      onCreated(created, t(copy.added));
    } catch (reason) { setError(reason instanceof Error ? reason.message : t('admin.error.save')); }
    finally { setBusy(false); }
  };

  const control = (field: Field) => {
    const id = `create-${field.key}`, problem = errors[field.key];
    const common = { id, className: ui.input, value: values[field.key] ?? '', 'aria-invalid': problem ? true : undefined, 'aria-describedby': `${id}-help`, onBlur: () => setErrors((old) => ({ ...old, [field.key]: validateField(field, values[field.key] ?? '', t(field.label)) })) } as const;
    let input: React.ReactNode;
    if (field.type === 'select') {
      const options = field.key === 'networkId' ? networks.map((network) => ({ value: String(network.id), label: recordTitle(t, language, 'networks', network) }))
        : field.key === 'fromNodeId' || field.key === 'toNodeId' ? nodes.filter((node) => !values.networkId || node.networkId === values.networkId).map((node) => ({ value: String(node.id), label: recordTitle(t, language, 'network-nodes', node) }))
        : (field.options ?? []).map((option) => ({ value: option, label: optionLabel(t, option) }));
      input = <select {...common} onChange={(event) => setValue(field.key, event.target.value)}>{!BOOLEAN_FIELDS.includes(field.key) && <option value="">{t('admin.form.choose')}</option>}{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
    } else if (field.type === 'textarea') input = <textarea {...common} rows={3} maxLength={4000} onChange={(event) => setValue(field.key, event.target.value)} />;
    else input = <input {...common} type={field.type === 'date' ? 'date' : 'text'} dir={field.type === 'number' || field.key === 'externalId' || field.type === 'date' ? 'ltr' : undefined} inputMode={field.type === 'number' ? (field.integer ? 'numeric' : 'decimal') : undefined} onChange={(event) => setValue(field.key, event.target.value)} />;
    return <div key={field.key} className={cx(ui.field, field.wide && styles.itemWide)}>
      <label htmlFor={id}>{t(field.label)}{field.required && <span className={ui.muted}> {t('admin.form.required')}</span>}</label>
      {input}
      <small id={`${id}-help`} data-error={problem ? '' : undefined}>{problem ? t(problem.key, problem.params) : field.help ? t(field.help) : ''}</small>
    </div>;
  };

  const fieldOf = (key: string) => FIELDS[kind].find((field) => field.key === key)!;
  const allOpen = sections.every((section) => openSections[section.id]);
  const location = <>
    <p className={cx(ui.muted, formStyles.help)}>{t(isLine(kind) ? 'admin.form.locationHelpLine' : 'admin.form.locationHelpPoint')}</p>
    <div className={formStyles.pickRow}>
      <button type="button" className={button('secondary', 'sm')} aria-expanded={picking} aria-controls="create-map" onClick={() => { setPicking((value) => !value); setPickStep('start'); }}><Icon name="pin" />{t(picking ? 'admin.pick.cancel' : 'admin.form.pickOnMap')}</button>
      {picking && <span className={formStyles.pickStatus} role="status">{t(isLine(kind) ? (pickStep === 'start' ? 'admin.pick.start' : 'admin.pick.end') : 'admin.pick.point')}</span>}
    </div>
    {picking && <div id="create-map" className={formStyles.map}><iframe ref={frame} src="/aleppo-3d" title={t('admin.mapFrame')} /></div>}
    <div className={styles.formGrid}>{geometryKeys(kind).map((key) => {
      return <div key={key} className={ui.field}>
        <label htmlFor={`create-geo-${key}`}>{t(GEOMETRY_LABEL[key])}</label>
        <input id={`create-geo-${key}`} className={ui.input} dir="ltr" inputMode="decimal" value={geometry[key]} aria-invalid={errors.geometry ? true : undefined} aria-describedby="create-geo-help"
          onChange={(event) => { setGeometry((old) => ({ ...old, [key]: toLatinDigits(event.target.value) })); setErrors((old) => ({ ...old, geometry: null })); }} />
      </div>;
    })}</div>
    <small id="create-geo-help" className={cx(formStyles.geoHelp, errors.geometry && formStyles.geoError)}>{errors.geometry ? t(errors.geometry.key, errors.geometry.params) : kind === 'buildings' && geometry.width && geometry.depth ? t('console.forms.footprint', { area: formatNumber(parseLocalizedNumber(geometry.width) * parseLocalizedNumber(geometry.depth), { maximumFractionDigits: 0 }) }) : ''}</small>
    {locationFields.length > 0 && <div className={styles.formGrid}>{locationFields.map((key) => control(fieldOf(key)))}</div>}
  </>;

  return <Dialog open={open} onClose={onClose} busy={busy} title={t(copy.add)} size="lg">
    <form onSubmit={submit} className={formStyles.form} noValidate>
      <div className={formStyles.tools}><span className={ui.muted}>{t('console.forms.requiredNote')}</span><ExpandAll allOpen={allOpen} onChange={(value) => setOpenSections(Object.fromEntries(sections.map((section) => [section.id, value])))} /></div>
      <div className={formStyles.sections}>
        {sections.map((section) => <Collapsible key={section.id} id={`create-${kind}-${section.id}`} variant="section" title={t(section.id !== 'location' && kind !== 'buildings' && section.id === 'condition' ? 'admin.form.section.conditionOnly' : SECTION_LABEL[section.id])}
          open={openSections[section.id] !== false} onOpenChange={(value) => setOpenSections((old) => ({ ...old, [section.id]: value }))}>
          {section.id === 'location' ? location : <div className={styles.formGrid}>{section.fields.map((key) => control(fieldOf(key)))}</div>}
        </Collapsible>)}
      </div>
      {error && <Banner tone="danger" onDismiss={() => setError('')}>{error}</Banner>}
      <div className={formStyles.actions}>
        <button type="button" className={button('secondary')} onClick={onClose} disabled={busy}>{t('common.cancel')}</button>
        <button type="submit" className={button('primary')} disabled={busy} aria-busy={busy}>{busy ? t('common.saving') : t(copy.save)}</button>
      </div>
    </form>
  </Dialog>;
}
