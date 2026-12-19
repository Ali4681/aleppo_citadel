/** Account, language and appearance, sync, server and dashboard addresses, AI model status, diagnostics, about, sign out. */
import Constants from 'expo-constants';
import { router } from 'expo-router';
import {
  Activity,
  Bot,
  Building2,
  KeyRound,
  CloudUpload,
  Cpu,
  Globe,
  Info,
  LogOut,
  Monitor,
  Moon,
  Network,
  RefreshCw,
  Server,
  Sun,
  SunMoon,
  ArrowLeftRight,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useOverlay } from '@/components/overlays';
import { useAddressSheet } from '@/components/server-sheet';
import { useOnline } from '@/components/sync-manager';
import { Avatar, Badge, Button, Card, haptic, LargeTitle, ListGroup, ListRow, Row, Screen, Segmented, Txt } from '@/components/ui';
import { apiBase, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { friendlyError, friendlyText } from '@/lib/errors';
import { localBucket, useAiStatus, useLocalAssessments } from '@/lib/hooks';
import { formatDateTime, formatPercent, formatRelative, type Language } from '@/lib/i18n';
import { checkServer, reachabilityUrl, useLastReachabilityCheck } from '@/lib/reachability';
import { useSettings, type ThemePreference } from '@/lib/settings';
import { refreshAiStatus, refreshBuildings, syncNow, useSyncStatus } from '@/lib/sync';
import { space } from '@/lib/theme';

export default function Settings() {
  const { t, colors, language, setLanguage, theme, setTheme, serverUrl, setServerUrl, customServer, webUrl, setWebUrl, customWeb, nativeRtl, rtl } =
    useSettings();
  const { user, logout } = useAuth();
  const { dialog, sheet, toast } = useOverlay();
  const editAddress = useAddressSheet();
  const online = useOnline();
  const sync = useSyncStatus();
  const ai = useAiStatus();
  const local = useLocalAssessments() ?? [];
  const pending = local.filter((item) => localBucket(item) === 'pending').length;
  const [checking, setChecking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [authCheck, setAuthCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const lastCheck = useLastReachabilityCheck();

  const checkAi = async () => {
    setChecking(true);
    await refreshAiStatus().catch(() => undefined);
    setChecking(false);
  };
  // Ask the server again when this screen opens online or the address changes (the card reads the cached status).
  useEffect(() => {
    if (online) void refreshAiStatus().catch(() => undefined);
  }, [online, serverUrl]);

  const chooseLanguage = async () => {
    const choice = await sheet({
      icon: Globe,
      tone: 'accent',
      title: t('settings.language'),
      message: t('settings.languageReload'),
      options: [
        { id: 'ar', label: 'العربية', description: t('settings.languageArabic'), icon: Globe, tone: language === 'ar' ? 'accent' : 'neutral' },
        { id: 'en', label: 'English', description: t('settings.languageEnglish'), icon: Globe, tone: language === 'en' ? 'accent' : 'neutral' },
      ],
    });
    if ((choice === 'ar' || choice === 'en') && choice !== language) {
      const confirm = await dialog({
        title: t('settings.languageSwitchTitle'),
        message: t('settings.languageSwitchBody'),
        tone: 'info',
        actions: [
          { id: 'cancel', label: t('common.cancel'), variant: 'cancel' },
          { id: 'switch', label: t('settings.languageSwitchConfirm'), variant: 'primary' },
        ],
      });
      if (confirm === 'switch') await setLanguage(choice as Language);
    }
  };

  const changeAddress = async (kind: 'server' | 'web') => {
    const saved = await editAddress({ kind, current: kind === 'server' ? serverUrl : webUrl, custom: kind === 'server' ? customServer : customWeb });
    if (saved === undefined) return;
    if (kind === 'server') setServerUrl(saved);
    else setWebUrl(saved);
    haptic.success();
    toast({ tone: 'success', message: t(kind === 'server' ? 'settings.serverSaved' : 'settings.webSaved') });
  };

  const signOut = async () => {
    const choice = await dialog({
      title: t('settings.logoutTitle', { email: user?.email ?? '' }),
      message: pending ? t('settings.logoutPending', { count: pending }) : t('settings.logoutBody'),
      icon: LogOut,
      tone: pending ? 'warning' : 'danger',
      actions: [
        { id: 'cancel', label: t('common.cancel'), variant: 'cancel' },
        { id: 'logout', label: t('settings.logout'), variant: 'destructive' },
      ],
    });
    if (choice === 'logout') {
      haptic.warning();
      void logout();
    }
  };

  const refreshData = () => {
    if (!user) return;
    setRefreshing(true);
    void refreshBuildings(user.id)
      .then(() => toast({ tone: 'success', message: t('settings.refreshed') }))
      .catch((error: unknown) => {
        const friendly = friendlyError(error);
        toast({ tone: 'danger', message: t('buildings.loadFailed'), detail: friendly.detail, action: { label: t('common.retry'), onPress: refreshData } });
      })
      .finally(() => setRefreshing(false));
  };

  // Diagnostics: the unauthenticated reachability check (what "online" means in the app), then a signed-in request.
  const testConnection = async () => {
    setTesting(true);
    setAuthCheck(null);
    const ok = await checkServer();
    if (ok) {
      try {
        await refreshAiStatus();
        setAuthCheck({ ok: true, text: 'HTTP 200' });
      } catch (error) {
        setAuthCheck({ ok: false, text: error instanceof ApiError ? error.describe() : String(error) });
      }
    }
    setTesting(false);
    if (ok) toast({ tone: 'success', message: t('settings.diagOk') });
    else toast({ tone: 'danger', message: t('errors.network'), detail: lastCheck?.error ?? null });
  };

  const metrics = ai?.metrics;
  const version = Constants.expoConfig?.version ?? '1.0.0';
  const syncError = sync.lastError ? friendlyText(sync.lastError) : null;

  return (
    <Screen tabBar gap={space.s6}>
      <LargeTitle title={t('settings.title')} />

      {user && (
        <Card>
          <Row gap={space.s3}>
            <Avatar name={user.name} size={52} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Txt variant="headline" numberOfLines={1}>
                {user.name}
              </Txt>
              <Txt variant="bodySm" muted ltr numberOfLines={1}>
                {user.email}
              </Txt>
              <Txt variant="caption" muted numberOfLines={1}>
                {user.roles.map((role) => (language === 'ar' ? role.nameAr : role.nameEn)).join(language === 'ar' ? '، ' : ', ')}
              </Txt>
            </View>
          </Row>
        </Card>
      )}

      {user && (
        <ListGroup header={t('settings.account')}>
          <ListRow
            icon={KeyRound}
            iconTone="accent"
            title={t('settings.changePassword')}
            description={t('settings.changePasswordHint')}
            onPress={() => router.push('/change-password')}
            chevron
          />
        </ListGroup>
      )}

      <ListGroup header={t('settings.preferences')} footer={t('settings.languageReload')}>
        <ListRow
          icon={Globe}
          iconTone="accent"
          title={t('settings.language')}
          value={language === 'ar' ? 'العربية' : 'English'}
          onPress={() => void chooseLanguage()}
          chevron
        />
        <View style={{ padding: space.s4, gap: space.s3 }}>
          <Row gap={space.s3}>
            <ListIcon icon={SunMoon} />
            <Txt variant="body" weight="medium">
              {t('settings.theme')}
            </Txt>
          </Row>
          <Segmented<ThemePreference>
            label={t('settings.theme')}
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'system', label: t('settings.themes.system'), icon: Monitor },
              { value: 'light', label: t('settings.themes.light'), icon: Sun },
              { value: 'dark', label: t('settings.themes.dark'), icon: Moon },
            ]}
          />
        </View>
      </ListGroup>

      <ListGroup header={t('settings.sync')}>
        <ListRow
          icon={CloudUpload}
          iconTone={pending ? 'warning' : 'success'}
          title={pending ? t('settings.pending', { count: pending }) : t('settings.synced')}
          description={sync.lastSyncAt ? t('settings.lastSync', { time: formatRelative(sync.lastSyncAt, language) }) : t('home.neverSynced')}
          trailing={
            <Button
              variant="tonal"
              size="sm"
              icon={RefreshCw}
              label={t('settings.syncNow')}
              loading={sync.running}
              disabled={!online}
              onPress={() => {
                if (user) void syncNow(user.id, { force: true });
              }}
            />
          }
        />
        {syncError && <ListRow title={t(syncError.key)} description={syncError.detail ?? undefined} destructive />}
        <ListRow
          icon={Building2}
          title={t('settings.refreshData')}
          description={t('settings.refreshDataHint')}
          trailing={<Button variant="tonal" size="sm" label={t('settings.refreshShort')} loading={refreshing} disabled={!online} onPress={refreshData} />}
        />
      </ListGroup>

      <ListGroup header={t('settings.connection')}>
        <ListRow
          icon={Server}
          title={t('settings.server')}
          value={serverUrl.replace(/^https?:\/\//, '')}
          ltrValue
          onPress={() => void changeAddress('server')}
          chevron
        />
        <ListRow
          icon={Monitor}
          title={t('settings.web')}
          value={webUrl.replace(/^https?:\/\//, '')}
          ltrValue
          onPress={() => void changeAddress('web')}
          chevron
        />
      </ListGroup>

      <ListGroup
        header={t('settings.ai')}
        footer={metrics?.accuracy != null ? t('assess.modelNote', { accuracy: formatPercent(metrics.accuracy * 100) }) : undefined}
      >
        <ListRow
          icon={Bot}
          iconTone={ai?.available ? 'success' : 'warning'}
          title={t('settings.aiModel')}
          description={ai?.at ? t('settings.aiChecked', { time: formatRelative(ai.at, language) }) : undefined}
          trailing={
            !ai ? (
              <Badge label={t('settings.aiUnknown')} />
            ) : ai.available ? (
              <Badge tone="success" label={t('settings.aiAvailable')} />
            ) : (
              <Badge tone="warning" label={t('settings.aiUnavailable')} />
            )
          }
        />
        {ai?.available && ai.modelVersion && <ListRow title={t('settings.aiVersionLabel')} value={ai.modelVersion} ltrValue />}
        {ai?.available && <ListRow title={t('settings.aiThresholdLabel')} value={formatPercent((ai.confidenceThreshold ?? 0.8) * 100)} />}
        {ai?.available && <ListRow title={t('settings.aiHeatmap')} value={t(ai.heatmap ? 'common.yes' : 'common.no')} />}
        {metrics?.accuracy != null && metrics.macro_f1 != null && (
          <ListRow title={t('settings.aiMetricsLabel')} value={`${formatPercent(metrics.accuracy * 100)} · F1 ${formatPercent(metrics.macro_f1 * 100)}`} />
        )}
        <ListRow
          icon={RefreshCw}
          title={t('settings.aiCheck')}
          trailing={<Button variant="tonal" size="sm" label={t('settings.aiCheckShort')} loading={checking} onPress={() => void checkAi()} />}
        />
      </ListGroup>

      <ListGroup header={t('settings.diagnostics')} footer={t('settings.diagHint')}>
        <DiagRow icon={Network} label={t('settings.diagBaseUrl')} value={apiBase()} />
        <DiagRow icon={Activity} label={t('settings.diagCheckUrl')} value={reachabilityUrl()} />
        <DiagRow icon={Monitor} label={t('settings.diagWebUrl')} value={`${webUrl}/embed/map`} />
        <DiagRow
          icon={Info}
          label={t('settings.diagLastCheck')}
          value={lastCheck ? `${formatDateTime(lastCheck.at, language)} · ${formatRelative(lastCheck.at, language)}` : t('settings.diagNever')}
          plain
        />
        {lastCheck && (
          <DiagRow
            icon={Cpu}
            label={t('settings.diagResult')}
            color={lastCheck.ok ? colors.success : colors.danger}
            plain
            value={
              lastCheck.ok
                ? t('settings.diagReachable', { status: lastCheck.status ?? '—', ms: lastCheck.ms })
                : t('settings.diagUnreachable', { ms: lastCheck.ms })
            }
          />
        )}
        {lastCheck?.error && <DiagRow icon={Info} label={t('settings.diagError')} value={lastCheck.error} color={colors.danger} />}
        {authCheck && (
          <DiagRow icon={Info} label={`${t('settings.diagAuth')} (/ai/status)`} value={authCheck.text} color={authCheck.ok ? colors.success : colors.danger} />
        )}
        <DiagRow
          icon={ArrowLeftRight}
          label={t('settings.diagRtl')}
          plain
          value={`${t(nativeRtl ? 'settings.diagRtlOn' : 'settings.diagRtlOff')} · ${t(rtl ? 'settings.diagLayoutRtl' : 'settings.diagLayoutLtr')}`}
        />
        <View style={{ padding: space.s4 }}>
          <Button
            variant="secondary"
            icon={Network}
            label={t('settings.diagTest')}
            loadingLabel={t('settings.diagTesting')}
            loading={testing}
            onPress={() => void testConnection()}
          />
        </View>
      </ListGroup>

      <ListGroup header={t('settings.about')}>
        <ListRow icon={Info} title={t('app.name')} value={t('settings.versionShort', { version })} />
      </ListGroup>

      <ListGroup>
        <ListRow
          icon={LogOut}
          title={t('settings.logout')}
          description={pending ? t('settings.pending', { count: pending }) : undefined}
          destructive
          onPress={() => void signOut()}
          chevron={false}
        />
      </ListGroup>
    </Screen>
  );
}

function ListIcon({ icon: Glyph }: { icon: typeof Globe }) {
  const { colors } = useSettings();
  return (
    <View style={{ width: 36, height: 36, borderRadius: 8, backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center' }}>
      <Glyph size={18} color={colors.muted} strokeWidth={1.75} />
    </View>
  );
}

/** A label over a value that may be long (an address, an error), selectable so it can be copied. */
function DiagRow({ icon, label, value, color, plain }: { icon: typeof Globe; label: string; value: string; color?: string; plain?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: space.s3, paddingHorizontal: space.s4, paddingVertical: space.s3 }}>
      <ListIcon icon={icon} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Txt variant="caption" muted>
          {label}
        </Txt>
        <Txt variant="bodySm" ltr={!plain} selectable color={color}>
          {value}
        </Txt>
      </View>
    </View>
  );
}
