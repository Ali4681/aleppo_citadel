/**
 * Full-screen photo viewer: one photo at a time, previous / next (chevrons mirrored in Arabic, "previous" at the
 * reading start), "Photo 2 of 5", the model's result for the photo and its heatmap overlay toggle when the server
 * rendered one (opacity slider and legend under the photo while it is on). A Modal with its own `direction`, closed by
 * the X or the back button.
 */
import { Image } from 'expo-image';
import { ChevronLeft, ChevronRight, Flame, X } from 'lucide-react-native';
import { Modal, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HeatmapLayer, HeatmapTuning, useHeatmap } from '@/components/heatmap';
import { IconButton, Row, Txt } from '@/components/ui';
import { apiUrl } from '@/lib/api';
import { AI_CLASSES, type AiClass } from '@/lib/damage';
import { formatPercent } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import type { LocalPhoto } from '@/lib/store';
import { DAMAGE_COLORS, MEDIA, radius, space } from '@/lib/theme';

export const photoSource = (photo: LocalPhoto) => ({ uri: photo.remote ? apiUrl(photo.uri) : photo.uri });

export function PhotoViewer({
  photos,
  index,
  onIndex,
  onClose,
  onStale,
}: {
  photos: LocalPhoto[];
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** A link failed (expired): fetch fresh ones. */ onStale?: () => void;
}) {
  const { t, rtl } = useSettings();
  const insets = useSafeAreaInsets();
  const { on: heatmap, setOn: setHeatmap } = useHeatmap();
  if (index == null || !photos[index]) return null;
  const photo = photos[index];
  const label = photo.ai && (AI_CLASSES as readonly string[]).includes(photo.ai.label) ? t(`damage.ai.${photo.ai.label as AiClass}`) : null;
  const go = (next: number) => onIndex(next);
  const close = () => onClose();

  return (
    <Modal visible animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <View
        style={[styles.stage, { direction: rtl ? 'rtl' : 'ltr', paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, space.s3) }]}
        accessibilityViewIsModal
      >
        <Row style={styles.bar}>
          <IconButton icon={X} tone="overlay" label={t('detail.closePhoto')} onPress={close} />
          <Txt variant="label" weight="semibold" color={MEDIA.on} align="center" style={{ flex: 1 }} tabular>
            {t('detail.photoOf', { index: index + 1, total: photos.length })}
          </Txt>
          {photo.heatmapUrl ? (
            <IconButton
              icon={Flame}
              tone="overlay"
              label={t(heatmap ? 'assess.heatmapHide' : 'assess.heatmapOn')}
              color={heatmap ? DAMAGE_COLORS[0] : MEDIA.on}
              onPress={() => setHeatmap(!heatmap)}
            />
          ) : (
            <View style={{ width: 48 }} />
          )}
        </Row>
        <View style={{ flex: 1 }}>
          <Image
            source={photoSource(photo)}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            transition={120}
            accessibilityLabel={t('assess.aiPerPhoto', { index: index + 1 })}
            onError={onStale}
          />
          {/* Same box and contentFit as the photo; the overlay has the photo's pixel size, so they line up. */}
          <HeatmapLayer url={photo.heatmapUrl} fit="contain" onExpired={onStale} />
        </View>
        {heatmap && photo.heatmapUrl ? (
          <View style={styles.heatPanel}>
            <HeatmapTuning media />
          </View>
        ) : null}
        <Row style={styles.bar}>
          <IconButton icon={ChevronLeft} mirror tone="overlay" label={t('detail.prevPhoto')} onPress={() => go(index - 1)} disabled={index === 0} />
          <View style={{ flex: 1, alignItems: 'center' }}>
            {label ? (
              <Txt variant="bodySm" weight="medium" color={MEDIA.on} align="center">{`${label} · ${formatPercent((photo.ai?.confidence ?? 0) * 100)}`}</Txt>
            ) : (
              <Txt variant="bodySm" color={MEDIA.on} align="center">
                {t('assess.notAnalysed')}
              </Txt>
            )}
          </View>
          <IconButton
            icon={ChevronRight}
            mirror
            tone="overlay"
            label={t('detail.nextPhoto')}
            onPress={() => go(index + 1)}
            disabled={index >= photos.length - 1}
          />
        </Row>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: MEDIA.stage, gap: space.s2 },
  bar: { paddingHorizontal: space.s3, gap: space.s2, minHeight: 56 },
  heatPanel: { marginHorizontal: space.s4, padding: space.s3, borderRadius: radius.md, backgroundColor: MEDIA.scrim },
});
