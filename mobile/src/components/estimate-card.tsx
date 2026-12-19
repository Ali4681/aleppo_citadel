/**
 * "Estimated repair cost": the server's range (compact, Western digits, in an LTR isolate), a note that it is an
 * estimate only and the cost estimator confirms the cost, and an expandable "How it was calculated" with each input
 * and an "Assumed" badge on any input that was not known. Offline it says the estimate comes after sync.
 */
import { Calculator, ChevronDown, ChevronUp, CloudOff, Hourglass, Info } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { Badge, Button, Card, Icon, IconTile, Press, Row, Skeleton, Txt } from '@/components/ui';
import { type EstimateInputs, type EstimateResult } from '@/lib/estimate';
import { formatMoney, formatMoneyRange } from '@/lib/money';
import { formatNumber, formatPercent } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import { space } from '@/lib/theme';

export type EstimateState = { kind: 'loading' } | { kind: 'offline' } | { kind: 'waiting' } | { kind: 'failed' } | { kind: 'result'; result: EstimateResult };

export function EstimateCard({ state, onRetry }: { state: EstimateState; onRetry?: () => void }) {
  const { t } = useSettings();
  return (
    <Card>
      <Row gap={space.s3}>
        <IconTile icon={Calculator} tone="accent" size={40} />
        <Txt variant="label" weight="semibold" style={{ flex: 1 }} accessibilityRole="header">
          {t('estimate.title')}
        </Txt>
      </Row>
      <Body state={state} onRetry={onRetry} />
    </Card>
  );
}

function Body({ state, onRetry }: { state: EstimateState; onRetry?: () => void }) {
  const { t, language } = useSettings();
  if (state.kind === 'loading')
    return (
      <View style={{ gap: space.s2 }} accessibilityLabel={t('estimate.calculating')}>
        <Skeleton height={28} width="70%" />
        <Skeleton height={12} width="90%" />
      </View>
    );
  if (state.kind === 'offline' || state.kind === 'waiting')
    return (
      <Row gap={space.s2} align="flex-start">
        <Icon icon={state.kind === 'offline' ? CloudOff : Hourglass} size={18} />
        <Txt variant="bodySm" muted style={{ flex: 1 }}>
          {t(state.kind === 'offline' ? 'estimate.offline' : 'estimate.waiting')}
        </Txt>
      </Row>
    );
  if (state.kind === 'failed')
    return (
      <View style={{ gap: space.s2 }}>
        <Txt variant="bodySm" muted>
          {t('estimate.failed')}
        </Txt>
        {onRetry && (
          <View style={{ alignItems: 'flex-start' }}>
            <Button variant="secondary" size="sm" label={t('common.retry')} onPress={onRetry} />
          </View>
        )}
      </View>
    );
  const { result } = state;
  if (!result.available)
    return (
      <Txt variant="bodySm" muted>
        {t(result.missing.includes('area') ? 'estimate.noArea' : 'estimate.noDamage')}
      </Txt>
    );
  const { estimate } = result;
  return (
    <View style={{ gap: space.s2 }}>
      <Txt variant="title" tabular>
        {formatMoneyRange(estimate.low, estimate.high, estimate.currency, language)}
      </Txt>
      <Txt variant="caption" muted>
        {t('estimate.point', { value: formatMoney(estimate.point, estimate.currency, language) })}
      </Txt>
      <Row gap={space.s2} align="flex-start">
        <Icon icon={Info} size={16} />
        <Txt variant="caption" muted style={{ flex: 1 }}>
          {t('estimate.note')}
        </Txt>
      </Row>
      {estimate.inputs?.placeholder && <Badge tone="warning" size="sm" label={t('estimate.placeholder')} />}
      {estimate.inputs && <Breakdown inputs={estimate.inputs} />}
    </View>
  );
}

function Breakdown({ inputs }: { inputs: EstimateInputs }) {
  const { t, language, colors } = useSettings();
  const [open, setOpen] = useState(false);
  const factor = (value: number) => `× ${formatNumber(value, 2).replace(/\.?0+$/, '')}`;
  const rows: { label: string; value: string; assumed?: boolean }[] = [
    { label: t('estimate.area'), value: t('estimate.sqm', { value: formatNumber(Math.round(inputs.area.value)) }) },
    { label: t('estimate.floors'), value: formatNumber(inputs.floors.value), assumed: inputs.floors.assumed },
    {
      label: t('estimate.damageRatio'),
      value: `${formatPercent(inputs.damage.ratio * 100)} (${formatPercent(inputs.damage.ratioLow * 100)}–${formatPercent(inputs.damage.ratioHigh * 100)})`,
      assumed: inputs.damage.assumed,
    },
    {
      label: t('estimate.unitCost'),
      value: t('estimate.perSqm', { value: formatMoney(inputs.unitCost.value, inputs.currency, language) }),
      assumed: inputs.unitCost.assumed,
    },
    { label: t('estimate.usage', { use: t(`enum.${inputs.usage.use}` as 'enum.OTHER') }), value: factor(inputs.usage.factor), assumed: inputs.usage.assumed },
    { label: t(inputs.heritage.protected ? 'estimate.heritage' : 'estimate.normal'), value: factor(inputs.heritage.factor) },
  ];
  return (
    <View style={{ gap: space.s1 }}>
      <Press
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityState={{ selected: open }}
        scaleTo={1}
        style={{ flexDirection: 'row', alignItems: 'center', gap: space.s2, minHeight: 44 }}
      >
        <Txt variant="bodySm" weight="medium" color={colors.accentText} style={{ flex: 1 }}>
          {t('estimate.how')}
        </Txt>
        <Icon icon={open ? ChevronUp : ChevronDown} size={18} color={colors.accentText} />
      </Press>
      {open && (
        <View style={{ gap: space.s1 }}>
          <Txt variant="caption" muted>
            {t('estimate.formula')}
          </Txt>
          {rows.map((row) => (
            <Row key={row.label} style={{ justifyContent: 'space-between', minHeight: 36 }} gap={space.s3}>
              <Row gap={space.s2} style={{ flexShrink: 1 }}>
                <Txt variant="bodySm" muted style={{ flexShrink: 1 }}>
                  {row.label}
                </Txt>
                {row.assumed && <Badge tone="warning" size="sm" label={t('estimate.assumed')} />}
              </Row>
              <Txt variant="bodySm" weight="medium" tabular>{`⁨${row.value}⁩`}</Txt>
            </Row>
          ))}
        </View>
      )}
    </View>
  );
}
