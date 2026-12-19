/**
 * The floating tab bar: a capsule 16 pt off the screen edges (above the safe area), four tabs and a raised olive
 * "New assessment" button lifted over its top edge. Order follows the reading direction (Home at the right edge in
 * Arabic, at the left in English).
 *
 * - Surface: frosted blur on iOS (the material follows the app's theme, with the surface laid over it at 80%), the
 *   solid surface on Android and whenever Reduce Transparency is on. Hairline border, layered shadow in both themes.
 * - Active tab: one olive pill slides behind the active icon (critically damped spring, no overshoot); the icon turns
 *   olive with a translucent olive fill and pulses once (1 → 1.08 → 1, 100 + 100 ms). Every label stays visible;
 *   inactive ones are muted and scaled to 90% (a transform, so switching tabs never reflows anything).
 * - Every press gives a light haptic. Reduced motion: no slide, no pulse, instant state.
 * - Hides (slide down) while the keyboard is open and when a long tab list is scrolled down (tab-bar-visibility).
 *   The assessment flow and the photo viewer cover it already (a stack screen and a modal above the tabs).
 * - Badges: My assessments counts drafts + waiting to sync + rejected (red when something was rejected, 99+ max);
 *   Settings gets a dot while the server cannot be reached or the last sync failed.
 */
import { BlurView } from 'expo-blur';
import { router } from 'expo-router';
import { Building2, ClipboardList, House, Plus, Settings, type LucideIcon } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { AccessibilityInfo, Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, interpolate, ReduceMotion, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import type { Tabs } from 'expo-router';
import { useOnline } from '@/components/sync-manager';
import { scrollHidden, setScrollHidden } from '@/components/tab-bar-visibility';
import { CountPill, haptic, Press, useTabBarBottom } from '@/components/ui';
import { useWorkCounts } from '@/lib/hooks';
import { useSettings } from '@/lib/settings';
import { useSyncStatus } from '@/lib/sync';
import { barShadow, fabGlow, ICON_STROKE, motion, slideSpring, space, tabBar } from '@/lib/theme';

type BottomTabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

const ICONS: Record<string, LucideIcon> = { index: House, buildings: Building2, assessments: ClipboardList, settings: Settings };
const SYSTEM = ReduceMotion.System;

export function FloatingTabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const { colors, scheme, rtl, t } = useSettings();
  const bottom = useTabBarBottom();
  const counts = useWorkCounts();
  const online = useOnline();
  const sync = useSyncStatus();
  const reduceTransparency = useReduceTransparency();
  const badge = counts.drafts + counts.pending + counts.rejected;
  const badgeTone = counts.rejected ? 'danger' : counts.pending ? 'warning' : 'neutral';
  const settingsDot = !online || (!sync.running && Boolean(sync.lastError) && sync.lastError !== 'network');

  // Hidden while the keyboard is open (Android lifts the bar with the keyboard otherwise).
  const keyboard = useSharedValue(0);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const timing = (value: number) =>
      withTiming(value, { duration: motion.base - 20, easing: value ? Easing.in(Easing.cubic) : Easing.out(Easing.cubic), reduceMotion: SYSTEM });
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => keyboard.set(timing(1)));
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => keyboard.set(timing(0)));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [keyboard]);
  // A new tab always starts with the bar in view.
  useEffect(() => {
    setScrollHidden(false);
  }, [state.index]);

  const travel = tabBar.height + tabBar.fabLift + bottom + space.s4;
  const hideStyle = useAnimatedStyle(() => {
    const hidden = Math.max(keyboard.get(), scrollHidden.get());
    return { transform: [{ translateY: hidden * travel }], opacity: interpolate(hidden, [0, 0.7, 1], [1, 1, 0]) };
  });

  // The sliding pill: the slots are [tab, tab, centre, tab, tab] in a row without padding, so each tab's start
  // offset follows from the row width alone. Anchored at the start edge and moved along the reading direction.
  const [width, setWidth] = useState(0);
  const tabWidth = width ? (width - tabBar.centerSlot) / 4 : 0;
  const slot = state.index;
  const offset = tabWidth ? slot * tabWidth + (slot >= 2 ? tabBar.centerSlot : 0) + (tabWidth - tabBar.indicatorWidth) / 2 : 0;
  const x = useSharedValue(0);
  const placed = useRef<number | null>(null);
  useEffect(() => {
    if (!tabWidth) return;
    const target = (rtl ? -1 : 1) * offset;
    // First placement and size changes jump; only a change of tab slides.
    x.set(placed.current === tabWidth ? withSpring(target, { ...slideSpring, reduceMotion: SYSTEM }) : target);
    placed.current = tabWidth;
  }, [offset, tabWidth, rtl, x]);
  const indicator = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));

  const tab = (index: number) => {
    const route = state.routes[index];
    if (!route) return null;
    const focused = state.index === index;
    const options = descriptors[route.key].options;
    const title = options.title ?? route.name;
    const label = typeof options.tabBarLabel === 'string' ? options.tabBarLabel : title;
    return (
      <TabItem
        key={route.key}
        icon={ICONS[route.name] ?? House}
        label={label}
        title={title}
        focused={focused}
        count={route.name === 'assessments' ? badge : 0}
        countTone={badgeTone}
        dot={route.name === 'settings' && settingsDot}
        onPress={() => {
          haptic.select();
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigateToTab(route.key);
        }}
      />
    );
  };

  const blur = Platform.OS === 'ios' && !reduceTransparency;
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom, direction: rtl ? 'rtl' : 'ltr' }]}>
      <Animated.View pointerEvents="box-none" style={[styles.lift, hideStyle]}>
        <View style={[styles.bar, barShadow(scheme), { borderColor: colors.border }]}>
          <View style={styles.clip} pointerEvents="none">
            {blur && (
              <BlurView style={StyleSheet.absoluteFill} intensity={60} tint={scheme === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'} />
            )}
            <View style={[StyleSheet.absoluteFill, { backgroundColor: blur ? colors.overlay + tabBar.blurTint : colors.overlay }]} />
          </View>
          <View accessibilityRole="tablist" style={styles.row} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
            {tabWidth > 0 && <Animated.View pointerEvents="none" style={[styles.indicator, { backgroundColor: colors.accentTint }, indicator]} />}
            {tab(0)}
            {tab(1)}
            <View style={{ width: tabBar.centerSlot }} />
            {tab(2)}
            {tab(3)}
          </View>
        </View>
        {/* Inside the wrapper's bounds (it is padded by the lift), so the whole button takes touches on Android too. */}
        <View pointerEvents="box-none" style={styles.fabRow}>
          <Press
            accessibilityLabel={t('home.newAssessment')}
            accessibilityHint={t('tabs.newHint')}
            scaleTo={0.92}
            onPress={() => {
              haptic.press();
              router.push('/pick-building');
            }}
            style={[styles.fab, fabGlow(colors.accent, scheme), { backgroundColor: colors.accent, borderColor: colors.onAccent + '33' }]}
            pressedStyle={{ backgroundColor: colors.accentPressed }}
          >
            <Plus size={26} color={colors.onAccent} strokeWidth={2.25} />
          </Press>
        </View>
      </Animated.View>
    </View>
  );
}

function TabItem({
  icon: Glyph,
  label,
  title,
  focused,
  count,
  countTone,
  dot,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  title: string;
  focused: boolean;
  count: number;
  countTone: 'danger' | 'warning' | 'neutral';
  dot: boolean;
  onPress: () => void;
}) {
  const { colors, fonts, type, t } = useSettings();
  const active = useSharedValue(focused ? 1 : 0);
  const pulse = useSharedValue(1);
  const was = useRef(focused);
  useEffect(() => {
    active.set(withTiming(focused ? 1 : 0, { duration: motion.base - 20, easing: Easing.out(Easing.cubic), reduceMotion: SYSTEM }));
    // Pulse only when this tab becomes the active one (not on mount).
    if (focused && !was.current) {
      pulse.set(
        withSequence(
          withTiming(1.08, { duration: 100, easing: Easing.out(Easing.cubic), reduceMotion: SYSTEM }),
          withTiming(1, { duration: 100, easing: Easing.out(Easing.cubic), reduceMotion: SYSTEM }),
        ),
      );
    }
    was.current = focused;
  }, [focused, active, pulse]);
  const iconStyle = useAnimatedStyle(() => ({ transform: [{ scale: pulse.get() }] }));
  const labelStyle = useAnimatedStyle(() => ({ transform: [{ scale: 0.9 + active.get() * 0.1 }] }));
  const caption = type.caption;
  const a11y = [title, count ? String(count) : null, dot ? t('tabs.attention') : null].filter(Boolean).join(', ');
  return (
    <Pressable accessibilityRole="tab" accessibilityState={{ selected: focused }} accessibilityLabel={a11y} onPress={onPress} style={styles.tab}>
      <Animated.View style={[styles.iconSlot, iconStyle]}>
        <Glyph
          size={tabBar.icon}
          color={focused ? colors.accentText : colors.muted}
          strokeWidth={focused ? 2 : ICON_STROKE}
          fill={focused ? colors.accent + tabBar.iconFill : 'none'}
        />
        {count > 0 && (
          <View style={[styles.badge, { borderColor: colors.overlay, backgroundColor: colors.overlay }]}>
            <CountPill value={count} tone={countTone} />
          </View>
        )}
        {dot && count === 0 && <View style={[styles.dot, { backgroundColor: colors.warning, borderColor: colors.overlay }]} />}
      </Animated.View>
      <Animated.View style={labelStyle}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          maxFontSizeMultiplier={1.15}
          importantForAccessibility="no"
          style={{
            fontFamily: fonts.medium,
            fontSize: caption.fontSize,
            lineHeight: caption.lineHeight,
            color: focused ? colors.accentText : colors.muted,
            textAlign: 'center',
          }}
        >
          {label}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

/** iOS "Reduce Transparency": the bar drops the blur for the solid surface. */
function useReduceTransparency() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    let alive = true;
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then((value) => {
        if (alive) setOn(value);
      })
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setOn);
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);
  return on;
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', start: tabBar.inline, end: tabBar.inline },
  /** Room above the bar for the lifted button, inside the bounds that take touches. */
  lift: { paddingTop: tabBar.fabLift },
  bar: { height: tabBar.height, borderRadius: tabBar.radius, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: tabBar.padding },
  clip: { position: 'absolute', top: 0, bottom: 0, start: 0, end: 0, borderRadius: tabBar.radius, overflow: 'hidden' },
  row: { flex: 1, flexDirection: 'row', alignItems: 'stretch' },
  indicator: {
    position: 'absolute',
    top: tabBar.contentTop,
    start: 0,
    width: tabBar.indicatorWidth,
    height: tabBar.indicatorHeight,
    borderRadius: tabBar.indicatorHeight / 2,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'flex-start', paddingTop: tabBar.contentTop, gap: 2 },
  iconSlot: { width: tabBar.indicatorWidth, height: tabBar.indicatorHeight, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -5, end: 4, borderWidth: 2, borderRadius: 12 },
  dot: { position: 'absolute', top: 3, end: 14, width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
  fabRow: { position: 'absolute', top: 0, start: 0, end: 0, alignItems: 'center' },
  fab: {
    width: tabBar.fab,
    height: tabBar.fab,
    borderRadius: tabBar.fab / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
});
