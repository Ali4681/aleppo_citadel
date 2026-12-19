'use client';
/**
 * Create a record (DESIGN.md §8 dialogs, §11): a sheet from the reading-start edge with the record model's sections as
 * an accordion, validation on blur, and a location section where coordinates are typed or picked on an inline 3D map
 * (the map loads only when asked, so no modal is stacked on the sheet). The geometry is the one the previous console
 * sent: a point for networks and nodes, a line for roads and segments, a footprint box for buildings.
 * Roads and segments are drawn on the map (src/lib/map/road-draw.ts): start, end and any bends in between, with markers,
 * a live preview and snapping there, and the coordinates kept in step both ways (fields here, points there). The map
 * stays open until the record is saved or the drawing cancelled; Save in the map's bar submits this form.
 */
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import styles from '../register/register.module.css';
import formStyles from './forms.module.css';
import { Banner, Collapsible, ExpandAll, Icon, button, cx, ui } from '../ui';
import { Select, type SelectOption } from '../Select';
import { DatePicker } from '../DatePicker';
import type { Request } from '../session';
import { recordPayload, validateField } from '../register/RecordPanel';
import Dialog from '../../admin/Dialog';
import {
  BOOLEAN_FIELDS,
  CREATE_DEFAULTS,
  ENDPOINTS,
  FIELDS,
  SECTIONS,
  SECTION_LABEL,
  kindCopy,
  optionLabel,
  PAST_DATE_FIELDS,
  networkOption,
  recordTitle,
  type Field,
} from '../../admin/model';
import type { Asset, EditableKind } from '../../admin/api';
import { useI18n } from '@/i18n/react';
import type { MessageKey, MessageParams } from '@/i18n/translate';
import { formatNumber, parseLocalizedNumber, todayIsoDay, toLatinDigits } from '@/i18n/format';

type GeometryKey = 'longitude' | 'latitude' | 'width' | 'depth' | 'startLongitude' | 'startLatitude' | 'endLongitude' | 'endLatitude';
const GEOMETRY_LABEL: Record<GeometryKey, MessageKey> = {
  longitude: 'admin.geometry.longitude',
  latitude: 'admin.geometry.latitude',
  width: 'admin.geometry.width',
  depth: 'admin.geometry.depth',
  startLongitude: 'admin.geometry.startLongitude',
  startLatitude: 'admin.geometry.startLatitude',
  endLongitude: 'admin.geometry.endLongitude',
  endLatitude: 'admin.geometry.endLatitude',
};
const isLine = (kind: EditableKind) => kind === 'roads' || kind === 'network-segments';
const geometryKeys = (kind: EditableKind): GeometryKey[] =>
  kind === 'buildings'
    ? ['longitude', 'latitude', 'width', 'depth']
    : isLine(kind)
      ? ['startLongitude', 'startLatitude', 'endLongitude', 'endLatitude']
      : ['longitude', 'latitude'];
type Problem = { key: MessageKey; params?: MessageParams } | null;
/** Bends between the start and the end of a line, as typed: [longitude, latitude]. */
type Vertex = [string, string];
type LonLat = [number, number];
const fixed = (value: number) => value.toFixed(7);

/** The GeoJSON the API expects, built from the typed or picked coordinates. */
function createGeometry(kind: EditableKind, input: Record<GeometryKey, string>, middle: Vertex[]) {
  const get = (key: GeometryKey) => parseLocalizedNumber(input[key]);
  if (kind === 'networks' || kind === 'network-nodes') return { type: 'Point', coordinates: [get('longitude'), get('latitude')] };
  if (isLine(kind))
    return {
      type: 'LineString',
      coordinates: [
        [get('startLongitude'), get('startLatitude')],
        ...middle.map(([x, y]) => [parseLocalizedNumber(x), parseLocalizedNumber(y)]),
        [get('endLongitude'), get('endLatitude')],
      ],
    };
  const x = get('longitude'),
    y = get('latitude'),
    w = get('width'),
    d = get('depth');
  const dx = w / (111320 * Math.cos((y * Math.PI) / 180)),
    dy = d / 111320;
  return {
    type: 'Polygon',
    coordinates: [
      [
        [x - dx / 2, y - dy / 2],
        [x + dx / 2, y - dy / 2],
        [x + dx / 2, y + dy / 2],
        [x - dx / 2, y + dy / 2],
        [x - dx / 2, y - dy / 2],
      ],
    ],
  };
}

/** utilityTypes: the network types the person may create (a utility company: its own only). */
function initialValues(kind: EditableKind, utilityTypes: readonly string[]) {
  const values: Record<string, string> = {};
  for (const field of FIELDS[kind])
    values[field.key] =
      CREATE_DEFAULTS[field.key] ?? (BOOLEAN_FIELDS.includes(field.key) ? 'false' : field.options?.length && field.required ? field.options[0] : '');
  if ('utilityType' in values && !utilityTypes.includes(values.utilityType)) values.utilityType = utilityTypes[0] ?? '';
  return values;
}
const emptyGeometry = (): Record<GeometryKey, string> => ({
  longitude: '',
  latitude: '',
  width: '',
  depth: '',
  startLongitude: '',
  startLatitude: '',
  endLongitude: '',
  endLatitude: '',
});
const pairOf = (longitude: string, latitude: string): LonLat | null => {
  const x = parseLocalizedNumber(longitude),
    y = parseLocalizedNumber(latitude);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
};
/** The line's points as typed, for the map: start, the bends, end (each only once it is a valid pair). */
function linePoints(geometry: Record<GeometryKey, string>, middle: Vertex[]): LonLat[] {
  return [
    pairOf(geometry.startLongitude, geometry.startLatitude),
    ...middle.map(([x, y]) => pairOf(x, y)),
    pairOf(geometry.endLongitude, geometry.endLatitude),
  ].filter((point): point is LonLat => point !== null);
}
const inArea = ([longitude, latitude]: LonLat) =>
  Number.isFinite(longitude) && Number.isFinite(latitude) && longitude >= 20 && longitude <= 60 && latitude >= 10 && latitude <= 50;

export default function CreateRecordSheet({
  kind,
  open,
  request,
  utilityTypes,
  onClose,
  onCreated,
}: {
  kind: EditableKind;
  open: boolean;
  request: Request;
  utilityTypes: readonly string[];
  onClose: () => void;
  onCreated: (record: Asset, message: string) => void;
}) {
  const { t, language } = useI18n();
  const copy = kindCopy(kind);
  const [values, setValues] = useState<Record<string, string>>(() => initialValues(kind, utilityTypes));
  const [geometry, setGeometry] = useState<Record<GeometryKey, string>>(emptyGeometry);
  const [errors, setErrors] = useState<Record<string, Problem>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const [middle, setMiddle] = useState<Vertex[]>([]);
  /** The line as it was when drawing started, restored by Cancel or Esc. */
  const beforeDrawing = useRef<{ geometry: Record<GeometryKey, string>; middle: Vertex[] } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  const [networks, setNetworks] = useState<Asset[]>([]);
  const [nodes, setNodes] = useState<Asset[]>([]);
  const sections = [
    { id: 'location' as const, fields: [] as string[] },
    ...SECTIONS[kind].filter((section) => section.fields.length && section.id !== 'location'),
  ];
  const locationFields = SECTIONS[kind].find((section) => section.id === 'location')?.fields ?? [];
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!open) return;
    setValues(initialValues(kind, utilityTypes));
    setGeometry(emptyGeometry());
    setMiddle([]);
    setErrors({});
    setError('');
    setPicking(false);
    setOpenSections(Object.fromEntries(sections.map((section) => [section.id, true])));
    if (kind === 'network-nodes' || kind === 'network-segments') {
      request<{ data: Asset[] }>('/assets/networks?page=1&limit=100')
        .then((result) => setNetworks(result.data))
        .catch(() => {});
      if (kind === 'network-segments')
        request<{ data: Asset[] }>('/assets/network-nodes?page=1&limit=100')
          .then((result) => setNodes(result.data))
          .catch(() => {});
    }
  }, [kind, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const toMap = useCallback((message: Record<string, unknown>) => frame.current?.contentWindow?.postMessage(message, window.location.origin), []);
  const line = isLine(kind);
  const drawing = picking && line;
  const latest = useRef({ geometry, middle, width: 0 });
  latest.current = { geometry, middle, width: parseLocalizedNumber(values.widthMeters ?? '') };
  /** Points placed, dragged or removed on the map: start, bends, end. */
  const applyPoints = useCallback((points: LonLat[]) => {
    const [first, ...rest] = points,
      last = rest.length ? rest[rest.length - 1] : undefined;
    setGeometry((old) => ({
      ...old,
      startLongitude: first ? fixed(first[0]) : '',
      startLatitude: first ? fixed(first[1]) : '',
      endLongitude: last ? fixed(last[0]) : '',
      endLatitude: last ? fixed(last[1]) : '',
    }));
    setMiddle(rest.slice(0, -1).map(([x, y]) => [fixed(x), fixed(y)]));
    setErrors((old) => ({ ...old, geometry: null }));
  }, []);
  const startDrawing = () => {
    beforeDrawing.current = { geometry, middle };
    setPicking(true);
  };
  const cancelDrawing = useCallback(() => {
    const before = beforeDrawing.current;
    if (before) {
      setGeometry(before.geometry);
      setMiddle(before.middle);
    }
    beforeDrawing.current = null;
    setPicking(false);
  }, []);

  // Inline map: points take the old pick messages (one click, then the map closes); lines are drawn (road-draw.ts).
  useEffect(() => {
    if (!picking) return;
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      const data = event.data;
      if (data?.type === 'ALEPPO_MAP_READY') {
        if (line)
          toMap({ type: 'ALEPPO_MAP_DRAW', enabled: true, points: linePoints(latest.current.geometry, latest.current.middle), width: latest.current.width });
        else toMap({ type: 'ALEPPO_MAP_PICK_MODE', enabled: true });
        return;
      }
      if (line && data?.type === 'ALEPPO_MAP_DRAW_POINTS' && Array.isArray(data.points)) {
        const points = (data.points as unknown[])
          .filter((point): point is LonLat => Array.isArray(point) && point.length === 2 && inArea([Number(point[0]), Number(point[1])]))
          .map((point) => [Number(point[0]), Number(point[1])] as LonLat);
        if (points.length === data.points.length) applyPoints(points);
        return;
      }
      if (line && data?.type === 'ALEPPO_MAP_DRAW_COMMAND') {
        if (data.command === 'cancel') cancelDrawing();
        else if (data.command === 'save') form.current?.requestSubmit();
        return;
      }
      if (line || data?.type !== 'ALEPPO_MAP_LOCATION_PICKED') return;
      const point: LonLat = [Number(data.longitude), Number(data.latitude)];
      if (!inArea(point)) return;
      setGeometry((old) => ({ ...old, longitude: fixed(point[0]), latitude: fixed(point[1]) }));
      setErrors((old) => ({ ...old, geometry: null }));
      setPicking(false);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [applyPoints, cancelDrawing, line, picking, toMap]);

  // The planned width (roads) draws the line that wide on the map.
  useEffect(() => {
    if (drawing) toMap({ type: 'ALEPPO_MAP_DRAW_WIDTH', width: parseLocalizedNumber(values.widthMeters ?? '') || 0 });
  }, [drawing, toMap, values.widthMeters]);

  // Esc on the map controls next to the frame cancels the drawing rather than closing the sheet (inside the frame,
  // the map handles Esc, Backspace and Enter itself).
  useEffect(() => {
    if (!drawing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || busy || !(event.target instanceof Node) || !mapBox.current?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      cancelDrawing();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy, cancelDrawing, drawing]);

  /** A coordinate typed in the form: the map's markers follow. */
  const typedLine = (nextGeometry: Record<GeometryKey, string>, nextMiddle: Vertex[]) => {
    setGeometry(nextGeometry);
    setMiddle(nextMiddle);
    setErrors((old) => ({ ...old, geometry: null }));
    if (drawing) toMap({ type: 'ALEPPO_MAP_DRAW_SET', points: linePoints(nextGeometry, nextMiddle) });
  };

  const validateGeometry = (): Problem => {
    const keys = geometryKeys(kind);
    if (
      keys.filter((key) => key !== 'width' && key !== 'depth').some((key) => !Number.isFinite(parseLocalizedNumber(geometry[key]))) ||
      (isLine(kind) && middle.some(([x, y]) => !pairOf(x, y)))
    )
      return { key: isLine(kind) ? 'admin.validation.pickLine' : 'admin.validation.pickPoint' };
    if (kind === 'buildings' && (!(parseLocalizedNumber(geometry.width) > 0) || !(parseLocalizedNumber(geometry.depth) > 0)))
      return { key: 'admin.validation.size' };
    return null;
  };
  const setValue = (key: string, value: string) => {
    setValues((old) => ({ ...old, [key]: value }));
    if (errors[key]) setErrors((old) => ({ ...old, [key]: null }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, Problem> = Object.fromEntries(
      FIELDS[kind].map((field) => [field.key, validateField(field, values[field.key] ?? '', t(field.label))]),
    );
    found.geometry = validateGeometry();
    setErrors(found);
    const firstField = FIELDS[kind].find((field) => found[field.key]);
    if (found.geometry || firstField) {
      const section = found.geometry ? 'location' : SECTIONS[kind].find((item) => item.fields.includes(firstField!.key))?.id;
      if (section) setOpenSections((old) => ({ ...old, [section]: true }));
      window.requestAnimationFrame(() =>
        document.getElementById(found.geometry ? `create-geo-${geometryKeys(kind)[0]}` : `create-${firstField!.key}`)?.focus(),
      );
      return;
    }
    setBusy(true);
    setError('');
    try {
      const payload = recordPayload(kind, values);
      if (payload.repairCost == null) delete payload.costCurrency; // a currency only travels with an amount, as in the building panel
      const shape = createGeometry(kind, geometry, middle);
      const created = await request<Asset>(`/assets/${ENDPOINTS[kind]}`, { method: 'POST', body: JSON.stringify({ ...payload, geometry: shape }) });
      if (kind === 'roads') announceRoad(created, shape, values);
      beforeDrawing.current = null;
      setPicking(false);
      onCreated(created, t(copy.added));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.save'));
    } finally {
      setBusy(false);
    }
  };

  const control = (field: Field) => {
    const id = `create-${field.key}`,
      problem = errors[field.key];
    const base = {
      id,
      value: values[field.key] ?? '',
      'aria-invalid': problem ? true : undefined,
      'aria-describedby': `${id}-help`,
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

  const fieldOf = (key: string) => FIELDS[kind].find((field) => field.key === key)!;
  const allOpen = sections.every((section) => openSections[section.id]);
  const pointCount = line ? linePoints(geometry, middle).length : 0;
  const geoField = (key: GeometryKey) => (
    <div key={key} className={ui.field}>
      <label htmlFor={`create-geo-${key}`}>{t(GEOMETRY_LABEL[key])}</label>
      <input
        id={`create-geo-${key}`}
        className={ui.input}
        dir="ltr"
        inputMode="decimal"
        value={geometry[key]}
        aria-invalid={errors.geometry ? true : undefined}
        aria-describedby="create-geo-help"
        onChange={(event) => {
          const next = { ...geometry, [key]: toLatinDigits(event.target.value) };
          if (line) typedLine(next, middle);
          else {
            setGeometry(next);
            setErrors((old) => ({ ...old, geometry: null }));
          }
        }}
      />
    </div>
  );
  // A bend between start and end: point 2, 3, … of the line, with a button to take it out.
  const vertexFields = (vertex: Vertex, index: number) => (
    <Fragment key={`vertex-${index}`}>
      {([0, 1] as const).map((axis) => {
        const id = `create-geo-vertex-${index}-${axis}`;
        return (
          <div key={id} className={ui.field}>
            <label htmlFor={id}>{t(axis === 0 ? 'admin.geometry.pointLongitude' : 'admin.geometry.pointLatitude', { number: index + 2 })}</label>
            <div className={formStyles.vertexRow}>
              <input
                id={id}
                className={ui.input}
                dir="ltr"
                inputMode="decimal"
                value={vertex[axis]}
                aria-invalid={errors.geometry ? true : undefined}
                aria-describedby="create-geo-help"
                onChange={(event) =>
                  typedLine(
                    geometry,
                    middle.map((item, i) =>
                      i === index ? (axis === 0 ? [toLatinDigits(event.target.value), item[1]] : [item[0], toLatinDigits(event.target.value)]) : item,
                    ),
                  )
                }
              />
              {axis === 1 && (
                <button
                  type="button"
                  className={button('ghost', 'sm')}
                  aria-label={t('admin.geometry.removePoint', { number: index + 2 })}
                  title={t('admin.geometry.removePoint', { number: index + 2 })}
                  onClick={() =>
                    typedLine(
                      geometry,
                      middle.filter((_, i) => i !== index),
                    )
                  }
                >
                  <Icon name="trash" />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </Fragment>
  );
  const location = (
    <>
      <p className={cx(ui.muted, formStyles.help)}>{t(line ? 'admin.form.locationHelpLine' : 'admin.form.locationHelpPoint')}</p>
      <div className={formStyles.pickRow}>
        <button
          type="button"
          className={button('secondary', 'sm')}
          aria-expanded={picking}
          aria-controls="create-map"
          onClick={() => {
            if (!picking) {
              if (line) startDrawing();
              else setPicking(true);
            } else if (line) cancelDrawing();
            else setPicking(false);
          }}
        >
          <Icon name="pin" />
          {t(picking ? (line ? 'admin.pick.cancelDrawing' : 'admin.pick.cancel') : line ? 'admin.form.drawOnMap' : 'admin.form.pickOnMap')}
        </button>
        {picking && (
          <span className={formStyles.pickStatus} role="status">
            {t(line ? (pointCount === 0 ? 'admin.pick.start' : pointCount === 1 ? 'admin.pick.end' : 'admin.pick.adjust') : 'admin.pick.point')}
          </span>
        )}
      </div>
      {picking && (
        <div id="create-map" ref={mapBox} className={cx(formStyles.map, line && formStyles.mapDrawing)}>
          <iframe ref={frame} src="/aleppo-3d" title={t(line ? 'admin.mapFrameDraw' : 'admin.mapFrame')} />
        </div>
      )}
      {line ? (
        <div className={styles.formGrid}>
          {geoField('startLongitude')}
          {geoField('startLatitude')}
          {middle.map(vertexFields)}
          {geoField('endLongitude')}
          {geoField('endLatitude')}
        </div>
      ) : (
        <div className={styles.formGrid}>{geometryKeys(kind).map(geoField)}</div>
      )}
      <small id="create-geo-help" className={cx(formStyles.geoHelp, errors.geometry && formStyles.geoError)}>
        {errors.geometry
          ? t(errors.geometry.key, errors.geometry.params)
          : kind === 'buildings' && geometry.width && geometry.depth
            ? t('console.forms.footprint', {
                area: formatNumber(parseLocalizedNumber(geometry.width) * parseLocalizedNumber(geometry.depth), { maximumFractionDigits: 0 }),
              })
            : ''}
      </small>
      {locationFields.length > 0 && <div className={styles.formGrid}>{locationFields.map((key) => control(fieldOf(key)))}</div>}
    </>
  );

  return (
    <Dialog open={open} onClose={onClose} busy={busy} title={t(copy.add)} size="lg">
      <form ref={form} onSubmit={submit} className={formStyles.form} noValidate>
        <div className={formStyles.tools}>
          <span className={ui.muted}>{t('console.forms.requiredNote')}</span>
          <ExpandAll allOpen={allOpen} onChange={(value) => setOpenSections(Object.fromEntries(sections.map((section) => [section.id, value])))} />
        </div>
        <div className={formStyles.sections}>
          {sections.map((section) => (
            <Collapsible
              key={section.id}
              id={`create-${kind}-${section.id}`}
              variant="section"
              title={t(
                section.id !== 'location' && kind !== 'buildings' && section.id === 'condition'
                  ? 'admin.form.section.conditionOnly'
                  : SECTION_LABEL[section.id],
              )}
              open={openSections[section.id] !== false}
              onOpenChange={(value) => setOpenSections((old) => ({ ...old, [section.id]: value }))}
            >
              {section.id === 'location' ? location : <div className={styles.formGrid}>{section.fields.map((key) => control(fieldOf(key)))}</div>}
            </Collapsible>
          ))}
        </div>
        {error && (
          <Banner tone="danger" onDismiss={() => setError('')}>
            {error}
          </Banner>
        )}
        <div className={formStyles.actions}>
          <button type="button" className={button('secondary')} onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </button>
          <button type="submit" className={button('primary')} disabled={busy} aria-busy={busy}>
            {busy ? t('common.saving') : t(copy.save)}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * A new road goes to every open 3D map of this console (other tabs, the map section) over a same-origin channel, so it
 * shows there at once; maps opened later read it from the API anyway. The tags match the API's map features.
 */
function announceRoad(created: Asset, shape: ReturnType<typeof createGeometry>, values: Record<string, string>) {
  if (typeof BroadcastChannel === 'undefined') return;
  const record = created as Asset & { geometry?: unknown; roadClass?: string | null; name?: string | null; nameAr?: string | null; externalId?: string | null };
  const id = String(record.externalId || record.id || '');
  const name = record.name ?? values.name,
    nameAr = record.nameAr ?? values.nameAr;
  const feature = {
    type: 'Feature',
    id,
    geometry: record.geometry && typeof record.geometry === 'object' ? record.geometry : shape,
    properties: {
      kind: 'road',
      source: 'city-assets-database',
      name: name || null,
      nameAr: nameAr || null,
      tags: {
        osm_id: id,
        highway: String(record.roadClass || values.roadClass || 'RESIDENTIAL').toLowerCase(),
        ...(name ? { name } : {}),
        ...(nameAr ? { 'name:ar': nameAr } : {}),
      },
    },
  };
  const channel = new BroadcastChannel('aleppo-map');
  channel.postMessage({ type: 'road-created', feature });
  channel.close();
}
