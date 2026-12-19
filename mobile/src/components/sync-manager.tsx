/**
 * Runs synchronisation in the background while signed in: at start, when our server becomes reachable again, when
 * the app returns to the foreground, and every minute while something is waiting. Buildings and the AI status are
 * refreshed at start and when the server comes back. "Online" means our API answers (see lib/reachability), not
 * internet access: network changes and app focus only trigger a new check of the server.
 *
 * When a sync uploads photos recorded offline, the server's AI result is announced with a toast in the current
 * language; tapping it opens that assessment (or My assessments when several were analysed in one run). A photo
 * the server's building gate refused gets a warning toast the same way (the assessment waits for a new photo).
 */
import { router } from 'expo-router';
import * as Network from 'expo-network';
import { ImageOff, Sparkles } from 'lucide-react-native';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { aiSummary } from '@/components/ai-suggestion';
import { viewAssessment } from '@/components/assessment-open';
import { buildingName } from '@/components/building-card';
import { useOverlay } from '@/components/overlays';
import { useAuth } from '@/lib/auth';
import { checkServer, serverReachable, subscribeReachability, useServerReachable } from '@/lib/reachability';
import { useSettings } from '@/lib/settings';
import { hasPending, loadSyncStatus, refreshAiStatus, refreshBuildings, subscribeAnalysed, subscribeRejected, syncNow } from '@/lib/sync';

export function SyncManager() {
  const { user } = useAuth();
  const { t, language } = useSettings();
  const { toast } = useOverlay();
  const userId = user?.id;

  useEffect(
    () =>
      subscribeAnalysed((events) => {
        if (events.length === 1) {
          const [event] = events;
          toast({
            tone: 'info',
            icon: Sparkles,
            accessibilityHint: t('list.analysedOpenHint'),
            message: t('list.analysedToast', { name: buildingName(event.building, language, t('common.unnamed')), result: aiSummary(event.suggestion, t) }),
            onPress: () => viewAssessment({ serverId: event.serverId, localId: event.localId }),
          });
        } else {
          toast({
            tone: 'info',
            icon: Sparkles,
            accessibilityHint: t('list.analysedManyHint'),
            message: t('list.analysedMany', { count: events.length }),
            onPress: () => router.navigate('/assessments'),
          });
        }
      }),
    [toast, t, language],
  );

  // Photos recorded offline that the building gate refused when they synced: the engineer replaces them.
  useEffect(
    () =>
      subscribeRejected((events) => {
        if (events.length === 1) {
          const [event] = events;
          toast({
            tone: 'warning',
            icon: ImageOff,
            accessibilityHint: t('gate.toastHint'),
            message: t('gate.toast', { name: buildingName(event.building, language, t('common.unnamed')) }),
            onPress: () => viewAssessment({ serverId: event.serverId, localId: event.localId }),
          });
        } else {
          toast({
            tone: 'warning',
            icon: ImageOff,
            accessibilityHint: t('gate.toastManyHint'),
            message: t('gate.toastMany', { count: events.length }),
            onPress: () => router.navigate('/assessments'),
          });
        }
      }),
    [toast, t, language],
  );

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    let wasReachable = serverReachable();
    const run = (withReference: boolean) => {
      if (!alive) return;
      void syncNow(userId);
      if (withReference) {
        void refreshBuildings(userId).catch(() => undefined);
        void refreshAiStatus().catch(() => undefined);
      }
    };
    void loadSyncStatus(userId);
    run(true);
    const reachability = subscribeReachability(() => {
      const now = serverReachable();
      if (now && wasReachable === false) run(true);
      wasReachable = now;
    });
    const network = Network.addNetworkStateListener(() => {
      void checkServer();
    });
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void checkServer();
        run(false);
      }
    });
    const timer = setInterval(() => {
      void hasPending(userId).then((pending) => {
        if (pending) run(false);
      });
    }, 60_000);
    return () => {
      alive = false;
      reachability();
      network.remove();
      appState.remove();
      clearInterval(timer);
    };
  }, [userId]);

  return null;
}

/** Our server answered the last check (assumed online until the first check says otherwise). */
export const useOnline = useServerReachable;
