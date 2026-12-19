'use client';
/**
 * The automatic repair-cost estimate next to the official cost: the range (compact, Western digits, LTR isolate), the
 * most likely value, "Estimate only – confirmed by the cost estimator", an expandable "How it was calculated" with an
 * "Assumed" badge on each input that was not known, and "Use estimate", which only pre-fills the official value (it is
 * saved through the normal record form, and the change log records who set it).
 */
import { useId, useState } from 'react';
import styles from './estimate.module.css';
import { Badge, Icon, Skeleton, button, cx, ui } from '../ui';
import { useI18n } from '@/i18n/react';
import { dataLabel } from '@/i18n/translate';
import { formatMoney, formatNumber, formatPercent, isolate } from '@/i18n/format';
import { Money, MoneyRange } from '../Money';
import type { EstimateInputs, EstimateResult } from '@/lib/estimate';

const factor = (value: number) => `× ${formatNumber(value, { maximumFractionDigits: 3 })}`;

export default function EstimateBox({
  result,
  loading,
  error,
  official,
  source,
  onUse,
  useHint,
}: {
  result: EstimateResult | null;
  loading?: boolean;
  error?: boolean;
  official?: { amount: number; currency: string } | null;
  source?: string;
  onUse?: (amount: number, currency: string) => void;
  useHint?: string;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const estimate = result?.available ? result.estimate : null;
  return (
    <section className={styles.box} aria-labelledby={titleId}>
      <div className={styles.columns}>
        <div className={styles.column}>
          <h3 id={titleId} className={styles.label}>
            <Icon name="coin" />
            {t('estimate.title')}
          </h3>
          {loading ? (
            <>
              <Skeleton width="70%" height={24} />
              <Skeleton width="50%" height={12} />
            </>
          ) : error ? (
            <p className={ui.muted}>{t('estimate.error')}</p>
          ) : !result ? (
            <p className={ui.muted}>{t('estimate.none')}</p>
          ) : !estimate ? (
            <p className={ui.muted}>{t(!result.available && result.missing.includes('area') ? 'estimate.missingArea' : 'estimate.missingDamage')}</p>
          ) : (
            <>
              <p className={styles.range}>
                <MoneyRange low={estimate.low} high={estimate.high} currency={estimate.currency} />
              </p>
              <p className={styles.sub}>{t('estimate.point', { value: isolate(formatMoney(estimate.point, estimate.currency)) })}</p>
            </>
          )}
        </div>
        {official !== undefined && (
          <div className={styles.column}>
            <span className={styles.label}>{t('estimate.official')}</span>
            {official ? (
              <p className={styles.range}>
                <Money amount={official.amount} currency={official.currency} />
              </p>
            ) : (
              <p className={ui.muted}>{t('estimate.noOfficial')}</p>
            )}
          </div>
        )}
      </div>
      {estimate && (
        <>
          <p className={styles.note}>
            <Icon name="info" />
            {t('estimate.note')}
          </p>
          {(estimate.inputs?.placeholder || source) && (
            <div className={styles.meta}>
              {estimate.inputs?.placeholder && <Badge tone="warning">{t('estimate.placeholder')}</Badge>}
              {source && <span className={ui.muted}>{source}</span>}
            </div>
          )}
          {estimate.inputs && <Breakdown inputs={estimate.inputs} />}
          {onUse && (
            <div className={styles.actions}>
              <button
                type="button"
                className={button('secondary', 'sm')}
                onClick={() => onUse(estimate.point, estimate.currency)}
                aria-describedby={`${titleId}-use`}
              >
                <Icon name="check" />
                {t('estimate.use')}
              </button>
              <small id={`${titleId}-use`} className={ui.muted}>
                {useHint ?? t('estimate.useHelp')}
              </small>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Breakdown({ inputs }: { inputs: EstimateInputs }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  const percent = (value: number) => formatPercent(value * 100);
  const rows: { label: string; value: string; assumed?: boolean }[] = [
    { label: t('estimate.area'), value: t('estimate.sqm', { value: formatNumber(Math.round(inputs.area.value), { maximumFractionDigits: 0 }) }) },
    { label: t('estimate.floors'), value: formatNumber(inputs.floors.value, { maximumFractionDigits: 0 }), assumed: inputs.floors.assumed },
    {
      label: t('estimate.damageRatio'),
      value: t('estimate.damageRatioValue', {
        ratio: percent(inputs.damage.ratio),
        low: percent(inputs.damage.ratioLow),
        high: percent(inputs.damage.ratioHigh),
      }),
      assumed: inputs.damage.assumed,
    },
    {
      label: t('estimate.unitCost'),
      value: t('estimate.perSqm', { value: isolate(formatMoney(inputs.unitCost.value, inputs.currency)) }),
      assumed: inputs.unitCost.assumed,
    },
    { label: t('estimate.usage', { use: dataLabel('admin.enum', inputs.usage.use) }), value: factor(inputs.usage.factor), assumed: inputs.usage.assumed },
    { label: t(inputs.heritage.protected ? 'estimate.heritage' : 'estimate.normal'), value: factor(inputs.heritage.factor) },
  ];
  return (
    <div className={styles.breakdown}>
      <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={id} onClick={() => setOpen((value) => !value)}>
        {t('estimate.how')}
        <Icon name="chevronDown" className={styles.chevron} />
      </button>
      {open && (
        <div id={id}>
          <p className={styles.formula}>{t('estimate.formula')}</p>
          <dl className={styles.inputs}>
            {rows.map((row) => (
              <div key={row.label}>
                <dt>
                  {row.label}
                  {row.assumed && <Badge tone="warning">{t('estimate.assumed')}</Badge>}
                </dt>
                <dd>
                  <bdi>{row.value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}
