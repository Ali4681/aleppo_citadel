/** One building: key facts and damage, its assessment history as a timeline, "Show on map" (3D) and a sticky "Assess this building". */
import { router, useLocalSearchParams } from 'expo-router';
import { Box, Building2, Camera, FilePen, Landmark, Sparkles } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { buildingName, iconForUse, STATUS_TONE } from '@/components/building-card';
import { useOnline } from '@/components/sync-manager';
import {
  Badge,
  Banner,
  Button,
  Card,
  DamageChip,
  DamageMeter,
  EmptyState,
  IconButton,
  IconTile,
  KeyValue,
  ListGroup,
  ListRow,
  Row,
  Screen,
  Section,
  Skeleton,
  SkeletonCard,
  TopBar,
  Txt,
} from '@/components/ui';
import { api, ApiError, type BuildingDetail, type FieldBuilding, type HistoryItem } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { kvGet, kvSet } from '@/lib/db';
import { AI_CLASSES, type AiClass } from '@/lib/damage';
import { useLocalAssessments } from '@/lib/hooks';
import { formatDate, formatNumber, formatRelative } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import { getBuilding, upsertBuilding } from '@/lib/store';
import { radius, space } from '@/lib/theme';

export default function BuildingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, colors, language } = useSettings();
  const { user } = useAuth();
  const online = useOnline();
  const local = useLocalAssessments() ?? [];
  const [building, setBuilding] = useState<FieldBuilding | BuildingDetail | null | undefined>(undefined);
  const [detail, setDetail] = useState<BuildingDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [missing, setMissing] = useState(false);
  const cacheKey = `building:${user?.id}:${id}`;

  const [reload, setReload] = useState(0);
  const load = () => setReload((value) => value + 1);
  const userId = user?.id;

  // The cached copy first (offline), then the server's (with the history), which is cached in turn.
  useEffect(() => {
    if (!userId || !id) return;
    let alive = true;
    void (async () => {
      const [cached, cachedDetail] = await Promise.all([getBuilding(userId, id), kvGet<BuildingDetail>(cacheKey)]);
      if (!alive) return;
      setBuilding(cachedDetail ?? cached);
      if (cachedDetail) setDetail(cachedDetail);
      setLoading(true);
      try {
        const fresh = await api<BuildingDetail>(`/field/buildings/${id}`);
        if (!alive) return;
        setDetail(fresh);
        setBuilding(fresh);
        setMissing(false);
        await kvSet(cacheKey, fresh);
        const { history: _history, damageNotes: _notes, constructionYear: _year, footprintAreaSqm: _area, ...compact } = fresh;
        await upsertBuilding(userId, compact);
      } catch (error) {
        if (alive && error instanceof ApiError && error.status === 404) setMissing(true);
      }
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [userId, id, cacheKey, reload]);

  const draft = local.find((item) => item.buildingId === id && (item.syncState === 'editing' || (item.syncState !== 'synced' && item.intent === 'draft')));
  const name = building ? buildingName(building, language, t('common.unnamed')) : t('building.title');
  const otherPending = building?.pendingReview && !building.pendingReview.mine;

  if (building === undefined)
    return (
      <Screen header={<TopBar title={t('building.title')} onBack={() => router.back()} />}>
        <View style={{ gap: space.s3, paddingTop: space.s2 }} accessibilityLabel={t('common.loading')}>
          <Skeleton height={140} radius={radius.lg} />
          <SkeletonCard />
          <SkeletonCard />
        </View>
      </Screen>
    );
  if (!building)
    return (
      <Screen header={<TopBar title={t('building.title')} onBack={() => router.back()} />}>
        <EmptyState
          icon={Building2}
          title={t(missing ? 'building.notFoundTitle' : 'errors.loadFailedTitle')}
          body={t(missing ? 'building.notFound' : 'errors.loadFailed')}
          action={<Button variant="secondary" label={t('common.retry')} onPress={load} />}
        />
      </Screen>
    );

  const assess = () =>
    router.push({ pathname: '/assess/[buildingId]', params: draft ? { buildingId: building.id, localId: draft.localId } : { buildingId: building.id } });
  const last = building.lastAssessment;

  return (
    <Screen
      edges={['top']}
      gap={space.s4}
      header={
        <TopBar
          title={name}
          subtitle={building.district ?? undefined}
          onBack={() => router.back()}
          trailing={
            <IconButton icon={Box} label={t('building.showOnMap')} onPress={() => router.push({ pathname: '/map/[id]', params: { id: building.id } })} />
          }
        />
      }
      refresh={<RefreshControl refreshing={loading} onRefresh={load} tintColor={colors.accent} colors={[colors.accent]} />}
      footer={<Button size="lg" icon={draft ? FilePen : Camera} label={t(draft ? 'building.resume' : 'building.assess')} onPress={assess} />}
    >
      <Card>
        <Row gap={space.s3} align="flex-start">
          <IconTile icon={iconForUse(building.use)} size={52} />
          <View style={{ flex: 1, minWidth: 0, gap: space.s1 }}>
            <Txt variant="title" accessibilityRole="header">
              {name}
            </Txt>
            <Txt variant="bodySm" muted>
              {t(`enum.${building.use}` as 'enum.OTHER')}
              {building.externalId ? ' · ' : ''}
              {building.externalId ? (
                <Txt variant="bodySm" muted ltr>
                  {building.externalId}
                </Txt>
              ) : null}
            </Txt>
          </View>
        </Row>
        <View style={{ gap: space.s2 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt variant="label" muted>
              {t('building.damage')}
            </Txt>
            <DamageChip value={building.damagePercent} size="lg" />
          </Row>
          <DamageMeter value={building.damagePercent} />
        </View>
        <Row gap={space.s2} wrap>
          {last && <Badge tone={STATUS_TONE[last.status]} label={`${t('building.lastStatus')}: ${t(`status.${last.status}`)}`} />}
          {building.heritageProtected && <Badge tone="accent" icon={Landmark} label={t('building.heritage')} />}
        </Row>
      </Card>

      {missing && <Banner tone="danger">{t('building.notFound')}</Banner>}
      {otherPending && (
        <Banner tone="warning" title={t('building.pendingOtherTitle')}>
          {t('building.pendingOther')}
        </Banner>
      )}

      {draft && (
        <Card onPress={assess} tone="accent" accessibilityLabel={t('building.mineDraft')}>
          <Row gap={space.s3}>
            <IconTile icon={FilePen} tone="accent" size={40} />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="body" weight="medium">
                {t('building.mineDraft')}
              </Txt>
              <Txt variant="caption" muted>
                {formatRelative(draft.updatedAt, language)}
              </Txt>
            </View>
            <DamageChip value={draft.damagePercent} compact />
          </Row>
        </Card>
      )}

      <ListGroup header={t('building.info')}>
        <ListRow title={t('building.use')} value={t(`enum.${building.use}` as 'enum.OTHER')} />
        <ListRow title={t('building.condition')} value={t(`enum.${building.condition}` as 'enum.OTHER')} />
        <ListRow title={t('building.status')} value={t(`enum.${building.status}` as 'enum.OTHER')} />
        <ListRow title={t('building.material')} value={t(`enum.${building.material}` as 'enum.OTHER')} />
        {building.levels != null && <ListRow title={t('building.levels')} value={formatNumber(building.levels)} />}
        {building.address && <ListRow title={t('building.address')} value={building.address} />}
        <ListRow
          title={t('building.lastInspection')}
          value={building.inspectionDate ? formatDate(building.inspectionDate, language) : t('common.notRecorded')}
        />
        {building.externalId && <ListRow title={t('building.id')} value={building.externalId} ltrValue />}
      </ListGroup>
      {detail?.damageNotes ? (
        <Card>
          <Txt variant="label" muted>
            {t('building.notes')}
          </Txt>
          <Txt variant="bodySm">{detail.damageNotes}</Txt>
        </Card>
      ) : null}

      <Section title={t('building.history')}>
        {!detail ? (
          online ? (
            <View style={{ gap: space.s3 }}>
              <SkeletonCard />
              <SkeletonCard />
            </View>
          ) : (
            <Banner tone="info">{t('building.historyOffline')}</Banner>
          )
        ) : !detail.history.length ? (
          <Card>
            <EmptyState compact icon={FilePen} title={t('building.noHistory')} body={t('building.noHistoryBody')} />
          </Card>
        ) : (
          <View>
            {detail.history.map((item, index) => (
              <TimelineItem key={item.id} item={item} last={index === detail.history.length - 1} />
            ))}
          </View>
        )}
      </Section>
    </Screen>
  );
}

function TimelineItem({ item, last }: { item: HistoryItem; last: boolean }) {
  const { t, colors, language } = useSettings();
  const damage = typeof item.changes.damagePercent === 'number' ? item.changes.damagePercent : null;
  const label = (AI_CLASSES as readonly string[]).includes(item.aiLabel ?? '') ? t(`damage.ai.${item.aiLabel as AiClass}`) : null;
  const tone = STATUS_TONE[item.status];
  const dot = { neutral: colors.borderStrong, info: colors.info, success: colors.success, danger: colors.danger }[tone];
  return (
    <View style={styles.timelineRow}>
      <View style={styles.rail}>
        <View style={[styles.dot, { backgroundColor: dot, borderColor: colors.bg }]} />
        {!last && <View style={[styles.line, { backgroundColor: colors.border }]} />}
      </View>
      <View style={{ flex: 1, paddingBottom: last ? 0 : space.s4 }}>
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Badge tone={tone} label={t(`status.${item.status}`)} />
            <Txt variant="caption" muted tabular>
              {formatDate(item.submittedAt ?? item.updatedAt, language)}
            </Txt>
          </Row>
          <Row wrap gap={space.s2}>
            <DamageChip value={damage} />
            {item.photoCount > 0 && <Badge label={t('building.photos', { count: item.photoCount })} />}
            {label && <Badge icon={Sparkles} label={t('building.ai', { label })} />}
          </Row>
          <KeyValue label={t('building.author')} value={item.mine ? t('building.you') : item.author.name} />
          {item.rejectionReason && (
            <View style={[styles.reason, { backgroundColor: colors.dangerTint }]}>
              <Txt variant="caption" weight="semibold" color={colors.danger}>
                {t('assess.rejectedBecause')}
              </Txt>
              <Txt variant="bodySm">{item.rejectionReason}</Txt>
            </View>
          )}
        </Card>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  timelineRow: { flexDirection: 'row', gap: space.s3 },
  rail: { width: 16, alignItems: 'center' },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 3, marginTop: space.s5 },
  line: { flex: 1, width: 2, marginTop: space.s1 },
  reason: { gap: space.half, padding: space.s3, borderRadius: radius.sm },
});
