'use client';
/**
 * Reports & export (export or export.costs): each download the role may take, limited by the API to the person's
 * neighbourhoods. Cost estimators see only the cost report. Networks come from the database and are sample data.
 * The 3D model and OpenStreetMap exports open an options sheet (ExportDialog) and are built in the background.
 */
import { useState } from 'react';
import ExportDialog, { type ExportKind } from './ExportDialog';
import styles from '../register/register.module.css';
import access from '../access/access.module.css';
import type { PageProps } from '../AdminConsole';
import type { Permission } from '../session';
import { Badge, Banner, Icon, button } from '../ui';
import { useI18n } from '@/i18n/react';
import type { MessageKey } from '@/i18n/translate';
import type { ViewerIconName } from '@/lib/map/viewer-icons';

type Report = { id: string; title: MessageKey; body: MessageKey; icon: ViewerIconName; path: string; file: string; needs: Permission[]; sample?: boolean };
const REPORTS: Report[] = [
  {
    id: 'buildings',
    title: 'console.dashboard.exportCsv',
    body: 'console.dashboard.exportCsvHelp',
    icon: 'building',
    path: '/assets/export/buildings.csv',
    file: 'aleppo-buildings.csv',
    needs: ['export'],
  },
  {
    id: 'costs',
    title: 'access.reports.costs',
    body: 'access.reports.costsHelp',
    icon: 'coin',
    path: '/assets/export/costs.csv',
    file: 'aleppo-repair-costs.csv',
    needs: ['export.costs'],
  },
  {
    id: 'assets',
    title: 'console.dashboard.exportGeojson',
    body: 'console.dashboard.exportGeojsonHelp',
    icon: 'map',
    path: '/assets/geojson',
    file: 'aleppo-assets.geojson',
    needs: ['export'],
  },
  {
    id: 'networks',
    title: 'access.reports.networks',
    body: 'access.reports.networksHelp',
    icon: 'network',
    path: '/networks/export.geojson',
    file: 'aleppo-utility-networks.geojson',
    needs: ['export', 'networks.view'],
    sample: true,
  },
];

/** The exports built in the background, with their options sheet. */
const BUILT: { kind: ExportKind; title: MessageKey; body: MessageKey; icon: ViewerIconName }[] = [
  { kind: 'model', title: 'exports.model.title', body: 'exports.model.help', icon: 'building' },
  { kind: 'osm', title: 'exports.osm.title', body: 'exports.osm.help', icon: 'map' },
];

export default function ReportsPage({ can, download, request }: PageProps) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<string | null>(null);
  const [sheet, setSheet] = useState<ExportKind | null>(null);
  const [error, setError] = useState('');
  const available = REPORTS.filter((report) => report.needs.every((permission) => can(permission) || (permission === 'export.costs' && can('export'))));
  const run = async (report: Report) => {
    setBusy(report.id);
    setError('');
    try {
      await download(report.path, report.file);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('console.dashboard.exportError'));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className={styles.listColumn}>
      <header className={styles.pageHeader}>
        <div>
          <h1>{t('access.nav.reports')}</h1>
          <p>{t(can('areas.all') ? 'access.reports.description' : 'access.reports.descriptionScoped')}</p>
        </div>
      </header>
      {error && (
        <Banner tone="danger" onDismiss={() => setError('')}>
          {error}
        </Banner>
      )}
      <div className={access.reportGrid}>
        {available.map((report) => (
          <section key={report.id} className={access.report} aria-labelledby={`report-${report.id}`}>
            <h2 id={`report-${report.id}`}>
              <Icon name={report.icon} />
              {t(report.title)}
              {report.sample && <Badge tone="warning">{t('access.sample.badge')}</Badge>}
            </h2>
            <p>{t(report.body)}</p>
            <button type="button" className={button('secondary')} onClick={() => void run(report)} disabled={busy !== null} aria-busy={busy === report.id}>
              <Icon name="download" />
              {busy === report.id ? t('console.dashboard.exporting') : t('access.reports.download')}
            </button>
          </section>
        ))}
        {can('export') &&
          BUILT.map((item) => (
            <section key={item.kind} className={access.report} aria-labelledby={`report-${item.kind}`} data-export={item.kind}>
              <h2 id={`report-${item.kind}`}>
                <Icon name={item.icon} />
                {t(item.title)}
              </h2>
              <p>{t(item.body)}</p>
              <button type="button" className={button('secondary')} onClick={() => setSheet(item.kind)} disabled={busy !== null}>
                <Icon name="download" />
                {t('exports.open')}
              </button>
            </section>
          ))}
      </div>
      <ExportDialog
        open={sheet !== null}
        kind={sheet ?? 'model'}
        onClose={() => setSheet(null)}
        request={request}
        download={download}
        can={(permission) => can(permission as Permission)}
      />
    </div>
  );
}
