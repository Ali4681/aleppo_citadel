/**
 * One assessment, read-only, for any status: building, status, dates, GPS, photos (full screen, heatmap when the
 * server rendered one), the AI result, the engineer's values, notes and the reviewer's reason. Nothing here edits;
 * the explicit actions (Continue draft, Fix, Edit, Retry) sit in the footer.
 *
 * `id` is the server id when there is one, else the phone's id. The phone's copy wins while it exists (it may hold
 * unsent work); once sync removes it (submitted), the server's copy is shown: fetched when online and cached for
 * offline viewing, else the cached list entry.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import {
  Camera,
  CircleAlert,
  CloudUpload,
  FilePen,
  Hourglass,
  ImageOff,
  MapPin,
  MessageSquareWarning,
  Pencil,
  RefreshCw,
  Smartphone,
  Sparkles,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { SuggestionCard } from '@/components/ai-suggestion';
import { EstimateCard } from '@/components/estimate-card';
import { editLocal, useOpenServerAssessment } from '@/components/assessment-open';
import { buildingName, STATUS_TONE } from '@/components/building-card';
import { HeatmapControls, HeatmapLayer } from '@/components/heatmap';
import { photoSource, PhotoViewer } from '@/components/photo-viewer';
import {
  Badge,
  Banner,
  Button,
  Card,
  DamageChip,
  DamageMeter,
  EmptyState,
  haptic,
  IconTile,
  KeyValue,
  Row,
  Screen,
  Skeleton,
  SkeletonCard,
  TopBar,
  Txt,
  type IconType,
  type Tone,
} from '@/components/ui';
import { api, ApiError, linkStale, type AssessmentStatus, type ServerAssessment } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { kvGet, kvSet, useDataVersion } from '@/lib/db';
import { AI_CLASSES, suggestionFromServer, type AiClass, type Suggestion } from '@/lib/damage';
import { estimateFromServer, type EstimateResult } from '@/lib/estimate';
import { friendlyText } from '@/lib/errors';
import { localBucket, useAiStatus, useServerLists } from '@/lib/hooks';
import { formatDate, formatDateTime, formatNumber, formatPercent } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import { findByServerId, keptPhotos, loadAssessment, photosFromServer, rejectedPhotos, type LocalAssessment, type LocalPhoto } from '@/lib/store';
import { refreshPhotoLinks, syncNow, useSyncStatus } from '@/lib/sync';
import { MEDIA, radius, space } from '@/lib/theme';

const STATUSES: AssessmentStatus[] = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'];

type Action = 'replacePhoto' | 'continueLocal' | 'fixLocal' | 'editBlocked' | 'retry' | 'continueServer' | 'fixServer';
/** What the screen shows, from the phone's copy or the server's. */
type Detail = {
  building: { id: string; name: string | null; nameAr: string | null; externalId: string | null; district: string | null };
  badge: { tone: Tone; label: string; icon?: IconType };
  createdAt: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  inspectionDate: string | null;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  capturedAt: string | null;
  photos: LocalPhoto[];
  photoCount: number;
  photosLoaded: boolean;
  /** Photos on this phone the building gate refused (not part of the assessment). */
  flagged: number;
  suggestion: Suggestion | null;
  aiWaiting: boolean;
  sent: boolean;
  /** The server's repair-cost estimate; `estimateWaiting` until the assessment has synced. */
  estimate: EstimateResult | null;
  estimateWaiting: boolean;
  levels: number | null;
  damagePercent: number | null;
  condition: string | null;
  status: string | null;
  notes: string | null;
  rejectionReason: string | null;
  reviewer: string | null;
  syncError: { text: string; tone: 'danger' | 'warning' } | null;
  actions: Action[];
  server: ServerAssessment | null;
};

const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null);

export default function AssessmentDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, colors, language } = useSettings();
  const { user } = useAuth();
  const sync = useSyncStatus();
  const lists = useServerLists();
  const aiStatus = useAiStatus();
  const version = useDataVersion('assessments');
  const { open: openServer, opening } = useOpenServerAssessment();
  const userId = user?.id;

  // The phone's copy (by server id first: a synced draft keeps its local id), re-read when assessments change.
  const [local, setLocal] = useState<LocalAssessment | null | undefined>(undefined);
  useEffect(() => {
    if (!userId || !id) return;
    let alive = true;
    void (async () => {
      const found = (await findByServerId(userId, id)) ?? (await loadAssessment(id));
      if (alive) setLocal(found && found.userId === userId ? found : null);
    })();
    return () => {
      alive = false;
    };
  }, [userId, id, version]);

  // The server's copy in the cached lists (by server id, or by the phone's id it was created with).
  const listed = useMemo(() => STATUSES.flatMap((status) => lists?.[status] ?? []).find((item) => item.id === id || item.clientId === id) ?? null, [lists, id]);
  const serverId = local?.serverId ?? listed?.id ?? null;

  // The full server copy (photos, GPS), cached for offline viewing. Only needed once the phone has no copy.
  const [full, setFull] = useState<ServerAssessment | null>(null);
  const [loading, setLoading] = useState(false);
  const [missing, setMissing] = useState(false);
  const [reload, setReload] = useState(0);
  const needServer = local === null && Boolean(serverId);
  useEffect(() => {
    if (!userId || !serverId || !needServer) return;
    let alive = true;
    const key = `assessmentDetail:${userId}:${serverId}`;
    void (async () => {
      const cached = await kvGet<ServerAssessment>(key);
      if (alive && cached) setFull(cached);
      setLoading(true);
      try {
        const fresh = await api<ServerAssessment>(`/assessments/${serverId}`);
        if (!alive) return;
        setFull(fresh);
        setMissing(false);
        await kvSet(key, fresh);
      } catch (error) {
        if (alive && error instanceof ApiError && error.status === 404) setMissing(true);
      }
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [userId, serverId, needServer, reload]);

  const [viewer, setViewer] = useState<number | null>(null);

  // Signed photo and heatmap links expire after about a day. The phone's copy keeps the links it got when it was
  // sent: renew them when they are stale or an image fails (the server copy is fetched fresh on open anyway).
  const localId = local?.localId;
  const renewedFor = useRef<string | null>(null);
  const renewLinks = useCallback(() => {
    const key = localId ?? serverId;
    if (!key || renewedFor.current === key) return;
    renewedFor.current = key;
    if (localId) void refreshPhotoLinks(localId).catch(() => undefined);
    else setReload((n) => n + 1);
  }, [localId, serverId]);
  const staleLocal = Boolean(local?.photos.some((photo) => !photo.deleted && (linkStale(photo.heatmapUrl) || (photo.remote && linkStale(photo.uri)))));
  useEffect(() => {
    if (staleLocal && localId) void refreshPhotoLinks(localId).catch(() => undefined);
  }, [staleLocal, localId]);

  const detail = useMemo<Detail | null>(() => {
    if (local) return fromLocal(local, t, sync.running);
    const server = full ?? listed;
    return server ? fromServer(server, listed, Boolean(full), t) : null;
  }, [local, full, listed, t, sync.running]);

  const header = (title: string) => (
    <TopBar title={title} subtitle={detail ? buildingName(detail.building, language, t('common.unnamed')) : undefined} onBack={() => router.back()} />
  );

  if (!detail) {
    const waiting = local === undefined || (needServer && loading) || (local === null && !serverId && lists === undefined);
    return (
      <Screen header={header(t('detail.title'))}>
        {waiting ? (
          <View style={{ gap: space.s3, paddingTop: space.s2 }} accessibilityLabel={t('common.loading')}>
            <Skeleton height={120} radius={radius.lg} />
            <SkeletonCard />
            <SkeletonCard />
          </View>
        ) : (
          <EmptyState
            icon={CircleAlert}
            title={t('assess.loadFailed')}
            body={t('detail.notFound')}
            action={<Button variant="secondary" label={t('common.back')} onPress={() => router.back()} />}
          />
        )}
      </Screen>
    );
  }

  const name = buildingName(detail.building, language, t('common.unnamed'));
  const photos = detail.photos;
  const run = (action: Action) => {
    if (!user) return;
    if ((action === 'replacePhoto' || action === 'continueLocal' || action === 'fixLocal' || action === 'editBlocked') && local) editLocal(local);
    else if (action === 'retry') {
      haptic.tap();
      void syncNow(user.id, { force: true });
    } else if ((action === 'continueServer' || action === 'fixServer') && detail.server) void openServer(detail.server);
  };
  const footer = detail.actions.length ? (
    <View style={{ gap: space.s2 }}>
      {detail.actions.map((action, index) => (
        <Button
          key={action}
          size={index === 0 ? 'lg' : 'md'}
          variant={index === 0 ? 'primary' : 'secondary'}
          icon={
            action === 'replacePhoto' ? Camera : action === 'retry' ? RefreshCw : action === 'continueLocal' || action === 'continueServer' ? FilePen : Pencil
          }
          label={t(
            action === 'replacePhoto'
              ? 'gate.replace'
              : action === 'retry'
                ? 'list.retryNow'
                : action === 'editBlocked'
                  ? 'common.edit'
                  : action === 'fixLocal' || action === 'fixServer'
                    ? 'detail.fix'
                    : 'detail.continueDraft',
          )}
          loading={(action === 'continueServer' || action === 'fixServer') && opening === detail.server?.id}
          loadingLabel={t('list.opening')}
          disabled={action === 'retry' && sync.running}
          onPress={() => run(action)}
        />
      ))}
    </View>
  ) : undefined;

  return (
    <Screen
      edges={['top']}
      gap={space.s4}
      header={header(t('detail.title'))}
      footer={footer}
      refresh={
        needServer ? (
          <RefreshControl refreshing={loading} onRefresh={() => setReload((value) => value + 1)} tintColor={colors.accent} colors={[colors.accent]} />
        ) : undefined
      }
    >
      {needServer && !full && !loading && <Banner tone="info">{t('detail.cached')}</Banner>}
      {missing && <Banner tone="danger">{t('detail.notFound')}</Banner>}

      <Card>
        <View style={{ gap: space.s1 }}>
          <Txt variant="title" accessibilityRole="header">
            {name}
          </Txt>
          <Row gap={space.s1}>
            <Txt variant="bodySm" muted>
              {t('detail.buildingId')}
            </Txt>
            <Txt variant="bodySm" weight="medium" ltr selectable>
              {detail.building.externalId ?? detail.building.id}
            </Txt>
          </Row>
          {detail.building.district ? (
            <Txt variant="bodySm" muted>
              {detail.building.district}
            </Txt>
          ) : null}
        </View>
        <Badge tone={detail.badge.tone} icon={detail.badge.icon} label={detail.badge.label} />
        {detail.syncError && (
          <Txt variant="bodySm" color={detail.syncError.tone === 'danger' ? colors.danger : colors.warning}>
            {detail.syncError.text}
          </Txt>
        )}
      </Card>

      {detail.rejectionReason && (
        <Banner tone="danger" icon={MessageSquareWarning} title={t('list.reviewerReason')}>
          {detail.rejectionReason}
        </Banner>
      )}
      {detail.flagged > 0 && (
        <Banner
          tone="danger"
          icon={ImageOff}
          title={detail.flagged === 1 ? t('gate.flaggedOne') : t('gate.flaggedMany', { count: detail.flagged })}
        >{`${t('gate.notBuilding')} ${t('gate.flaggedBody')}`}</Banner>
      )}

      <Card>
        <Txt variant="label" muted accessibilityRole="header">
          {t('detail.dates')}
        </Txt>
        <View>
          <KeyValue label={t('detail.created')} value={detail.createdAt ? formatDateTime(detail.createdAt, language) : t('common.notRecorded')} />
          <KeyValue label={t('detail.submitted')} value={detail.submittedAt ? formatDateTime(detail.submittedAt, language) : t('detail.notYet')} />
          <KeyValue label={t('detail.reviewed')} value={detail.reviewedAt ? formatDateTime(detail.reviewedAt, language) : t('detail.notYet')} />
          {detail.reviewer ? <KeyValue label={t('detail.reviewer')} value={detail.reviewer} /> : null}
          {detail.inspectionDate ? <KeyValue label={t('detail.inspection')} value={formatDate(detail.inspectionDate, language)} /> : null}
        </View>
      </Card>

      <Card>
        <Row gap={space.s1}>
          <MapPin size={16} color={detail.lat != null ? colors.success : colors.muted} strokeWidth={1.75} />
          <Txt variant="label" muted accessibilityRole="header">
            {t('detail.location')}
          </Txt>
        </Row>
        {detail.lat != null && detail.lng != null ? (
          <View>
            <KeyValue label={t('detail.coordinates')} value={`${formatNumber(detail.lat, 5)}, ${formatNumber(detail.lng, 5)}`} ltr />
            {detail.accuracy != null ? <KeyValue label={t('detail.accuracy')} value={t('detail.withinM', { value: Math.round(detail.accuracy) })} /> : null}
            {detail.capturedAt ? <KeyValue label={t('detail.capturedAt')} value={formatDateTime(detail.capturedAt, language)} /> : null}
          </View>
        ) : (
          <Txt variant="bodySm" muted>
            {t('detail.noLocation')}
          </Txt>
        )}
      </Card>

      <View style={{ gap: space.s2 }}>
        <Txt variant="label" muted style={{ paddingHorizontal: space.s1 }} accessibilityRole="header">
          {t('detail.photos')}
        </Txt>
        {photos.some((photo) => photo.heatmapUrl) && <HeatmapControls available />}
        {photos.length ? (
          <View style={styles.grid}>
            {photos.map((photo, position) => (
              <PhotoTile key={photo.localId} photo={photo} position={position} onPress={() => setViewer(position)} onStale={renewLinks} />
            ))}
          </View>
        ) : !detail.photosLoaded && detail.photoCount > 0 ? (
          <Banner tone="info">{`${t('list.photos', { count: detail.photoCount })} · ${t('detail.photosOffline')}`}</Banner>
        ) : (
          <Txt variant="bodySm" muted>
            {t('detail.noPhotos')}
          </Txt>
        )}
      </View>

      <View style={{ gap: space.s2 }}>
        <Txt variant="label" muted style={{ paddingHorizontal: space.s1 }} accessibilityRole="header">
          {t('detail.ai')}
        </Txt>
        {detail.suggestion ? (
          <>
            <SuggestionCard suggestion={detail.suggestion} threshold={aiStatus?.confidenceThreshold} />
            {detail.sent && (
              <Txt variant="caption" muted>
                {t('detail.aiInfoOnly')}
              </Txt>
            )}
          </>
        ) : (
          <Card>
            <Row gap={space.s3} align="flex-start">
              <IconTile icon={detail.aiWaiting ? Hourglass : Sparkles} tone={detail.aiWaiting ? 'info' : 'neutral'} size={44} />
              <View style={{ flex: 1, gap: space.s1 }}>
                <Txt variant="body" weight="medium">
                  {t(detail.aiWaiting ? 'detail.aiWaitingTitle' : 'detail.aiNoneTitle')}
                </Txt>
                <Txt variant="bodySm" muted>
                  {t(detail.aiWaiting ? 'detail.aiWaitingBody' : 'detail.aiNoneBody')}
                </Txt>
              </View>
            </Row>
          </Card>
        )}
      </View>

      <Card>
        <Txt variant="label" muted accessibilityRole="header">
          {t('detail.engineer')}
        </Txt>
        <View style={{ gap: space.s2 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt variant="bodySm" muted>
              {t('assess.damageTitle')}
            </Txt>
            <DamageChip value={detail.damagePercent} size="lg" />
          </Row>
          <DamageMeter value={detail.damagePercent} />
        </View>
        <KeyValue label={t('assess.condition')} value={detail.condition ? t(`enum.${detail.condition}` as 'enum.OTHER') : t('common.notRecorded')} />
        <KeyValue label={t('assess.status')} value={detail.status ? t(`enum.${detail.status}` as 'enum.OTHER') : t('common.notRecorded')} />
        {detail.levels != null && <KeyValue label={t('estimate.floors')} value={String(detail.levels)} ltr />}
        <View style={{ gap: space.s1 }}>
          <Txt variant="bodySm" muted>
            {t('detail.notes')}
          </Txt>
          <Txt variant="bodySm" selectable>
            {detail.notes ?? t('assess.notesNone')}
          </Txt>
        </View>
      </Card>

      {(detail.estimate || detail.estimateWaiting) && (
        <EstimateCard state={detail.estimate ? { kind: 'result', result: detail.estimate } : { kind: 'offline' }} />
      )}

      <PhotoViewer photos={photos} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} onStale={renewLinks} />
    </Screen>
  );
}

function PhotoTile({ photo, position, onPress, onStale }: { photo: LocalPhoto; position: number; onPress: () => void; onStale: () => void }) {
  const { t, colors } = useSettings();
  const label = photo.ai && (AI_CLASSES as readonly string[]).includes(photo.ai.label) ? t(`damage.ai.${photo.ai.label as AiClass}`) : null;
  return (
    <View style={styles.tile}>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={t('detail.openPhoto', { index: position + 1 })}
        onPress={() => {
          haptic.tap();
          onPress();
        }}
        style={({ pressed }) => [
          styles.thumb,
          {
            borderColor: photo.rejected ? colors.danger : colors.border,
            borderWidth: photo.rejected ? 2 : StyleSheet.hairlineWidth,
            backgroundColor: colors.sunken,
            opacity: pressed ? 0.8 : 1,
          },
        ]}
      >
        <Image source={photoSource(photo)} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} onError={photo.remote ? onStale : undefined} />
        <HeatmapLayer url={photo.heatmapUrl} fit="cover" onExpired={onStale} />
        <View style={[styles.index, { backgroundColor: MEDIA.scrim }]}>
          <Txt variant="caption" weight="semibold" color={MEDIA.on} tabular>
            {String(position + 1)}
          </Txt>
        </View>
      </Pressable>
      {photo.rejected ? (
        <Txt variant="caption" weight="medium" color={colors.danger} numberOfLines={1}>
          {t('gate.notBuildingShort')}
        </Txt>
      ) : (
        <Txt variant="caption" muted={!label} numberOfLines={1}>
          {label ? `${label} · ${formatPercent((photo.ai?.confidence ?? 0) * 100)}` : t('assess.notAnalysed')}
        </Txt>
      )}
    </View>
  );
}

type T = ReturnType<typeof useSettings>['t'];

function fromLocal(item: LocalAssessment, t: T, busy: boolean): Detail {
  const bucket = localBucket(item);
  const photos = item.photos.filter((photo) => !photo.deleted);
  const flagged = rejectedPhotos(item.photos).length;
  const fixing = item.serverStatus === 'REJECTED';
  const badge: Detail['badge'] =
    bucket === 'pending'
      ? {
          tone: item.syncState === 'blocked' ? 'danger' : item.syncState === 'error' ? 'warning' : 'info',
          icon: CloudUpload,
          label:
            item.syncState === 'pending'
              ? busy
                ? t('list.syncing')
                : t('list.queued')
              : item.syncState === 'blocked'
                ? t('list.needsAttention')
                : t('list.notSent'),
        }
      : fixing
        ? { tone: STATUS_TONE.REJECTED, icon: CircleAlert, label: t('status.REJECTED') }
        : !item.serverId
          ? { tone: 'neutral', icon: Smartphone, label: t('detail.localOnly') }
          : item.serverStatus && item.serverStatus !== 'DRAFT'
            ? { tone: STATUS_TONE[item.serverStatus], label: t(`status.${item.serverStatus}`) }
            : { tone: 'neutral', icon: FilePen, label: t('status.DRAFT') };
  // A refused photo has its own banner; the generic error line would only repeat it.
  const error = bucket === 'pending' && item.syncState !== 'pending' && item.lastError && !flagged ? friendlyText(item.lastError) : null;
  const actions: Action[] = flagged
    ? ['replacePhoto']
    : bucket === 'pending'
      ? item.syncState === 'blocked'
        ? ['editBlocked', 'retry']
        : item.syncState === 'error'
          ? ['retry']
          : []
      : bucket === 'drafts'
        ? [fixing ? 'fixLocal' : 'continueLocal']
        : [];
  return {
    building: item.building,
    badge,
    createdAt: item.createdAt,
    submittedAt: null,
    reviewedAt: null,
    inspectionDate: item.inspectionDate,
    lat: item.lat,
    lng: item.lng,
    accuracy: item.accuracy,
    capturedAt: item.lat != null ? item.capturedAt : null,
    photos,
    photoCount: keptPhotos(photos).length,
    photosLoaded: true,
    flagged,
    suggestion: item.ai,
    aiWaiting: keptPhotos(photos).some((photo) => !photo.serverId && !photo.remote),
    sent: item.intent === 'submit' && item.syncState === 'synced',
    estimate: item.estimate,
    estimateWaiting: !item.estimate && item.syncState !== 'synced',
    levels: item.levels,
    damagePercent: item.damagePercent,
    condition: item.condition,
    status: item.status,
    notes: str(item.notes),
    rejectionReason: fixing ? item.rejectionReason : null,
    reviewer: null,
    syncError: error
      ? { text: `${t(error.key)}${item.syncState === 'error' ? ` ${t('list.willRetry')}` : ''}`, tone: item.syncState === 'blocked' ? 'danger' : 'warning' }
      : null,
    actions,
    server: null,
  };
}

function fromServer(server: ServerAssessment, listed: ServerAssessment | null, loaded: boolean, t: T): Detail {
  const changes = server.changes ?? {};
  const building = server.building ?? listed?.building;
  const photos = loaded ? photosFromServer(server) : [];
  const count = loaded ? photos.length : (listed?._count?.photos ?? 0);
  const rejected = server.status === 'REJECTED';
  return {
    building: {
      id: server.entityId,
      name: building?.name ?? null,
      nameAr: building?.nameAr ?? null,
      externalId: building?.externalId ?? null,
      district: building?.district ?? server.district,
    },
    badge: { tone: STATUS_TONE[server.status], icon: rejected ? CircleAlert : undefined, label: t(`status.${server.status}`) },
    createdAt: server.createdAt,
    submittedAt: server.submittedAt,
    reviewedAt: server.reviewedAt,
    inspectionDate: str(changes.inspectionDate),
    lat: server.capturedLat ?? null,
    lng: server.capturedLng ?? null,
    accuracy: server.capturedAccuracy ?? null,
    capturedAt: server.capturedAt ?? null,
    photos,
    photoCount: count,
    photosLoaded: loaded,
    flagged: 0,
    suggestion: suggestionFromServer(server, count),
    aiWaiting: false,
    sent: server.status !== 'DRAFT',
    estimate: estimateFromServer(server as unknown as Record<string, unknown>),
    estimateWaiting: false,
    levels: typeof changes.levels === 'number' ? changes.levels : null,
    damagePercent: typeof changes.damagePercent === 'number' ? changes.damagePercent : null,
    condition: str(changes.condition),
    status: str(changes.status),
    notes: str(changes.damageNotes),
    rejectionReason: rejected ? server.rejectionReason : null,
    reviewer: server.reviewer?.name ?? listed?.reviewer?.name ?? null,
    syncError: null,
    actions: server.status === 'DRAFT' ? ['continueServer'] : rejected ? ['fixServer'] : [],
    server: listed ?? server,
  };
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s2 },
  tile: { width: '31.8%', gap: space.s1 },
  thumb: { width: '100%', aspectRatio: 1, borderRadius: radius.md, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  index: {
    position: 'absolute',
    top: space.s2,
    start: space.s2,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.s1,
  },
});
