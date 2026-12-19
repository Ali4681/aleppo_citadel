/**
 * The damage model's suggestion, designed around what it is good at (test: accuracy 72.9 %, F1 severe 84.6 %,
 * partial 43.1 %): the headline is "Severe" / "Not severe" with P(severe) as a ring; the most likely of the three
 * classes and the three probabilities are secondary. Below the confidence threshold it says "Needs engineer
 * judgement" and nothing is pre-selected. It is always labelled as a suggestion. The photos can show the model's
 * heatmap (components/heatmap: one switch, opacity, legend).
 */
import { Image } from 'expo-image';
import { BadgeCheck, HardHat, Hourglass, Info, Sparkles } from 'lucide-react-native';
import { memo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { HeatmapControls, HeatmapLayer } from '@/components/heatmap';
import { Badge, Banner, Card, Row, Txt } from '@/components/ui';
import { apiUrl } from '@/lib/api';
import { AI_CLASSES, DEFAULT_THRESHOLD, type AiClass, type Suggestion } from '@/lib/damage';
import { formatPercent } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import type { LocalPhoto } from '@/lib/store';
import { refreshPhotoLinks } from '@/lib/sync';
import { DAMAGE_COLORS, MEDIA, radius, space } from '@/lib/theme';

const pct = (value: number) => formatPercent(value * 100);

type T = ReturnType<typeof useSettings>['t'];
/** The result in a few words: "Severe 85%" (P(severe)), "Not severe", or "Needs engineer judgement" when not confident. */
export function aiSummary(suggestion: Suggestion, t: T) {
  if (!suggestion.confident) return t('assess.needsJudgement');
  return suggestion.label === 'severe' ? t('assess.aiChipSevere', { value: pct(suggestion.severeProbability) }) : t('assess.notSevere');
}

/** The AI result as a chip on list cards; `waiting` while the photos have not reached the server yet. */
export function AiChip({ suggestion, waiting }: { suggestion: Suggestion | null; waiting?: boolean }) {
  const { t } = useSettings();
  if (!suggestion) return waiting ? <Badge icon={Hourglass} label={t('assess.aiWaiting')} /> : null;
  const tone = !suggestion.confident ? 'warning' : suggestion.label === 'severe' ? 'danger' : 'neutral';
  return <Badge tone={tone} icon={suggestion.confident ? Sparkles : HardHat} label={aiSummary(suggestion, t)} />;
}

/** P(severe) as a ring, filled in the damage red from the top in the reading direction. */
function Ring({ value, size = 104 }: { value: number; size?: number }) {
  const { colors, rtl } = useSettings();
  const stroke = 10;
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;
  return (
    <View
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
    >
      <Svg width={size} height={size} style={[StyleSheet.absoluteFill, { transform: [{ rotate: '-90deg' }, { scaleY: rtl ? -1 : 1 }] }]}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.sunken} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={DAMAGE_COLORS[2]}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${length} ${length}`}
          strokeDashoffset={length * (1 - Math.max(0.005, Math.min(1, value)))}
        />
      </Svg>
      <Txt variant="title" tabular align="center">
        {pct(value)}
      </Txt>
    </View>
  );
}

export const SuggestionCard = memo(function SuggestionCard({
  suggestion,
  threshold,
  compact,
}: {
  suggestion: Suggestion;
  threshold?: number;
  compact?: boolean;
}) {
  const { colors, t } = useSettings();
  const severe = suggestion.label === 'severe';
  const barColor = (name: AiClass) => (name === 'severe' ? DAMAGE_COLORS[3] : name === 'partial' ? DAMAGE_COLORS[1] : colors.borderStrong);
  return (
    <Card style={severe ? { borderColor: DAMAGE_COLORS[2], borderWidth: 1.5 } : undefined}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Row gap={space.s1}>
          <Sparkles size={16} color={colors.muted} strokeWidth={1.75} />
          <Txt variant="label" muted>
            {t('assess.aiSuggested')}
          </Txt>
        </Row>
        {suggestion.confident ? (
          <Badge tone="success" icon={BadgeCheck} label={t('assess.confident')} />
        ) : (
          <Badge tone="warning" icon={HardHat} label={t('assess.needsJudgement')} />
        )}
      </Row>

      <Row gap={space.s4}>
        <Ring value={suggestion.severeProbability} size={compact ? 84 : 104} />
        <View style={{ flex: 1, gap: space.s1 }}>
          <Txt variant={compact ? 'headline' : 'title'} color={severe ? DAMAGE_COLORS[2] : colors.text} weight="semibold">
            {t(severe ? 'assess.severe' : 'assess.notSevere')}
          </Txt>
          <Txt variant="bodySm" muted>
            {t('assess.severeProbabilityShort')}
          </Txt>
          <Txt variant="bodySm">{t('assess.mostLikely', { label: t(`damage.ai.${suggestion.label}`), value: pct(suggestion.confidence) })}</Txt>
        </View>
      </Row>

      {!compact && (
        <View accessibilityLabel={t('assess.probabilities')} style={{ gap: space.s2 }}>
          {AI_CLASSES.map((name) => (
            <View key={name} style={{ gap: space.s1 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt variant="caption" weight={name === suggestion.label ? 'semibold' : 'regular'} muted={name !== suggestion.label}>
                  {t(`damage.ai.${name}`)}
                </Txt>
                <Txt variant="caption" weight={name === suggestion.label ? 'semibold' : 'regular'} tabular>
                  {pct(suggestion.probabilities[name])}
                </Txt>
              </Row>
              <View style={[styles.track, { backgroundColor: colors.sunken }]}>
                <View style={[styles.fill, { width: `${Math.max(1, Math.round(suggestion.probabilities[name] * 100))}%`, backgroundColor: barColor(name) }]} />
              </View>
            </View>
          ))}
        </View>
      )}

      {!suggestion.confident && (
        <Banner tone="warning" icon={HardHat}>
          {t('assess.needsJudgementBody', { value: pct(suggestion.confidence), threshold: pct(threshold ?? DEFAULT_THRESHOLD) })}
        </Banner>
      )}
      <Row gap={space.s2} align="flex-start">
        <Info size={14} color={colors.muted} strokeWidth={1.75} style={{ marginTop: 2 }} />
        <Txt variant="caption" muted style={{ flex: 1 }}>
          {t('assess.suggestionOnly')}
          {suggestion.photos > 1 ? ` ${t('assess.aiFrom', { count: suggestion.photos })}.` : ''}
        </Txt>
      </Row>
      {suggestion.modelVersion && !compact ? (
        <Txt variant="caption" subtle ltr>
          {suggestion.modelVersion}
        </Txt>
      ) : null}
    </Card>
  );
});

/** The photos, each with its own result and heatmap toggle (only when the server rendered one). */
export const PhotoResults = memo(function PhotoResults({ photos }: { photos: LocalPhoto[] }) {
  const { t } = useSettings();
  const visible = photos.filter((photo) => !photo.deleted);
  const anyHeatmap = visible.some((photo) => photo.heatmapUrl);
  if (!visible.length) return null;
  return (
    <View style={{ gap: space.s3 }}>
      <Txt variant="headline">{t('assess.photoResults')}</Txt>
      <HeatmapControls available={anyHeatmap} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s3 }}>
        {visible.map((photo, index) => (
          <PhotoResult key={photo.localId} photo={photo} index={index} />
        ))}
      </ScrollView>
    </View>
  );
});

function PhotoResult({ photo, index }: { photo: LocalPhoto; index: number }) {
  const { colors, t } = useSettings();
  const label = photo.ai ? t(`damage.ai.${(AI_CLASSES as readonly string[]).includes(photo.ai.label) ? (photo.ai.label as AiClass) : 'partial'}`) : null;
  return (
    <View style={{ width: 156, gap: space.s2 }}>
      <View style={[styles.photo, { borderColor: colors.border, backgroundColor: colors.sunken }]}>
        <Image
          source={{ uri: photo.remote ? apiUrl(photo.uri) : photo.uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessibilityLabel={t('assess.aiPerPhoto', { index: index + 1 })}
        />
        {/* Same box, same contentFit as the photo: the overlay has the photo's pixel size, so it lines up exactly. */}
        <HeatmapLayer
          url={photo.heatmapUrl}
          fit="cover"
          onExpired={() => {
            void refreshPhotoLinks(photo.assessmentLocalId).catch(() => undefined);
          }}
        />
        <View style={[styles.index, { backgroundColor: MEDIA.scrim }]}>
          <Txt variant="caption" weight="semibold" color={MEDIA.on} tabular>
            {String(index + 1)}
          </Txt>
        </View>
      </View>
      {label ? (
        <Row gap={space.s1}>
          <Txt variant="caption" weight="medium" numberOfLines={1} style={{ flexShrink: 1 }}>
            {label}
          </Txt>
          <Txt variant="caption" muted tabular>
            {pct(photo.ai?.confidence ?? 0)}
          </Txt>
        </Row>
      ) : (
        <Txt variant="caption" muted>
          {t('assess.notAnalysed')}
        </Txt>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 8, borderRadius: 4, overflow: 'hidden', flexDirection: 'row' },
  fill: { height: '100%', borderRadius: 4 },
  photo: { width: 156, height: 156, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  index: {
    position: 'absolute',
    top: space.s2,
    start: space.s2,
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.s1,
  },
});
