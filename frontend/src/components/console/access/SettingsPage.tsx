'use client';
/**
 * Settings (settings.manage), page-patterns → Pattern 5 Settings: one column of sections, each with its title and
 * one sentence beside (wide) or above (narrow) a single card.
 *  1. Defaults: the cost currency and the sample-data badge. They save on change; a quiet "Saved" confirms in place.
 *  2. Neighbourhoods: the areas records are scoped by. Rename inline (Enter saves, Escape cancels), delete only when
 *     no record uses it (the tooltip says why otherwise), add from the row at the foot of the card.
 *  3. Security policy: what the API enforces, read-only, spelled out in words.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import register from '../register/register.module.css';
import styles from './settings.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, Icon, IconButton, Skeleton, button, cx, ui } from '../ui';
import { Select } from '../Select';
import { ConfirmDialog } from '../../admin/Dialog';
import EstimateSettings from '../estimate/EstimateSettings';
import AiGateSettings from '../ai/AiGateSettings';
import TelecomSettings from '../telecom/TelecomSettings';
import { useI18n } from '@/i18n/react';
import { dataLabel } from '@/i18n/translate';
import { formatNumber } from '@/i18n/format';

type Area = { id: string; name: string; nameEn: string | null; users: number; records: number };
type Settings = {
  defaultCurrency: string;
  showSampleDataBadge: boolean;
  reviewOverdueDays: number;
  policy: { passwordMinLength: number; maxFailedLogins: number; lockoutMinutes: number; sessionHours: number };
};
type SettingKey = 'defaultCurrency' | 'showSampleDataBadge';
const CURRENCIES = ['USD', 'SYP', 'EUR', 'TRY'];

function Section({ id, title, description, aside, children }: { id: string; title: string; description: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className={styles.section} aria-labelledby={id}>
      <div className={styles.intro}>
        <h2 id={id}>{title}</h2>
        <p>{description}</p>
        {aside}
      </div>
      <div className={styles.card}>{children}</div>
    </section>
  );
}

export default function SettingsPage({ request, notify, access }: PageProps) {
  const { t, language } = useI18n();
  const [areas, setAreas] = useState<Area[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState({ name: '', nameEn: '' });
  const [draftError, setDraftError] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string; nameEn: string } | null>(null);
  const [removing, setRemoving] = useState<Area | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<SettingKey | null>(null);
  const [saved, setSaved] = useState<SettingKey | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const n = (value: number) => formatNumber(value, { maximumFractionDigits: 0 });
  const areaName = (area: Area) => (language === 'en' && area.nameEn) || area.name;

  const load = useCallback(() => {
    setError('');
    Promise.all([request<Area[]>('/neighborhoods'), request<Settings>('/settings')])
      .then(([list, values]) => {
        setAreas(list);
        setSettings(values);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : t('admin.error.server')));
  }, [request, t]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(null), 2500);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const act = async (work: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError('');
    try {
      await work();
      notify(message);
      load();
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.save'));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const name = draft.name.trim();
    if (name.length < 2) {
      setDraftError(true);
      nameRef.current?.focus();
      return;
    }
    if (
      await act(
        () => request('/admin/neighborhoods', { method: 'POST', body: JSON.stringify({ name, nameEn: draft.nameEn.trim() || undefined }) }),
        t('access.settings.added', { name }),
      )
    ) {
      setDraft({ name: '', nameEn: '' });
      setDraftError(false);
    }
  };
  const rename = async (event: FormEvent) => {
    event.preventDefault();
    if (!renaming || renaming.name.trim().length < 2) return;
    if (
      await act(
        () =>
          request(`/admin/neighborhoods/${renaming.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ name: renaming.name.trim(), nameEn: renaming.nameEn.trim() }),
          }),
        t('admin.notice.saved'),
      )
    )
      setRenaming(null);
  };
  /** Defaults save on change: optimistic, confirmed in place, rolled back with an error banner if the API refuses. */
  const saveSetting = async <K extends SettingKey>(key: K, value: Settings[K]) => {
    if (!settings) return;
    const previous = settings[key];
    setSettings({ ...settings, [key]: value });
    setSaving(key);
    setSaved(null);
    setError('');
    try {
      await request('/admin/settings', { method: 'PATCH', body: JSON.stringify({ [key]: value }) });
      setSaved(key);
    } catch (reason) {
      setSettings((old) => old && { ...old, [key]: previous });
      setError(reason instanceof Error ? reason.message : t('admin.error.save'));
    } finally {
      setSaving(null);
    }
  };
  const status = (key: SettingKey) => (
    <span className={styles.status} role="status">
      {saving === key ? (
        t('access.settings.saving')
      ) : saved === key ? (
        <>
          <Icon name="check" />
          {t('access.settings.saved')}
        </>
      ) : (
        ''
      )}
    </span>
  );

  const policy = settings?.policy;
  const policyRows = policy
    ? [
        {
          label: t('access.settings.minLength'),
          help: t('access.settings.minLengthHelp'),
          value: t('access.settings.characters', { count: policy.passwordMinLength }),
        },
        {
          label: t('access.settings.maxFailed'),
          help: t('access.settings.maxFailedHelp'),
          value: t('access.settings.attempts', { count: policy.maxFailedLogins }),
        },
        {
          label: t('access.settings.lockout'),
          help: t('access.settings.lockoutHelp'),
          value: t('access.settings.minutesLong', { count: policy.lockoutMinutes }),
        },
        { label: t('access.settings.session'), help: t('access.settings.sessionHelp'), value: t('access.settings.hoursLong', { count: policy.sessionHours }) },
      ]
    : [];

  return (
    <div className={cx(register.listColumn, styles.page)}>
      <header className={register.pageHeader}>
        <div>
          <h1>{t('access.nav.settings')}</h1>
          <p>{t('access.settings.description')}</p>
        </div>
        <div className={register.headerActions}>
          <IconButton icon="refresh" label={t('admin.refresh')} onClick={load} variant="outline" side="bottom-end" />
        </div>
      </header>
      {error && (
        <Banner
          tone="danger"
          onDismiss={() => setError('')}
          action={
            <button type="button" className={button('secondary', 'sm')} onClick={load}>
              {t('admin.retry')}
            </button>
          }
        >
          {error}
        </Banner>
      )}

      <Section id="settings-general" title={t('access.settings.general')} description={t('access.settings.generalHelp')}>
        {!settings ? (
          <div className={styles.row}>
            <Skeleton width="40%" height={16} />
            <Skeleton width={240} height={40} />
          </div>
        ) : (
          <>
            <div className={styles.row}>
              <div className={styles.rowText}>
                <label htmlFor="settings-currency">{t('access.settings.currency')}</label>
                <p id="settings-currency-help">{t('access.settings.currencyHelp')}</p>
              </div>
              <div className={styles.control}>
                <Select
                  id="settings-currency"
                  className={styles.select}
                  aria-describedby="settings-currency-help"
                  value={settings.defaultCurrency}
                  disabled={saving === 'defaultCurrency'}
                  onChange={(event) => void saveSetting('defaultCurrency', event.target.value)}
                  options={CURRENCIES.map((code) => ({
                    value: code,
                    label: t('access.settings.currencyOption', { name: dataLabel('admin.currency', code), code }),
                  }))}
                />
                {status('defaultCurrency')}
              </div>
            </div>
            <div className={styles.row}>
              <div className={styles.rowText}>
                <label htmlFor="settings-sample">{t('access.settings.sampleBadge')}</label>
                <p id="settings-sample-help">{t('access.settings.sampleBadgeHelp')}</p>
              </div>
              <div className={styles.control}>
                <span className={styles.switch}>
                  <input
                    id="settings-sample"
                    type="checkbox"
                    role="switch"
                    aria-describedby="settings-sample-help"
                    checked={settings.showSampleDataBadge}
                    disabled={saving === 'showSampleDataBadge'}
                    onChange={(event) => void saveSetting('showSampleDataBadge', event.target.checked)}
                  />
                  <span aria-hidden="true" />
                </span>
                {status('showSampleDataBadge')}
              </div>
            </div>
          </>
        )}
      </Section>

      <EstimateSettings request={request} notify={notify} />
      <AiGateSettings request={request} notify={notify} />
      {access.canSeeTowers && <TelecomSettings request={request} notify={notify} />}

      <Section
        id="settings-areas"
        title={t('access.settings.neighborhoods')}
        description={t('access.settings.neighborhoodsHelp')}
        aside={areas && <p className={styles.count}>{t('access.settings.areasCount', { count: areas.length })}</p>}
      >
        {!areas ? (
          Array.from({ length: 3 }, (_, index) => (
            <div key={index} className={styles.row}>
              <Skeleton width="30%" height={16} />
              <Skeleton width={120} height={16} />
            </div>
          ))
        ) : areas.length === 0 ? (
          <div className={styles.empty}>
            <Icon name="pin" />
            <strong>{t('access.settings.emptyTitle')}</strong>
            <p>{t('access.settings.emptyBody')}</p>
          </div>
        ) : (
          <ul className={styles.areas}>
            <li className={styles.areasHead} aria-hidden="true">
              <span>{t('admin.users.name')}</span>
              <span>{t('access.settings.records')}</span>
              <span>{t('access.settings.users')}</span>
              <span />
            </li>
            {areas.map((area) =>
              renaming?.id === area.id ? (
                <li key={area.id} className={styles.areaEditing}>
                  <form
                    className={styles.renameForm}
                    onSubmit={rename}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.stopPropagation();
                        setRenaming(null);
                      }
                    }}
                  >
                    <div className={ui.field}>
                      <label htmlFor={`rename-${area.id}`}>{t('access.settings.nameAr')}</label>
                      <input
                        id={`rename-${area.id}`}
                        className={ui.input}
                        dir="rtl"
                        autoFocus
                        value={renaming.name}
                        onChange={(event) => setRenaming((old) => old && { ...old, name: event.target.value })}
                      />
                    </div>
                    <div className={ui.field}>
                      <label htmlFor={`rename-en-${area.id}`}>{t('access.settings.nameEn')}</label>
                      <input
                        id={`rename-en-${area.id}`}
                        className={ui.input}
                        dir="ltr"
                        value={renaming.nameEn}
                        onChange={(event) => setRenaming((old) => old && { ...old, nameEn: event.target.value })}
                      />
                    </div>
                    <div className={styles.renameActions}>
                      <button type="button" className={button('ghost', 'sm')} onClick={() => setRenaming(null)}>
                        {t('common.cancel')}
                      </button>
                      <button type="submit" className={button('primary', 'sm')} aria-busy={busy}>
                        {t('admin.form.saveChanges')}
                      </button>
                    </div>
                  </form>
                </li>
              ) : (
                <li key={area.id} className={styles.area}>
                  <div className={styles.areaName}>
                    <strong>{area.name}</strong>
                    {area.nameEn ? <bdi dir="ltr">{area.nameEn}</bdi> : <span>{t('console.notRecorded')}</span>}
                  </div>
                  <span className={styles.metric}>
                    <bdi>{n(area.records)}</bdi>
                    <span className={styles.metricLabel}>{t('access.settings.records')}</span>
                  </span>
                  <span className={styles.metric}>
                    <bdi>{n(area.users)}</bdi>
                    <span className={styles.metricLabel}>{t('access.settings.users')}</span>
                  </span>
                  <span className={styles.areaActions}>
                    <IconButton
                      icon="edit"
                      label={t('access.settings.renameNamed', { name: areaName(area) })}
                      onClick={() => setRenaming({ id: area.id, name: area.name, nameEn: area.nameEn ?? '' })}
                      size="sm"
                      side="bottom-end"
                    />
                    <IconButton
                      icon="trash"
                      label={
                        area.records > 0
                          ? t('access.settings.inUse', { name: areaName(area), count: area.records })
                          : t('access.settings.deleteNamed', { name: areaName(area) })
                      }
                      onClick={() => setRemoving(area)}
                      size="sm"
                      side="bottom-end"
                      disabled={area.records > 0}
                      className={register.dangerIcon}
                    />
                  </span>
                </li>
              ),
            )}
          </ul>
        )}
        <form className={styles.addForm} onSubmit={add} noValidate aria-labelledby="settings-add-title">
          <h3 id="settings-add-title">{t('access.settings.addTitle')}</h3>
          <div className={styles.addFields}>
            <div className={ui.field}>
              <label htmlFor="area-name">
                {t('access.settings.nameAr')} <span className={ui.muted}>{t('admin.form.required')}</span>
              </label>
              <input
                id="area-name"
                ref={nameRef}
                className={ui.input}
                dir="rtl"
                aria-invalid={draftError || undefined}
                aria-describedby={draftError ? 'area-name-error' : undefined}
                value={draft.name}
                onChange={(event) => {
                  setDraft((old) => ({ ...old, name: event.target.value }));
                  if (draftError && event.target.value.trim().length >= 2) setDraftError(false);
                }}
                onFocus={() => setDraftError(false)}
                onBlur={() => {
                  const length = draft.name.trim().length;
                  if (length > 0 && length < 2) setDraftError(true);
                }}
              />
              {draftError && (
                <small id="area-name-error" data-error>
                  {t('access.settings.nameError')}
                </small>
              )}
            </div>
            <div className={ui.field}>
              <label htmlFor="area-name-en">{t('access.settings.nameEn')}</label>
              <input
                id="area-name-en"
                className={ui.input}
                dir="ltr"
                value={draft.nameEn}
                onChange={(event) => setDraft((old) => ({ ...old, nameEn: event.target.value }))}
              />
            </div>
            <button type="submit" className={cx(button('secondary'), styles.addButton)} aria-busy={busy}>
              <Icon name="plus" />
              {t('access.settings.add')}
            </button>
          </div>
        </form>
      </Section>

      <Section
        id="settings-policy"
        title={t('access.settings.policy')}
        description={t('access.settings.policyHelp')}
        aside={
          <Badge tone="neutral">
            <Icon name="lock" />
            {t('access.settings.readOnly')}
          </Badge>
        }
      >
        {!policy ? (
          Array.from({ length: 4 }, (_, index) => (
            <div key={index} className={styles.row}>
              <Skeleton width="35%" height={16} />
              <Skeleton width={90} height={16} />
            </div>
          ))
        ) : (
          <dl className={styles.policy}>
            {policyRows.map((row) => (
              <div key={row.label} className={styles.row}>
                <div className={styles.rowText}>
                  <dt>{row.label}</dt>
                  <p>{row.help}</p>
                </div>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <p className={styles.footNote}>
          <Icon name="info" />
          {t('access.settings.policyNote')}
        </p>
      </Section>

      <ConfirmDialog
        open={removing !== null}
        busy={busy}
        title={t('access.settings.deleteTitle', { name: removing?.name ?? '' })}
        body={t('access.settings.deleteBody')}
        confirmLabel={t('access.settings.delete')}
        onConfirm={() => {
          if (removing)
            void act(() => request(`/admin/neighborhoods/${removing.id}`, { method: 'DELETE' }), t('access.settings.deleted', { name: removing.name })).then(
              () => setRemoving(null),
            );
        }}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
