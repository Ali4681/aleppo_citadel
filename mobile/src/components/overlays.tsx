/**
 * Every popup in the app goes through here: one dialog, one bottom sheet and one toast, themed and translated by the
 * callers, mirrored in Arabic. They replace Alert.alert and ToastAndroid.
 *
 * - dialog(): centred card, icon, title, message, optional details line, 1–3 actions. Promise of the chosen action
 *   id, or null when dismissed (scrim, back button, gesture). Destructive actions use the damage red and Cancel
 *   sits on the safe side (the reading start; last when stacked).
 * - sheet(): bottom sheet for choices (Camera / Gallery) and for explanations with actions (permissions, server).
 * - toast(): status line at the top, 3.5 s (6 s with an action or onPress), with an optional action (Retry); with
 *   onPress the message itself opens what it is about (e.g. an analysed assessment).
 *
 * Accessibility: each overlay is a Modal (its own window on Android; accessibilityViewIsModal on iOS), so focus stays
 * inside; the hardware back button closes it; buttons are at least 48 points; enter 220 ms / exit 150 ms, transform
 * and opacity only, none under reduced motion. Only one dialog or sheet at a time; a new one replaces the old.
 */
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react-native';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, haptic, Icon, IconButton, IconTile, Press, Txt, type IconType, type Tone } from '@/components/ui';
import { useSettings } from '@/lib/settings';
import { elevation, motion, radius, space } from '@/lib/theme';

export type DialogAction = { id: string; label: string; variant?: 'primary' | 'secondary' | 'destructive' | 'cancel' };
export type DialogOptions = {
  title: string;
  message?: string;
  detail?: string | null;
  icon?: IconType;
  tone?: Tone;
  actions: DialogAction[];
  dismissable?: boolean;
};
export type SheetOption = { id: string; label: string; description?: string; icon?: IconType; tone?: Tone };
export type SheetOptions = {
  title: string;
  message?: string;
  icon?: IconType;
  tone?: Tone;
  options?: SheetOption[];
  actions?: DialogAction[];
  cancelLabel?: string;
  content?: (close: (id: string | null) => void) => ReactNode;
};
export type ToastOptions = {
  message: string;
  tone?: 'success' | 'danger' | 'warning' | 'info';
  detail?: string | null;
  action?: { label: string; onPress: () => void };
  onPress?: () => void;
  accessibilityHint?: string;
  icon?: IconType;
};

type OverlayApi = {
  dialog: (options: DialogOptions) => Promise<string | null>;
  sheet: (options: SheetOptions) => Promise<string | null>;
  toast: (options: ToastOptions) => void;
};

const OverlayContext = createContext<OverlayApi | null>(null);

export function useOverlay() {
  const value = useContext(OverlayContext);
  if (!value) throw new Error('useOverlay outside OverlayProvider');
  return value;
}

type Open<T> = { options: T; resolve: (id: string | null) => void; key: number } | null;

export function OverlayProvider({ children }: { children: ReactNode }) {
  const [dialogState, setDialog] = useState<Open<DialogOptions>>(null);
  const [sheetState, setSheet] = useState<Open<SheetOptions>>(null);
  const [toastState, setToast] = useState<(ToastOptions & { key: number }) | null>(null);
  const counter = useRef(0);

  const dialog = useCallback(
    (options: DialogOptions) =>
      new Promise<string | null>((resolve) => {
        setDialog((old) => {
          old?.resolve(null);
          return { options, resolve, key: ++counter.current };
        });
        if (options.tone === 'danger') haptic.warning();
      }),
    [],
  );
  const sheet = useCallback(
    (options: SheetOptions) =>
      new Promise<string | null>((resolve) => {
        setSheet((old) => {
          old?.resolve(null);
          return { options, resolve, key: ++counter.current };
        });
      }),
    [],
  );
  const toast = useCallback((options: ToastOptions) => {
    setToast({ ...options, key: ++counter.current });
    if (options.tone === 'danger') haptic.error();
    else if (options.tone === 'success') haptic.success();
  }, []);

  const api = useMemo(() => ({ dialog, sheet, toast }), [dialog, sheet, toast]);
  return (
    <OverlayContext.Provider value={api}>
      {children}
      {dialogState && (
        <DialogView
          key={dialogState.key}
          options={dialogState.options}
          onClose={(id) => {
            dialogState.resolve(id);
            setDialog((now) => (now?.key === dialogState.key ? null : now));
          }}
        />
      )}
      {sheetState && (
        <SheetView
          key={sheetState.key}
          options={sheetState.options}
          onClose={(id) => {
            sheetState.resolve(id);
            setSheet((now) => (now?.key === sheetState.key ? null : now));
          }}
        />
      )}
      {toastState && <ToastView key={toastState.key} options={toastState} onDone={() => setToast((now) => (now?.key === toastState.key ? null : now))} />}
    </OverlayContext.Provider>
  );
}

/* ---------------- shared enter/exit ---------------- */

function useEnterExit(onClosed: (id: string | null) => void) {
  const reduce = useReducedMotion();
  const progress = useSharedValue(0);
  const closing = useRef(false);
  useEffect(() => {
    progress.set(reduce ? 1 : withTiming(1, { duration: motion.base, easing: Easing.bezier(0.16, 1, 0.3, 1) }));
  }, [progress, reduce]);
  const close = useCallback(
    (id: string | null) => {
      if (closing.current) return;
      closing.current = true;
      const duration = reduce ? 0 : Math.round(motion.base * motion.exitFactor);
      progress.set(withTiming(0, { duration, easing: Easing.bezier(0.7, 0, 0.84, 0) }));
      setTimeout(() => onClosed(id), duration);
    },
    [onClosed, progress, reduce],
  );
  return { progress, close };
}

const TONE_ICON: Record<Tone, IconType> = { neutral: Info, accent: Info, info: Info, success: CircleCheck, warning: TriangleAlert, danger: CircleAlert };

/* ---------------- dialog ---------------- */

function DialogView({ options, onClose }: { options: DialogOptions; onClose: (id: string | null) => void }) {
  const { colors, scheme, rtl, t } = useSettings();
  const { progress, close } = useEnterExit(onClose);
  const scrim = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const card = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: (1 - progress.get()) * 8 }, { scale: 0.97 + progress.get() * 0.03 }],
  }));
  const dismissable = options.dismissable !== false;
  const cancel = options.actions.find((action) => action.variant === 'cancel');
  const stacked = options.actions.length > 2;
  // Row: Cancel at the reading start (safe side), the confirm at the end. Stacked: confirms first, Cancel last.
  const ordered = stacked
    ? [...options.actions.filter((action) => action.variant !== 'cancel'), ...(cancel ? [cancel] : [])]
    : [...(cancel ? [cancel] : []), ...options.actions.filter((action) => action.variant !== 'cancel')];
  const tone = options.tone ?? 'neutral';

  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => {
        if (dismissable) close(cancel?.id ?? null);
      }}
    >
      <View style={[StyleSheet.absoluteFill, styles.center, { direction: rtl ? 'rtl' : 'ltr' }]}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrim]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
            onPress={() => {
              if (dismissable) close(cancel?.id ?? null);
            }}
          />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          accessibilityRole="alert"
          style={[
            styles.dialog,
            elevation('overlay', scheme),
            { backgroundColor: colors.overlay, borderColor: colors.border, borderTopColor: scheme === 'dark' ? colors.highlight : colors.border },
            card,
          ]}
        >
          {options.icon !== undefined || tone !== 'neutral' ? <IconTile icon={options.icon ?? TONE_ICON[tone]} tone={tone} size={48} /> : null}
          <View style={{ gap: space.s2 }}>
            <Txt variant="headline" weight="semibold" accessibilityRole="header">
              {options.title}
            </Txt>
            {options.message ? (
              <Txt variant="body" muted>
                {options.message}
              </Txt>
            ) : null}
            {options.detail ? (
              <Txt variant="caption" subtle ltr selectable>
                {t('common.detailsLine', { detail: options.detail })}
              </Txt>
            ) : null}
          </View>
          <View style={stacked ? { gap: space.s2 } : { flexDirection: 'row', gap: space.s2 }}>
            {ordered.map((action) => (
              <Button
                key={action.id}
                label={action.label}
                variant={
                  action.variant === 'destructive' ? 'destructive' : action.variant === 'cancel' || action.variant === 'secondary' ? 'secondary' : 'primary'
                }
                onPress={() => close(action.id)}
                style={stacked ? undefined : { flex: 1 }}
              />
            ))}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

/* ---------------- sheet ---------------- */

function SheetView({ options, onClose }: { options: SheetOptions; onClose: (id: string | null) => void }) {
  const { colors, scheme, rtl, t } = useSettings();
  const insets = useSafeAreaInsets();
  const { progress, close } = useEnterExit(onClose);
  const scrim = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const panel = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - progress.get()) * 640 }] }));
  const tone = options.tone ?? 'neutral';

  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => close(null)}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end', direction: rtl ? 'rtl' : 'ltr' }]}
      >
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrim]}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={() => close(null)} />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          style={[
            styles.sheet,
            elevation('overlay', scheme),
            { backgroundColor: colors.overlay, borderColor: colors.border, paddingBottom: Math.max(insets.bottom, space.s4) + space.s2 },
            panel,
          ]}
        >
          <View style={[styles.grabber, { backgroundColor: colors.borderStrong }]} />
          <View style={styles.sheetHead}>
            {options.icon && <IconTile icon={options.icon} tone={tone} size={48} />}
            <View style={{ flex: 1, gap: space.s1 }}>
              <Txt variant="headline" weight="semibold" accessibilityRole="header">
                {options.title}
              </Txt>
              {options.message ? (
                <Txt variant="bodySm" muted>
                  {options.message}
                </Txt>
              ) : null}
            </View>
            <IconButton icon={X} label={t('common.close')} onPress={() => close(null)} tone="tonal" size={40} />
          </View>
          {options.content?.(close)}
          {options.options && (
            <View style={{ gap: space.s2 }}>
              {options.options.map((option) => (
                <Press
                  key={option.id}
                  onPress={() => {
                    haptic.tap();
                    close(option.id);
                  }}
                  accessibilityLabel={option.description ? `${option.label}. ${option.description}` : option.label}
                  style={[styles.option, { backgroundColor: colors.surface, borderColor: colors.border }]}
                  pressedStyle={{ backgroundColor: colors.pressed }}
                >
                  {option.icon && <IconTile icon={option.icon} tone={option.tone ?? 'accent'} size={44} />}
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt variant="body" weight="medium">
                      {option.label}
                    </Txt>
                    {option.description ? (
                      <Txt variant="bodySm" muted>
                        {option.description}
                      </Txt>
                    ) : null}
                  </View>
                </Press>
              ))}
            </View>
          )}
          {options.actions && (
            <View style={{ gap: space.s2 }}>
              {options.actions.map((action) => (
                <Button
                  key={action.id}
                  label={action.label}
                  size="lg"
                  variant={
                    action.variant === 'destructive'
                      ? 'destructive'
                      : action.variant === 'cancel'
                        ? 'ghost'
                        : action.variant === 'secondary'
                          ? 'secondary'
                          : 'primary'
                  }
                  onPress={() => close(action.id)}
                />
              ))}
            </View>
          )}
          {options.cancelLabel && <Button variant="ghost" label={options.cancelLabel} onPress={() => close(null)} />}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/* ---------------- toast ---------------- */

function ToastView({ options, onDone }: { options: ToastOptions & { key: number }; onDone: () => void }) {
  const { colors, scheme, rtl, t } = useSettings();
  const insets = useSafeAreaInsets();
  const reduce = useReducedMotion();
  const progress = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ opacity: progress.get(), transform: [{ translateY: (1 - progress.get()) * -12 }] }));
  const hide = useCallback(() => {
    const duration = reduce ? 0 : Math.round(motion.base * motion.exitFactor);
    progress.set(withTiming(0, { duration }));
    setTimeout(onDone, duration);
  }, [onDone, progress, reduce]);
  useEffect(() => {
    progress.set(reduce ? 1 : withTiming(1, { duration: motion.base, easing: Easing.bezier(0.16, 1, 0.3, 1) }));
    const timer = setTimeout(hide, options.action || options.onPress ? 6000 : 3500);
    return () => clearTimeout(timer);
  }, [hide, options.action, options.onPress, progress, reduce]);
  const tone = options.tone ?? 'info';
  const fg = { success: colors.success, danger: colors.danger, warning: colors.warning, info: colors.info }[tone];
  return (
    <View pointerEvents="box-none" style={[styles.toastWrap, { top: insets.top + space.s2, direction: rtl ? 'rtl' : 'ltr' }]}>
      <Animated.View
        accessibilityRole={tone === 'danger' ? 'alert' : 'text'}
        accessibilityLiveRegion="polite"
        style={[styles.toast, elevation('overlay', scheme), { backgroundColor: colors.overlay, borderColor: colors.border }, style]}
      >
        {options.onPress ? (
          <View style={{ flex: 1 }}>
            <Press
              onPress={() => {
                haptic.tap();
                options.onPress!();
                hide();
              }}
              accessibilityLabel={options.message}
              accessibilityHint={options.accessibilityHint}
              scaleTo={0.99}
              style={styles.toastBody}
              pressedStyle={{ opacity: 0.7 }}
            >
              <Icon icon={options.icon ?? TONE_ICON[tone]} size={20} color={fg} />
              <View style={{ flex: 1, gap: 2 }}>
                <Txt variant="bodySm" weight="medium">
                  {options.message}
                </Txt>
                {options.detail ? (
                  <Txt variant="caption" subtle ltr numberOfLines={2}>
                    {t('common.detailsLine', { detail: options.detail })}
                  </Txt>
                ) : null}
              </View>
            </Press>
          </View>
        ) : (
          <>
            <Icon icon={options.icon ?? TONE_ICON[tone]} size={20} color={fg} />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="bodySm" weight="medium">
                {options.message}
              </Txt>
              {options.detail ? (
                <Txt variant="caption" subtle ltr numberOfLines={2}>
                  {t('common.detailsLine', { detail: options.detail })}
                </Txt>
              ) : null}
            </View>
          </>
        )}
        {options.action && (
          <Button
            variant="ghost"
            size="sm"
            label={options.action.label}
            onPress={() => {
              options.action!.onPress();
              hide();
            }}
          />
        )}
        <IconButton icon={X} label={t('common.dismiss')} onPress={hide} size={36} color={colors.muted} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', padding: space.s6 },
  dialog: { width: '100%', maxWidth: 420, borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, padding: space.s6, gap: space.s5 },
  sheet: {
    borderTopStartRadius: radius.xl,
    borderTopEndRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.s4,
    paddingTop: space.s2,
    gap: space.s4,
  },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, opacity: 0.5 },
  sheetHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.s3 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s3,
    minHeight: 64,
    padding: space.s3,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  toastWrap: { position: 'absolute', start: space.s3, end: space.s3, zIndex: 500 },
  toastBody: { flexDirection: 'row', alignItems: 'center', gap: space.s3, minHeight: 48 },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s3,
    minHeight: 56,
    paddingStart: space.s4,
    paddingEnd: space.s1,
    paddingVertical: space.s2,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
