'use client';
/**
 * The building panel's "Services" section (networks.view): one row per utility network with its service now,
 * Available / No service / No source in the data / Not linked (GET /networks/outage/buildings/:id), the node it is
 * linked to and, without service, the broken segment that caused it. "No service" is violet (tokens.css
 * --network-no-service), never the damage red: the same colour as on the 3D map, the KPI and the field app. "Show on map" opens the 3D map on the building, where the Network analysis
 * panel shows the network. Results come from simulated network data until real data is imported, and say so.
 */
import { useEffect, useState } from 'react';
import styles from './services.module.css';
import { Collapsible, Icon, Skeleton, button } from '../ui';
import { useStoredState } from '../storage';
import type { Request } from '../session';
import { useI18n } from '@/i18n/react';
import type { MessageKey } from '@/i18n/translate';
import { formatNumber } from '@/i18n/format';

type Service = {
  utilityType: string;
  status: 'available' | 'cutOff' | 'notCovered' | 'notLinked';
  sampleData: boolean;
  nodeId?: string;
  nodeExternalId?: string | null;
  distanceM?: number;
  causes?: { segments: { id: string; externalId: string | null }[]; nodes: { id: string; externalId: string | null }[] } | null;
};
/** "SIM-SEGMENT:SIM-water-way/311982940-0-7-0" → "water-way/311982940-0-7-0"; a UUID → its first 8 characters. */
const shortId = (value: string) => {
  const text = value.replace(/^SIM-(SEGMENT|NODE):SIM-/, '');
  return /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(text) ? text.slice(0, 8) : text;
};

export default function ServicesSection({
  buildingId,
  request,
  version,
  onShowOnMap,
}: {
  buildingId: string;
  request: Request;
  version?: unknown;
  onShowOnMap?: () => void;
}) {
  const { t } = useI18n();
  const [services, setServices] = useState<Service[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useStoredState<boolean>('console.building.services', true);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setServices(null);
    request<{ services: Service[] }>(`/networks/outage/buildings/${encodeURIComponent(buildingId)}`)
      .then((result) => {
        if (!cancelled) setServices(result.services);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [buildingId, request, version]);
  const lost = services?.filter((service) => service.status === 'cutOff').length ?? 0;

  return (
    <Collapsible
      id="building-services"
      variant="section"
      title={t('outage.services.title')}
      open={open}
      onOpenChange={setOpen}
      meta={
        lost ? (
          <span className={styles.status} data-status="cutOff">
            {t('outage.status.cutOff')} · <bdi>{formatNumber(lost)}</bdi>
          </span>
        ) : undefined
      }
    >
      <div className={styles.root}>
        {failed ? (
          <p className={styles.muted}>{t('outage.services.error')}</p>
        ) : !services ? (
          <>
            <Skeleton height={20} />
            <Skeleton height={20} />
            <Skeleton width="60%" height={20} />
          </>
        ) : !services.length ? (
          <p className={styles.muted}>{t('outage.services.none')}</p>
        ) : (
          <dl className={styles.list}>
            {services.map((service) => {
              const cause = service.causes?.segments[0];
              return (
                <div key={service.utilityType} className={styles.row}>
                  <dt>{t(`outage.type.${service.utilityType}` as MessageKey)}</dt>
                  <dd>
                    <span className={styles.status} data-status={service.status}>
                      {t(`outage.status.${service.status}`)}
                    </span>
                    {service.nodeId && (
                      <small className={styles.detail}>
                        {t('outage.services.node', {
                          id: `⁨${shortId(service.nodeExternalId ?? service.nodeId)}⁩`,
                          distance: formatNumber(service.distanceM ?? 0, { maximumFractionDigits: 0 }),
                        })}
                      </small>
                    )}
                    {cause && <small className={styles.detail}>{t('outage.services.cause', { id: `⁨${shortId(cause.externalId ?? cause.id)}⁩` })}</small>}
                    {service.status === 'notCovered' && <small className={styles.detail}>{t('outage.services.notCovered')}</small>}
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
        {services?.some((service) => service.sampleData) && (
          <p className={styles.note}>
            <Icon name="info" />
            {t('outage.services.simulated')}
          </p>
        )}
        {onShowOnMap && services && services.length > 0 && (
          <button type="button" className={button('secondary', 'sm')} onClick={onShowOnMap}>
            <Icon name="map" />
            {t('outage.services.showOnMap')}
          </button>
        )}
      </div>
    </Collapsible>
  );
}
