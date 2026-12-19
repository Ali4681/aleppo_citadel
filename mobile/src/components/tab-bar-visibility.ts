/**
 * Hide-on-scroll for the floating tab bar: scrolling down a long tab list slides the bar away, scrolling up (or
 * reaching the top) brings it back. One shared value read on the UI thread, so scrolling never re-renders the bar.
 * Never hides while a screen reader is on (the bar must stay reachable). Reduced motion: instant.
 */
import { useCallback, useRef } from 'react';
import { AccessibilityInfo, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { Easing, makeMutable, ReduceMotion, withTiming } from 'react-native-reanimated';
import { motion } from '@/lib/theme';

/** 0 shown … 1 hidden. */
export const scrollHidden = makeMutable(0);

let hidden = false;
let screenReader = false;
void AccessibilityInfo.isScreenReaderEnabled()
  .then((on) => {
    screenReader = on;
  })
  .catch(() => undefined);
AccessibilityInfo.addEventListener('screenReaderChanged', (on) => {
  screenReader = on;
  if (on) setScrollHidden(false);
});

export function setScrollHidden(next: boolean) {
  if (next === hidden || (next && screenReader)) return;
  hidden = next;
  // Leaving: ease-in; coming back: ease-out.
  scrollHidden.set(
    withTiming(next ? 1 : 0, {
      duration: motion.base - 20,
      easing: next ? Easing.in(Easing.cubic) : Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    }),
  );
}

/** Down by more than this hides; up by more than this shows. */
const THRESHOLD = 8;
/** Always shown this close to the top. */
const TOP = 48;

/** Props for a vertical ScrollView / FlatList of a tab screen (none when `enabled` is false). */
export function useHideOnScroll(enabled: boolean) {
  const last = useRef(0);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    // Clamped, so the bounce at either end is not read as a change of direction.
    const y = Math.min(Math.max(contentOffset.y, 0), Math.max(0, contentSize.height - layoutMeasurement.height));
    if (y < TOP) {
      last.current = y;
      setScrollHidden(false);
      return;
    }
    const dy = y - last.current;
    if (Math.abs(dy) < THRESHOLD) return;
    last.current = y;
    setScrollHidden(dy > 0);
  }, []);
  return enabled ? { onScroll, scrollEventThrottle: 16 } : {};
}
