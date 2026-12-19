'use client';
/**
 * Profile (DESIGN.md §12, settings pattern): the signed-in person's own account, from GET /me. Two sections:
 * Account (name and e-mail; the current password is asked for only when the e-mail changes) and Security (current,
 * new and confirmed password). Validation runs on blur and clears while typing; API errors land on the field they are
 * about. Changing the password signs every other session out and this one continues with the token the API returns.
 * The role is shown, never edited here: roles stay with administrators on the Users page.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import styles from './profile.module.css';
import type { PageProps } from '../AdminConsole';
import { displayName, initials, roleNames, type ConsoleUser } from '../session';
import { PASSWORD_FIELD_ERRORS, PASSWORD_MIN, tooShort } from '../password';
import { Badge, Banner, Icon, Skeleton, button, cx, ui } from '../ui';
import { useI18n } from '@/i18n/react';
import type { MessageKey } from '@/i18n/translate';
import { formatDate, formatDateTime } from '@/i18n/format';

type Profile = ConsoleUser & {
  neighborhoods?: { id: string; name: string; nameEn: string | null }[];
  isActive: boolean;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  createdAt: string;
  updatedAt: string;
};
type AccountForm = { name: string; email: string; currentPassword: string };
type PasswordForm = { currentPassword: string; newPassword: string; confirmPassword: string };
type Errors<T> = Partial<Record<keyof T, string>>;
const READABLE = /[^\s?�]/u;
const EMAIL = /^\S+@\S+\.\S+$/;

/** API sentences that belong to one field, so the error shows under that field instead of in a banner. */
const FIELD_ERRORS: Record<string, { field: string; key: MessageKey }> = {
  'The current password is incorrect.': { field: 'currentPassword', key: 'admin.apiError.currentPassword' },
  'Enter your current password to change the e-mail address.': { field: 'currentPassword', key: 'console.profile.emailNeedsPassword' },
  'This email is already registered.': { field: 'email', key: 'admin.apiError.emailTaken' },
  'Choose a new password different from the current one.': { field: 'newPassword', key: 'admin.apiError.samePassword' },
  'The new password and its confirmation do not match.': { field: 'confirmPassword', key: 'console.profile.confirmMismatch' },
  'The name arrived without readable letters. Send it as UTF-8 text.': { field: 'name', key: 'console.users.nameRule' },
  ...Object.fromEntries(Object.entries(PASSWORD_FIELD_ERRORS).map(([text, key]) => [text, { field: 'newPassword', key }])),
};

function Field({ id, label, help, error, children }: { id: string; label: string; help?: string; error?: string; children: ReactNode }) {
  return (
    <div className={ui.field}>
      <label htmlFor={id}>{label}</label>
      {children}
      <small id={`${id}-help`} data-error={error ? '' : undefined}>
        {error || help || ''}
      </small>
    </div>
  );
}

export default function ProfilePage({ request, user, notify, updateSession }: PageProps) {
  const { t, language } = useI18n();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loadError, setLoadError] = useState('');
  const [account, setAccount] = useState<AccountForm>({ name: '', email: '', currentPassword: '' });
  const [accountErrors, setAccountErrors] = useState<Errors<AccountForm>>({});
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountError, setAccountError] = useState('');
  const [password, setPassword] = useState<PasswordForm>({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [passwordErrors, setPasswordErrors] = useState<Errors<PasswordForm>>({});
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const securityRef = useRef<HTMLElement>(null);

  const load = useCallback(() => {
    setLoadError('');
    request<Profile>('/me')
      .then((me) => {
        setProfile(me);
        setAccount({ name: me.name, email: me.email, currentPassword: '' });
      })
      .catch((reason) => setLoadError(reason instanceof Error ? reason.message : t('admin.error.server')));
  }, [request, t]);
  useEffect(() => {
    load();
  }, [load]);

  // "Change password" in the account menu lands here with ?part=security: show that section and put the cursor in it.
  useEffect(() => {
    if (!profile || new URLSearchParams(window.location.search).get('part') !== 'security') return;
    securityRef.current?.scrollIntoView({ block: 'start' });
    document.getElementById('profile-current-password')?.focus({ preventScroll: true });
  }, [profile]);

  const emailChanged = Boolean(profile) && account.email.trim().toLowerCase() !== profile!.email;
  const accountDirty = Boolean(profile) && (account.name.trim() !== profile!.name || emailChanged);

  const checkAccount = (key: keyof AccountForm, form: AccountForm): string => {
    if (key === 'name') return form.name.trim().length < 2 || !READABLE.test(form.name) ? t('console.users.nameRule') : '';
    if (key === 'email') return EMAIL.test(form.email.trim()) ? '' : t('console.users.emailRule');
    return emailChanged && !form.currentPassword ? t('console.profile.emailNeedsPassword') : '';
  };
  const checkPassword = (key: keyof PasswordForm, form: PasswordForm): string => {
    if (key === 'currentPassword') return form.currentPassword ? '' : t('console.login.passwordRequired');
    if (key === 'newPassword') return tooShort(form.newPassword) ? t('access.password.tooShort') : '';
    return form.confirmPassword && form.confirmPassword === form.newPassword ? '' : t('console.profile.confirmMismatch');
  };
  /** Puts a known API sentence under the field it is about (ids: that form's field ids); false means "use the banner". */
  const placeApiError = <T,>(reason: unknown, setErrors: (update: (old: Errors<T>) => Errors<T>) => void, ids: Partial<Record<keyof T, string>>) => {
    const known = FIELD_ERRORS[((reason as { raw?: string }).raw ?? '').trim()];
    const id = known && ids[known.field as keyof T];
    if (!known || !id) return false;
    setErrors((old) => ({ ...old, [known.field]: t(known.key) }));
    window.requestAnimationFrame(() => document.getElementById(id)?.focus());
    return true;
  };
  const ACCOUNT_IDS = { name: 'profile-name', email: 'profile-email', currentPassword: 'profile-account-password' } as const;
  const PASSWORD_IDS = {
    currentPassword: 'profile-current-password',
    newPassword: 'profile-new-password',
    confirmPassword: 'profile-confirm-password',
  } as const;

  const saveAccount = async (event: FormEvent) => {
    event.preventDefault();
    const found: Errors<AccountForm> = {
      name: checkAccount('name', account),
      email: checkAccount('email', account),
      currentPassword: checkAccount('currentPassword', account),
    };
    setAccountErrors(found);
    const first = (['name', 'email', 'currentPassword'] as const).find((key) => found[key]);
    if (first) {
      document.getElementById(ACCOUNT_IDS[first])?.focus();
      return;
    }
    setAccountBusy(true);
    setAccountError('');
    try {
      const body: Record<string, string> = {};
      if (account.name.trim() !== profile!.name) body.name = account.name.trim();
      if (emailChanged) {
        body.email = account.email.trim();
        body.currentPassword = account.currentPassword;
      }
      const saved = await request<Profile>('/me', { method: 'PATCH', body: JSON.stringify(body) });
      setProfile(saved);
      setAccount({ name: saved.name, email: saved.email, currentPassword: '' });
      if (user) updateSession({ ...user, name: saved.name, email: saved.email });
      notify(t('console.profile.saved'));
    } catch (reason) {
      if (!placeApiError<AccountForm>(reason, setAccountErrors, ACCOUNT_IDS)) setAccountError(reason instanceof Error ? reason.message : t('admin.error.save'));
    } finally {
      setAccountBusy(false);
    }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    const found: Errors<PasswordForm> = {
      currentPassword: checkPassword('currentPassword', password),
      newPassword: checkPassword('newPassword', password),
      confirmPassword: checkPassword('confirmPassword', password),
    };
    setPasswordErrors(found);
    const first = (Object.keys(PASSWORD_IDS) as (keyof PasswordForm)[]).find((key) => found[key]);
    if (first) {
      document.getElementById(PASSWORD_IDS[first])?.focus();
      return;
    }
    setPasswordBusy(true);
    setPasswordError('');
    try {
      const result = await request<{ accessToken: string; user: ConsoleUser; profile: Profile }>('/me/change-password', {
        method: 'POST',
        body: JSON.stringify(password),
      });
      updateSession(result.user, result.accessToken);
      setProfile(result.profile);
      setPassword({ currentPassword: '', newPassword: '', confirmPassword: '' });
      notify(t('console.profile.passwordChanged'));
    } catch (reason) {
      if (!placeApiError<PasswordForm>(reason, setPasswordErrors, PASSWORD_IDS))
        setPasswordError(reason instanceof Error ? reason.message : t('admin.error.changePassword'));
    } finally {
      setPasswordBusy(false);
    }
  };

  const input = <T,>(
    form: T,
    setForm: (update: (old: T) => T) => void,
    errors: Errors<T>,
    setErrors: (update: (old: Errors<T>) => Errors<T>) => void,
    key: keyof T & string,
    check: (key: keyof T, form: T) => string,
  ) => ({
    value: String(form[key] ?? ''),
    'aria-invalid': errors[key] ? true : undefined,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      const value = event.target.value;
      setForm((old) => ({ ...old, [key]: value }));
      if (errors[key]) setErrors((old) => ({ ...old, [key]: '' }));
    },
    onBlur: () => {
      if (String(form[key] ?? '')) setErrors((old) => ({ ...old, [key]: check(key, form) }));
    },
  });

  if (loadError)
    return (
      <div className={styles.page}>
        <header className={styles.header}>
          <h1>{t('console.profile.title')}</h1>
          <p>{t('console.profile.description')}</p>
        </header>
        <Banner
          tone="danger"
          action={
            <button type="button" className={button('secondary', 'sm')} onClick={load}>
              {t('admin.retry')}
            </button>
          }
        >
          {loadError}
        </Banner>
      </div>
    );

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>{t('console.profile.title')}</h1>
        <p>{t('console.profile.description')}</p>
      </header>

      <section className={styles.identity} aria-label={t('console.profile.summary')} aria-busy={!profile}>
        <span className={styles.avatar} aria-hidden="true">
          {profile ? initials(profile) : ''}
        </span>
        <div className={styles.identityText}>
          {profile ? (
            <>
              <strong>{displayName(profile)}</strong>
              <bdi dir="ltr" className={styles.email}>
                {profile.email}
              </bdi>
            </>
          ) : (
            <>
              <Skeleton width={160} height={20} />
              <Skeleton width={200} />
            </>
          )}
        </div>
        {profile && (
          <dl className={styles.facts}>
            <div>
              <dt>{t('admin.users.role')}</dt>
              <dd>
                {(profile.roles ?? []).map((role) => (
                  <Badge key={role.key} tone={role.key === 'system_admin' ? 'accent' : 'neutral'}>
                    {language === 'en' ? role.nameEn : role.nameAr}
                  </Badge>
                ))}
              </dd>
            </div>
            <div>
              <dt>{t('access.users.neighborhoods')}</dt>
              <dd>
                {profile.allAreas
                  ? t('access.users.allAreas')
                  : profile.neighborhoods?.length
                    ? profile.neighborhoods.map((area) => (language === 'en' && area.nameEn) || area.name).join(language === 'en' ? ', ' : '، ')
                    : t('access.users.noAreas')}
              </dd>
            </div>
            <div>
              <dt>{t('admin.users.lastLogin')}</dt>
              <dd>
                {profile.lastLoginAt ? <time dateTime={profile.lastLoginAt}>{formatDateTime(profile.lastLoginAt)}</time> : t('admin.users.neverSignedIn')}
              </dd>
            </div>
            <div>
              <dt>{t('console.users.created')}</dt>
              <dd>
                <time dateTime={profile.createdAt}>{formatDate(profile.createdAt)}</time>
              </dd>
            </div>
          </dl>
        )}
      </section>

      <section className={styles.section} aria-labelledby="profile-account-title">
        <div className={styles.sectionIntro}>
          <h2 id="profile-account-title">{t('console.profile.account')}</h2>
          <p>{t('console.profile.accountNote')}</p>
        </div>
        <form className={styles.card} onSubmit={saveAccount} noValidate aria-busy={accountBusy}>
          <Field id="profile-name" label={t('admin.users.name')} error={accountErrors.name}>
            <input
              id="profile-name"
              className={ui.input}
              autoComplete="name"
              disabled={!profile}
              aria-describedby="profile-name-help"
              {...input(account, setAccount, accountErrors, setAccountErrors, 'name', checkAccount)}
            />
          </Field>
          <Field id="profile-email" label={t('admin.login.email')} error={accountErrors.email}>
            <input
              id="profile-email"
              className={ui.input}
              type="email"
              dir="ltr"
              autoComplete="email"
              spellCheck={false}
              disabled={!profile}
              aria-describedby="profile-email-help"
              {...input(account, setAccount, accountErrors, setAccountErrors, 'email', checkAccount)}
            />
          </Field>
          {emailChanged && (
            <Field
              id="profile-account-password"
              label={t('admin.password.current')}
              help={t('console.profile.emailPasswordHelp')}
              error={accountErrors.currentPassword}
            >
              <input
                id="profile-account-password"
                className={ui.input}
                type="password"
                dir="ltr"
                autoComplete="current-password"
                aria-describedby="profile-account-password-help"
                {...input(account, setAccount, accountErrors, setAccountErrors, 'currentPassword', checkAccount)}
              />
            </Field>
          )}
          <div className={ui.field}>
            <span className={ui.fieldLabel}>{t('admin.users.role')}</span>
            <p className={styles.readOnly}>
              {profile ? roleNames(profile.roles, language) || t('access.role.none') : <Skeleton width={120} />}
              <small>{t('console.profile.roleNote')}</small>
            </p>
          </div>
          {accountError && (
            <Banner tone="danger" onDismiss={() => setAccountError('')}>
              {accountError}
            </Banner>
          )}
          <div className={styles.actions}>
            {accountDirty && (
              <button
                type="button"
                className={button('ghost')}
                disabled={accountBusy}
                onClick={() => {
                  if (profile) setAccount({ name: profile.name, email: profile.email, currentPassword: '' });
                  setAccountErrors({});
                  setAccountError('');
                }}
              >
                {t('console.profile.discard')}
              </button>
            )}
            <button type="submit" className={button('primary')} disabled={!accountDirty || accountBusy}>
              {accountBusy ? t('common.saving') : t('admin.form.saveChanges')}
            </button>
          </div>
        </form>
      </section>

      <section ref={securityRef} className={styles.section} aria-labelledby="profile-security-title">
        <div className={styles.sectionIntro}>
          <h2 id="profile-security-title">{t('console.profile.security')}</h2>
          <p>
            {profile?.passwordChangedAt
              ? t('console.profile.passwordChangedAt', { date: formatDate(profile.passwordChangedAt) })
              : t('console.profile.passwordNeverChanged')}
          </p>
        </div>
        <form className={styles.card} onSubmit={changePassword} noValidate aria-busy={passwordBusy}>
          <input type="text" name="username" autoComplete="username" value={profile?.email ?? ''} readOnly hidden />
          <Field id="profile-current-password" label={t('admin.password.current')} error={passwordErrors.currentPassword}>
            <input
              id="profile-current-password"
              className={ui.input}
              type="password"
              dir="ltr"
              autoComplete="current-password"
              aria-describedby="profile-current-password-help"
              {...input(password, setPassword, passwordErrors, setPasswordErrors, 'currentPassword', checkPassword)}
            />
          </Field>
          <Field
            id="profile-new-password"
            label={t('admin.password.new')}
            help={t('access.password.hint', { min: PASSWORD_MIN })}
            error={passwordErrors.newPassword}
          >
            <input
              id="profile-new-password"
              className={ui.input}
              type="password"
              dir="ltr"
              autoComplete="new-password"
              aria-describedby="profile-new-password-help"
              {...input(password, setPassword, passwordErrors, setPasswordErrors, 'newPassword', checkPassword)}
            />
          </Field>
          <Field id="profile-confirm-password" label={t('console.profile.confirmPassword')} error={passwordErrors.confirmPassword}>
            <input
              id="profile-confirm-password"
              className={ui.input}
              type="password"
              dir="ltr"
              autoComplete="new-password"
              aria-describedby="profile-confirm-password-help"
              {...input(password, setPassword, passwordErrors, setPasswordErrors, 'confirmPassword', checkPassword)}
            />
          </Field>
          <p className={cx(ui.muted, styles.note)}>
            <Icon name="info" />
            {t('console.profile.sessionsNote')}
          </p>
          {passwordError && (
            <Banner tone="danger" onDismiss={() => setPasswordError('')}>
              {passwordError}
            </Banner>
          )}
          <div className={styles.actions}>
            <button type="submit" className={button('primary')} disabled={passwordBusy || !profile}>
              {passwordBusy ? t('common.saving') : t('admin.password.change')}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
