'use client';
/**
 * Money on the console, always through formatMoney (src/i18n/format.ts). Each amount sits in its own <bdi> (direction
 * from its content: "3,323 $" stays left-to-right, "1.24 مليون $" reads right-to-left), so the symbol and digits never
 * flip. A range is two isolated amounts with "–" between them as plain text, in the page direction.
 */
import styles from './money.module.css';
import { cx } from './ui';
import { formatMoney } from '@/i18n/format';

/** `compact` only in tight spaces (KPI cards); from 1,000,000 up it shortens, with the full value as the tooltip. */
export function Money({ amount, currency, compact, className }: { amount: number | string; currency: string; compact?: boolean; className?: string }) {
  const text = formatMoney(amount, currency, { compact });
  const full = compact ? formatMoney(amount, currency) : undefined;
  return (
    <bdi className={cx(styles.amount, className)} title={full && full !== text ? full : undefined}>
      {text}
    </bdi>
  );
}

export function MoneyRange({
  low,
  high,
  currency,
  compact,
  className,
}: {
  low: number;
  high: number;
  currency: string;
  compact?: boolean;
  className?: string;
}) {
  return (
    <span className={cx(styles.range, className)}>
      <Money amount={low} currency={currency} compact={compact} /> – <Money amount={high} currency={currency} compact={compact} />
    </span>
  );
}
