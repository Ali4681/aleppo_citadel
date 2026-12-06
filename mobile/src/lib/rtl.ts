/**
 * Right to left, in two layers that always agree:
 *
 * 1. Native: I18nManager.allowRTL(true) + forceRTL(language === 'ar'), applied by reloading the app
 *    (reloadAppAsync from `expo`). Native RTL also mirrors what styles cannot reach: text inputs, horizontal
 *    scrolling, the system back gesture. app.json enables it through the expo-localization plugin (supportsRTL).
 * 2. Layout: every screen root, dialog and sheet sets `direction` from the language, and every style uses
 *    start/end (never left/right), including textAlign 'start'. Yoga and the text layout of both platforms resolve
 *    those against that direction, so the layout is right to left even when the native flag is not applied.
 *
 * Expo Go resets the native RTL preference when it opens a project (Expo docs, Localization guide), so in Expo Go
 * layer 2 is what makes Arabic start from the right; in a development or store build both layers apply. The
 * Diagnostics section shows whether native RTL is on.
 */
import { reloadAppAsync } from 'expo';
import { I18nManager } from 'react-native';
import { kvGet, kvSet } from './db';

export const nativeRTL = () => I18nManager.isRTL;

const GUARD = 'rtl.bootReload';
type Guard = { want: boolean; at: number; failed?: boolean };

function setNative(rtl: boolean) {
  I18nManager.allowRTL(true);
  I18nManager.forceRTL(rtl);
  I18nManager.swapLeftAndRightInRTL(true);
}

/**
 * At start: when the native direction differs from the language, set it and reload once. If the reload did not
 * apply it (Expo Go), remember that and stop reloading at start; the layout layer already handles the direction.
 * Never loops: one attempt, then a flag.
 */
export async function syncNativeDirectionAtBoot(rtl: boolean) {
  setNative(rtl);
  if (I18nManager.isRTL === rtl) return;
  const guard = await kvGet<Guard>(GUARD).catch(() => null);
  if (guard?.want === rtl && guard.failed) return;
  if (guard?.want === rtl && Date.now() - guard.at < 60_000) {
    await kvSet(GUARD, { ...guard, failed: true }).catch(() => undefined);
    return;
  }
  await kvSet(GUARD, { want: rtl, at: Date.now() } satisfies Guard).catch(() => undefined);
  await reloadAppAsync('Apply text direction').catch(() => undefined);
}

/** After the user switched the language (already saved): apply the direction and reload so it applies everywhere. */
export async function applyDirectionAndReload(rtl: boolean) {
  setNative(rtl);
  await kvSet(GUARD, { want: rtl, at: Date.now() } satisfies Guard).catch(() => undefined);
  await reloadAppAsync('Language changed').catch(() => undefined);
}
