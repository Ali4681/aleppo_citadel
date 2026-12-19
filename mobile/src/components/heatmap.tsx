/**
 * The damage model's heatmap over a photo, the same way everywhere (AI step, assessment detail, full-screen viewer).
 *
 * - The server draws the overlay as a transparent PNG with the stored photo's exact pixel size (backend
 *   renderHeatmap), so laying it over the photo in the same box with the same contentFit lines it up exactly.
 * - One switch and one opacity for the whole app (opacity is remembered), a legend that says what red means.
 * - The links are signed and expire (about a day). A layer that fails to load asks for fresh links once
 *   (refreshPhotoLinks) instead of staying silently empty.
 */
import { Image, type ImageContentFit } from 'expo-image';
import { Flame } from 'lucide-react-native';
import { useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { haptic, Icon, Press, Txt } from '@/components/ui';
import { apiUrl } from '@/lib/api';
import { kvGet, kvSet } from '@/lib/db';
import { formatPercent } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import { DAMAGE_COLORS, MEDIA, radius, space } from '@/lib/theme';

/* ---------------- shared state: shown or not (this session), opacity (remembered) ---------------- */

const MIN_OPACITY = 0.2;
const state = { on: false, opacity: 1 };
const listeners = new Set<() => void>();
let snapshot = { ...state };
const emit = () => {
  snapshot = { ...state };
  for (const listener of listeners) listener();
};
let loaded = false;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (!loaded) {
    loaded = true;
    void kvGet<number>('heatmap.opacity')
      .then((value) => {
        if (typeof value === 'number' && value >= MIN_OPACITY && value <= 1) {
          state.opacity = value;
          emit();
        }
      })
      .catch(() => undefined);
  }
  return () => {
    listeners.delete(listener);
  };
};

const actions = {
  setOn: (on: boolean) => {
    state.on = on;
    emit();
  },
  setOpacity: (opacity: number) => {
    state.opacity = opacity;
    emit();
  },
  saveOpacity: () => {
    void kvSet('heatmap.opacity', state.opacity).catch(() => undefined);
  },
};

export function useHeatmap() {
  return { ...useSyncExternalStore(subscribe, () => snapshot), ...actions };
}

/* ---------------- the layer ---------------- */

/**
 * The overlay for one photo: put it in the same box as the photo, with the photo's contentFit. Renders nothing while
 * hidden. `onExpired` is called once when the link fails (it has probably expired): fetch fresh links there.
 */
export function HeatmapLayer({
  url,
  fit,
  onExpired,
  force,
}: {
  url: string | null | undefined;
  fit: ImageContentFit;
  onExpired?: () => void;
  force?: boolean;
}) {
  const { on, opacity } = useHeatmap();
  const asked = useRef<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (!url || !(on || force)) return null;
  if (failed === url) return null;
  return (
    <Image
      source={{ uri: apiUrl(url) }}
      style={[StyleSheet.absoluteFill, { opacity }]}
      contentFit={fit}
      transition={150}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onError={() => {
        setFailed(url);
        if (onExpired && asked.current !== url) {
          asked.current = url;
          onExpired();
        }
      }}
    />
  );
}

/* ---------------- the controls ---------------- */

/**
 * The switch, and while it is on, the opacity slider and the legend. `tone="media"` for the dark photo viewer
 * (photos are not themed), `surface` on cards.
 */
export function HeatmapControls({ available, tone = 'surface' }: { available: boolean; tone?: 'surface' | 'media' }) {
  const { t, colors } = useSettings();
  const { on, setOn } = useHeatmap();
  const media = tone === 'media';
  const text = media ? MEDIA.on : colors.text;
  const muted = media ? 'rgba(255,255,255,0.72)' : colors.muted;
  if (!available)
    return (
      <Txt variant="caption" color={muted}>
        {t('heatmap.none')}
      </Txt>
    );
  return (
    <View style={{ gap: space.s3 }}>
      <Press
        accessibilityRole="switch"
        accessibilityState={{ checked: on }}
        accessibilityLabel={t('heatmap.showAll')}
        onPress={() => {
          haptic.select();
          setOn(!on);
        }}
        style={[styles.switchRow, { backgroundColor: media ? MEDIA.button : colors.surface, borderColor: media ? 'transparent' : colors.border }]}
        pressedStyle={{ backgroundColor: media ? MEDIA.buttonPressed : colors.pressed }}
      >
        <Icon icon={Flame} size={18} color={on ? DAMAGE_COLORS[2] : muted} />
        <Txt variant="label" color={text} style={{ flex: 1 }}>
          {t(on ? 'heatmap.hide' : 'heatmap.show')}
        </Txt>
        <Toggle on={on} media={media} />
      </Press>
      {on && <HeatmapTuning media={media} />}
    </View>
  );
}

/** The opacity slider and the legend, for places that have their own switch (the photo viewer's top bar). */
export function HeatmapTuning({ media }: { media?: boolean }) {
  return (
    <View style={{ gap: space.s3 }}>
      <OpacitySlider media={Boolean(media)} />
      <Legend media={media} />
    </View>
  );
}

function Toggle({ on, media }: { on: boolean; media: boolean }) {
  const { colors } = useSettings();
  return (
    <View
      style={[
        styles.track,
        { backgroundColor: on ? DAMAGE_COLORS[2] : media ? 'rgba(255,255,255,0.28)' : colors.sunken, alignItems: on ? 'flex-end' : 'flex-start' },
      ]}
    >
      <View style={[styles.knob, { backgroundColor: '#FFFFFF' }]} />
    </View>
  );
}

/** "Areas the model relied on", with a swatch fading from clear to the overlay red in the reading direction. */
export function Legend({ media }: { media?: boolean }) {
  const { t, colors, rtl } = useSettings();
  return (
    <View style={styles.legend}>
      <Svg width={44} height={12} style={{ transform: [{ scaleX: rtl ? -1 : 1 }] }}>
        <Defs>
          <LinearGradient id="heat" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={DAMAGE_COLORS[2]} stopOpacity={0} />
            <Stop offset="1" stopColor={DAMAGE_COLORS[2]} stopOpacity={0.85} />
          </LinearGradient>
        </Defs>
        <Rect x={0.5} y={0.5} width={43} height={11} rx={3} fill="url(#heat)" stroke={media ? 'rgba(255,255,255,0.4)' : colors.borderStrong} strokeWidth={1} />
      </Svg>
      <Txt variant="caption" color={media ? MEDIA.on : colors.muted} style={{ flex: 1 }}>
        {t('heatmap.legend')}
      </Txt>
    </View>
  );
}

/**
 * Opacity from 20 % to 100 %, filled from the reading start. Built on the responder system (no native slider, so it
 * works in Expo Go and goes the right way in Arabic whatever the native direction is). Screen readers adjust it in
 * 10 % steps.
 */
function OpacitySlider({ media }: { media: boolean }) {
  const { t, colors, rtl } = useSettings();
  const { opacity, setOpacity, saveOpacity } = useHeatmap();
  const width = useRef(0);
  const fraction = (opacity - MIN_OPACITY) / (1 - MIN_OPACITY);
  const fromTouch = (event: GestureResponderEvent) => {
    if (!width.current) return;
    const x = Math.max(0, Math.min(width.current, event.nativeEvent.locationX));
    const along = rtl ? 1 - x / width.current : x / width.current;
    const value = Math.round((MIN_OPACITY + along * (1 - MIN_OPACITY)) * 20) / 20;
    if (value !== state.opacity) setOpacity(value);
  };
  const step = (delta: number) => {
    setOpacity(Math.max(MIN_OPACITY, Math.min(1, Math.round((state.opacity + delta) * 10) / 10)));
    saveOpacity();
  };
  const trackColor = media ? 'rgba(255,255,255,0.28)' : colors.sunken;
  return (
    <View style={{ gap: space.s1 }}>
      <View style={styles.sliderHead}>
        <Txt variant="caption" color={media ? MEDIA.on : colors.muted}>
          {t('heatmap.opacity')}
        </Txt>
        <Txt variant="caption" weight="medium" tabular color={media ? MEDIA.on : colors.text}>
          {formatPercent(opacity * 100)}
        </Txt>
      </View>
      <View
        style={styles.sliderHit}
        onLayout={(event: LayoutChangeEvent) => {
          width.current = event.nativeEvent.layout.width;
        }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={fromTouch}
        onResponderMove={fromTouch}
        onResponderRelease={saveOpacity}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={t('heatmap.opacity')}
        accessibilityValue={{ min: 20, max: 100, now: Math.round(opacity * 100), text: formatPercent(opacity * 100) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) => step(event.nativeEvent.actionName === 'increment' ? 0.1 : -0.1)}
      >
        <View pointerEvents="none" style={[styles.sliderTrack, { backgroundColor: trackColor }]}>
          <View style={[styles.sliderFill, { width: `${fraction * 100}%`, backgroundColor: DAMAGE_COLORS[2] }]} />
        </View>
        <View pointerEvents="none" style={[styles.thumb, { start: `${fraction * 100}%`, borderColor: DAMAGE_COLORS[2], marginStart: -11 }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s3,
    minHeight: 48,
    paddingHorizontal: space.s3,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  track: { width: 40, height: 24, borderRadius: 12, padding: 3, justifyContent: 'center' },
  knob: { width: 18, height: 18, borderRadius: 9 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: space.s2 },
  sliderHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sliderHit: { height: 40, justifyContent: 'center', marginHorizontal: 11 },
  sliderTrack: { height: 6, borderRadius: 3, overflow: 'hidden', flexDirection: 'row' },
  sliderFill: { height: '100%' },
  thumb: { position: 'absolute', top: 9, width: 22, height: 22, borderRadius: 11, borderWidth: 3, backgroundColor: '#FFFFFF' },
});
