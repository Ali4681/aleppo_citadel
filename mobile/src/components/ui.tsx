/**
 * The app's building blocks (Graphite & Olive, phone edition). Rules every component follows:
 * - Direction: roots set `direction` from the language and everything else uses start/end, including
 *   textAlign 'start' / 'end' (resolved by Yoga and by the text layout of both platforms), so Arabic starts at the
 *   right edge. No left/right anywhere. Directional icons (back, chevrons, arrows) mirror in Arabic.
 * - Size: every control is at least 48 points tall. Type: the scale in lib/theme (three weights).
 * - Colour: tokens only; the damage scale appears only for damage.
 * - Motion: 120–220 ms, transform and opacity only, nothing under reduced motion.
 */
import * as Haptics from 'expo-haptics';
import type { LucideIcon } from 'lucide-react-native';
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react-native';
import { useEffect, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type RefreshControlProps,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';
import { useHideOnScroll } from '@/components/tab-bar-visibility';
import { levelOf, type LevelKey } from '@/lib/damage';
import { formatPercent } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import {
  DAMAGE_COLORS,
  elevation,
  HIT,
  MEDIA,
  ICON_STROKE,
  motion,
  ON_DAMAGE,
  radius,
  sizes,
  space,
  SWATCH_EDGE,
  tabBar,
  type TypeRole,
  type Weight,
} from '@/lib/theme';

export type IconType = LucideIcon;
export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

/** Distance from the screen's bottom edge to the floating tab bar (above the safe area). */
export function useTabBarBottom() {
  const insets = useSafeAreaInsets();
  return Math.max(insets.bottom, space.s2) + space.s1;
}

/** Space the floating tab bar takes at the bottom of tab screens (bar + lifted button + gap + safe area). */
export function useTabBarInset() {
  return tabBar.height + tabBar.fabLift + useTabBarBottom() + space.s3;
}

export const haptic = {
  tap: () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  },
  /** The primary floating action (a firmer tap). */
  press: () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
  },
  select: () => {
    void Haptics.selectionAsync().catch(() => undefined);
  },
  success: () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  },
  warning: () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
  },
  error: () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
  },
};

/* ---------------- text and icons ---------------- */

type TxtProps = {
  children: ReactNode;
  variant?: TypeRole;
  weight?: Weight;
  color?: string;
  muted?: boolean;
  subtle?: boolean;
  align?: 'start' | 'center' | 'end';
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  selectable?: boolean;
  /** IDs, e-mails, addresses, URLs: kept left to right inside Arabic, still aligned to the reading start. */
  ltr?: boolean;
  tabular?: boolean;
  accessibilityRole?: 'header' | 'text';
};
export function Txt({
  children,
  variant = 'body',
  weight,
  color,
  muted,
  subtle,
  align = 'start',
  style,
  numberOfLines,
  selectable,
  ltr,
  tabular,
  accessibilityRole,
}: TxtProps) {
  const { colors, fonts, type } = useSettings();
  const role = type[variant];
  const w = weight ?? role.weight;
  return (
    <Text
      numberOfLines={numberOfLines}
      selectable={selectable}
      accessibilityRole={accessibilityRole}
      style={[
        {
          fontSize: role.fontSize,
          lineHeight: role.lineHeight,
          letterSpacing: role.letterSpacing,
          fontFamily: fonts[w],
          color: color ?? (muted ? colors.muted : subtle ? colors.subtle : colors.text),
          textAlign: align,
          writingDirection: ltr ? 'ltr' : undefined,
          fontVariant: tabular ? ['tabular-nums'] : undefined,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/** One stroke icon set (Lucide, 1.75). `mirror` flips icons that point along the reading direction in Arabic. */
export function Icon({ icon: Glyph, size = sizes.icon, color, mirror }: { icon: IconType; size?: number; color?: string; mirror?: boolean }) {
  const { colors, rtl } = useSettings();
  return (
    <View style={mirror && rtl ? styles.mirror : undefined} pointerEvents="none">
      <Glyph size={size} color={color ?? colors.text} strokeWidth={ICON_STROKE} />
    </View>
  );
}

/** Back / forward chevrons that point the right way in both directions. */
export const BackIcon = ChevronLeft;
export const ForwardIcon = ChevronRight;

/** Arrows for step navigation: Back points to the start side, Next to the end side (pass `mirrorIcon`). */
export const StepBackIcon = ArrowLeft;
export const StepNextIcon = ArrowRight;

/* ---------------- press feedback ---------------- */

type PressProps = {
  children: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  pressedStyle?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: 'button' | 'tab' | 'radio' | 'link' | 'checkbox' | 'switch';
  accessibilityState?: { selected?: boolean; disabled?: boolean; busy?: boolean; checked?: boolean };
  hitSlop?: number;
  scaleTo?: number;
  /** Styles the Pressable itself: how it sits in its parent (flex, width, margins). `style` styles the content inside. */
  layout?: StyleProp<ViewStyle>;
};
/** A pressable that dips slightly (scale 0.98, 120 ms) when touched; no motion under reduced motion. */
export function Press({
  children,
  onPress,
  onLongPress,
  disabled,
  style,
  pressedStyle,
  accessibilityLabel,
  accessibilityHint,
  accessibilityRole = 'button',
  accessibilityState,
  hitSlop,
  scaleTo = 0.98,
  layout,
}: PressProps) {
  const reduce = useReducedMotion();
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      hitSlop={hitSlop}
      style={layout}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, ...accessibilityState }}
      onPressIn={() => {
        if (!reduce) scale.set(withTiming(scaleTo, { duration: motion.micro }));
      }}
      onPressOut={() => {
        if (!reduce) scale.set(withTiming(1, { duration: motion.short }));
      }}
    >
      {({ pressed }) => <Animated.View style={[style, pressed && pressedStyle, animated]}>{children}</Animated.View>}
    </Pressable>
  );
}

/* ---------------- buttons ---------------- */

type ButtonVariant = 'primary' | 'secondary' | 'tonal' | 'ghost' | 'destructive' | 'destructiveGhost';
type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  icon?: IconType;
  iconEnd?: IconType;
  mirrorIcon?: boolean;
  size?: 'lg' | 'md' | 'sm';
  loading?: boolean;
  loadingLabel?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  full?: boolean;
  accessibilityHint?: string;
  /** Places the button in its parent (flex, width, margins); `style` only styles the button face. */
  layout?: StyleProp<ViewStyle>;
};
export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  iconEnd,
  mirrorIcon,
  size = 'md',
  loading,
  loadingLabel,
  disabled,
  style,
  full,
  accessibilityHint,
  layout,
}: ButtonProps) {
  const { colors } = useSettings();
  const off = disabled || loading;
  const look = {
    primary: { bg: colors.accent, pressed: colors.accentPressed, fg: colors.onAccent, border: colors.accent },
    secondary: { bg: colors.surface, pressed: colors.pressed, fg: colors.text, border: colors.borderStrong },
    tonal: { bg: colors.raised, pressed: colors.pressed, fg: colors.text, border: colors.raised },
    ghost: { bg: 'transparent', pressed: colors.pressed, fg: colors.accentText, border: 'transparent' },
    destructive: { bg: colors.destructive, pressed: colors.destructivePressed, fg: colors.onDestructive, border: colors.destructive },
    destructiveGhost: { bg: 'transparent', pressed: colors.dangerTint, fg: colors.danger, border: 'transparent' },
  }[variant];
  const height = size === 'lg' ? 56 : size === 'sm' ? 40 : HIT;
  return (
    <Press
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      disabled={off}
      accessibilityLabel={loading && loadingLabel ? loadingLabel : label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ busy: loading }}
      hitSlop={size === 'sm' ? 4 : undefined}
      layout={layout}
      style={[
        styles.button,
        {
          minHeight: height,
          backgroundColor: look.bg,
          borderColor: look.border,
          opacity: off && !loading ? 0.5 : 1,
          paddingHorizontal: size === 'sm' ? space.s3 : space.s5,
        },
        full && { alignSelf: 'stretch' },
        style,
      ]}
      pressedStyle={{ backgroundColor: look.pressed }}
    >
      {loading ? (
        <ActivityIndicator size="small" color={look.fg} />
      ) : icon ? (
        <Icon icon={icon} color={look.fg} size={size === 'lg' ? 22 : 20} mirror={mirrorIcon} />
      ) : null}
      <Txt
        variant="label"
        weight={size === 'lg' ? 'semibold' : 'medium'}
        color={look.fg}
        align="center"
        numberOfLines={1}
        style={size === 'lg' ? { fontSize: 16 } : undefined}
      >
        {loading && loadingLabel ? loadingLabel : label}
      </Txt>
      {iconEnd && !loading ? <Icon icon={iconEnd} color={look.fg} size={20} mirror={mirrorIcon} /> : null}
    </Press>
  );
}

export function IconButton({
  icon,
  label,
  onPress,
  mirror,
  color,
  disabled,
  tone = 'ghost',
  size = HIT,
}: {
  icon: IconType;
  label: string;
  onPress: () => void;
  mirror?: boolean;
  color?: string;
  disabled?: boolean;
  tone?: 'ghost' | 'tonal' | 'overlay';
  size?: number;
}) {
  const { colors } = useSettings();
  const bg = tone === 'tonal' ? colors.raised : tone === 'overlay' ? MEDIA.button : 'transparent';
  return (
    <Press
      accessibilityLabel={label}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      disabled={disabled}
      hitSlop={4}
      scaleTo={0.94}
      style={[styles.iconButton, { width: size, height: size, borderRadius: size / 2, backgroundColor: bg, opacity: disabled ? 0.4 : 1 }]}
      pressedStyle={{ backgroundColor: tone === 'overlay' ? MEDIA.buttonPressed : colors.pressed }}
    >
      <Icon icon={icon} mirror={mirror} color={color ?? (tone === 'overlay' ? MEDIA.on : colors.text)} />
    </Press>
  );
}

/* ---------------- surfaces ---------------- */

export function Card({
  children,
  onPress,
  style,
  accessibilityLabel,
  accessibilityHint,
  padded = true,
  tone,
}: {
  children: ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  padded?: boolean;
  tone?: 'danger' | 'accent';
}) {
  const { colors, scheme } = useSettings();
  const base = [
    styles.card,
    elevation('card', scheme),
    {
      backgroundColor: tone === 'danger' ? colors.dangerTint : colors.surface,
      borderColor: tone === 'danger' ? colors.danger + '40' : tone === 'accent' ? colors.accent : colors.border,
    },
    padded && { padding: space.s4 },
    style,
  ];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Press
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      style={base}
      pressedStyle={{ backgroundColor: colors.raised }}
    >
      {children}
    </Press>
  );
}

/** A tinted square holding an icon (rows, KPI cards, empty states). */
export function IconTile({ icon, tone = 'neutral', size = 40, mirror }: { icon: IconType; tone?: Tone; size?: number; mirror?: boolean }) {
  const [bg, fg] = useToneColors(tone);
  return (
    <View style={[styles.tile, { width: size, height: size, borderRadius: size >= 48 ? radius.md : radius.sm, backgroundColor: bg }]}>
      <Icon icon={icon} color={fg} size={Math.round(size * 0.5)} mirror={mirror} />
    </View>
  );
}

export function useToneColors(tone: Tone): [string, string] {
  const { colors } = useSettings();
  return {
    neutral: [colors.raised, colors.muted],
    accent: [colors.accentTint, colors.accentText],
    success: [colors.successTint, colors.success],
    warning: [colors.warningTint, colors.warning],
    danger: [colors.dangerTint, colors.danger],
    info: [colors.infoTint, colors.info],
  }[tone] as [string, string];
}

/** Status chip: word on its tint, never colour alone. */
export function Badge({ label, tone = 'neutral', icon, size = 'md' }: { label: string; tone?: Tone; icon?: IconType; size?: 'md' | 'sm' }) {
  const [bg, fg] = useToneColors(tone);
  return (
    <View style={[styles.badge, { backgroundColor: bg, minHeight: size === 'sm' ? 22 : 26 }]}>
      {icon && <Icon icon={icon} size={14} color={fg} />}
      <Txt variant="caption" weight="medium" color={fg} numberOfLines={1}>
        {label}
      </Txt>
    </View>
  );
}

/** A count in a pill (tab badges, segmented counts). Western digits. */
export function CountPill({ value, tone = 'neutral', selected }: { value: number; tone?: Tone; selected?: boolean }) {
  const { colors } = useSettings();
  const [bg, fg] = useToneColors(tone);
  return (
    <View style={[styles.count, { backgroundColor: selected ? colors.accent : bg }]}>
      <Txt variant="caption" weight="semibold" color={selected ? colors.onAccent : fg} tabular>
        {value > 99 ? '99+' : String(value)}
      </Txt>
    </View>
  );
}

/* ---------------- damage ---------------- */

export function DamageSwatch({ value, size = 12 }: { value: number; size?: number }) {
  const { colors } = useSettings();
  const level = levelOf(value);
  return (
    <View style={{ width: size, height: size, borderRadius: 3, backgroundColor: level.color ?? colors.surface, borderWidth: 1, borderColor: SWATCH_EDGE }} />
  );
}

/** Swatch + percent + level name. "Not assessed" in muted text, no swatch. */
export function DamageChip({ value, compact, size = 'md' }: { value: number | null | undefined; compact?: boolean; size?: 'md' | 'lg' }) {
  const { colors, t } = useSettings();
  if (value == null)
    return (
      <View style={[styles.damageChip, { backgroundColor: colors.raised }]}>
        <Txt variant="caption" weight="medium" muted>
          {t('damage.unassessed')}
        </Txt>
      </View>
    );
  const level = levelOf(value);
  const step = LEVEL_STEP[level.key];
  if (step < 0)
    return (
      <View style={[styles.damageChip, { backgroundColor: colors.raised }]}>
        <Txt variant="caption" weight="medium" tabular>
          {formatPercent(value)}
        </Txt>
        {!compact && (
          <Txt variant="caption" muted>
            {t(`damage.levels.${level.key}`)}
          </Txt>
        )}
      </View>
    );
  return (
    <View
      style={[
        styles.damageChip,
        {
          backgroundColor: DAMAGE_COLORS[step],
          borderColor: SWATCH_EDGE,
          borderWidth: 1,
          minHeight: size === 'lg' ? 32 : 26,
          paddingHorizontal: size === 'lg' ? space.s3 : space.s2,
        },
      ]}
      accessibilityLabel={`${formatPercent(value)} ${t(`damage.levels.${level.key}`)}`}
    >
      <Txt variant={size === 'lg' ? 'label' : 'caption'} weight="semibold" color={ON_DAMAGE[step]} tabular>
        {formatPercent(value)}
      </Txt>
      {!compact && (
        <Txt variant={size === 'lg' ? 'label' : 'caption'} weight="medium" color={ON_DAMAGE[step]}>
          {t(`damage.levels.${level.key}`)}
        </Txt>
      )}
    </View>
  );
}
/** Index into DAMAGE_COLORS / ON_DAMAGE for each level (-1: intact, no red). */
export const LEVEL_STEP: Record<LevelKey, number> = { none: -1, light: 0, moderate: 1, heavy: 2, severe: 3, destroyed: 4 };

/** 6px meter on the sunken track, filled with the step colour (fills from the reading start). */
export function DamageMeter({ value }: { value: number | null | undefined }) {
  const { colors } = useSettings();
  const level = value != null ? levelOf(value) : null;
  return (
    <View style={[styles.meter, { backgroundColor: colors.sunken }]} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: value ?? 0 }}>
      {level?.color && <View style={{ width: `${Math.max(4, value ?? 0)}%`, height: '100%', borderRadius: 3, backgroundColor: level.color }} />}
    </View>
  );
}

/* ---------------- choice controls ---------------- */

export function Chip({
  label,
  selected,
  onPress,
  icon,
  count,
  accessibilityLabel,
  swatch,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: IconType;
  count?: number;
  accessibilityLabel?: string;
  swatch?: string | null;
}) {
  const { colors } = useSettings();
  return (
    <Press
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={accessibilityLabel ?? label}
      hitSlop={4}
      scaleTo={0.96}
      onPress={() => {
        haptic.select();
        onPress();
      }}
      style={[styles.chip, { borderColor: selected ? colors.text : colors.border, backgroundColor: selected ? colors.text : colors.surface }]}
      pressedStyle={!selected ? { backgroundColor: colors.raised } : undefined}
    >
      {swatch !== undefined && <View style={[styles.swatch, { backgroundColor: swatch ?? colors.surface, borderColor: SWATCH_EDGE }]} />}
      {icon && <Icon icon={icon} size={16} color={selected ? colors.bg : colors.muted} />}
      <Txt variant="label" weight="medium" color={selected ? colors.bg : colors.text} numberOfLines={1}>
        {label}
      </Txt>
      {count != null && (
        <Txt variant="caption" weight="medium" color={selected ? colors.bg : colors.muted} tabular>
          {String(count)}
        </Txt>
      )}
    </Press>
  );
}

/** Segmented control with a sliding thumb (follows the reading direction; snaps under reduced motion). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = 'md',
}: {
  options: { value: T; label: string; icon?: IconType; count?: number }[];
  value: T | null;
  onChange: (value: T) => void;
  label: string;
  size?: 'md' | 'sm';
}) {
  const { colors, rtl, scheme } = useSettings();
  const reduce = useReducedMotion();
  const [width, setWidth] = useState(0);
  const found = options.findIndex((option) => option.value === value);
  const index = Math.max(0, found);
  const segment = width ? (width - space.s1 * 2) / options.length : 0;
  const x = useSharedValue(0);
  useEffect(() => {
    const target = (rtl ? -1 : 1) * index * segment;
    x.set(reduce || !segment ? target : withTiming(target, { duration: motion.base, easing: Easing.bezier(0.16, 1, 0.3, 1) }));
  }, [index, segment, rtl, reduce, x]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const height = size === 'sm' ? 40 : HIT;
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
      style={[styles.segmented, { backgroundColor: colors.raised, minHeight: height }]}
    >
      {segment > 0 && found >= 0 && (
        <Animated.View
          style={[
            styles.thumb,
            elevation('card', scheme),
            { width: segment, backgroundColor: scheme === 'dark' ? colors.pressed : colors.surface, borderColor: colors.border },
            thumb,
          ]}
        />
      )}
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            accessibilityLabel={option.count != null ? `${option.label}, ${option.count}` : option.label}
            onPress={() => {
              if (!active) {
                haptic.select();
                onChange(option.value);
              }
            }}
            style={[styles.segment, { minHeight: height - space.s1 * 2 }]}
          >
            {option.icon && <Icon icon={option.icon} size={16} color={active ? colors.text : colors.muted} />}
            <Txt variant="label" weight="medium" color={active ? colors.text : colors.muted} align="center" numberOfLines={1}>
              {option.label}
            </Txt>
            {option.count != null && option.count > 0 && (
              <Txt variant="caption" weight="semibold" color={active ? colors.accentText : colors.subtle} tabular>
                {String(option.count)}
              </Txt>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

/* ---------------- fields ---------------- */

type FieldProps = TextInputProps & {
  ref?: Ref<ComponentRef<typeof TextInput>>;
  label: string;
  help?: string;
  error?: string;
  ltr?: boolean;
  trailing?: ReactNode;
  leading?: IconType;
};
export function Field({ label, help, error, ltr, trailing, leading, style, ...input }: FieldProps) {
  const { colors, fonts } = useSettings();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: space.s2 }}>
      <Txt variant="label">{label}</Txt>
      <View
        style={[
          styles.inputWrap,
          {
            backgroundColor: colors.surface,
            borderColor: error ? colors.danger : focused ? colors.accent : colors.borderStrong,
            borderWidth: focused || error ? 2 : 1,
          },
          input.multiline && { alignItems: 'flex-start' },
        ]}
      >
        {leading && (
          <View style={{ paddingTop: input.multiline ? space.s3 : 0 }}>
            <Icon icon={leading} size={20} color={colors.muted} />
          </View>
        )}
        <TextInput
          placeholderTextColor={colors.subtle}
          selectionColor={colors.accent}
          cursorColor={colors.accent}
          {...input}
          accessibilityLabel={input.accessibilityLabel ?? label}
          onFocus={(event) => {
            setFocused(true);
            input.onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            input.onBlur?.(event);
          }}
          style={[
            styles.input,
            { fontFamily: fonts.regular, fontSize: 16, color: colors.text, textAlign: 'start', writingDirection: ltr ? 'ltr' : undefined },
            input.multiline && { minHeight: 112, textAlignVertical: 'top', paddingTop: space.s3 },
            style,
          ]}
        />
        {trailing}
      </View>
      {error ? (
        <View style={styles.rowStart}>
          <Icon icon={CircleAlert} size={16} color={colors.danger} />
          <Txt variant="bodySm" color={colors.danger} style={{ flex: 1 }}>
            {error}
          </Txt>
        </View>
      ) : help ? (
        <Txt variant="caption" muted>
          {help}
        </Txt>
      ) : null}
    </View>
  );
}

/* ---------------- layout ---------------- */

type ScreenProps = {
  children: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  refresh?: React.ReactElement<RefreshControlProps>;
  padded?: boolean;
  /** Sticky bottom action bar (sits above the keyboard). */ footer?: ReactNode;
  /** Fixed content above the scroll area (top bar, stepper). */ header?: ReactNode;
  /** Leaves room for the floating tab bar. */ tabBar?: boolean;
  gap?: number;
};
export function Screen({ children, scroll = true, edges = ['top'], refresh, padded = true, footer, header, tabBar, gap = space.s4 }: ScreenProps) {
  const { colors, rtl } = useSettings();
  const insets = useSafeAreaInsets();
  const tabInset = useTabBarInset();
  const hideOnScroll = useHideOnScroll(Boolean(tabBar));
  const bottom = tabBar ? tabInset : footer ? space.s6 : space.s8 + insets.bottom;
  const content = scroll ? (
    <ScrollView
      contentContainerStyle={[padded && styles.pad, { paddingBottom: bottom, gap }]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
      refreshControl={refresh}
      showsVerticalScrollIndicator={false}
      {...hideOnScroll}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1, gap }, padded && styles.pad]}>{children}</View>
  );
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: colors.bg, direction: rtl ? 'rtl' : 'ltr' }}>
      {header}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {content}
        {footer && <StickyFooter>{footer}</StickyFooter>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function StickyFooter({ children }: { children: ReactNode }) {
  const { colors, scheme } = useSettings();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.footer,
        elevation('float', scheme),
        { backgroundColor: colors.overlay, borderTopColor: colors.border, paddingBottom: Math.max(insets.bottom, space.s3) },
      ]}
    >
      {children}
    </View>
  );
}

/** Large title for tab screens (scrolls with the content). */
export function LargeTitle({ title, subtitle, trailing, eyebrow }: { title: string; subtitle?: string; trailing?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <View style={{ gap: space.s1, paddingTop: space.s2, marginBottom: space.s1 }}>
      {eyebrow}
      <View style={[styles.rowStart, { justifyContent: 'space-between', gap: space.s3 }]}>
        <Txt variant="display" accessibilityRole="header" style={{ flex: 1 }} numberOfLines={2}>
          {title}
        </Txt>
        {trailing}
      </View>
      {subtitle ? (
        <Txt variant="bodySm" muted>
          {subtitle}
        </Txt>
      ) : null}
    </View>
  );
}

/** Compact bar for pushed screens: back (points to the reading start), title, trailing actions. */
export function TopBar({
  title,
  subtitle,
  onBack,
  trailing,
  backLabel,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  trailing?: ReactNode;
  backLabel?: string;
}) {
  const { colors, t } = useSettings();
  return (
    <View style={[styles.topBar, { borderBottomColor: colors.border, backgroundColor: colors.bg }]}>
      {onBack ? <IconButton icon={BackIcon} mirror label={backLabel ?? t('common.back')} onPress={onBack} /> : <View style={{ width: space.s3 }} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt variant="headline" weight="semibold" numberOfLines={1} accessibilityRole="header">
          {title}
        </Txt>
        {subtitle ? (
          <Txt variant="caption" muted numberOfLines={1}>
            {subtitle}
          </Txt>
        ) : null}
      </View>
      {trailing}
    </View>
  );
}

export function Section({ title, children, action, caption }: { title?: string; children: ReactNode; action?: ReactNode; caption?: string }) {
  return (
    <View style={{ gap: space.s3, marginTop: space.s3 }}>
      {title && (
        <View style={[styles.rowStart, { justifyContent: 'space-between', minHeight: 32 }]}>
          <Txt variant="headline" accessibilityRole="header">
            {title}
          </Txt>
          {action}
        </View>
      )}
      {children}
      {caption ? (
        <Txt variant="caption" muted>
          {caption}
        </Txt>
      ) : null}
    </View>
  );
}

export function Row({
  children,
  gap = space.s2,
  style,
  wrap,
  align = 'center',
}: {
  children: ReactNode;
  gap?: number;
  style?: StyleProp<ViewStyle>;
  wrap?: boolean;
  align?: 'center' | 'flex-start' | 'flex-end' | 'stretch';
}) {
  return <View style={[{ flexDirection: 'row', alignItems: align, gap, flexWrap: wrap ? 'wrap' : 'nowrap' }, style]}>{children}</View>;
}

/**
 * Bottom actions of a multi-step flow. A row that follows the reading direction (never left/right): Back on the
 * start side (right in Arabic, left in English), Next / Submit on the end side (left in Arabic, right in English),
 * with `space-between` and `marginStart: 'auto'` so Next keeps its side when there is no Back (first step).
 * Arrows are mirrored in Arabic: Back points to the start side, Next to the end side.
 */
export function StepActions({
  back,
  next,
}: {
  back?: { label: string; onPress: () => void; disabled?: boolean };
  next: Omit<ButtonProps, 'layout' | 'mirrorIcon' | 'icon'>;
}) {
  const { rtl } = useSettings();
  return (
    <View style={[styles.stepActions, { direction: rtl ? 'rtl' : 'ltr' }]}>
      {back ? (
        <Button
          variant="secondary"
          icon={StepBackIcon}
          mirrorIcon
          size={next.size}
          label={back.label}
          onPress={back.onPress}
          disabled={back.disabled}
          layout={styles.stepBack}
        />
      ) : null}
      <Button {...next} iconEnd={next.iconEnd ?? StepNextIcon} mirrorIcon layout={styles.stepNext} />
    </View>
  );
}

export function Divider({ inset = 0 }: { inset?: number }) {
  const { colors } = useSettings();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginStart: inset }} />;
}

/** Grouped list (settings, details): one card, rows divided by hairlines. */
export function ListGroup({ children, header, footer }: { children: ReactNode; header?: string; footer?: string }) {
  const { colors, scheme } = useSettings();
  const items = (Array.isArray(children) ? children : [children]).flat().filter(Boolean);
  return (
    <View style={{ gap: space.s2 }}>
      {header && (
        <Txt variant="label" muted style={{ paddingHorizontal: space.s1 }} accessibilityRole="header">
          {header}
        </Txt>
      )}
      <View style={[styles.group, elevation('card', scheme), { backgroundColor: colors.surface, borderColor: colors.border }]}>
        {items.map((child, index) => (
          <View key={index}>
            {index > 0 && <Divider inset={space.s4} />}
            {child}
          </View>
        ))}
      </View>
      {footer && (
        <Txt variant="caption" muted style={{ paddingHorizontal: space.s1 }}>
          {footer}
        </Txt>
      )}
    </View>
  );
}

/** A row in a ListGroup: icon tile, title and description, a value or control at the end, chevron when it opens. */
export function ListRow({
  icon,
  iconTone = 'neutral',
  title,
  description,
  value,
  trailing,
  onPress,
  chevron,
  destructive,
  ltrValue,
  accessibilityLabel,
}: {
  icon?: IconType;
  iconTone?: Tone;
  title: string;
  description?: string;
  value?: string;
  trailing?: ReactNode;
  onPress?: () => void;
  chevron?: boolean;
  destructive?: boolean;
  ltrValue?: boolean;
  accessibilityLabel?: string;
}) {
  const { colors } = useSettings();
  const body = (
    <>
      {icon && <IconTile icon={icon} tone={destructive ? 'danger' : iconTone} size={36} />}
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Txt variant="body" weight="medium" color={destructive ? colors.danger : undefined} numberOfLines={2}>
          {title}
        </Txt>
        {description ? (
          <Txt variant="bodySm" muted>
            {description}
          </Txt>
        ) : null}
      </View>
      {value ? (
        <Txt variant="bodySm" muted ltr={ltrValue} numberOfLines={1} style={{ flexShrink: 1, maxWidth: '45%' }}>
          {value}
        </Txt>
      ) : null}
      {trailing}
      {(chevron ?? Boolean(onPress && !trailing)) && <Icon icon={ForwardIcon} mirror size={18} color={colors.subtle} />}
    </>
  );
  if (!onPress)
    return (
      <View style={styles.listRow} accessible={Boolean(accessibilityLabel)} accessibilityLabel={accessibilityLabel}>
        {body}
      </View>
    );
  return (
    <Press
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      accessibilityLabel={accessibilityLabel ?? title}
      style={styles.listRow}
      pressedStyle={{ backgroundColor: colors.pressed }}
      scaleTo={1}
    >
      {body}
    </Press>
  );
}

export function KeyValue({ label, value, ltr }: { label: string; value: ReactNode; ltr?: boolean }) {
  return (
    <View style={[styles.rowStart, { justifyContent: 'space-between', minHeight: 44, gap: space.s4, paddingVertical: space.s1 }]}>
      <Txt variant="bodySm" muted>
        {label}
      </Txt>
      <View style={{ flexShrink: 1, alignItems: 'flex-end' }}>
        {typeof value === 'string' ? (
          <Txt variant="bodySm" weight="medium" align="end" ltr={ltr} selectable={ltr}>
            {value}
          </Txt>
        ) : (
          value
        )}
      </View>
    </View>
  );
}

/* ---------------- feedback ---------------- */

export function Banner({
  tone = 'info',
  children,
  title,
  icon,
  action,
  onDismiss,
  dismissLabel,
}: {
  tone?: Exclude<Tone, 'neutral' | 'accent'>;
  children?: ReactNode;
  title?: string;
  icon?: IconType;
  action?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
}) {
  const { colors } = useSettings();
  const [bg, fg] = useToneColors(tone);
  const glyph = icon ?? (tone === 'danger' ? CircleAlert : tone === 'warning' ? TriangleAlert : tone === 'success' ? CircleCheck : Info);
  return (
    <View
      accessibilityRole={tone === 'danger' ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
      style={[styles.banner, { backgroundColor: bg, borderColor: fg + '40' }]}
    >
      <View style={{ paddingTop: 2 }}>
        <Icon icon={glyph} size={20} color={fg} />
      </View>
      <View style={{ flex: 1, gap: space.s1 }}>
        {title && (
          <Txt variant="label" weight="semibold" color={colors.text}>
            {title}
          </Txt>
        )}
        {typeof children === 'string' ? (
          <Txt variant="bodySm" color={colors.text}>
            {children}
          </Txt>
        ) : (
          children
        )}
        {action && <View style={{ marginTop: space.s1, alignItems: 'flex-start' }}>{action}</View>}
      </View>
      {onDismiss && <IconButton icon={X} label={dismissLabel ?? ''} onPress={onDismiss} size={36} color={colors.muted} />}
    </View>
  );
}

export function EmptyState({ icon, title, body, action, compact }: { icon: IconType; title: string; body?: string; action?: ReactNode; compact?: boolean }) {
  return (
    <View style={[styles.empty, compact && { paddingVertical: space.s6 }]}>
      <IconTile icon={icon} size={56} />
      <View style={{ gap: space.s1, alignItems: 'center', maxWidth: 320 }}>
        <Txt variant="headline" align="center">
          {title}
        </Txt>
        {body ? (
          <Txt variant="bodySm" muted align="center">
            {body}
          </Txt>
        ) : null}
      </View>
      {action}
    </View>
  );
}

/** Inline loader for actions (with its own label). Content regions use skeletons instead. */
export function InlineLoader({ label }: { label?: string }) {
  const { colors } = useSettings();
  return (
    <View style={[styles.rowStart, { gap: space.s2, paddingVertical: space.s2 }]} accessibilityRole="progressbar" accessibilityLabel={label}>
      <ActivityIndicator size="small" color={colors.accent} />
      {label ? (
        <Txt variant="bodySm" muted>
          {label}
        </Txt>
      ) : null}
    </View>
  );
}

/** A sunken block that breathes gently (static under reduced motion). */
export function Skeleton({
  width = '100%',
  height = 14,
  radius: r = radius.xs,
  style,
}: {
  width?: number | `${number}%`;
  height?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useSettings();
  const reduce = useReducedMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (reduce) {
      opacity.set(1);
      return;
    }
    opacity.set(withRepeat(withSequence(withTiming(0.55, { duration: 700 }), withTiming(1, { duration: 700 })), -1));
  }, [reduce, opacity]);
  const animated = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return <Animated.View style={[{ width, height, borderRadius: r, backgroundColor: colors.sunken }, animated, style]} />;
}

/** Placeholder card in the shape of a list card. */
export function SkeletonCard({ lines = 2 }: { lines?: number }) {
  const { colors, scheme } = useSettings();
  return (
    <View
      style={[styles.card, elevation('card', scheme), { padding: space.s4, gap: space.s3, backgroundColor: colors.surface, borderColor: colors.border }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.rowStart, { gap: space.s3 }]}>
        <Skeleton width={40} height={40} radius={radius.sm} />
        <View style={{ flex: 1, gap: space.s2 }}>
          <Skeleton width="62%" height={14} />
          <Skeleton width="38%" height={12} />
        </View>
      </View>
      {lines > 1 && (
        <View style={[styles.rowStart, { gap: space.s2 }]}>
          <Skeleton width={84} height={24} radius={radius.xs} />
          <Skeleton width={110} height={24} radius={radius.xs} />
        </View>
      )}
    </View>
  );
}

/** Determinate bar (fills from the reading start). */
export function ProgressBar({ value, color }: { value: number; color?: string }) {
  const { colors } = useSettings();
  return (
    <View
      style={[styles.meter, { height: 6, backgroundColor: colors.sunken }]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
    >
      <View
        style={{ width: `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`, height: '100%', borderRadius: 3, backgroundColor: color ?? colors.accent }}
      />
    </View>
  );
}

/** Initials in a circle (account). */
export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  const { colors } = useSettings();
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('')
    .toUpperCase();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.accentTint, alignItems: 'center', justifyContent: 'center' }}>
      <Txt variant="label" weight="semibold" color={colors.accentText}>
        {initials || '·'}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  mirror: { transform: [{ scaleX: -1 }] },
  pad: { paddingHorizontal: space.s4, paddingTop: space.s2 },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: space.s2 },
  stepActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stepBack: { flexGrow: 1, flexShrink: 1, flexBasis: 0, marginEnd: space.s2 },
  stepNext: { flexGrow: 0, flexShrink: 0, flexBasis: '60%', marginStart: 'auto' },
  footer: { paddingHorizontal: space.s4, paddingTop: space.s3, borderTopWidth: StyleSheet.hairlineWidth, gap: space.s2 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.topBar,
    paddingHorizontal: space.s1,
    gap: space.s1,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconButton: { alignItems: 'center', justifyContent: 'center' },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.s2, borderRadius: radius.md, borderWidth: 1 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, gap: space.s3 },
  tile: { alignItems: 'center', justifyContent: 'center' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: space.s1, paddingHorizontal: space.s2, borderRadius: radius.xs, alignSelf: 'flex-start' },
  count: { minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  damageChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s1,
    minHeight: 26,
    paddingHorizontal: space.s2,
    borderRadius: radius.xs,
    alignSelf: 'flex-start',
  },
  meter: { height: 6, borderRadius: 3, overflow: 'hidden', flexDirection: 'row' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: space.s2, minHeight: 40, paddingHorizontal: space.s4, borderRadius: radius.full, borderWidth: 1 },
  swatch: { width: 12, height: 12, borderRadius: 3, borderWidth: 1 },
  segmented: { flexDirection: 'row', borderRadius: radius.md, padding: space.s1 },
  thumb: { position: 'absolute', top: space.s1, bottom: space.s1, start: space.s1, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth },
  segment: { flex: 1, flexDirection: 'row', gap: space.s1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.s2 },
  inputWrap: { flexDirection: 'row', alignItems: 'center', gap: space.s2, minHeight: sizes.control, borderRadius: radius.md, paddingHorizontal: space.s3 },
  input: { flex: 1, minHeight: sizes.control - 4, paddingVertical: space.s2 },
  group: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, overflow: 'hidden' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: space.s3, minHeight: 60, paddingHorizontal: space.s4, paddingVertical: space.s3 },
  banner: { flexDirection: 'row', gap: space.s3, padding: space.s3, paddingEnd: space.s2, borderRadius: radius.md, borderWidth: 1, alignItems: 'flex-start' },
  empty: { alignItems: 'center', gap: space.s3, paddingVertical: space.s8, paddingHorizontal: space.s6 },
});
