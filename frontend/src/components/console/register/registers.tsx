'use client';
/**
 * The register pages: buildings, roads, and utility networks with their nodes and segments (DESIGN.md §12). Each is
 * RegisterPage with a config; the columns and KPIs follow what the API can filter, sort and count for that kind.
 */
import { useEffect, useState, type KeyboardEvent } from 'react';
import styles from './register.module.css';
import type { PageProps } from '../AdminConsole';
import RegisterPage, { clearPageParams, statusCell, type Column, type Ctx, type RegisterConfig } from './RegisterPage';
import { Badge, DamageChip, Empty } from '../ui';
import { BOOLEAN_FIELDS, FIELDS, recordCentre, valueLabel, type Field } from '../../admin/model';
import type { Asset, EditableKind } from '../../admin/api';
import { dataLabel, type MessageKey } from '@/i18n/translate';
import { useI18n } from '@/i18n/react';
import { Money } from '../Money';
import { formatDate, formatNumber, parseLocalizedNumber, toLatinDigits } from '@/i18n/format';

const date = (value: unknown) => (value ? <span className={styles.date}>{formatDate(String(value))}</span> : <Empty />);
const enumCell = (value: unknown) => (value ? dataLabel('admin.enum', String(value)) : <Empty />);
const text = (value: unknown) => (value == null || value === '' ? <Empty /> : toLatinDigits(String(value)));
const metres = (value: unknown, ctx: Ctx) =>
  value == null || value === '' ? (
    <Empty />
  ) : (
    <bdi className={styles.figure} dir="ltr">
      {ctx.t('common.unit.metres', { value: formatNumber(String(value)) })}
    </bdi>
  );
const coordinates = (record: Asset) => {
  const centre = recordCentre(record);
  return centre ? (
    <code dir="ltr" className={styles.code}>
      {formatNumber(centre[1], { maximumFractionDigits: 5, minimumFractionDigits: 5 })},{' '}
      {formatNumber(centre[0], { maximumFractionDigits: 5, minimumFractionDigits: 5 })}
    </code>
  ) : (
    <Empty />
  );
};
const updated: Column = {
  key: 'updatedAt',
  label: 'admin.table.updated',
  sort: 'updatedAt',
  className: ['hideNarrow', 'hideWithPanel', 'num'],
  cell: (record) => date(record.updatedAt),
};

/** A field's value for the row details, typed by the record model. */
function fieldValue(field: Field, record: Asset, ctx: Ctx) {
  const value = record[field.key];
  if (value == null || value === '') return <Empty />;
  if (BOOLEAN_FIELDS.includes(field.key)) return ctx.t(value === true || value === 'true' ? 'common.yes' : 'common.no');
  if (field.key === 'networkId') return text((record.network as Asset | undefined)?.name ?? value);
  if (field.type === 'select') return valueLabel(ctx.t, value);
  if (field.type === 'date') return date(value);
  if (field.type === 'number')
    return (
      <bdi className={styles.figure} dir="ltr">
        {formatNumber(String(value))}
      </bdi>
    );
  return text(value);
}
/** Row details: the fields the table does not show (up to ten), then the coordinates. */
const detailsFrom =
  (kind: EditableKind, shown: string[]) =>
  (record: Asset, ctx: Ctx): [MessageKey, React.ReactNode][] => [
    ...FIELDS[kind]
      .filter((field) => !shown.includes(field.key) && field.type !== 'textarea')
      .slice(0, 10)
      .map((field) => [field.label, fieldValue(field, record, ctx)] as [MessageKey, React.ReactNode]),
    ['console.building.coordinates', coordinates(record)],
  ];

export const BUILDINGS: RegisterConfig = {
  kind: 'buildings',
  title: 'admin.section.buildings',
  description: 'admin.description.buildings',
  sourceNote: 'admin.sourceNote.buildings',
  facets: true,
  sortable: true,
  conditionFilter: true,
  districtFilter: true,
  quick: [
    { id: 'all', label: 'console.buildings.quick.all' },
    { id: 'damaged', label: 'console.buildings.quick.damaged' },
    { id: 'severe', label: 'console.buildings.quick.severe' },
    { id: 'destroyed', label: 'console.buildings.quick.destroyed' },
    { id: 'unassessed', label: 'console.buildings.quick.unassessed' },
    { id: 'heritage', label: 'console.buildings.quick.heritage' },
  ],
  kpis: [
    { label: 'console.buildings.kpi.registered', value: (facets) => facets.quick.all, note: 'console.buildings.kpi.registeredNote' },
    { label: 'console.buildings.kpi.damaged', value: (facets) => facets.quick.damaged, note: 'console.buildings.kpi.damagedNote', percent: 0 },
    { label: 'console.buildings.kpi.severe', value: (facets) => facets.quick.severe, note: 'console.buildings.kpi.severeNote', percent: 75 },
    { label: 'console.buildings.kpi.unassessed', value: (facets) => facets.quick.unassessed, note: 'console.buildings.kpi.unassessedNote' },
  ],
  columns: [
    { key: 'use', label: 'admin.field.use', className: ['hideNarrow', 'hideWithPanel'], cell: (record) => enumCell(record.use) },
    { key: 'district', label: 'admin.field.district', sort: 'district', className: ['hideNarrow'], cell: (record) => text(record.district) },
    { key: 'status', label: 'admin.field.status', className: ['hideNarrow'], cell: statusCell },
    { key: 'condition', label: 'admin.table.condition', className: ['hideNarrow', 'hideWithPanel'], cell: (record) => enumCell(record.condition) },
    {
      key: 'damage',
      label: 'admin.table.damage',
      sort: 'damagePercent',
      className: ['damageCell'],
      cell: (record) => <DamageChip value={record.damagePercent} />,
    },
    updated,
  ],
  details: (record, ctx) => {
    const cost = record.repairCost == null || record.repairCost === '' ? null : parseLocalizedNumber(record.repairCost);
    return [
      ['admin.field.use', enumCell(record.use)],
      ['admin.field.district', text(record.district)],
      ['admin.field.status', statusCell(record, ctx)],
      ['admin.table.condition', enumCell(record.condition)],
      ['admin.field.buildingMaterial', enumCell(record.material)],
      ['admin.field.levels', record.levels != null ? <bdi className={styles.figure}>{ctx.n(Number(record.levels))}</bdi> : <Empty />],
      [
        'admin.field.footprintArea',
        record.footprintAreaSqm != null ? (
          <bdi className={styles.figure} dir="ltr">
            {formatNumber(String(record.footprintAreaSqm))}
          </bdi>
        ) : (
          <Empty />
        ),
      ],
      [
        'map.info.repairCost',
        cost != null && Number.isFinite(cost) ? <Money className={styles.figure} amount={cost} currency={String(record.costCurrency || 'USD')} /> : <Empty />,
      ],
      ['admin.field.lastInspection', date(record.inspectionDate)],
      ['console.building.coordinates', coordinates(record)],
      ['admin.table.updated', date(record.updatedAt)],
    ];
  },
};

export const ROADS: RegisterConfig = {
  kind: 'roads',
  title: 'admin.section.roads',
  description: 'admin.description.roads',
  sourceNote: 'admin.sourceNote.roads',
  facets: true,
  sortable: true,
  conditionFilter: true,
  districtFilter: true,
  quick: [
    { id: 'all', label: 'console.buildings.quick.all' },
    { id: 'attention', label: 'console.roads.quick.attention' },
    { id: 'maintenance', label: 'console.roads.quick.maintenance' },
    { id: 'deadEnds', label: 'roads.deadEnd.quick' },
    { id: 'closed', label: 'roads.closure.quick' },
  ],
  kpis: [
    { label: 'console.roads.kpi.total', value: (facets) => facets.quick.all, note: 'console.roads.kpi.totalNote' },
    { label: 'console.roads.kpi.attention', value: (facets) => facets.quick.attention, note: 'console.roads.kpi.attentionNote' },
    { label: 'console.roads.kpi.maintenance', value: (facets) => facets.quick.maintenance, note: 'console.roads.kpi.maintenanceNote' },
    { label: 'console.roads.kpi.condition', value: (facets) => facets.filled.condition, note: 'console.roads.kpi.conditionNote' },
  ],
  columns: [
    { key: 'roadClass', label: 'admin.table.class', className: ['hideNarrow', 'hideWithPanel'], cell: (record) => enumCell(record.roadClass) },
    { key: 'district', label: 'admin.field.district', sort: 'district', className: ['hideNarrow'], cell: (record) => text(record.district) },
    { key: 'status', label: 'admin.field.status', cell: statusCell },
    { key: 'condition', label: 'admin.table.condition', className: ['hideNarrow', 'hideWithPanel'], cell: (record) => enumCell(record.condition) },
    {
      key: 'length',
      label: 'admin.field.lengthMeters',
      sort: 'lengthMeters',
      className: ['hideNarrow', 'num'],
      cell: (record, ctx) => metres(record.lengthMeters, ctx),
    },
    {
      key: 'closed',
      label: 'roads.closure.column',
      className: ['hideNarrow'],
      cell: (record) =>
        Number((record._count as { closures?: number } | undefined)?.closures) > 0 ? (
          <Badge tone="warning">{dataLabel('roads.closure.status', 'ACTIVE')}</Badge>
        ) : (
          <Empty />
        ),
    },
    {
      key: 'deadEnd',
      label: 'roads.deadEnd.column',
      className: ['hideNarrow', 'hideWithPanel'],
      cell: (record) =>
        record.deadEnd && record.deadEnd !== 'NONE' ? <Badge tone="neutral">{dataLabel('admin.enum', String(record.deadEnd))}</Badge> : <Empty />,
    },
    updated,
  ],
  details: detailsFrom('roads', ['name', 'nameAr', 'roadClass', 'district', 'status', 'condition', 'lengthMeters', 'deadEnd', 'externalId']),
};

const networkCounts = (record: Asset, ctx: Ctx) => {
  const counts = record._count as { nodes?: number; segments?: number } | undefined;
  return counts ? (
    <span className={styles.date}>{ctx.t('console.dashboard.kpi.networksNote', { nodes: counts.nodes ?? 0, segments: counts.segments ?? 0 })}</span>
  ) : (
    <Empty />
  );
};
export const NETWORKS: RegisterConfig = {
  kind: 'networks',
  title: 'admin.section.networks',
  description: 'admin.description.networks',
  facets: true,
  sortable: true,
  conditionFilter: false,
  districtFilter: true,
  quick: [
    { id: 'all', label: 'console.buildings.quick.all' },
    { id: 'active', label: 'console.networks.quick.active' },
    { id: 'attention', label: 'console.roads.quick.attention' },
    { id: 'planned', label: 'console.networks.quick.planned' },
  ],
  kpis: [
    { label: 'console.networks.kpi.total', value: (facets) => facets.quick.all, note: 'console.networks.kpi.totalNote' },
    { label: 'console.networks.quick.active', value: (facets) => facets.quick.active, note: 'console.networks.kpi.activeNote' },
    { label: 'console.roads.quick.attention', value: (facets) => facets.quick.attention, note: 'console.networks.kpi.attentionNote' },
    { label: 'console.networks.quick.planned', value: (facets) => facets.quick.planned, note: 'console.networks.kpi.plannedNote' },
  ],
  columns: [
    { key: 'utilityType', label: 'admin.field.utilityType', cell: (record) => enumCell(record.utilityType) },
    { key: 'district', label: 'admin.field.district', sort: 'district', className: ['hideNarrow', 'hideWithPanel'], cell: (record) => text(record.district) },
    { key: 'status', label: 'admin.field.status', className: ['hideNarrow'], cell: statusCell },
    { key: 'operator', label: 'admin.field.operator', className: ['hideNarrow', 'hideWithPanel'], cell: (record) => text(record.operator) },
    { key: 'counts', label: 'console.networks.parts', className: ['hideNarrow'], cell: networkCounts },
    updated,
  ],
  details: detailsFrom('networks', ['name', 'nameAr', 'utilityType', 'district', 'status', 'operator']),
};

const networkName = (record: Asset) => text((record.network as Asset | undefined)?.nameAr || (record.network as Asset | undefined)?.name);
export const NODES: RegisterConfig = {
  kind: 'network-nodes',
  title: 'admin.section.network-nodes',
  description: 'admin.description.network-nodes',
  sourceNote: 'admin.sourceNote.network',
  facets: false,
  sortable: false,
  conditionFilter: true,
  districtFilter: false,
  quick: [],
  kpis: [],
  columns: [
    { key: 'network', label: 'admin.field.network', className: ['hideNarrow'], cell: networkName },
    { key: 'nodeKind', label: 'admin.table.nodeKind', cell: (record) => enumCell(record.nodeKind) },
    { key: 'status', label: 'admin.field.status', className: ['hideNarrow'], cell: statusCell },
    { key: 'condition', label: 'admin.table.condition', className: ['hideNarrow', 'hideWithPanel'], cell: (record) => enumCell(record.condition) },
    {
      key: 'elevation',
      label: 'admin.field.heightMeters',
      className: ['hideNarrow', 'hideWithPanel', 'num'],
      cell: (record, ctx) => metres(record.elevationM, ctx),
    },
    updated,
  ],
  details: detailsFrom('network-nodes', ['networkId', 'name', 'nodeKind', 'status', 'condition', 'elevationM', 'externalId']),
};
export const SEGMENTS: RegisterConfig = {
  kind: 'network-segments',
  title: 'admin.section.network-segments',
  description: 'admin.description.network-segments',
  sourceNote: 'admin.sourceNote.network',
  facets: false,
  sortable: false,
  conditionFilter: true,
  districtFilter: true,
  quick: [],
  kpis: [],
  columns: [
    { key: 'network', label: 'admin.field.network', className: ['hideNarrow'], cell: networkName },
    { key: 'assetKind', label: 'admin.field.assetKind', cell: (record) => enumCell(record.assetKind) },
    { key: 'status', label: 'admin.field.status', className: ['hideNarrow'], cell: statusCell },
    { key: 'condition', label: 'admin.table.condition', className: ['hideNarrow', 'hideWithPanel'], cell: (record) => enumCell(record.condition) },
    { key: 'length', label: 'admin.field.lengthMeters', className: ['hideNarrow', 'num'], cell: (record, ctx) => metres(record.lengthMeters, ctx) },
    updated,
  ],
  details: detailsFrom('network-segments', ['networkId', 'name', 'assetKind', 'status', 'condition', 'lengthMeters', 'externalId']),
};

/**
 * The registers as a data editor works with them (access.seesDamage false): names, use, district, shape and size;
 * no damage, condition or cost columns, KPIs, quick filters or details (that is other people's work).
 */
const CONDITION_KEYS = new Set(['status', 'condition', 'damage']);
const CONDITION_LABELS = new Set<string>([
  'admin.field.status',
  'admin.table.condition',
  'map.info.repairCost',
  'admin.field.lastInspection',
  'admin.field.inspectionDate',
]);
const dataOnly = (config: RegisterConfig, description: RegisterConfig['description']): RegisterConfig => ({
  ...config,
  description,
  conditionFilter: false,
  quick: config.quick.filter((item) => item.id === 'all' || item.id === 'deadEnds' || item.id === 'closed'),
  kpis: config.kpis.slice(0, 1),
  columns: config.columns.filter((column) => !CONDITION_KEYS.has(column.key)),
  details: (record, ctx) => config.details(record, ctx).filter(([label]) => !CONDITION_LABELS.has(label)),
});
const DATA_BUILDINGS = dataOnly(BUILDINGS, 'edits.register.buildings'),
  DATA_ROADS = dataOnly(ROADS, 'edits.register.roads');

export function BuildingsRegister(props: PageProps) {
  return <RegisterPage {...props} config={props.access.seesDamage ? BUILDINGS : DATA_BUILDINGS} />;
}
export function RoadsRegister(props: PageProps) {
  return <RegisterPage {...props} config={props.access.seesDamage ? ROADS : DATA_ROADS} />;
}

type NetworkTab = 'networks' | 'nodes' | 'segments';
const TABS: { id: NetworkTab; label: MessageKey; config: RegisterConfig }[] = [
  { id: 'networks', label: 'admin.section.networks', config: NETWORKS },
  { id: 'nodes', label: 'admin.section.network-nodes', config: NODES },
  { id: 'segments', label: 'admin.section.network-segments', config: SEGMENTS },
];
/** Utility networks with their nodes and segments as tabs (one tab stop, arrow keys move, mirrored in RTL). */
export function NetworksPage(props: PageProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<NetworkTab>('networks');
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('tab');
    if (value === 'nodes' || value === 'segments') setTab(value);
  }, []);
  const choose = (next: NetworkTab) => {
    setTab(next);
    const params = clearPageParams(new URLSearchParams(window.location.search));
    if (next === 'networks') params.delete('tab');
    else params.set('tab', next);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}?${params}`);
    window.requestAnimationFrame(() => document.getElementById(`tab-${next}`)?.focus());
  };
  const onKey = (event: KeyboardEvent) => {
    const index = TABS.findIndex((item) => item.id === tab);
    const rtl = document.documentElement.dir === 'rtl';
    const step = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : step ? (index + step + TABS.length) % TABS.length : -1;
    if (next < 0) return;
    event.preventDefault();
    choose(TABS[next].id);
  };
  const tabs = (
    <div className={styles.tabs} role="tablist" aria-label={t('console.networks.tabsLabel')} onKeyDown={onKey}>
      {TABS.map((item) => (
        <button
          key={item.id}
          id={`tab-${item.id}`}
          type="button"
          role="tab"
          aria-selected={tab === item.id}
          tabIndex={tab === item.id ? 0 : -1}
          className={styles.tab}
          onClick={() => choose(item.id)}
        >
          {t(item.label)}
        </button>
      ))}
    </div>
  );
  const config = TABS.find((item) => item.id === tab)!.config;
  return <RegisterPage key={tab} {...props} config={config} headerExtra={tabs} />;
}
