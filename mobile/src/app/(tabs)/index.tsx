/**
 * Home, top to bottom, one purpose per section:
 *   1. Header: greeting by time of day, today's date, role, avatar; the sync pill under it (tap to sync now).
 *   2. New assessment: the primary action (plus the two secondary ways to start: nearest buildings, 3D map).
 *   3. Needs your attention: rejected, drafts, waiting for upload, new AI results; or a calm "All caught up".
 *   4. Your work: assessed today, this week, submitted, approved.
 *   5. My areas: assigned neighbourhoods with assessed / total, opening Buildings filtered to the area.
 *   6. Recent assessments: the latest four, "See all" opens My assessments.
 * Everything reads the phone's own copy (works offline); pull to refresh syncs and updates the buildings.
 */
import { useFocusEffect, router } from 'expo-router';
import {
  BadgeCheck,
  Box,
  CalendarCheck,
  CalendarRange,
  CircleAlert,
  CircleCheck,
  CloudOff,
  CloudUpload,
  Crosshair,
  FilePen,
  MapPin,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  TriangleAlert,
} from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { Keyframe, useReducedMotion } from 'react-native-reanimated';
import { AiChip } from '@/components/ai-suggestion';
import { viewAssessment } from '@/components/assessment-open';
import { buildingName, STATUS_TONE } from '@/components/building-card';
import { useOnline } from '@/components/sync-manager';
import {
  Badge,
  Button,
  Card,
  CountPill,
  DamageChip,
  EmptyState,
  ForwardIcon,
  haptic,
  Icon,
  ListGroup,
  ListRow,
  Press,
  ProgressBar,
  Row,
  Screen,
  Skeleton,
  SkeletonCard,
  Txt,
  useToneColors,
  type IconType,
  type Tone,
} from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { suggestionFromServer } from '@/lib/damage';
import { localBucket, useAreaProgress, useAreas, useHomeData, type RecentEntry } from '@/lib/hooks';
import { formatLongDate, formatRelative, isolate } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import { clearUnseenAnalysed, refreshBuildings, syncNow, useSyncStatus, useUnseenAnalysed } from '@/lib/sync';
import { elevation, HIT, motion, radius, space } from '@/lib/theme';

type ListTab = 'drafts' | 'pending' | 'submitted' | 'approved' | 'rejected';
const openList = (tab: ListTab) => router.navigate({ pathname: '/assessments', params: { tab } });
const newAssessment = () => router.push('/pick-building');

export default function Home() {
  const { colors } = useSettings();
  const { user } = useAuth();
  const sync = useSyncStatus();
  // "Now" moves when Home comes back into view, so today / this week and the greeting follow the clock.
  const [now, setNow] = useState(() => Date.now());
  useFocusEffect(
    useCallback(() => {
      setNow(Date.now());
    }, []),
  );
  const data = useHomeData(now);

  const refresh = () => {
    if (!user) return;
    setNow(Date.now());
    void syncNow(user.id, { force: true });
    void refreshBuildings(user.id).catch(() => undefined);
  };

  return (
    <Screen tabBar gap={space.s6} refresh={<RefreshControl refreshing={sync.running} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} />}>
      <Enter index={0}>
        <Header now={now} pending={data.pending} />
      </Enter>
      <Enter index={1}>
        <PrimaryAction />
      </Enter>
      <Enter index={2}>
        <Attention data={data} />
      </Enter>
      <Enter index={3}>
        <Stats data={data} />
      </Enter>
      <Enter index={4}>
        <Areas />
      </Enter>
      <Enter index={5}>
        <Recent entries={data.recent} loaded={data.loaded} />
      </Enter>
    </Screen>
  );
}

/* ---------------- motion ---------------- */

/** Staggered fade (and a 8 pt rise) on first mount, 200 ms; nothing under reduced motion. */
function Enter({ index, children }: { index: number; children: ReactNode }) {
  const reduce = useReducedMotion();
  const entering = useMemo(
    () =>
      reduce
        ? undefined
        : new Keyframe({
            0: { opacity: 0, transform: [{ translateY: 8 }] },
            100: { opacity: 1, transform: [{ translateY: 0 }] },
          })
            .duration(motion.base - 20)
            .delay(index * 40),
    [reduce, index],
  );
  return <Animated.View entering={entering}>{children}</Animated.View>;
}

/* ---------------- 1. header ---------------- */

function Header({ now, pending }: { now: number; pending: number }) {
  const { t, language, colors } = useSettings();
  const { user } = useAuth();
  const hour = new Date(now).getHours();
  const firstName = user?.name.trim().split(/\s+/)[0] ?? '';
  const greeting = t(hour >= 5 && hour < 12 ? 'home.greetMorning' : hour >= 12 && hour < 17 ? 'home.greetAfternoon' : 'home.greetEvening', { name: firstName });
  const role = (user?.roles ?? []).map((item) => (language === 'en' ? item.nameEn : item.nameAr) || item.key).join(' · ');
  return (
    <View style={{ gap: space.s3, paddingTop: space.s2 }}>
      <Row gap={space.s3} align="flex-start">
        <View style={{ flex: 1, minWidth: 0, gap: space.half }}>
          <Txt variant="caption" muted>
            {formatLongDate(now, language)}
          </Txt>
          <Txt variant="title" numberOfLines={2} accessibilityRole="header">
            {greeting}
          </Txt>
          {role ? (
            <Txt variant="bodySm" color={colors.muted} numberOfLines={1}>
              {role}
            </Txt>
          ) : null}
        </View>
        <Press
          onPress={() => router.navigate('/settings')}
          accessibilityLabel={user?.name ?? t('tabs.settings')}
          accessibilityHint={t('home.accountHint')}
          hitSlop={2}
          scaleTo={0.94}
          style={[styles.avatar, { backgroundColor: colors.accentTint }]}
        >
          <Txt variant="label" weight="semibold" color={colors.accentText}>
            {initials(user?.name ?? '')}
          </Txt>
        </Press>
      </Row>
      <SyncPill pending={pending} />
    </View>
  );
}

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('')
    .toUpperCase() || '·';

/** One line of sync state in its tone; tapping syncs now (when offline it re-checks the server first). */
function SyncPill({ pending }: { pending: number }) {
  const { t, language } = useSettings();
  const { user } = useAuth();
  const online = useOnline();
  const sync = useSyncStatus();
  const failed = online && !sync.running && Boolean(sync.lastError) && sync.lastError !== 'network';
  const state: { icon: IconType; tone: Tone; label: string } = !online
    ? { icon: CloudOff, tone: 'warning', label: pending ? t('home.pillOfflineWaiting', { count: isolate(pending) }) : t('home.pillOffline') }
    : sync.running
      ? { icon: RefreshCw, tone: 'info', label: t('home.pillSyncing') }
      : failed
        ? { icon: TriangleAlert, tone: 'warning', label: t('home.pillFailed') }
        : pending
          ? { icon: CloudUpload, tone: 'warning', label: t('home.pillWaiting', { count: isolate(pending) }) }
          : {
              icon: CircleCheck,
              tone: 'success',
              label: sync.lastSyncAt ? t('home.pillSynced', { time: isolate(formatRelative(sync.lastSyncAt, language)) }) : t('home.pillNever'),
            };
  const [bg, fg] = useToneColors(state.tone);
  return (
    <Press
      onPress={() => {
        if (user) {
          haptic.tap();
          void syncNow(user.id, { force: true });
        }
      }}
      disabled={sync.running}
      accessibilityLabel={state.label}
      accessibilityHint={t('home.pillHint')}
      accessibilityState={{ busy: sync.running }}
      hitSlop={(HIT - 36) / 2}
      scaleTo={0.97}
      layout={{ alignSelf: 'flex-start' }}
      style={[styles.pill, { backgroundColor: bg }]}
    >
      <Icon icon={state.icon} size={16} color={fg} />
      <Txt variant="caption" weight="medium" color={fg} numberOfLines={1}>
        {state.label}
      </Txt>
    </Press>
  );
}

/* ---------------- 2. primary action ---------------- */

function PrimaryAction() {
  const { t, colors, scheme } = useSettings();
  return (
    <View style={{ gap: space.s3 }}>
      <Press
        onPress={() => {
          haptic.tap();
          newAssessment();
        }}
        accessibilityLabel={t('home.newAssessment')}
        accessibilityHint={t('home.startHint')}
        style={[styles.primary, elevation('float', scheme), { backgroundColor: colors.accent }]}
        pressedStyle={{ backgroundColor: colors.accentPressed }}
      >
        <View style={[styles.primaryIcon, { backgroundColor: colors.onAccent + '24' }]}>
          <Icon icon={Plus} size={26} color={colors.onAccent} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: space.half }}>
          <Txt variant="headline" weight="semibold" color={colors.onAccent} numberOfLines={1}>
            {t('home.newAssessment')}
          </Txt>
          <Txt variant="bodySm" color={colors.onAccent} style={{ opacity: 0.86 }} numberOfLines={2}>
            {t('home.startHint')}
          </Txt>
        </View>
        <Icon icon={ForwardIcon} mirror size={22} color={colors.onAccent} />
      </Press>
      <Row gap={space.s2}>
        <Button
          variant="tonal"
          size="sm"
          icon={Crosshair}
          label={t('home.nearest')}
          layout={{ flex: 1 }}
          style={{ minHeight: HIT }}
          onPress={() => router.navigate({ pathname: '/buildings', params: { view: 'list' } })}
        />
        <Button
          variant="tonal"
          size="sm"
          icon={Box}
          label={t('home.open3d')}
          layout={{ flex: 1 }}
          style={{ minHeight: HIT }}
          onPress={() => router.navigate({ pathname: '/buildings', params: { view: '3d' } })}
        />
      </Row>
    </View>
  );
}

/* ---------------- 3. needs your attention ---------------- */

type HomeData = ReturnType<typeof useHomeData>;

function Attention({ data }: { data: HomeData }) {
  const { t, colors } = useSettings();
  const { user } = useAuth();
  const unseenStore = useUnseenAnalysed();
  const unseen = unseenStore.userId === user?.id ? unseenStore.events : [];
  if (!data.loaded) return <Skeleton height={60} radius={radius.lg} />;

  const openAi = () => {
    const [only] = unseen;
    clearUnseenAnalysed();
    if (unseen.length === 1 && only) viewAssessment({ serverId: only.serverId, localId: only.localId });
    else router.navigate('/assessments');
  };
  const rows: { key: string; icon: IconType; tone: Tone; title: string; body: string; count: number; onPress: () => void }[] = [
    {
      key: 'rejected',
      icon: CircleAlert,
      tone: 'danger' as Tone,
      title: t('home.attnRejected'),
      body: t('home.attnRejectedBody'),
      count: data.rejected,
      onPress: () => openList('rejected'),
    },
    {
      key: 'drafts',
      icon: FilePen,
      tone: 'neutral' as Tone,
      title: t('home.attnDrafts'),
      body: t('home.attnDraftsBody'),
      count: data.drafts,
      onPress: () => openList('drafts'),
    },
    {
      key: 'pending',
      icon: CloudUpload,
      tone: 'warning' as Tone,
      title: t('home.attnPending'),
      body: t('home.attnPendingBody'),
      count: data.pending,
      onPress: () => openList('pending'),
    },
    { key: 'ai', icon: Sparkles, tone: 'info' as Tone, title: t('home.attnAi'), body: t('home.attnAiBody'), count: unseen.length, onPress: openAi },
  ].filter((row) => row.count > 0);

  if (!rows.length)
    return (
      <View style={styles.caughtUp} accessible accessibilityLabel={`${t('home.caughtUp')}. ${t('home.caughtUpBody')}`}>
        <Icon icon={CircleCheck} size={20} color={colors.success} />
        <Txt variant="bodySm" weight="medium">
          {t('home.caughtUp')}
        </Txt>
        <Txt variant="bodySm" muted style={{ flexShrink: 1 }} numberOfLines={1}>
          {t('home.caughtUpBody')}
        </Txt>
      </View>
    );

  return (
    <View style={{ gap: space.s3 }}>
      <SectionHeader title={t('home.attention')} />
      <ListGroup>
        {rows.map((row) => (
          <ListRow
            key={row.key}
            icon={row.icon}
            iconTone={row.tone}
            title={row.title}
            description={row.body}
            chevron
            accessibilityLabel={`${row.title}: ${row.count}. ${row.body}`}
            onPress={row.onPress}
            trailing={<CountPill value={row.count} tone={row.tone} />}
          />
        ))}
      </ListGroup>
    </View>
  );
}

/* ---------------- 4. your work ---------------- */

function Stats({ data }: { data: HomeData }) {
  const { t } = useSettings();
  return (
    <View style={{ gap: space.s3 }}>
      <SectionHeader title={t('home.stats')} />
      <View style={styles.grid}>
        {!data.loaded ? (
          [0, 1, 2, 3].map((key) => (
            <View key={key} style={styles.kpiCell}>
              <Skeleton height={104} radius={radius.lg} />
            </View>
          ))
        ) : (
          <>
            <Kpi icon={CalendarCheck} label={t('home.today')} value={data.today} />
            <Kpi icon={CalendarRange} label={t('home.week')} value={data.week} />
            <Kpi icon={Send} label={t('home.submitted')} value={data.submitted} onPress={() => openList('submitted')} />
            <Kpi icon={BadgeCheck} label={t('home.approved')} value={data.approved} onPress={() => openList('approved')} accent />
          </>
        )}
      </View>
    </View>
  );
}

function Kpi({ icon, label, value, onPress, accent }: { icon: IconType; label: string; value: number; onPress?: () => void; accent?: boolean }) {
  const { t, colors, scheme } = useSettings();
  const face = [styles.kpi, elevation('card', scheme), { backgroundColor: colors.surface, borderColor: colors.border }];
  const body = (
    <>
      <Row style={{ justifyContent: 'space-between' }} align="flex-start">
        <Txt variant="display" tabular>
          {isolate(value)}
        </Txt>
        <Icon icon={icon} size={18} color={accent && value > 0 ? colors.accentText : colors.subtle} />
      </Row>
      <Txt variant="bodySm" muted numberOfLines={1}>
        {label}
      </Txt>
    </>
  );
  if (!onPress)
    return (
      <View style={[styles.kpiCell, ...face]} accessible accessibilityLabel={`${label}: ${value}`}>
        {body}
      </View>
    );
  return (
    <Press
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      accessibilityLabel={`${label}: ${value}`}
      accessibilityHint={t('home.statHint')}
      layout={styles.kpiCell}
      style={face}
      pressedStyle={{ backgroundColor: colors.raised }}
    >
      {body}
    </Press>
  );
}

/* ---------------- 5. my areas ---------------- */

function Areas() {
  const { t, language, rtl, nativeRtl } = useSettings();
  const areas = useAreas();
  const progress = useAreaProgress();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const byDistrict = useMemo(() => new Map((progress ?? []).map((row) => [row.district ?? '', row])), [progress]);
  const cards = useMemo(() => {
    if (!areas) return [];
    const list = areas.areas.map((area) => {
      const row = byDistrict.get(area.name);
      return {
        key: area.id,
        district: area.name,
        label: language === 'en' && area.nameEn ? area.nameEn : area.name,
        total: row?.total ?? area.buildings,
        assessed: row?.assessed ?? 0,
      };
    });
    if (areas.allAreas) {
      const total = (progress ?? []).reduce((sum, row) => sum + row.total, 0);
      const assessed = (progress ?? []).reduce((sum, row) => sum + row.assessed, 0);
      list.unshift({ key: '*', district: '', label: t('home.allAreasShort'), total, assessed });
    }
    return list;
  }, [areas, byDistrict, progress, language, t]);

  return (
    <View style={{ gap: space.s3 }}>
      <SectionHeader title={t('home.areas')} />
      {!areas ? (
        <Row gap={space.s3}>
          <Skeleton width={176} height={112} radius={radius.lg} />
          <Skeleton width={176} height={112} radius={radius.lg} />
        </Row>
      ) : !cards.length ? (
        <Card>
          <EmptyState compact icon={MapPin} title={t('home.noAreasTitle')} body={t('home.noAreas')} />
        </Card>
      ) : (
        // In Expo Go native RTL is off, so a horizontal list laid out right to left starts scrolled to its far (left) end: move to the start.
        <ScrollView
          ref={scroller}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.bleed}
          contentContainerStyle={styles.areaStrip}
          onContentSizeChange={() => {
            if (rtl && !nativeRtl) scroller.current?.scrollToEnd({ animated: false });
          }}
        >
          {cards.map((card) => (
            <AreaCard key={card.key} district={card.district} label={card.label} total={card.total} assessed={card.assessed} />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function AreaCard({ district, label, total, assessed }: { district: string; label: string; total: number; assessed: number }) {
  const { t, colors, scheme } = useSettings();
  const share = total ? Math.min(1, assessed / total) : 0;
  const line = t('home.areaProgress', { assessed: isolate(assessed), total: isolate(total) });
  return (
    <Press
      onPress={() => {
        haptic.tap();
        router.navigate({ pathname: '/buildings', params: { district } });
      }}
      accessibilityLabel={`${label}, ${line}`}
      accessibilityHint={t('home.areaHint')}
      style={[styles.area, elevation('card', scheme), { backgroundColor: colors.surface, borderColor: colors.border }]}
      pressedStyle={{ backgroundColor: colors.raised }}
    >
      <Row gap={space.s2}>
        <Icon icon={MapPin} size={16} color={colors.accentText} />
        <Txt variant="label" weight="semibold" numberOfLines={1} style={{ flex: 1 }}>
          {label}
        </Txt>
      </Row>
      <View style={{ gap: space.s2 }}>
        <Txt variant="caption" muted numberOfLines={1}>
          {line}
        </Txt>
        <ProgressBar value={share} />
      </View>
    </Press>
  );
}

/* ---------------- 6. recent ---------------- */

function Recent({ entries, loaded }: { entries: RecentEntry[]; loaded: boolean }) {
  const { t } = useSettings();
  return (
    <View style={{ gap: space.s3 }}>
      <SectionHeader title={t('home.recentTitle')} action={entries.length ? () => router.navigate('/assessments') : undefined} />
      {!loaded ? (
        <SkeletonCard />
      ) : !entries.length ? (
        <Card>
          <EmptyState
            compact
            icon={FilePen}
            title={t('home.noRecent')}
            body={t('home.noRecentBody')}
            action={<Button icon={Plus} label={t('home.firstAssessment')} onPress={newAssessment} />}
          />
        </Card>
      ) : (
        <View style={{ gap: space.s3 }}>
          {entries.map((entry) => (
            <RecentCard key={entry.kind === 'local' ? `l:${entry.item.localId}` : `s:${entry.item.id}`} entry={entry} />
          ))}
        </View>
      )}
    </View>
  );
}

function RecentCard({ entry }: { entry: RecentEntry }) {
  const { t, language } = useSettings();
  let name: string, damage: number | null, status: { tone: Tone; label: string; icon?: IconType }, ai: ReactNode, open: () => void;
  if (entry.kind === 'local') {
    const item = entry.item;
    const bucket = localBucket(item);
    name = buildingName(item.building, language, t('common.unnamed'));
    damage = item.damagePercent;
    status =
      bucket === 'pending'
        ? { tone: 'warning', label: t('home.pending'), icon: CloudUpload }
        : bucket === 'drafts'
          ? { tone: 'neutral', label: t('status.DRAFT'), icon: FilePen }
          : { tone: STATUS_TONE[item.serverStatus ?? 'SUBMITTED'], label: t(`status.${item.serverStatus ?? 'SUBMITTED'}`) };
    ai = <AiChip suggestion={item.ai} waiting={item.photos.some((photo) => !photo.deleted && !photo.serverId && !photo.remote)} />;
    // Same as before: work on this phone opens in the assessment flow.
    open = () => router.push({ pathname: '/assess/[buildingId]', params: { buildingId: item.buildingId, localId: item.localId } });
  } else {
    const item = entry.item;
    name = item.building ? buildingName(item.building, language, t('common.unnamed')) : t('common.unnamed');
    damage = typeof item.changes?.damagePercent === 'number' ? item.changes.damagePercent : null;
    status = { tone: STATUS_TONE[item.status], label: t(`status.${item.status}`), icon: item.status === 'REJECTED' ? CircleAlert : undefined };
    ai = <AiChip suggestion={suggestionFromServer(item, item._count?.photos ?? 0)} />;
    open = () => viewAssessment({ serverId: item.id });
  }
  const when = formatRelative(entry.at, language);
  return (
    <Card
      onPress={() => {
        haptic.tap();
        open();
      }}
      accessibilityLabel={`${name}, ${status.label}, ${when}`}
      accessibilityHint={t('list.detailsHint')}
      style={{ gap: space.s3 }}
    >
      <Row gap={space.s3} align="flex-start">
        <View style={{ flex: 1, minWidth: 0, gap: space.half }}>
          <Txt variant="body" weight="medium" numberOfLines={1}>
            {name}
          </Txt>
          <Txt variant="caption" muted>
            {when}
          </Txt>
        </View>
        <Badge tone={status.tone} icon={status.icon} label={status.label} />
      </Row>
      <Row gap={space.s2} wrap>
        <DamageChip value={damage} />
        {ai}
      </Row>
    </Card>
  );
}

/* ---------------- shared ---------------- */

/** Section title with an optional "See all" at the inline end (Home's own: the shared Section adds a top margin). */
function SectionHeader({ title, action }: { title: string; action?: () => void }) {
  const { t } = useSettings();
  return (
    <Row style={{ justifyContent: 'space-between', minHeight: 32 }}>
      <Txt variant="headline" weight="semibold" accessibilityRole="header">
        {title}
      </Txt>
      {action && (
        <Button variant="ghost" size="sm" label={t('home.seeAll')} iconEnd={ForwardIcon} mirrorIcon onPress={action} style={{ paddingHorizontal: space.s2 }} />
      )}
    </Row>
  );
}

const styles = StyleSheet.create({
  avatar: { width: HIT, height: HIT, borderRadius: HIT / 2, alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: space.s2, minHeight: 36, paddingHorizontal: space.s3, borderRadius: radius.full },
  primary: { flexDirection: 'row', alignItems: 'center', gap: space.s4, minHeight: 96, padding: space.s5, borderRadius: radius.xl },
  primaryIcon: { width: 52, height: 52, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  caughtUp: { flexDirection: 'row', alignItems: 'center', gap: space.s2, minHeight: HIT, paddingHorizontal: space.s1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s3 },
  kpiCell: { flexBasis: '47%', flexGrow: 1 },
  kpi: { minHeight: 104, padding: space.s4, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'space-between', gap: space.s2 },
  bleed: { marginHorizontal: -space.s4 },
  areaStrip: { gap: space.s3, paddingHorizontal: space.s4, paddingBottom: space.s1 },
  area: {
    width: 176,
    minHeight: 112,
    padding: space.s4,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'space-between',
    gap: space.s3,
  },
});
