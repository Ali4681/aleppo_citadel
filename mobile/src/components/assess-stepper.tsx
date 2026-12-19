/** The assessment's step indicator (moved out of app/assess/[buildingId].tsx so it can be tested on its own). */
import { Check, CloudCheck, Loader } from 'lucide-react-native';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon, Row, Txt } from '@/components/ui';
import { useSettings } from '@/lib/settings';
import { space } from '@/lib/theme';

export const STEPS = ['photos', 'ai', 'damage', 'review'] as const;

/** Numbered steps in the reading direction, the current one in olive, done ones ticked; autosave state at the end. */
export const Stepper = memo(function Stepper({ index, saveState }: { index: number; saveState: 'idle' | 'saving' | 'saved' }) {
  const { t, colors } = useSettings();
  return (
    <View
      style={[styles.stepper, { borderBottomColor: colors.border }]}
      accessibilityLabel={`${t('assess.stepOf', { step: index + 1, total: STEPS.length })}: ${t(`assess.steps.${STEPS[index]}`)}`}
    >
      <Row gap={space.s1}>
        {STEPS.map((step, position) => {
          const done = position < index,
            current = position === index;
          return (
            <View key={step} style={[styles.stepItem, { flex: current ? 2.2 : 1 }]}>
              <View
                style={[
                  styles.stepDot,
                  { backgroundColor: done || current ? colors.accent : colors.raised, borderColor: done || current ? colors.accent : colors.border },
                ]}
              >
                {done ? (
                  <Check size={14} color={colors.onAccent} strokeWidth={2.5} />
                ) : (
                  <Txt variant="caption" weight="semibold" color={current ? colors.onAccent : colors.muted} tabular>
                    {String(position + 1)}
                  </Txt>
                )}
              </View>
              {current && (
                <Txt variant="caption" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {t(`assess.steps.${step}`)}
                </Txt>
              )}
              {position < STEPS.length - 1 && <View style={[styles.stepLine, { backgroundColor: done ? colors.accent : colors.border }]} />}
            </View>
          );
        })}
      </Row>
      <Row gap={space.s1} style={{ justifyContent: 'space-between' }}>
        <Txt variant="caption" muted>
          {t('assess.stepOf', { step: index + 1, total: STEPS.length })}
        </Txt>
        {saveState !== 'idle' && (
          <Row gap={space.s1}>
            <Icon icon={saveState === 'saving' ? Loader : CloudCheck} size={14} color={saveState === 'saving' ? colors.muted : colors.success} />
            <Txt variant="caption" muted>
              {t(saveState === 'saving' ? 'assess.autosaving' : 'assess.autosaved')}
            </Txt>
          </Row>
        )}
      </Row>
    </View>
  );
});

const styles = StyleSheet.create({
  stepper: { paddingHorizontal: space.s4, paddingTop: space.s2, paddingBottom: space.s3, gap: space.s2, borderBottomWidth: StyleSheet.hairlineWidth },
  stepItem: { flexDirection: 'row', alignItems: 'center', gap: space.s2 },
  stepDot: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  stepLine: { flex: 1, height: 2, borderRadius: 1, minWidth: 8 },
});
