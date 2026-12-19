/**
 * Buildings in my areas (from the offline cache): search, quick filters, neighbourhood, sort by distance from my
 * position or by name, as a list, a map or the dashboard's 3D map (a WebView; it stays loaded once opened). In pick
 * mode (Home or the tab bar → New assessment) a tap opens the assessment straight away; on the Buildings tab it opens
 * the building.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowDownAZ, Box, Building2, ChevronDown, Crosshair, List, Map as MapIcon, MapPin, MapPinOff, Search, SearchX, X } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BuildingCard, buildingName } from '@/components/building-card';
import { MapWebView } from '@/components/map-web-view';
import { useOverlay } from '@/components/overlays';
import { locationBlocked, openSystemSettings, usePermissionGate } from '@/components/permissions';
import { useOnline } from '@/components/sync-manager';
import { setScrollHidden, useHideOnScroll } from '@/components/tab-bar-visibility';
import { Banner, Button, Chip, EmptyState, Field, IconButton, LargeTitle, Segmented, SkeletonCard, TopBar, Txt, useTabBarInset } from '@/components/ui';
import type { FieldBuilding } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { distance, quickPosition } from '@/lib/capture';
import { levelOf } from '@/lib/damage';
import { useAreas, useBuildings } from '@/lib/hooks';
import { formatRelative, toLatinDigits } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import { refreshBuildings } from '@/lib/sync';
import { HIT, radius, space } from '@/lib/theme';

type Item = FieldBuilding & { search: string; meters: number | null };
type Filter = 'all' | 'unassessed' | 'damaged' | 'severe' | 'review';
type View3 = 'list' | 'map' | '3d';
const MAP_LIMIT = 200;
const FILTERS: Filter[] = ['all', 'unassessed', 'damaged', 'severe', 'review'];
const matches: Record<Filter, (building: FieldBuilding) => boolean> = {
  all: () => true,
  unassessed: (building) => building.damagePercent == null,
  damaged: (building) => (building.damagePercent ?? 0) > 0,
  severe: (building) => (building.damagePercent ?? 0) >= 50,
  review: (building) => Boolean(building.pendingReview),
};

export function BuildingsScreen({ pick }: { pick: boolean }) {
  const params = useLocalSearchParams<{ district?: string; view?: string }>();
  const { t, colors, language, rtl } = useSettings();
  const { user } = useAuth();
  const { sheet } = useOverlay();
  const gate = usePermissionGate();
  const online = useOnline();
  const cached = useBuildings();
  const areas = useAreas();
  const tabInset = useTabBarInset();
  const hideOnScroll = useHideOnScroll(!pick);
  const [query, setQuery] = useState('');
  const [district, setDistrict] = useState<string | null>(params.district || null);
  const [filter, setFilter] = useState<Filter>('all');
  const [view, setView] = useState<View3>(params.view === 'map' || params.view === '3d' ? params.view : 'list');
  // The map views do not scroll, so the bar comes back when leaving the list.
  useEffect(() => {
    if (view !== 'list') setScrollHidden(false);
  }, [view]);
  // The 3D map is heavy to load: mount it on first use, then only hide it.
  const [opened3d, setOpened3d] = useState(false);
  if (view === '3d' && !opened3d) setOpened3d(true);
  const [sort, setSort] = useState<'near' | 'name'>('near');
  const [position, setPosition] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locating, setLocating] = useState(true);
  const [blocked, setBlocked] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);

  // Opened from Home (an area, "Nearest", "3D map"): follow the request.
  const [seen, setSeen] = useState(`${params.district}|${params.view}`);
  if (`${params.district}|${params.view}` !== seen) {
    setSeen(`${params.district}|${params.view}`);
    if (params.district !== undefined) setDistrict(params.district || null);
    if (params.view === 'list' || params.view === 'map' || params.view === '3d') setView(params.view);
  }

  useEffect(() => {
    let alive = true;
    void (async () => {
      const allowed = await gate('location', { oncePerSession: true });
      const value = allowed ? await quickPosition() : null;
      if (!alive) return;
      setPosition(value);
      setLocating(false);
      if (!value) setBlocked(await locationBlocked());
    })();
    return () => {
      alive = false;
    };
  }, [gate]);

  const refresh = async () => {
    if (!user) return;
    setRefreshing(true);
    setFailed(false);
    try {
      await refreshBuildings(user.id);
    } catch {
      setFailed(true);
    }
    setRefreshing(false);
  };
  // First run with an empty cache: fetch now (SyncManager does it too; this covers opening the tab first).
  const userId = user?.id;
  const empty = Boolean(cached && !cached.at);
  useEffect(() => {
    if (userId && empty && online) void refreshBuildings(userId).catch(() => setFailed(true));
  }, [userId, empty, online]);

  const inArea = useMemo(() => (cached?.list ?? []).filter((building) => !district || building.district === district), [cached, district]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((key) => [key, inArea.filter(matches[key]).length])) as Record<Filter, number>, [inArea]);
  const items = useMemo<Item[]>(() => {
    const needle = toLatinDigits(query.trim().toLowerCase());
    const list = inArea
      .filter((building) => matches[filter](building) && (!needle || building.search.includes(needle)))
      .map((building) => ({ ...building, meters: position ? distance(position, building) : null }));
    const name = (building: Item) => buildingName(building, language, building.externalId ?? '');
    return list.sort(sort === 'near' && position ? (a, b) => (a.meters ?? 0) - (b.meters ?? 0) : (a, b) => name(a).localeCompare(name(b), language));
  }, [inArea, query, filter, position, sort, language]);

  const open = (building: FieldBuilding) => {
    if (pick) router.push({ pathname: '/assess/[buildingId]', params: { buildingId: building.id } });
    else router.push({ pathname: '/building/[id]', params: { id: building.id } });
  };

  const districts = areas?.areas ?? [];
  const areaLabel = (name: string) => {
    const area = districts.find((item) => item.name === name);
    return area && language === 'en' && area.nameEn ? area.nameEn : name;
  };
  const pickArea = async () => {
    const choice = await sheet({
      icon: MapPin,
      tone: 'accent',
      title: t('buildings.neighbourhood'),
      options: [
        { id: '', label: t('buildings.allAreas'), icon: MapPin, tone: !district ? 'accent' : 'neutral' },
        ...districts.map((area) => ({
          id: area.name,
          label: language === 'en' && area.nameEn ? area.nameEn : area.name,
          description: t('home.buildingsCount', { count: area.buildings }),
          icon: MapPin,
          tone: (district === area.name ? 'accent' : 'neutral') as 'accent' | 'neutral',
        })),
      ],
    });
    if (choice !== null) setDistrict(choice || null);
  };
  const loading = !cached || (!cached.at && (refreshing || (online && !failed)));
  const clearAll = () => {
    setQuery('');
    setDistrict(null);
    setFilter('all');
  };

  const viewSwitch = (
    <Segmented<View3>
      label={t('buildings.viewLabel')}
      value={view}
      onChange={setView}
      options={[
        { value: 'list', label: t('buildings.list'), icon: List },
        { value: 'map', label: t('buildings.map'), icon: MapIcon },
        { value: '3d', label: t('buildings.map3d'), icon: Box },
      ]}
    />
  );

  const top = (
    <View style={{ gap: space.s3, paddingHorizontal: space.s4, paddingTop: space.s2, paddingBottom: space.s2 }}>
      {!pick && (
        <LargeTitle title={t('buildings.title')} subtitle={cached?.at ? t('buildings.cached', { time: formatRelative(cached.at, language) }) : undefined} />
      )}
      {view !== '3d' && (
        <Field
          label={t('buildings.searchLabel')}
          leading={Search}
          value={query}
          onChangeText={setQuery}
          placeholder={t('buildings.search')}
          returnKeyType="search"
          autoCorrect={false}
          trailing={query ? <IconButton icon={X} label={t('buildings.clearSearch')} onPress={() => setQuery('')} size={36} color={colors.muted} /> : undefined}
        />
      )}
      {viewSwitch}
      {view !== '3d' && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: space.s2, paddingVertical: space.half }}
          style={{ marginHorizontal: -space.s4 }}
        >
          <View style={{ width: space.s2 }} />
          {districts.length > 1 && (
            <Chip
              label={district ? areaLabel(district) : t('buildings.allAreas')}
              selected={Boolean(district)}
              icon={ChevronDown}
              onPress={() => void pickArea()}
            />
          )}
          {view === 'list' && (
            <Chip
              label={t(sort === 'near' ? 'buildings.nearest' : 'buildings.byName')}
              selected={false}
              icon={sort === 'near' ? Crosshair : ArrowDownAZ}
              accessibilityLabel={`${t('buildings.sort')}: ${t(sort === 'near' ? 'buildings.nearest' : 'buildings.byName')}`}
              onPress={() => setSort(sort === 'near' ? 'name' : 'near')}
            />
          )}
          {FILTERS.map((key) => (
            <Chip key={key} label={t(`buildings.filters.${key}`)} count={counts[key]} selected={filter === key} onPress={() => setFilter(key)} />
          ))}
          <View style={{ width: space.s2 }} />
        </ScrollView>
      )}
      {view === 'list' && sort === 'near' && !position && !locating && (
        <Banner
          tone="info"
          icon={MapPinOff}
          action={blocked ? <Button variant="secondary" size="sm" label={t('common.openSettings')} onPress={openSystemSettings} /> : undefined}
        >
          {t('buildings.locationOff')}
        </Banner>
      )}
      {failed && (
        <Banner tone="danger" action={<Button variant="secondary" size="sm" label={t('common.retry')} onPress={() => void refresh()} />}>
          {t('buildings.loadFailed')}
        </Banner>
      )}
      {view !== '3d' && !loading && (
        <Txt variant="caption" muted>
          {t('buildings.count', { count: items.length })}
        </Txt>
      )}
    </View>
  );

  const emptyView = loading ? (
    <View style={{ gap: space.s3, paddingHorizontal: space.s4 }} accessibilityLabel={t('buildings.refreshing')}>
      {[0, 1, 2, 3].map((key) => (
        <SkeletonCard key={key} />
      ))}
    </View>
  ) : (cached?.list.length ?? 0) === 0 ? (
    <EmptyState
      icon={Building2}
      title={t('buildings.empty')}
      body={t('buildings.emptyBody')}
      action={online ? <Button variant="secondary" label={t('common.retry')} onPress={() => void refresh()} /> : undefined}
    />
  ) : (
    <EmptyState
      icon={SearchX}
      title={t('buildings.noMatch')}
      body={t('buildings.noMatchBody')}
      action={<Button variant="secondary" label={t('buildings.clear')} onPress={clearAll} />}
    />
  );

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg, direction: rtl ? 'rtl' : 'ltr' }}>
      {pick && <TopBar title={t('buildings.pickTitle')} subtitle={t('buildings.pickHint')} onBack={() => router.back()} backLabel={t('common.close')} />}
      {opened3d && (
        <View style={view === '3d' ? { flex: 1 } : { display: 'none' }}>
          {top}
          <View style={{ flex: 1, marginBottom: pick ? 0 : tabInset - space.s4 }}>
            <MapWebView onOpen={open} onShowList={() => setView('list')} />
          </View>
        </View>
      )}
      {view === '3d' ? null : view === 'list' ? (
        <FlatList
          {...hideOnScroll}
          data={loading ? [] : items}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={top}
          ListEmptyComponent={emptyView}
          contentContainerStyle={{ paddingBottom: pick ? space.s8 : tabInset }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          initialNumToRender={10}
          windowSize={7}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.accent} colors={[colors.accent]} />}
          renderItem={({ item }) => (
            <View style={{ paddingHorizontal: space.s4, paddingBottom: space.s3 }}>
              <BuildingCard building={item} onPress={() => open(item)} pick={pick} />
            </View>
          )}
        />
      ) : (
        <View style={{ flex: 1, paddingBottom: pick ? 0 : tabInset - space.s4 }}>
          {top}
          {items.length ? <BuildingMap items={items.slice(0, MAP_LIMIT)} position={position} onOpen={open} /> : emptyView}
          {items.length > MAP_LIMIT && (
            <Txt variant="caption" muted align="center" style={{ padding: space.s2 }}>
              {t('buildings.mapLimit', { count: MAP_LIMIT })}
            </Txt>
          )}
        </View>
      )}
    </SafeAreaView>
  );
}

function BuildingMap({
  items,
  position,
  onOpen,
}: {
  items: Item[];
  position: { latitude: number; longitude: number } | null;
  onOpen: (building: FieldBuilding) => void;
}) {
  const { t, colors, scheme, language } = useSettings();
  const region = useMemo(() => {
    const lats = items.map((item) => item.latitude),
      lngs = items.map((item) => item.longitude);
    const minLat = Math.min(...lats),
      maxLat = Math.max(...lats),
      minLng = Math.min(...lngs),
      maxLng = Math.max(...lngs);
    return {
      latitude: (minLat + maxLat) / 2,
      longitude: (minLng + maxLng) / 2,
      latitudeDelta: Math.max(0.004, (maxLat - minLat) * 1.3),
      longitudeDelta: Math.max(0.004, (maxLng - minLng) * 1.3),
    };
  }, [items]);
  // The map itself never mirrors (north stays up); only the chrome around it follows the language.
  return (
    <View style={[styles.mapWrap, { borderColor: colors.border, direction: 'ltr' }]}>
      {/* Default provider: Apple Maps on iOS and Google Maps on Android, both available in Expo Go. */}
      <MapView style={StyleSheet.absoluteFill} initialRegion={region} showsUserLocation={Boolean(position)} userInterfaceStyle={scheme} toolbarEnabled={false}>
        {items.map((item) => (
          <Marker
            key={item.id}
            coordinate={{ latitude: item.latitude, longitude: item.longitude }}
            pinColor={item.damagePercent == null ? colors.borderStrong : (levelOf(item.damagePercent).color ?? colors.muted)}
            title={buildingName(item, language, t('common.unnamed'))}
            description={
              item.damagePercent == null ? t('damage.unassessed') : `${item.damagePercent}% · ${t(`damage.levels.${levelOf(item.damagePercent).key}`)}`
            }
            onCalloutPress={() => onOpen(item)}
          />
        ))}
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  mapWrap: {
    flex: 1,
    marginHorizontal: space.s4,
    marginBottom: space.s3,
    minHeight: HIT * 4,
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
});
