'use client';
/**
 * Sign in (DESIGN.md §12): the console's signed-out screen, split in two. The form side has a brand bar with language
 * and theme, then one quiet column:
 * the 32px display line, a sentence on what the console is for, e-mail and password with validation on blur, a
 * show/hide toggle and a Caps Lock hint, and one primary action. There is no public map: everything is behind it. From 1024px a
 * showcase panel at the inline-end draws the Citadel survey plate and says what the console holds. When the server ended
 * the session (a revoked token after a password change, say) the screen says so first.
 */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import styles from './login.module.css';
import { API_BASE, type ConsoleUser } from '../session';
import { Banner, Icon, button, cx, ui } from '../ui';
import { apiErrorMessage } from '../../admin/errors';
import { PASSWORD_MIN } from '../password';
import SurveyPlate from './SurveyPlate';
import PasswordInput from './PasswordInput';
import PreferenceControls from '@/ui/PreferenceControls';
import { useI18n } from '@/i18n/react';

type Problems = { email?: string; password?: string };

export default function SignIn({ ended, onSignedIn }: { ended: boolean; onSignedIn: (token: string, user: ConsoleUser) => void }) {
  const { t, language } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [capsLock, setCapsLock] = useState(false);
  const [problems, setProblems] = useState<Problems>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    emailRef.current?.focus();
  }, []);

  const check = (key: keyof Problems, value: string) =>
    key === 'email'
      ? !value.trim()
        ? t('console.login.emailRequired')
        : /^\S+@\S+\.\S+$/.test(value.trim())
          ? ''
          : t('console.users.emailRule')
      : value
        ? ''
        : t('console.login.passwordRequired');
  const caps = (event: KeyboardEvent<HTMLInputElement>) => setCapsLock(event.getModifierState?.('CapsLock') ?? false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found = { email: check('email', email), password: check('password', password) };
    setProblems(found);
    if (found.email) {
      emailRef.current?.focus();
      return;
    }
    if (found.password) {
      passwordRef.current?.focus();
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(
          response.status === 401
            ? t('admin.login.error')
            : apiErrorMessage(t, Array.isArray(body.message) ? body.message.join(' ') : String(body.message || ''), 'admin.login.errorRetry', undefined, body),
        );
      setPassword('');
      onSignedIn(body.accessToken, body.user);
    } catch (reason) {
      setError(reason instanceof TypeError ? t('admin.error.server') : reason instanceof Error ? reason.message : t('admin.login.errorRetry'));
      passwordRef.current?.select();
    } finally {
      setBusy(false);
    }
  };

  const showcase = [
    { icon: 'building', title: t('access.login.showcase.buildings'), body: t('access.login.showcase.buildingsBody') },
    { icon: 'network', title: t('access.login.showcase.networks'), body: t('access.login.showcase.networksBody') },
    { icon: 'history', title: t('access.login.showcase.history'), body: t('access.login.showcase.historyBody') },
  ] as const;

  return (
    <div className={cx(styles.page, styles.split)} dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <div className={styles.side}>
        <header className={styles.bar}>
          <a className={styles.brand} href="/admin/assets">
            <span className={styles.mark} aria-hidden="true">
              {t('brand.mark')}
            </span>
            <span className={styles.brandName}>{t('brand.name')}</span>
          </a>
          <PreferenceControls className={styles.prefs} />
        </header>
        <main className={styles.main}>
          <div className={cx(styles.column, styles.card)}>
            <span className={styles.badge}>
              <Icon name="lock" />
              {t('access.login.showcase.secure')}
            </span>
            <h1 id="login-title" className={styles.title}>
              {t('admin.login.title')}
            </h1>
            <p className={styles.intro}>{t('admin.login.intro')}</p>
            {ended && <Banner tone="info">{t('console.login.ended')}</Banner>}
            <form className={styles.form} onSubmit={submit} noValidate aria-busy={busy}>
              <div className={ui.field}>
                <label htmlFor="login-email">{t('admin.login.email')}</label>
                <input
                  id="login-email"
                  ref={emailRef}
                  className={ui.input}
                  type="email"
                  dir="ltr"
                  autoComplete="username"
                  spellCheck={false}
                  value={email}
                  aria-invalid={problems.email ? true : undefined}
                  aria-describedby="login-email-help"
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (problems.email) setProblems((old) => ({ ...old, email: '' }));
                  }}
                  onBlur={() => {
                    if (email) setProblems((old) => ({ ...old, email: check('email', email) }));
                  }}
                />
                <small id="login-email-help" data-error={problems.email ? '' : undefined}>
                  {problems.email}
                </small>
              </div>
              <div className={ui.field}>
                <label htmlFor="login-password">{t('admin.login.password')}</label>
                <PasswordInput
                  id="login-password"
                  inputRef={passwordRef}
                  autoComplete="current-password"
                  value={password}
                  aria-invalid={problems.password ? true : undefined}
                  aria-describedby="login-password-help"
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (problems.password) setProblems((old) => ({ ...old, password: '' }));
                  }}
                  onKeyDown={caps}
                  onKeyUp={caps}
                  onBlur={() => setCapsLock(false)}
                />
                <small id="login-password-help" data-error={problems.password ? '' : undefined} data-caps={capsLock && !problems.password ? '' : undefined}>
                  {problems.password || (capsLock ? t('console.login.capsLock') : '')}
                </small>
              </div>
              {error && (
                <Banner tone="danger" onDismiss={() => setError('')}>
                  {error}
                </Banner>
              )}
              <button type="submit" className={cx(button('primary'), styles.submit)} disabled={busy}>
                {busy && <span className={styles.spinner} aria-hidden="true" />}
                {busy ? t('admin.login.checking') : t('admin.login.submit')}
              </button>
            </form>
            <p className={styles.footnote}>
              <Icon name="shield" />
              {t('access.login.footnote', { min: PASSWORD_MIN })}
            </p>
          </div>
        </main>
      </div>
      <aside className={styles.showcase} aria-labelledby="showcase-title">
        <SurveyPlate />
        <div className={styles.showcaseTop}>
          <span className={styles.plateLabel}>{t('access.login.showcase.plate')}</span>
          <span className={styles.coords}>{t('access.login.showcase.coords')}</span>
        </div>
        <div className={styles.showcaseBody}>
          <p className={styles.eyebrow}>{t('access.login.showcase.eyebrow')}</p>
          <h2 id="showcase-title" className={styles.showcaseTitle}>
            {t('access.login.showcase.title')}
          </h2>
          <ul className={styles.features}>
            {showcase.map((item) => (
              <li key={item.title}>
                <span className={styles.featureIcon}>
                  <Icon name={item.icon} />
                </span>
                <span>
                  <strong>{item.title}</strong>
                  <span>{item.body}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className={styles.legend}>
            <span>{t('access.login.showcase.scale')}</span>
            <span className={styles.legendRamp} aria-hidden="true">
              {[1, 2, 3, 4, 5].map((level) => (
                <i key={level} data-level={level} />
              ))}
            </span>
          </div>
        </div>
      </aside>
    </div>
  );
}
