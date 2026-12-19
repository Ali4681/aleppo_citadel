/**
 * The dashboard's 3D map (the same Next.js + Three.js voxel city), shown in a WebView from {dashboard}/embed/map.
 *
 * Bridge (JSON strings; the page side is frontend/src/lib/map/embed-bridge.ts):
 *  - map → app (window.ReactNativeWebView.postMessage): ready, loaded, error {message}, building:selected {id, externalId}
 *  - app → map (window.postMessage inside the page): auth {token, apiUrl, area}, focus {buildingId, externalId},
 *    theme {value}, lang {value}. Each carries a per-load nonce, set before the page's scripts run; the page drops
 *    any message without it. The token is sent only after "ready" and never put in the URL.
 * A tapped building opens in the app (its record from the offline cache, so only buildings in the engineer's areas).
 */
import * as Crypto from 'expo-crypto';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { useOnline } from '@/components/sync-manager';
import { CloudOff, List, MapPinOff, RefreshCw } from 'lucide-react-native';
import { Banner, Button, EmptyState, InlineLoader, Row, Txt } from '@/components/ui';
import type { FieldBuilding } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBuildings } from '@/lib/hooks';
import { useSettings } from '@/lib/settings';
import { radius, space } from '@/lib/theme';

type Phase = 'loading' | 'ready' | 'loaded' | 'error';
type MapMessage = { type?: unknown; id?: unknown; externalId?: unknown; message?: unknown };
export type MapFocus = { id: string; externalId: string | null };

const READY_TIMEOUT_MS = 45_000; // the first request after `next dev` starts compiles the page
// react-native-webview 14 types the component as WebView<P = undefined>, and `WebViewProps & undefined` is never.
const Web = WebView<object>;
const originOf = (url: string) => {
  const match = /^(https?:\/\/[^/]+)/i.exec(url);
  return match ? match[1].toLowerCase() : '';
};

export function MapWebView({
  focus,
  onOpen,
  onShowList,
}: {
  /** A building to fly to once the map is ready (Building → Show on map). */
  focus?: MapFocus | null;
  /** A tapped building that is in the engineer's areas. */
  onOpen: (building: FieldBuilding) => void;
  /** Offline: offer the list instead (Buildings tab). */
  onShowList?: () => void;
}) {
  const { t, colors, language, scheme, webUrl, serverUrl } = useSettings();
  const { token } = useAuth();
  const online = useOnline();
  const cached = useBuildings();
  const web = useRef<WebView<object>>(null);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<Phase>('loading');
  const [detail, setDetail] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);

  // A new nonce for every load; the language and theme in the URL are those at load time (later changes are messages).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const nonce = useMemo(() => Crypto.randomUUID().replace(/-/g, ''), [attempt]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const uri = useMemo(() => `${webUrl}/embed/map?lang=${language}&theme=${scheme}`, [webUrl, attempt]);
  const origin = originOf(webUrl);

  const list = cached?.list;
  const area = useMemo(() => {
    if (!list?.length) return null;
    let west = Infinity,
      south = Infinity,
      east = -Infinity,
      north = -Infinity;
    for (const building of list) {
      west = Math.min(west, building.longitude);
      east = Math.max(east, building.longitude);
      south = Math.min(south, building.latitude);
      north = Math.max(north, building.latitude);
    }
    return [west, south, east, north];
  }, [list]);

  const send = useCallback(
    (message: Record<string, unknown>) => {
      const json = JSON.stringify({ ...message, nonce });
      web.current?.injectJavaScript(`window.postMessage(${JSON.stringify(json)}, '*'); true;`);
    },
    [nonce],
  );

  // Whether the page has said "ready" since it last started loading, and whether it ever did (then offline only overlays it).
  const listening = useRef(false);
  const [connected, setConnected] = useState(false);
  const retry = () => {
    listening.current = false;
    setPhase('loading');
    setDetail(null);
    setNotice(null);
    setSessionEnded(false);
    setAttempt((value) => value + 1);
  };

  // The page must say "ready" in time (a page that loads but never starts the bridge would otherwise spin forever).
  useEffect(() => {
    if (phase !== 'loading') return;
    const timer = setTimeout(() => {
      setPhase('error');
      setDetail(`no answer from ${webUrl}/embed/map within ${READY_TIMEOUT_MS / 1000} s`);
    }, READY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [phase, attempt, webUrl]);

  // Everything the page needs, sent in full on every "ready": a new page, or the same page reloaded after a crash.
  const current = useRef({ token, serverUrl, area, focus, language, scheme });
  useEffect(() => {
    current.current = { token, serverUrl, area, focus, language, scheme };
  });
  const sendAll = () => {
    const now = current.current;
    if (now.token) send({ type: 'auth', token: now.token, apiUrl: now.serverUrl, area: now.area });
    send({ type: 'lang', value: now.language });
    send({ type: 'theme', value: now.scheme });
    if (now.focus) send({ type: 'focus', buildingId: now.focus.id, externalId: now.focus.externalId });
  };
  // Later changes, while the page is listening.
  useEffect(() => {
    if (listening.current) send({ type: 'lang', value: language });
  }, [language, send]);
  useEffect(() => {
    if (listening.current) send({ type: 'theme', value: scheme });
  }, [scheme, send]);
  useEffect(() => {
    if (listening.current && focus) send({ type: 'focus', buildingId: focus.id, externalId: focus.externalId });
  }, [focus, send]);
  useEffect(() => {
    if (listening.current && token) send({ type: 'auth', token, apiUrl: serverUrl, area });
  }, [token, serverUrl, area, send]);

  const selected = (id: string | null, externalId: string | null) => {
    const buildings = cached?.list ?? [];
    const building = (id && buildings.find((item) => item.id === id)) || (externalId && buildings.find((item) => item.externalId === externalId));
    if (building) {
      setNotice(null);
      onOpen(building);
    } else setNotice(t('map3d.notInAreas'));
  };

  const onMessage = (event: WebViewMessageEvent) => {
    // Only the dashboard's own page may talk to the app.
    if (originOf(event.nativeEvent.url) !== origin) return;
    let message: MapMessage;
    try {
      message = JSON.parse(event.nativeEvent.data) as MapMessage;
    } catch {
      return;
    }
    switch (message.type) {
      case 'ready':
        listening.current = true;
        setConnected(true);
        setPhase('ready');
        setDetail(null);
        sendAll();
        break;
      case 'loaded':
        setPhase('loaded');
        break;
      case 'building:selected':
        selected(typeof message.id === 'string' ? message.id : null, typeof message.externalId === 'string' ? message.externalId : null);
        break;
      case 'error': {
        const text = typeof message.message === 'string' ? message.message : 'error';
        if (text === 'building-not-on-map') {
          setNotice(t('map3d.notOnMap'));
          break;
        }
        if (text === 'unauthorized') setSessionEnded(true);
        setPhase('error');
        setDetail(text);
        break;
      }
    }
  };

  // Offline before the map ever loaded: nothing to show. Once loaded, the map stays and a banner says it may not update.
  if (!online && !connected)
    return (
      <View style={styles.fill}>
        <EmptyState
          icon={CloudOff}
          title={t('map3d.offlineTitle')}
          body={t('map3d.offlineBody')}
          action={
            <Row gap={space.s2}>
              {onShowList && <Button label={t('map3d.showList')} icon={List} onPress={onShowList} />}
              <Button variant="secondary" label={t('common.retry')} onPress={retry} />
            </Row>
          }
        />
      </View>
    );

  return (
    <View style={[styles.fill, { backgroundColor: colors.bg }]}>
      {phase !== 'error' && (
        <Web
          key={attempt}
          ref={web}
          source={{ uri }}
          style={[styles.fill, { backgroundColor: colors.bg }]}
          originWhitelist={[`${origin}*`]}
          onShouldStartLoadWithRequest={(request) => originOf(request.url) === origin}
          injectedJavaScriptBeforeContentLoaded={`window.__ALEPPO_BRIDGE_NONCE__=${JSON.stringify(nonce)};true;`}
          injectedJavaScript={`if(!window.__ALEPPO_BRIDGE_CLAIMED__)window.__ALEPPO_BRIDGE_NONCE__=${JSON.stringify(nonce)};true;`}
          onMessage={onMessage}
          onLoadStart={() => {
            listening.current = false;
          }}
          onError={(event) => {
            setPhase('error');
            setDetail(`${event.nativeEvent.description || 'load failed'} · ${uri}`);
          }}
          onHttpError={(event) => {
            if (originOf(event.nativeEvent.url) === origin && /\/embed\/map/.test(event.nativeEvent.url)) {
              setPhase('error');
              setDetail(`HTTP ${event.nativeEvent.statusCode} · ${event.nativeEvent.url}`);
            }
          }}
          onContentProcessDidTerminate={() => web.current?.reload()}
          onRenderProcessGone={() => {
            setPhase('error');
            setDetail('render process gone');
          }}
          setSupportMultipleWindows={false}
          bounces={false}
          overScrollMode="never"
          javaScriptEnabled
        />
      )}

      {phase === 'loading' || phase === 'ready' ? <MapSkeleton label={t('map3d.loading')} /> : null}

      {phase === 'error' && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }]}>
          <EmptyState
            icon={MapPinOff}
            title={t(sessionEnded ? 'map3d.sessionEnded' : 'map3d.errorTitle')}
            body={sessionEnded ? undefined : t('map3d.errorBody', { url: webUrl })}
            action={
              <Row gap={space.s2}>
                <Button label={t('common.retry')} icon={RefreshCw} onPress={retry} />
                {onShowList && <Button variant="secondary" label={t('map3d.showList')} onPress={onShowList} />}
              </Row>
            }
          />
          {detail && (
            <Txt variant="caption" subtle ltr selectable align="center" style={{ paddingHorizontal: space.s4 }}>
              {t('common.detailsLine', { detail })}
            </Txt>
          )}
        </View>
      )}

      {!online && phase !== 'error' && (
        <View style={styles.notice}>
          <Banner
            tone="warning"
            icon={CloudOff}
            action={onShowList ? <Button variant="secondary" size="sm" label={t('map3d.showList')} onPress={onShowList} /> : undefined}
          >
            {t('map3d.offlineTitle')}
          </Banner>
        </View>
      )}

      {notice && online && phase !== 'error' && (
        <View style={styles.notice}>
          <Banner tone="warning" onDismiss={() => setNotice(null)} dismissLabel={t('common.dismiss')}>
            {notice}
          </Banner>
        </View>
      )}
    </View>
  );
}

/** Placeholder while the page and the city model load: the map's own camera rail and legend chip, without content. */
function MapSkeleton({ label }: { label: string }) {
  const { colors } = useSettings();
  const block = { backgroundColor: colors.surface, borderColor: colors.border };
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }]} accessibilityRole="progressbar" accessibilityLabel={label}>
      <View style={[styles.skeletonScene, { backgroundColor: colors.surface }]} />
      <View style={[styles.skeletonRail, block]}>
        {[0, 1, 2, 3, 4].map((key) => (
          <View key={key} style={[styles.skeletonButton, { backgroundColor: colors.border }]} />
        ))}
      </View>
      <View style={[styles.skeletonChip, block]} />
      <View style={styles.skeletonLabel}>
        <View style={[styles.loaderChip, { backgroundColor: colors.overlay, borderColor: colors.border }]}>
          <InlineLoader label={label} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  notice: { position: 'absolute', top: space.s3, start: space.s3, end: space.s3 },
  skeletonScene: { position: 'absolute', top: space.s3, start: space.s3, end: space.s3, bottom: space.s3, borderRadius: radius.lg, opacity: 0.6 },
  skeletonRail: {
    position: 'absolute',
    start: space.s4,
    bottom: space.s6,
    padding: space.s1,
    gap: space.s1,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  skeletonButton: { width: 44, height: 44, borderRadius: radius.md, opacity: 0.5 },
  skeletonChip: { position: 'absolute', end: space.s4, bottom: space.s6, width: 140, height: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth },
  skeletonLabel: { position: 'absolute', top: 0, bottom: 0, start: 0, end: 0, alignItems: 'center', justifyContent: 'center' },
  loaderChip: { paddingHorizontal: space.s4, borderRadius: radius.full, borderWidth: StyleSheet.hairlineWidth },
});
