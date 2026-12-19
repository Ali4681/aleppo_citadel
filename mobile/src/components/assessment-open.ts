/**
 * The explicit ways into the assessment flow from My assessments and the detail screen: continue a draft on this
 * phone, or copy a server draft / rejected assessment to the phone and open it for fixing. Viewing never edits.
 */
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { useOverlay } from '@/components/overlays';
import { api, type ServerAssessment } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import { useServerReachable as useOnline } from '@/lib/reachability';
import { useSettings } from '@/lib/settings';
import { findByServerId, importServerAssessment, type LocalAssessment } from '@/lib/store';

export const editLocal = (item: Pick<LocalAssessment, 'buildingId' | 'localId'>) =>
  router.push({ pathname: '/assess/[buildingId]', params: { buildingId: item.buildingId, localId: item.localId } });

/** The detail screen of an assessment: by its server id when it has one (the local copy may be gone after sync). */
export const viewAssessment = (item: { serverId: string | null; localId?: string | null }) => {
  const id = item.serverId ?? item.localId;
  if (id) router.push({ pathname: '/assessment/[id]', params: { id } });
};

export function useOpenServerAssessment() {
  const { t } = useSettings();
  const { user } = useAuth();
  const { toast } = useOverlay();
  const online = useOnline();
  const [opening, setOpening] = useState<string | null>(null);

  /** Opens a server assessment (draft or rejected) for editing: its photos and values are copied to the phone. */
  const open = useCallback(
    async function open(item: ServerAssessment): Promise<void> {
      if (!user) return;
      const existing = await findByServerId(user.id, item.id);
      if (existing && existing.syncState !== 'synced') {
        editLocal(existing);
        return;
      }
      if (!online) {
        toast({ tone: 'warning', message: t('assess.needOnline') });
        return;
      }
      setOpening(item.id);
      try {
        const full = await api<ServerAssessment>(`/assessments/${item.id}`);
        const building = full.building ?? item.building;
        const ref = {
          id: full.entityId,
          name: building?.name ?? null,
          nameAr: building?.nameAr ?? null,
          externalId: building?.externalId ?? null,
          district: building?.district ?? full.district,
        };
        const localId = await importServerAssessment(user.id, full, ref);
        router.push({ pathname: '/assess/[buildingId]', params: { buildingId: full.entityId, localId } });
      } catch (error) {
        const friendly = friendlyError(error);
        toast({
          tone: 'danger',
          message: `${t('assess.loadFailed')} ${t(friendly.key)}`,
          detail: friendly.detail,
          action: { label: t('common.retry'), onPress: () => void open(item) },
        });
      }
      setOpening(null);
    },
    [user, online, toast, t],
  );

  return { open, opening };
}
