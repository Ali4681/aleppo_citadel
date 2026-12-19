/** Building → Show on map: the dashboard's 3D map, flown to this building. Tapping another building opens it. */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { buildingName } from '@/components/building-card';
import { MapWebView } from '@/components/map-web-view';
import { TopBar } from '@/components/ui';
import type { FieldBuilding } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useSettings } from '@/lib/settings';
import { getBuilding } from '@/lib/store';

export default function BuildingMapScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, colors, language, rtl } = useSettings();
  const { user } = useAuth();
  const [building, setBuilding] = useState<FieldBuilding | null>(null);
  const userId = user?.id;

  useEffect(() => {
    if (!userId || !id) return;
    let alive = true;
    void getBuilding(userId, id)
      .then((value) => {
        if (alive) setBuilding(value ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [userId, id]);

  // The external ID finds the footprint when the map has no record for it (most buildings have no map overlay).
  const externalId = building?.externalId ?? null;
  const focus = useMemo(() => (id ? { id, externalId } : null), [id, externalId]);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg, direction: rtl ? 'rtl' : 'ltr' }}>
      <TopBar title={t('map3d.title')} subtitle={building ? buildingName(building, language, t('common.unnamed')) : undefined} onBack={() => router.back()} />
      <View style={{ flex: 1 }}>
        <MapWebView
          focus={focus}
          onOpen={(tapped) => {
            if (tapped.id === id) router.back();
            else router.push({ pathname: '/building/[id]', params: { id: tapped.id } });
          }}
        />
      </View>
    </SafeAreaView>
  );
}
