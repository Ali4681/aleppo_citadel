/** Photos (camera or gallery, resized and compressed before anything is stored or sent) and the GPS fix. */
import * as Crypto from 'expo-crypto';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { addPhoto, keepPhotoFile } from './store';

/** Long side in pixels and JPEG quality: about 300–600 KB per photo, enough for the model and the reviewer. */
const MAX_SIDE = 1600;
const QUALITY = 0.7;

export type PickResult = { added: number } | { denied: true } | { failed: true };

async function processAndKeep(assessmentLocalId: string, asset: ImagePicker.ImagePickerAsset) {
  const longSide = Math.max(asset.width || MAX_SIDE, asset.height || MAX_SIDE);
  const context = ImageManipulator.manipulate(asset.uri);
  if (longSide > MAX_SIDE) context.resize(asset.width >= asset.height ? { width: MAX_SIDE } : { height: MAX_SIDE });
  const rendered = await context.renderAsync();
  const result = await rendered.saveAsync({ compress: QUALITY, format: SaveFormat.JPEG });
  const localId = Crypto.randomUUID();
  const uri = await keepPhotoFile(result.uri, assessmentLocalId, localId);
  await addPhoto(assessmentLocalId, { localId, uri, width: result.width, height: result.height });
}

export async function takePhoto(assessmentLocalId: string): Promise<PickResult> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) return { denied: true };
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1, exif: false });
  if (result.canceled || !result.assets?.length) return { added: 0 };
  try {
    await processAndKeep(assessmentLocalId, result.assets[0]);
    return { added: 1 };
  } catch {
    return { failed: true };
  }
}

export async function pickPhotos(assessmentLocalId: string, limit: number): Promise<PickResult> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) return { denied: true };
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: limit,
    quality: 1,
    exif: false,
  });
  if (result.canceled || !result.assets?.length) return { added: 0 };
  let added = 0;
  try {
    for (const asset of result.assets.slice(0, limit)) {
      await processAndKeep(assessmentLocalId, asset);
      added += 1;
    }
  } catch {
    return added ? { added } : { failed: true };
  }
  return { added };
}

export type Fix = { latitude: number; longitude: number; accuracy: number | null; capturedAt: string };

/** The current position (or the last known one), or null when location is off or refused. Never throws. */
export async function currentFix(timeoutMs = 12_000): Promise<Fix | null> {
  try {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) return null;
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
    const position =
      (await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), timeout])) ??
      (await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 }));
    if (!position) return null;
    return {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracy: position.coords.accuracy ?? null,
      capturedAt: new Date(position.timestamp).toISOString(),
    };
  } catch {
    return null;
  }
}

/** A position for sorting by distance, without asking twice: null if not granted yet or unavailable. */
export async function quickPosition(): Promise<{ latitude: number; longitude: number } | null> {
  try {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 });
    if (last) return last.coords;
    const now = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return now.coords;
  } catch {
    return null;
  }
}

/** Metres between two points (haversine). */
export function distance(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = Math.PI / 180,
    r = 6_371_000;
  const dLat = (b.latitude - a.latitude) * rad,
    dLng = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}
