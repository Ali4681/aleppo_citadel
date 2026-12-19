'use client';
/**
 * Settings → Repair cost estimate (settings.manage or costs.edit): the currency, unit cost per m², a factor for each
 * building use and the heritage factor the automatic estimate uses. Values are checked as they are typed (the API
 * checks them again); a save makes a new version. Estimates already stored keep the version they were computed with.
 * The seeded values are placeholders and say so until someone saves real ones.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import styles from '../access/settings-form.module.css';
import settings from '../access/settings.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, Skeleton, button, ui } from '../ui';
import { Select } from '../Select';
import { SettingsSection } from '../access/SettingsSection';
import { useI18n } from '@/i18n/react';
import { dataLabel } from '@/i18n/translate';
import { formatDateTime, formatNumber, parseLocalizedNumber, toLatinDigits } from '@/i18n/format';
import { BUILDING_USES, ESTIMATE_LIMITS, type EstimateConfig } from '@/lib/estimate';

const CURRENCIES = ['USD', 'SYP', 'EUR', 'TRY'];
type Draft = { currency: string; unitCost: string; heritage: string; normal: string; usage: Record<string, string> };
const toDraft = (config: EstimateConfig): Draft => ({
  currency: config.currency,
  unitCost: String(config.unitCostPerSqm),
  heritage: String(config.heritageFactor),
  normal: String(config.normalFactor),
  usage: Object.fromEntries(BUILDING_USES.map((use) => [use, String(config.usageFactors[use] ?? 1)])),
});

export default function EstimateSettings({ request, notify }: Pick<PageProps, 'request' | 'notify'>) {
  const { t } = useI18n();
  const [config, setConfig] = useState<EstimateConfig | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const adopt = useCallback((next: EstimateConfig) => {
    setConfig(next);
    setDraft(toDraft(next));
  }, []);
  const load = useCallback(() => {
    request<EstimateConfig>('/cost-estimates/config')
      .then(adopt)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : t('admin.error.server')));
  }, [adopt, request, t]);
  useEffect(() => {
    load();
  }, [load]);

  const number = (raw: string) => (raw.trim() === '' ? Number.NaN : parseLocalizedNumber(raw));
  const bad = (raw: string, limits: { min: number; max: number }) => {
    const value = number(raw);
    return !Number.isFinite(value) || value < limits.min || value > limits.max;
  };
  const rangeText = (limits: { min: number; max: number }) => t('estimate.settings.range', { min: formatNumber(limits.min), max: formatNumber(limits.max) });
  const invalid = draft
    ? bad(draft.unitCost, ESTIMATE_LIMITS.unitCost) ||
      bad(draft.heritage, ESTIMATE_LIMITS.factor) ||
      bad(draft.normal, ESTIMATE_LIMITS.factor) ||
      BUILDING_USES.some((use) => bad(draft.usage[use] ?? '', ESTIMATE_LIMITS.factor))
    : true;
  const dirty =
    Boolean(config && draft) &&
    JSON.stringify(toDraft(config!)) !==
      JSON.stringify({
        ...draft!,
        unitCost: String(number(draft!.unitCost)),
        heritage: String(number(draft!.heritage)),
        normal: String(number(draft!.normal)),
        usage: Object.fromEntries(BUILDING_USES.map((use) => [use, String(number(draft!.usage[use] ?? ''))])),
      });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    if (invalid) {
      setError(t('estimate.settings.fixErrors'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = {
        currency: draft.currency,
        unitCostPerSqm: number(draft.unitCost),
        heritageFactor: number(draft.heritage),
        normalFactor: number(draft.normal),
        usageFactors: Object.fromEntries(BUILDING_USES.map((use) => [use, number(draft.usage[use] ?? '')])),
      };
      const saved = await request<EstimateConfig>('/cost-estimates/config', { method: 'PATCH', body: JSON.stringify(body) });
      adopt(saved);
      notify(t('estimate.settings.saved', { version: saved.version }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.save'));
    } finally {
      setBusy(false);
    }
  };

  const field = (id: string, label: string, raw: string, limits: { min: number; max: number }, onChange: (value: string) => void, help?: string) => {
    const wrong = bad(raw, limits);
    return (
      <div key={id} className={ui.field}>
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          className={ui.input}
          dir="ltr"
          inputMode="decimal"
          value={raw}
          aria-invalid={wrong || undefined}
          aria-describedby={`${id}-help`}
          onChange={(event) => onChange(toLatinDigits(event.target.value))}
        />
        <small id={`${id}-help`} data-error={wrong ? '' : undefined}>
          {wrong ? rangeText(limits) : (help ?? '')}
        </small>
      </div>
    );
  };

  return (
    <SettingsSection
      id="settings-estimate"
      title={t('estimate.settings.title')}
      description={t('estimate.settings.description')}
      aside={
        config && (
          <>
            {config.placeholder && <Badge tone="warning">{t('estimate.settings.placeholderBadge')}</Badge>}
            <p className={settings.count}>
              {config.updatedAt && config.updatedBy
                ? t('estimate.settings.changed', { version: config.version, name: config.updatedBy, date: formatDateTime(config.updatedAt) })
                : t('estimate.settings.seeded', { version: config.version })}
            </p>
          </>
        )
      }
    >
      {!config || !draft ? (
        <div className={styles.block}>
          <Skeleton width="50%" />
          <Skeleton height={120} />
        </div>
      ) : (
        <form onSubmit={save} noValidate className={styles.form}>
          {config.placeholder && (
            <div className={styles.block}>
              <Banner tone="warning">{t('estimate.settings.placeholderNote')}</Banner>
            </div>
          )}
          {error && (
            <div className={styles.block}>
              <Banner tone="danger" onDismiss={() => setError('')}>
                {error}
              </Banner>
            </div>
          )}

          <div className={styles.block}>
            <div className={styles.usage}>
              <div className={ui.field}>
                <label htmlFor="estimate-currency">{t('estimate.settings.currency')}</label>
                <Select
                  id="estimate-currency"
                  value={draft.currency}
                  aria-describedby="estimate-currency-help"
                  onChange={(event) => setDraft({ ...draft, currency: event.target.value })}
                  options={CURRENCIES.map((code) => ({
                    value: code,
                    label: t('access.settings.currencyOption', { name: dataLabel('admin.currency', code), code }),
                  }))}
                />
                <small id="estimate-currency-help">{t('estimate.settings.currencyHelp')}</small>
              </div>
              {field(
                'estimate-unit',
                t('estimate.settings.unitCost'),
                draft.unitCost,
                ESTIMATE_LIMITS.unitCost,
                (value) => setDraft({ ...draft, unitCost: value }),
                t('estimate.settings.unitCostHelp'),
              )}
            </div>
          </div>

          <div className={styles.block}>
            <h3>{t('estimate.settings.usage')}</h3>
            <p className={styles.muted}>{t('estimate.settings.usageHelp')}</p>
            <div className={styles.usage}>
              {BUILDING_USES.map((use) =>
                field(`estimate-usage-${use}`, dataLabel('admin.enum', use), draft.usage[use] ?? '', ESTIMATE_LIMITS.factor, (value) =>
                  setDraft({ ...draft, usage: { ...draft.usage, [use]: value } }),
                ),
              )}
            </div>
          </div>

          <div className={styles.block}>
            <h3>{t('estimate.heritage')}</h3>
            <p className={styles.muted}>{t('estimate.settings.heritageHelp')}</p>
            <div className={styles.usage}>
              {field('estimate-heritage', t('estimate.settings.heritage'), draft.heritage, ESTIMATE_LIMITS.factor, (value) =>
                setDraft({ ...draft, heritage: value }),
              )}
              {field('estimate-normal', t('estimate.settings.normal'), draft.normal, ESTIMATE_LIMITS.factor, (value) => setDraft({ ...draft, normal: value }))}
            </div>
          </div>

          <div className={styles.foot}>
            <span className={styles.muted} role="status">
              {dirty ? t('access.settings.unsaved') : ''}
            </span>
            <div className={styles.footActions}>
              {dirty && (
                <button type="button" className={button('secondary')} onClick={() => adopt(config)} disabled={busy}>
                  {t('estimate.settings.undo')}
                </button>
              )}
              <button type="submit" className={button('primary')} disabled={busy || !dirty} aria-busy={busy}>
                {busy ? t('common.saving') : t('estimate.settings.save')}
              </button>
            </div>
          </div>
        </form>
      )}
    </SettingsSection>
  );
}
