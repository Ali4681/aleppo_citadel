/**
 * Before the phone asks for the camera, the photo library or location, the app explains why in its own sheet (in the
 * current language). Only after "Continue" does the existing capture code run (lib/capture.ts asks the system, as
 * before). When access was refused for good, a sheet offers "Open settings" instead.
 *
 * Location is asked in two places. For sorting Buildings the explanation shows once per app session; at the start
 * of an assessment (its GPS fix is assessment data) it shows every time access can still be asked. A refusal for good
 * is never nagged about with a popup there (those screens show an inline "Open settings" instead).
 */
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { Camera, Images, MapPin } from 'lucide-react-native';
import { useCallback } from 'react';
import { Linking } from 'react-native';
import { useOverlay } from '@/components/overlays';
import { useSettings } from '@/lib/settings';

export type PermissionKind = 'camera' | 'gallery' | 'location';
const ICONS = { camera: Camera, gallery: Images, location: MapPin } as const;
let sortingExplained = false;

async function status(kind: PermissionKind) {
  if (kind === 'camera') return ImagePicker.getCameraPermissionsAsync();
  if (kind === 'gallery') return ImagePicker.getMediaLibraryPermissionsAsync();
  return Location.getForegroundPermissionsAsync();
}

/** Whether location is refused for good (screens show "Open settings" inline then). */
export async function locationBlocked() {
  try {
    const current = await Location.getForegroundPermissionsAsync();
    return !current.granted && !current.canAskAgain;
  } catch {
    return false;
  }
}

export const openSystemSettings = () => {
  void Linking.openSettings().catch(() => undefined);
};

export function usePermissionGate() {
  const { sheet } = useOverlay();
  const { t } = useSettings();

  /** true: go ahead and call the capture function (it asks the system if needed). */
  return useCallback(
    async (kind: PermissionKind, options: { oncePerSession?: boolean } = {}): Promise<boolean> => {
      let current: Awaited<ReturnType<typeof status>>;
      try {
        current = await status(kind);
      } catch {
        return true;
      }
      if (current.granted) return true;
      if (current.canAskAgain) {
        if (options.oncePerSession) {
          if (sortingExplained) return false;
          sortingExplained = true;
        }
        const choice = await sheet({
          icon: ICONS[kind],
          tone: 'accent',
          title: t(`permissions.${kind}.title`),
          message: t(`permissions.${kind}.body`),
          actions: [
            { id: 'continue', label: t('permissions.continue'), variant: 'primary' },
            { id: 'later', label: t('common.notNow'), variant: 'cancel' },
          ],
        });
        return choice === 'continue';
      }
      if (kind === 'location') return false;
      const choice = await sheet({
        icon: ICONS[kind],
        tone: 'warning',
        title: t(`permissions.${kind}.deniedTitle`),
        message: t(`permissions.${kind}.deniedBody`),
        actions: [
          { id: 'settings', label: t('common.openSettings'), variant: 'primary' },
          { id: 'later', label: t('common.notNow'), variant: 'cancel' },
        ],
      });
      if (choice === 'settings') openSystemSettings();
      return false;
    },
    [sheet, t],
  );
}
