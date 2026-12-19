/**
 * My assessments: Drafts / Waiting to sync / Submitted / Approved / Rejected. Local work (this phone) and the server's
 * lists (cached for offline viewing) are merged; a server copy is hidden while this phone holds a newer local one.
 * Rejected items show the reviewer's reason and a "Fix" action that opens them for fixing and resubmitting. Tapping a
 * card opens its read-only details; editing happens only through the explicit buttons (Continue, Fix, Edit).
 * Each card shows the AI result (or "Waiting for analysis" while its photos are still on the phone).
 */
import { router, useLocalSearchParams } from 'expo-router';
import {
  Camera,
  CheckCheck,
  CircleAlert,
  ClipboardList,
  CloudOff,
  CloudUpload,
  FilePen,
  ImageOff,
  MessageSquareWarning,
  Pencil,
  RefreshCw,
  Smartphone,
  Trash2,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AiChip } from '@/components/ai-suggestion';
import { editLocal, useOpenServerAssessment, viewAssessment } from '@/components/assessment-open';
import { buildingName, STATUS_TONE } from '@/components/building-card';
import { useOverlay } from '@/components/overlays';
import { useOnline } from '@/components/sync-manager';
import { useHideOnScroll } from '@/components/tab-bar-visibility';
import { Badge, Banner, Button, Card, Chip, DamageChip, EmptyState, haptic, LargeTitle, Row, Txt, useTabBarInset } from '@/components/ui';
import { type ServerAssessment } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { suggestionFromServer } from '@/lib/damage';
import { friendlyError, friendlyText } from '@/lib/errors';
import { localBucket, useLocalAssessments, useServerLists } from '@/lib/hooks';
import { formatRelative } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import { keptPhotos, rejectedPhotos, type LocalAssessment } from '@/lib/store';
import { discardAssessment, syncNow, useSyncStatus } from '@/lib/sync';
import { radius, space } from '@/lib/theme';

const TABS = ['drafts', 'pending', 'submitted', 'approved', 'rejected'] as const;
type Tab = (typeof TABS)[number];
type Entry = { kind: 'local'; item: LocalAssessment } | { kind: 'server'; item: ServerAssessment };

export default function Assessments() {
  const params = useLocalSearchParams<{ tab?: string; saved?: string; at?: string }>();
  const { t, colors, rtl, language } = useSettings();
  const { user } = useAuth();
  const { dialog, toast } = useOverlay();
  const online = useOnline();
  const sync = useSyncStatus();
  const local = useLocalAssessments() ?? [];
  const server = useServerLists();
  const tabInset = useTabBarInset();
  const hideOnScroll = useHideOnScroll(true);
  const validTab = (value: string | undefined) => ((TABS as readonly string[]).includes(value ?? '') ? (value as Tab) : null);
  const [tab, setTab] = useState<Tab>(() => validTab(params.tab) ?? 'drafts');
  const [seenTab, setSeenTab] = useState(params.tab);
  const savedKey = params.saved ? `${params.saved}:${params.at ?? ''}` : null;
  const seenSaved = useRef<string | null>(null);
  const { open: openServer, opening } = useOpenServerAssessment();

  // Opened from Home's counters or after saving: follow the requested tab and confirm the save once (toast).
  if (params.tab !== seenTab) {
    setSeenTab(params.tab);
    const next = validTab(params.tab);
    if (next) setTab(next);
  }
  useEffect(() => {
    if (!savedKey || savedKey === seenSaved.current) return;
    seenSaved.current = savedKey;
    toast({ tone: 'success', message: t(params.saved === 'submit' ? 'assess.savedSubmit' : 'assess.savedDraft') });
  }, [savedKey, params.saved, toast, t]);

  // Server copies are hidden while this phone holds unsent work for the same assessment.
  const heldLocally = new Set(local.filter((item) => item.serverId && item.syncState !== 'synced').map((item) => item.serverId!));
  const serverOf = (status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED') => (server?.[status] ?? []).filter((item) => !heldLocally.has(item.id));
  const lists: Record<Tab, Entry[]> = {
    drafts: [
      ...local.filter((item) => localBucket(item) === 'drafts').map((item): Entry => ({ kind: 'local', item })),
      ...serverOf('DRAFT')
        .filter((item) => !local.some((mine) => mine.serverId === item.id))
        .map((item): Entry => ({ kind: 'server', item })),
    ],
    pending: local.filter((item) => localBucket(item) === 'pending').map((item): Entry => ({ kind: 'local', item })),
    submitted: serverOf('SUBMITTED').map((item): Entry => ({ kind: 'server', item })),
    approved: serverOf('APPROVED').map((item): Entry => ({ kind: 'server', item })),
    rejected: serverOf('REJECTED').map((item): Entry => ({ kind: 'server', item })),
  };
  const data = lists[tab];

  const refresh = () => {
    if (user) void syncNow(user.id, { force: true });
  };

  const discard = async (item: LocalAssessment) => {
    if (!user) return;
    const name = buildingName(item.building, language, t('common.unnamed'));
    const choice = await dialog({
      title: t('list.discardTitle', { name }),
      message: t('list.discardBody'),
      icon: Trash2,
      tone: 'danger',
      actions: [
        { id: 'cancel', label: t('common.cancel'), variant: 'cancel' },
        { id: 'discard', label: t('list.discardDraft'), variant: 'destructive' },
      ],
    });
    if (choice !== 'discard') return;
    haptic.warning();
    try {
      await discardAssessment(user.id, item);
      toast({ tone: 'success', message: t('list.discarded') });
    } catch (error) {
      const friendly = friendlyError(error);
      toast({ tone: 'danger', message: t(friendly.key), detail: friendly.detail });
    }
  };

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg, direction: rtl ? 'rtl' : 'ltr' }}>
      <FlatList
        {...hideOnScroll}
        data={data}
        keyExtractor={(entry) => (entry.kind === 'local' ? `l:${entry.item.localId}` : `s:${entry.item.id}`)}
        contentContainerStyle={{ paddingBottom: tabInset, gap: space.s3 }}
        refreshControl={<RefreshControl refreshing={sync.running} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} />}
        ListHeaderComponent={
          <View style={{ gap: space.s3 }}>
            <View style={{ paddingHorizontal: space.s4, paddingTop: space.s2 }}>
              <LargeTitle title={t('list.title')} />
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s2, paddingHorizontal: space.s4 }}>
              {TABS.map((key) => (
                <Chip
                  key={key}
                  label={t(`list.tabs.${key}`)}
                  count={lists[key].length}
                  accessibilityLabel={`${t(`list.tabs.${key}`)}: ${lists[key].length}`}
                  selected={tab === key}
                  onPress={() => setTab(key)}
                />
              ))}
            </ScrollView>
            {!online && (
              <View style={{ paddingHorizontal: space.s4 }}>
                <Banner tone="info" icon={CloudOff}>
                  {t('list.offlineList')}
                </Banner>
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            icon={tab === 'rejected' ? CheckCheck : ClipboardList}
            title={t(`list.empty.${tab}`)}
            body={t(`list.emptyBody.${tab}`)}
            action={tab === 'drafts' ? <Button label={t('home.newAssessment')} onPress={() => router.push('/pick-building')} /> : undefined}
          />
        }
        renderItem={({ item: entry }) => (
          <View style={{ paddingHorizontal: space.s4 }}>
            {entry.kind === 'local' ? (
              <LocalCard
                item={entry.item}
                busy={sync.running}
                onDetail={() => viewAssessment(entry.item)}
                onEdit={() => editLocal(entry.item)}
                onDiscard={() => void discard(entry.item)}
                onRetry={() => {
                  if (user) {
                    haptic.tap();
                    void syncNow(user.id, { force: true });
                  }
                }}
              />
            ) : (
              <ServerCard
                item={entry.item}
                opening={opening === entry.item.id}
                onDetail={() => viewAssessment({ serverId: entry.item.id })}
                onEdit={entry.item.status === 'REJECTED' || entry.item.status === 'DRAFT' ? () => void openServer(entry.item) : undefined}
              />
            )}
          </View>
        )}
      />
    </SafeAreaView>
  );
}

function LocalCard({
  item,
  onDetail,
  onEdit,
  onDiscard,
  onRetry,
  busy,
}: {
  item: LocalAssessment;
  onDetail: () => void;
  onEdit: () => void;
  onDiscard: () => void;
  onRetry: () => void;
  busy: boolean;
}) {
  const { t, colors, language } = useSettings();
  const bucket = localBucket(item);
  const photos = keptPhotos(item.photos).length;
  // Photos still on the phone have not been analysed by the server yet (refused photos never will be).
  const waiting = keptPhotos(item.photos).some((photo) => !photo.serverId && !photo.remote);
  const flagged = rejectedPhotos(item.photos).length;
  const name = buildingName(item.building, language, t('common.unnamed'));
  // A refused photo is explained by its own row below, not by the generic error line.
  const error = item.lastError && !flagged ? friendlyText(item.lastError) : null;
  return (
    <Card onPress={onDetail} accessibilityLabel={name} accessibilityHint={t('list.detailsHint')}>
      <Row style={{ justifyContent: 'space-between' }} align="flex-start">
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Txt variant="body" weight="medium" numberOfLines={1}>
            {name}
          </Txt>
          <Txt variant="caption" muted>
            {formatRelative(item.updatedAt, language)}
          </Txt>
        </View>
        {bucket === 'pending' ? (
          <Badge
            tone={item.syncState === 'blocked' ? 'danger' : item.syncState === 'error' ? 'warning' : 'info'}
            icon={CloudUpload}
            label={
              item.syncState === 'pending'
                ? busy
                  ? t('list.syncing')
                  : t('list.queued')
                : item.syncState === 'blocked'
                  ? t('list.needsAttention')
                  : t('list.notSent')
            }
          />
        ) : !item.serverId ? (
          <Badge icon={Smartphone} label={t('list.localOnly')} />
        ) : (
          <Badge tone="neutral" icon={FilePen} label={t('status.DRAFT')} />
        )}
      </Row>
      <Row wrap gap={space.s2}>
        <DamageChip value={item.damagePercent} />
        <Badge label={t('list.photos', { count: photos })} />
        <AiChip suggestion={item.ai} waiting={waiting} />
      </Row>
      {item.serverStatus === 'REJECTED' && item.rejectionReason && <Reason text={item.rejectionReason} />}
      {flagged > 0 && <Flagged count={flagged} onReplace={onEdit} />}
      {bucket === 'pending' ? (
        <>
          {(item.syncState === 'error' || item.syncState === 'blocked') && error && (
            <View style={{ gap: 2 }}>
              <Txt variant="bodySm" color={item.syncState === 'blocked' ? colors.danger : colors.warning}>
                {t(error.key)}
                {item.syncState === 'error' ? ` ${t('list.willRetry')}` : ''}
              </Txt>
              {error.detail ? (
                <Txt variant="caption" subtle ltr numberOfLines={2}>
                  {t('common.detailsLine', { detail: error.detail })}
                </Txt>
              ) : null}
            </View>
          )}
          {item.syncState !== 'pending' && !flagged && (
            <Row gap={space.s2}>
              <Button variant="secondary" size="sm" icon={RefreshCw} label={t('list.retryNow')} onPress={onRetry} disabled={busy} layout={{ flex: 1 }} />
              {item.syncState === 'blocked' && <Button variant="ghost" size="sm" label={t('common.edit')} onPress={onEdit} layout={{ flex: 1 }} />}
            </Row>
          )}
        </>
      ) : (
        <Row gap={space.s2}>
          {item.serverStatus !== 'REJECTED' && <Button variant="destructiveGhost" size="sm" icon={Trash2} label={t('list.discardDraft')} onPress={onDiscard} />}
          <View style={{ flex: 1 }} />
          <Button variant="secondary" size="sm" icon={Pencil} label={t('list.resume')} onPress={onEdit} />
        </Row>
      )}
    </Card>
  );
}

/** Photos the building gate refused: the assessment waits until they are replaced (or removed). */
function Flagged({ count, onReplace }: { count: number; onReplace: () => void }) {
  const { t, colors } = useSettings();
  return (
    <View style={[styles.reason, { backgroundColor: colors.dangerTint, borderColor: colors.danger + '40' }]}>
      <Row gap={space.s1}>
        <ImageOff size={16} color={colors.danger} strokeWidth={1.75} />
        <Txt variant="caption" weight="semibold" color={colors.danger}>
          {count === 1 ? t('gate.flaggedOne') : t('gate.flaggedMany', { count })}
        </Txt>
      </Row>
      <Txt variant="bodySm">{t('gate.flaggedBody')}</Txt>
      <Button variant="primary" size="sm" icon={Camera} label={t('gate.replace')} onPress={onReplace} />
    </View>
  );
}

function Reason({ text }: { text: string }) {
  const { t, colors } = useSettings();
  return (
    <View style={[styles.reason, { backgroundColor: colors.dangerTint, borderColor: colors.danger + '40' }]}>
      <Row gap={space.s1}>
        <MessageSquareWarning size={16} color={colors.danger} strokeWidth={1.75} />
        <Txt variant="caption" weight="semibold" color={colors.danger}>
          {t('list.reviewerReason')}
        </Txt>
      </Row>
      <Txt variant="bodySm">{text}</Txt>
    </View>
  );
}

function ServerCard({ item, onDetail, onEdit, opening }: { item: ServerAssessment; onDetail: () => void; onEdit?: () => void; opening: boolean }) {
  const { t, language } = useSettings();
  const name = item.building ? buildingName(item.building, language, t('common.unnamed')) : t('common.unnamed');
  const damage = typeof item.changes?.damagePercent === 'number' ? item.changes.damagePercent : null;
  const suggestion = suggestionFromServer(item, item._count?.photos ?? 0);
  const rejected = item.status === 'REJECTED';
  return (
    <Card onPress={onDetail} accessibilityLabel={`${name}, ${t(`status.${item.status}`)}`} accessibilityHint={t('list.detailsHint')}>
      <Row style={{ justifyContent: 'space-between' }} align="flex-start">
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Txt variant="body" weight="medium" numberOfLines={1}>
            {name}
          </Txt>
          <Txt variant="caption" muted>
            {t('list.updated', { time: formatRelative(item.reviewedAt ?? item.submittedAt ?? item.updatedAt, language) })}
          </Txt>
        </View>
        <Badge tone={STATUS_TONE[item.status]} icon={rejected ? CircleAlert : undefined} label={t(`status.${item.status}`)} />
      </Row>
      <Row wrap gap={space.s2}>
        <DamageChip value={damage} />
        {item._count?.photos ? <Badge label={t('list.photos', { count: item._count.photos })} /> : null}
        <AiChip suggestion={suggestion} />
      </Row>
      {rejected && item.rejectionReason && <Reason text={item.rejectionReason} />}
      {onEdit && (
        <Button
          variant={rejected ? 'primary' : 'secondary'}
          size={rejected ? 'md' : 'sm'}
          icon={Pencil}
          label={t(rejected ? 'list.fix' : 'list.resume')}
          loadingLabel={t('list.opening')}
          onPress={onEdit}
          loading={opening}
        />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  reason: { gap: space.s1, padding: space.s3, borderRadius: radius.md, borderWidth: 1 },
});
