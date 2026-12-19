'use client';
/**
 * "Update your password": shown right after sign-in when the stored password is below the current policy (shorter
 * than 12 characters, or reset by an administrator). Nothing else in the console answers until it is changed; the
 * API enforces the same.
 *
 * One card on the page background, like sign in: title and message, then current password, new password with a
 * strength meter and a live checklist of the policy (the same rules as the API, which stays the authority), and the
 * confirmation with a live match line. Every field has the sign-in show/hide toggle. The button waits until the form
 * is complete; server refusals appear in a banner inside the card. The footer says other devices will be signed out.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import styles from './login.module.css';
import type { ConsoleUser, Request } from '../session';
import { displayName } from '../session';
import { Banner, Icon, button, cx } from '../ui';
import { PASSWORD_FIELD_ERRORS, PASSWORD_MIN, meetsPolicy, passwordRules, passwordStrength } from '../password';
import PasswordInput from './PasswordInput';
import PreferenceControls from '@/ui/PreferenceControls';
import { useI18n } from '@/i18n/react';
import type { MessageKey } from '@/i18n/translate';

type Form = { currentPassword: string; newPassword: string; confirmPassword: string };

const RULES: Array<{ key: 'length' | 'common' | 'name' | 'different'; label: MessageKey }> = [
  { key: 'length', label: 'access.passwordUpdate.ruleLength' },
  { key: 'common', label: 'access.passwordUpdate.ruleCommon' },
  { key: 'name', label: 'access.passwordUpdate.ruleName' },
  { key: 'different', label: 'access.passwordUpdate.ruleDifferent' },
];

export default function PasswordUpdate({
  user,
  request,
  onChanged,
  onSignOut,
}: {
  user: ConsoleUser | null;
  request: Request;
  onChanged: (user: ConsoleUser, token: string) => void;
  onSignOut: () => void;
}) {
  const { t, language } = useI18n();
  const [form, setForm] = useState<Form>({ currentPassword: '', newPassword: '', confirmPassword: '' });
  /** The API said the current password is wrong: marks that field until it is edited. */
  const [currentWrong, setCurrentWrong] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);

  const rules = passwordRules(form.newPassword, user, form.currentPassword);
  const strength = passwordStrength(form.newPassword, rules);
  const matches = form.confirmPassword !== '' && form.confirmPassword === form.newPassword;
  const ready = form.currentPassword !== '' && meetsPolicy(rules) && matches;

  const set = (key: keyof Form) => (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    setForm((old) => ({ ...old, [key]: value }));
    if (key === 'currentPassword') setCurrentWrong(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await request<{ accessToken: string; user: ConsoleUser }>('/me/change-password', { method: 'POST', body: JSON.stringify(form) });
      onChanged(result.user, result.accessToken);
    } catch (reason) {
      const raw = String((reason as { raw?: string }).raw ?? '');
      const policy = Object.entries(PASSWORD_FIELD_ERRORS).find(([text]) => raw.includes(text));
      if (policy) {
        setError(t(policy[1]));
        document.getElementById('update-newPassword')?.focus();
      } else if (raw.includes('current password is incorrect')) {
        setCurrentWrong(true);
        setError(t('admin.apiError.currentPassword'));
        document.getElementById('update-currentPassword')?.focus();
      } else setError(reason instanceof Error ? reason.message : t('admin.error.changePassword'));
    } finally {
      setBusy(false);
    }
  };

  const level = strength === 'none' ? '' : t(`access.passwordUpdate.${strength}`);

  return (
    <div className={styles.page} dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <header className={styles.bar}>
        <span className={styles.brand}>
          <span className={styles.mark} aria-hidden="true">
            {t('brand.mark')}
          </span>
          <span className={styles.brandName}>{t('brand.name')}</span>
        </span>
        <PreferenceControls className={styles.prefs} />
      </header>
      <main className={cx(styles.main, styles.centered)}>
        <div className={cx(styles.column, styles.card)}>
          <span className={styles.badge}>
            <Icon name="lock" />
            {t('access.login.showcase.secure')}
          </span>
          <h1 className={styles.title}>{t('access.passwordUpdate.title')}</h1>
          <p className={styles.intro}>{t('access.passwordUpdate.intro', { name: displayName(user) })}</p>

          <form className={styles.form} onSubmit={submit} noValidate aria-busy={busy}>
            <input type="text" name="username" autoComplete="username" value={user?.email ?? ''} readOnly hidden />

            <div className={styles.group}>
              <label htmlFor="update-currentPassword">{t('admin.password.current')}</label>
              <PasswordInput
                id="update-currentPassword"
                inputRef={first}
                autoComplete="current-password"
                value={form.currentPassword}
                onChange={set('currentPassword')}
                aria-invalid={currentWrong || undefined}
                aria-describedby={currentWrong ? 'update-error' : undefined}
              />
            </div>

            <div className={styles.group}>
              <label htmlFor="update-newPassword">{t('admin.password.new')}</label>
              <PasswordInput
                id="update-newPassword"
                autoComplete="new-password"
                value={form.newPassword}
                onChange={set('newPassword')}
                aria-describedby="update-strength update-rules"
              />
              <div id="update-strength" className={styles.strength} data-level={strength}>
                <span className={styles.meter} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span className={styles.strengthLabel}>{level && t('access.passwordUpdate.strength', { level })}</span>
              </div>
              <ul id="update-rules" className={styles.rules} aria-label={t('access.passwordUpdate.rulesLabel')}>
                {RULES.map((rule) => {
                  const met = rules[rule.key];
                  return (
                    <li key={rule.key} data-met={met || undefined}>
                      <span className={styles.ruleMark} aria-hidden="true">
                        {met ? <Icon name="check" /> : <i />}
                      </span>
                      <span>{t(rule.label, { min: PASSWORD_MIN })}</span>
                      <span className={styles.srOnly}>{t(met ? 'access.passwordUpdate.met' : 'access.passwordUpdate.notMet')}</span>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className={styles.group}>
              <label htmlFor="update-confirmPassword">{t('console.profile.confirmPassword')}</label>
              <PasswordInput
                id="update-confirmPassword"
                autoComplete="new-password"
                value={form.confirmPassword}
                onChange={set('confirmPassword')}
                aria-invalid={form.confirmPassword && !matches ? true : undefined}
                aria-describedby="update-match"
              />
              <p id="update-match" className={styles.match} data-state={!form.confirmPassword ? undefined : matches ? 'ok' : 'error'} aria-live="polite">
                {form.confirmPassword && (
                  <>
                    <Icon name={matches ? 'check' : 'alert'} />
                    {t(matches ? 'access.passwordUpdate.match' : 'access.passwordUpdate.mismatch')}
                  </>
                )}
              </p>
            </div>

            {error && (
              <div id="update-error">
                <Banner tone="danger" onDismiss={() => setError('')}>
                  {error}
                </Banner>
              </div>
            )}
            <button
              type="submit"
              className={cx(button('primary'), styles.submit)}
              disabled={!ready || busy}
              aria-describedby={!ready ? 'update-incomplete' : undefined}
            >
              {busy && <span className={styles.spinner} aria-hidden="true" />}
              {busy ? t('common.saving') : t('access.passwordUpdate.submit')}
            </button>
            {!ready && (
              <span id="update-incomplete" className={styles.srOnly}>
                {t('access.passwordUpdate.incomplete')}
              </span>
            )}
          </form>

          <div className={styles.cardFoot}>
            <p className={styles.footnote}>
              <Icon name="shield" />
              {t('console.profile.sessionsNote')}
            </p>
            <button type="button" className={cx(button('ghost', 'sm'), styles.back)} onClick={onSignOut}>
              <Icon name="logout" mirror />
              {t('admin.nav.logout')}
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
