/**
 * The brand moment after the native splash, on every cold start (a JS reload in Expo Go counts as one).
 *
 * The whole sequence, native splash included, lasts about 3 s from the moment the JS bundle starts (APP_START). The
 * native splash stays only while fonts, the session and the settings load; this overlay then plays in the time that
 * is left, with its timeline compressed evenly into it. When loading took (almost) the whole 3 s, it is skipped and
 * the app shows at once: it never waits extra. A tap skips it (a short fade). The app mounts underneath at the same
 * time, so sign-in or home is ready when the overlay goes.
 *
 * Timeline at full length (ms), one clock drives everything so a shorter budget stays smooth:
 * - 0–1300     the voxel blocks build up, row by row from the mound to the keep (rise + scale + fade);
 *              the whole mark drifts very slightly larger all along, so nothing ever freezes
 * - 1300–2000  the name, then the subtitle, fade in
 * - 2000–2600  hold, with a thin progress line growing from the reading start
 * - 2600–3000  fade into the app
 * Reduced motion: no movement at all; the mark and words fade in, hold, fade out (same length, tap to skip).
 *
 * The mark is drawn at the native splash image's size and position (app.json: imageWidth 200, mark 56 % of the
 * image), so the hand-over does not jump.
 */
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { Txt } from '@/components/ui';
import mark from '@/lib/brand-mark.json';
import { useSettings } from '@/lib/settings';
import { space } from '@/lib/theme';

/** When the JS bundle started: the 3 s are counted from here (the native splash's time included). */
export const APP_START = Date.now();

/** The native splash image's width (app.json imageWidth) times the mark's share of that image (scripts/brand-assets). */
export const MARK_WIDTH = 200 * 0.56;
const UNITS_W = mark.cols + (mark.cols - 1) * mark.gap;
const UNITS_H = mark.rows + (mark.rows - 1) * mark.gap;
const UNIT = MARK_WIDTH / UNITS_W;
const MARK_HEIGHT = UNIT * UNITS_H;

/** The whole sequence from APP_START, and the timeline's marks (full length, before compression). */
const SEQUENCE = 3000;
const T = { build: 1300, block: 500, name: 1300, sub: 1500, words: 500, hold: 2000, exit: 2600, end: 3000 };
const ROW_DELAY = (T.build - T.block) / (mark.rows - 1) - 6;
/** Below this much time left the overlay is not worth showing: straight to the app. */
const MIN_BUDGET = 700;
const SKIP_MS = 220;

type Tone = keyof typeof mark.colors;
const clamp = (value: number) => {
  'worklet';
  return Math.min(1, Math.max(0, value));
};
const easeOut = (value: number) => {
  'worklet';
  return 1 - (1 - value) ** 3;
};

export function AnimatedSplash({ onShown, onDone }: { /** First frame on screen: hide the native splash now. */ onShown: () => void; onDone: () => void }) {
  const { colors, t, rtl } = useSettings();
  const reduced = useReducedMotion();
  // What is left of the 3 s now that loading is done (fixed at mount).
  const [budget] = useState(() => SEQUENCE - (Date.now() - APP_START));
  const play = budget >= MIN_BUDGET;
  /** The timeline clock in full-length ms (0 → 3000), run over the budget. */
  const clock = useSharedValue(0);
  /** 1, or fading to 0 after a tap. */
  const skip = useSharedValue(1);
  const [blocking, setBlocking] = useState(true);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const ended = useRef(false);

  const finish = () => {
    if (!ended.current) {
      ended.current = true;
      onDone();
    }
  };

  useEffect(() => {
    if (!play) {
      onShown();
      finish();
      return;
    }
    clock.value = withTiming(T.end, { duration: budget, easing: Easing.linear });
    const scale = budget / T.end;
    timers.current = [setTimeout(() => setBlocking(false), T.exit * scale), setTimeout(finish, budget)];
    return () => {
      timers.current.forEach(clearTimeout);
    };
    // One run per mount: the overlay is shown once per cold start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const skipNow = () => {
    if (ended.current || !blocking) return;
    setBlocking(false);
    timers.current.forEach(clearTimeout);
    skip.value = withTiming(0, { duration: SKIP_MS, easing: Easing.out(Easing.quad) });
    timers.current = [setTimeout(finish, SKIP_MS)];
  };

  const coverStyle = useAnimatedStyle(() => ({ opacity: Math.min(skip.value, 1 - clamp((clock.value - T.exit) / (T.end - T.exit))) }));
  const markStyle = useAnimatedStyle(() => (reduced ? { opacity: clamp(clock.value / 600) } : { transform: [{ scale: 1 + 0.035 * (clock.value / T.end) }] }));
  const nameStyle = useAnimatedStyle(() => {
    const p = easeOut(clamp((clock.value - (reduced ? 300 : T.name)) / T.words));
    return { opacity: p, transform: [{ translateY: reduced ? 0 : (1 - p) * 8 }] };
  });
  const subStyle = useAnimatedStyle(() => {
    const p = easeOut(clamp((clock.value - (reduced ? 300 : T.sub)) / T.words));
    return { opacity: p, transform: [{ translateY: reduced ? 0 : (1 - p) * 8 }] };
  });
  // The line (and its track) appear only for the hold; never with reduced motion (it is movement).
  const trackStyle = useAnimatedStyle(() => ({ opacity: reduced ? 0 : clamp((clock.value - (T.hold - 150)) / 150) }));
  const lineStyle = useAnimatedStyle(() => ({ width: `${easeOut(clamp((clock.value - T.hold) / (T.exit - T.hold))) * 100}%` }));

  if (!play) return null;
  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, styles.root, { backgroundColor: colors.bg, direction: rtl ? 'rtl' : 'ltr' }, coverStyle]}
      pointerEvents={blocking ? 'auto' : 'none'}
      onLayout={onShown}
    >
      <Pressable
        style={[StyleSheet.absoluteFill, styles.center]}
        onPress={skipNow}
        accessibilityRole="button"
        accessibilityLabel={t('splash.name')}
        accessibilityHint={t('splash.skipHint')}
      >
        {/* Centred like the native image (scripts/brand-assets draws it 1 % of the image above centre). */}
        <Animated.View style={[{ width: MARK_WIDTH, height: MARK_HEIGHT, marginTop: -4 }, markStyle]}>
          {mark.blocks.map(([col, row, tone]) => (
            <Block key={`${col}-${row}`} col={col as number} row={row as number} color={mark.colors[tone as Tone]} clock={clock} still={reduced} />
          ))}
        </Animated.View>
        <View style={[styles.words, { top: '50%', marginTop: MARK_HEIGHT / 2 + space.s6 }]}>
          <Animated.View style={nameStyle}>
            <Txt variant="title" align="center">
              {t('splash.name')}
            </Txt>
          </Animated.View>
          <Animated.View style={subStyle}>
            <Txt variant="bodySm" muted align="center">
              {t('splash.subtitle')}
            </Txt>
          </Animated.View>
          <Animated.View
            style={[styles.lineTrack, { backgroundColor: colors.sunken }, trackStyle]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Animated.View style={[styles.line, { backgroundColor: colors.accent }, lineStyle]} />
          </Animated.View>
        </View>
      </Pressable>
    </Animated.View>
  );
}

/** One voxel. Its own progress comes from the shared clock: lower rows first. The mark is never mirrored. */
function Block({ col, row, color, clock, still }: { col: number; row: number; color: string; clock: SharedValue<number>; still: boolean }) {
  const style = useAnimatedStyle(() => {
    if (still) return { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] };
    const p = clamp((clock.value - row * ROW_DELAY - col * 3) / T.block);
    const eased = easeOut(p);
    return { opacity: clamp(p * 1.6), transform: [{ translateY: (1 - eased) * UNIT * 1.2 }, { scale: 0.5 + 0.5 * eased }] };
  });
  return (
    <Animated.View
      style={[
        styles.block,
        {
          left: col * (1 + mark.gap) * UNIT,
          top: (mark.rows - 1 - row) * (1 + mark.gap) * UNIT,
          width: UNIT,
          height: UNIT,
          borderRadius: mark.radius * UNIT,
          backgroundColor: color,
        },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  root: { zIndex: 1000, elevation: 1000 },
  center: { alignItems: 'center', justifyContent: 'center' },
  block: { position: 'absolute' },
  words: { position: 'absolute', start: space.s6, end: space.s6, alignItems: 'center', gap: space.s1 },
  lineTrack: { width: 96, height: 2, borderRadius: 1, overflow: 'hidden', marginTop: space.s4, alignItems: 'flex-start' },
  line: { height: '100%', borderRadius: 1 },
});

/** The mark, still, `width` wide (sign-in header). */
export function BrandMark({ width }: { width: number }) {
  const unit = width / UNITS_W;
  return (
    <View style={{ width, height: unit * UNITS_H }} accessible={false}>
      {mark.blocks.map(([col, row, tone]) => (
        <View
          key={`${col}-${row}`}
          style={{
            position: 'absolute',
            left: (col as number) * (1 + mark.gap) * unit,
            top: (mark.rows - 1 - (row as number)) * (1 + mark.gap) * unit,
            width: unit,
            height: unit,
            borderRadius: mark.radius * unit,
            backgroundColor: mark.colors[tone as Tone],
          }}
        />
      ))}
    </View>
  );
}
