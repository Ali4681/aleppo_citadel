'use client';
/**
 * Settings → Telecom coverage (settings.manage, and towers.view to read them): the grid, the propagation parameters
 * and the level thresholds per technology of the coverage ESTIMATE (GET/PATCH /telecom/coverage/settings). The API
 * checks every value again, writes the change to the change log and recalculates the coverage in the background.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import styles from '../access/settings-form.module.css';
import own from './telecom.module.css';
import type { PageProps } from '../AdminConsole';
import { Banner, Skeleton, button, ui } from '../ui';
import { SettingsSection } from '../access/SettingsSection';
import { useI18n } from '@/i18n/react';
import type { MessageKey } from '@/i18n/translate';
import { formatNumber, parseLocalizedNumber, toLatinDigits } from '@/i18n/format';
import { TECHNOLOGIES, type Technology } from '@/lib/telecom';

type Thresholds = { excellent: number; good: number; weak: number };
type CoverageSettings = {
  gridSizeM: number;
  receiverHeightM: number;
  maxRangeM: number;
  hataCityCorrectionDb: number;
  obstructionPerBuildingDb: number;
  obstructionMaxDb: number;
  sectorFrontToBackDb: number;
  technologies: Record<Technology, { model: string; metric: string; referenceOffsetDb: number; thresholds: Thresholds }>;
};
type Response = CoverageSettings & { defaults: CoverageSettings; saved: boolean; updatedAt: string | null };
type Scalar = Exclude<keyof CoverageSettings, 'technologies'>;
type Draft = Record<Scalar, string> & { thresholds: Record<Technology, Record<keyof Thresholds, string>> };

/** The same bounds as the API (backend/src/telecom/telecom.dto.ts). */
const SCALARS: { key: Scalar; label: MessageKey; unit: MessageKey; min: number; max: number }[] = [
  { key: 'gridSizeM', label: 'telecom.settings.grid', unit: 'telecom.unit.m', min: 10, max: 50 },
  { key: 'receiverHeightM', label: 'telecom.settings.receiver', unit: 'telecom.unit.m', min: 1, max: 10 },
  { key: 'maxRangeM', label: 'telecom.settings.range', unit: 'telecom.unit.m', min: 500, max: 20000 },
  { key: 'hataCityCorrectionDb', label: 'telecom.settings.cityCorrection', unit: 'telecom.unit.db', min: 0, max: 3 },
  { key: 'obstructionPerBuildingDb', label: 'telecom.settings.obstruction', unit: 'telecom.unit.db', min: 0, max: 20 },
  { key: 'obstructionMaxDb', label: 'telecom.settings.obstructionMax', unit: 'telecom.unit.db', min: 0, max: 60 },
  { key: 'sectorFrontToBackDb', label: 'telecom.settings.frontToBack', unit: 'telecom.unit.db', min: 10, max: 40 },
];
const LEVEL_KEYS: (keyof Thresholds)[] = ['excellent', 'good', 'weak'];
const LEVEL_LABEL: Record<keyof Thresholds, MessageKey> = {
  excellent: 'telecom.settings.excellentFrom',
  good: 'telecom.settings.goodFrom',
  weak: 'telecom.settings.weakFrom',
};
const THRESHOLD = { min: -140, max: -30 };

const toDraft = (value: CoverageSettings): Draft => ({
  ...(Object.fromEntries(SCALARS.map((item) => [item.key, String(value[item.key])])) as Record<Scalar, string>),
  thresholds: Object.fromEntries(
    TECHNOLOGIES.map((technology) => [
      technology,
      Object.fromEntries(LEVEL_KEYS.map((level) => [level, String(value.technologies[technology].thresholds[level])])),
    ]),
  ) as Draft['thresholds'],
});

export default function TelecomSettings({ request, notify }: Pick<PageProps, 'request' | 'notify'>) {
  const { t } = useI18n();
  const [settings, setSettings] = useState<Response | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const adopt = useCallback((next: Response) => {
    setSettings(next);
    setDraft(toDraft(next));
  }, []);
  const load = useCallback(() => {
    request<Response>('/telecom/coverage/settings')
      .then(adopt)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : t('admin.error.server')));
  }, [adopt, request, t]);
  useEffect(() => {
    load();
  }, [load]);

  const number = (raw: string) => (raw.trim() === '' ? Number.NaN : parseLocalizedNumber(raw));
  const outside = (raw: string, limits: { min: number; max: number }) => {
    const value = number(raw);
    return !Number.isFinite(value) || value < limits.min || value > limits.max;
  };
  const misordered = (technology: Technology) => {
    const row = draft!.thresholds[technology];
    return !(number(row.excellent) > number(row.good) && number(row.good) > number(row.weak));
  };
  const invalid =
    !draft ||
    SCALARS.some((item) => outside(draft[item.key], item)) ||
    TECHNOLOGIES.some((technology) => LEVEL_KEYS.some((level) => outside(draft.thresholds[technology][level], THRESHOLD)) || misordered(technology));
  const dirty =
    Boolean(settings && draft) &&
    JSON.stringify(toDraft(settings!)) !==
      JSON.stringify({
        ...Object.fromEntries(SCALARS.map((item) => [item.key, String(number(draft![item.key]))])),
        thresholds: Object.fromEntries(
          TECHNOLOGIES.map((technology) => [
            technology,
            Object.fromEntries(LEVEL_KEYS.map((level) => [level, String(number(draft!.thresholds[technology][level]))])),
          ]),
        ),
      });
  const rangeText = (limits: { min: number; max: number }) => t('estimate.settings.range', { min: formatNumber(limits.min), max: formatNumber(limits.max) });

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
        ...Object.fromEntries(SCALARS.map((item) => [item.key, number(draft[item.key])])),
        technologies: Object.fromEntries(
          TECHNOLOGIES.map((technology) => [
            technology,
            { thresholds: Object.fromEntries(LEVEL_KEYS.map((level) => [level, number(draft.thresholds[technology][level])])) },
          ]),
        ),
      };
      await request('/telecom/coverage/settings', { method: 'PATCH', body: JSON.stringify(body) });
      load();
      notify(t('telecom.settings.saved'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.save'));
    } finally {
      setBusy(false);
    }
  };

  const input = (id: string, label: string, raw: string, limits: { min: number; max: number }, onChange: (value: string) => void, extraError?: string) => {
    const wrong = outside(raw, limits);
    const message = wrong ? rangeText(limits) : (extraError ?? '');
    return (
      <div key={id} className={ui.field}>
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          className={ui.input}
          dir="ltr"
          inputMode="decimal"
          value={raw}
          aria-invalid={wrong || Boolean(extraError) || undefined}
          aria-describedby={`${id}-help`}
          onChange={(event) => onChange(toLatinDigits(event.target.value))}
        />
        <small id={`${id}-help`} data-error={message ? '' : undefined}>
          {message}
        </small>
      </div>
    );
  };

  return (
    <SettingsSection
      id="settings-telecom"
      title={t('telecom.settings.title')}
      description={t('telecom.settings.description')}
      aside={<p className={own.note}>{t('telecom.estimateNote')}</p>}
    >
      {!settings || !draft ? (
        <div className={styles.block}>
          <Skeleton width="50%" />
          <Skeleton height={120} />
        </div>
      ) : (
        <form onSubmit={save} noValidate className={styles.form}>
          {error && (
            <div className={styles.block}>
              <Banner tone="danger" onDismiss={() => setError('')}>
                {error}
              </Banner>
            </div>
          )}

          <div className={styles.block}>
            <div className={styles.usage}>
              {SCALARS.map((item) =>
                input(`telecom-${item.key}`, `${t(item.label)} (${t(item.unit)})`, draft[item.key], item, (value) => setDraft({ ...draft, [item.key]: value })),
              )}
            </div>
          </div>

          <div className={styles.block}>
            <h3>{t('telecom.settings.thresholds')}</h3>
            <p className={styles.muted}>{t('telecom.settings.thresholdsHelp')}</p>
            {TECHNOLOGIES.map((technology) => {
              const model = settings.technologies[technology];
              const order =
                misordered(technology) && !LEVEL_KEYS.some((level) => outside(draft.thresholds[technology][level], THRESHOLD))
                  ? t('telecom.settings.orderError')
                  : undefined;
              return (
                <fieldset key={technology} className={own.thresholdRow}>
                  <legend>
                    <bdi dir="ltr">{technology}</bdi>{' '}
                    <span className={styles.muted}>
                      {t(model.model === '3gpp-uma' ? 'telecom.settings.modelUma' : 'telecom.settings.modelHata')} · <bdi dir="ltr">{model.metric}</bdi>
                    </span>
                  </legend>
                  <div className={styles.usage}>
                    {LEVEL_KEYS.map((level) =>
                      input(
                        `telecom-${technology}-${level}`,
                        `${t(LEVEL_LABEL[level])} (${t('telecom.unit.dbm')})`,
                        draft.thresholds[technology][level],
                        THRESHOLD,
                        (value) =>
                          setDraft({ ...draft, thresholds: { ...draft.thresholds, [technology]: { ...draft.thresholds[technology], [level]: value } } }),
                        level === 'weak' ? order : undefined,
                      ),
                    )}
                  </div>
                </fieldset>
              );
            })}
          </div>

          <div className={styles.foot}>
            <span className={styles.muted} role="status">
              {dirty ? t('access.settings.unsaved') : ''}
            </span>
            <div className={styles.footActions}>
              <button type="button" className={button('ghost')} onClick={() => setDraft(toDraft(settings.defaults))} disabled={busy}>
                {t('telecom.settings.reset')}
              </button>
              {dirty && (
                <button type="button" className={button('secondary')} onClick={() => adopt(settings)} disabled={busy}>
                  {t('estimate.settings.undo')}
                </button>
              )}
              <button type="submit" className={button('primary')} disabled={busy || !dirty} aria-busy={busy}>
                {busy ? t('common.saving') : t('telecom.settings.save')}
              </button>
            </div>
          </div>
        </form>
      )}
    </SettingsSection>
  );
}
