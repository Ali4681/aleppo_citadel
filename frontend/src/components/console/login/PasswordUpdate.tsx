'use client';
/**
 * "Update your password": shown right after sign-in when the stored password is below the current policy (shorter
 * than 12 characters, or reset by an administrator). Nothing else in the console answers until it is changed; the
 * API enforces the same. One column like sign-in: current password, new password with the rule, confirmation.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import styles from './login.module.css';
import type { ConsoleUser, Request } from '../session';
import { displayName } from '../session';
import { Banner, Icon, button, cx, ui } from '../ui';
import { PASSWORD_FIELD_ERRORS, PASSWORD_MIN, tooShort } from '../password';
import PreferenceControls from '@/ui/PreferenceControls';
import { useI18n } from '@/i18n/react';

type Form = { currentPassword: string; newPassword: string; confirmPassword: string };
type Errors = Partial<Record<keyof Form, string>>;

export default function PasswordUpdate({ user, request, onChanged, onSignOut }: { user: ConsoleUser | null; request: Request; onChanged: (user: ConsoleUser, token: string) => void; onSignOut: () => void }) {
  const { t, language } = useI18n();
  const [form, setForm] = useState<Form>({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);

  const check = (key: keyof Form, values: Form) => key === 'currentPassword' ? (values.currentPassword ? '' : t('console.login.passwordRequired'))
    : key === 'newPassword' ? (tooShort(values.newPassword) ? t('access.password.tooShort') : '')
    : values.confirmPassword && values.confirmPassword === values.newPassword ? '' : t('console.profile.confirmMismatch');
  const field = (key: keyof Form) => ({
    value: form[key], 'aria-invalid': errors[key] ? true : undefined, 'aria-describedby': `update-${key}-help`,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => { const value = event.target.value; setForm((old) => ({ ...old, [key]: value })); if (errors[key]) setErrors((old) => ({ ...old, [key]: '' })); },
    onBlur: () => { if (form[key]) setErrors((old) => ({ ...old, [key]: check(key, form) })); },
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found: Errors = { currentPassword: check('currentPassword', form), newPassword: check('newPassword', form), confirmPassword: check('confirmPassword', form) };
    setErrors(found);
    const missing = (['currentPassword', 'newPassword', 'confirmPassword'] as const).find((key) => found[key]);
    if (missing) { document.getElementById(`update-${missing}`)?.focus(); return; }
    setBusy(true); setError('');
    try {
      const result = await request<{ accessToken: string; user: ConsoleUser }>('/me/change-password', { method: 'POST', body: JSON.stringify(form) });
      onChanged(result.user, result.accessToken);
    } catch (reason) {
      const raw = String((reason as { raw?: string }).raw ?? '');
      const policy = Object.entries(PASSWORD_FIELD_ERRORS).find(([text]) => raw.includes(text));
      if (policy) { setErrors((old) => ({ ...old, newPassword: t(policy[1]) })); document.getElementById('update-newPassword')?.focus(); }
      else if (raw.includes('current password is incorrect')) { setErrors((old) => ({ ...old, currentPassword: t('admin.apiError.currentPassword') })); document.getElementById('update-currentPassword')?.focus(); }
      else setError(reason instanceof Error ? reason.message : t('admin.error.changePassword'));
    } finally { setBusy(false); }
  };

  return <div className={styles.page} dir={language === 'ar' ? 'rtl' : 'ltr'}>
    <header className={styles.bar}>
      <span className={styles.brand}><span className={styles.mark} aria-hidden="true">{t('brand.mark')}</span><span className={styles.brandName}>{t('brand.name')}</span></span>
      <PreferenceControls className={styles.prefs} />
    </header>
    <main className={styles.main}>
      <div className={styles.column}>
        <h1 className={styles.title}>{t('access.passwordUpdate.title')}</h1>
        <p className={styles.intro}>{t('access.passwordUpdate.intro', { name: displayName(user) })}</p>
        <form className={styles.form} onSubmit={submit} noValidate aria-busy={busy}>
          <input type="text" name="username" autoComplete="username" value={user?.email ?? ''} readOnly hidden />
          <div className={ui.field}>
            <label htmlFor="update-currentPassword">{t('admin.password.current')}</label>
            <input id="update-currentPassword" ref={first} className={ui.input} type="password" dir="ltr" autoComplete="current-password" {...field('currentPassword')} />
            <small id="update-currentPassword-help" data-error={errors.currentPassword ? '' : undefined}>{errors.currentPassword}</small>
          </div>
          <div className={ui.field}>
            <label htmlFor="update-newPassword">{t('admin.password.new')}</label>
            <input id="update-newPassword" className={ui.input} type="password" dir="ltr" autoComplete="new-password" {...field('newPassword')} />
            <small id="update-newPassword-help" data-error={errors.newPassword ? '' : undefined}>{errors.newPassword || t('access.password.hint', { min: PASSWORD_MIN })}</small>
          </div>
          <div className={ui.field}>
            <label htmlFor="update-confirmPassword">{t('console.profile.confirmPassword')}</label>
            <input id="update-confirmPassword" className={ui.input} type="password" dir="ltr" autoComplete="new-password" {...field('confirmPassword')} />
            <small id="update-confirmPassword-help" data-error={errors.confirmPassword ? '' : undefined}>{errors.confirmPassword}</small>
          </div>
          {error && <Banner tone="danger" onDismiss={() => setError('')}>{error}</Banner>}
          <button type="submit" className={cx(button('primary'), styles.submit)} disabled={busy}>{busy ? t('common.saving') : t('access.passwordUpdate.submit')}</button>
        </form>
        <p className={styles.footnote}>{t('console.profile.sessionsNote')}</p>
        <button type="button" className={cx(button('ghost', 'sm'), styles.back)} onClick={onSignOut}><Icon name="logout" mirror />{t('admin.nav.logout')}</button>
      </div>
    </main>
  </div>;
}
