'use client';
/**
 * Users (users.manage, DESIGN.md §12): accounts with their roles, neighbourhoods and state. Create and edit open a
 * slide-over with the role choice and the neighbourhoods the person works in ("all neighbourhoods" or a list).
 * Suspending, reactivating, resetting a password and unlocking each ask for confirmation naming the person; a reset
 * shows the temporary password once. The API keeps at least one active system administrator and refuses removing
 * your own administrator role or suspending yourself; the UI disables those controls too.
 */
import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react';
import styles from '../register/register.module.css';
import access from '../access/access.module.css';
import type { PageProps } from '../AdminConsole';
import { displayName, initials, type RoleSummary } from '../session';
import { Badge, Banner, Collapsible, Empty, Icon, IconButton, Skeleton, button, cx, ui, useCopy } from '../ui';
import { Select } from '../Select';
import Dialog, { ConfirmDialog } from '../../admin/Dialog';
import { PASSWORD_FIELD_ERRORS, PASSWORD_MIN, tooShort } from '../password';
import { useI18n } from '@/i18n/react';
import { formatDate, formatDateTime, formatNumber } from '@/i18n/format';

type Area = { id: string; name: string; nameEn: string | null };
type Account = {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  allAreas: boolean;
  mustChangePassword: boolean;
  locked: boolean;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  roles: (RoleSummary & { id: string })[];
  neighborhoods: Area[];
};
type Role = RoleSummary & { id: string; isSystem: boolean; descriptionAr?: string | null; descriptionEn?: string | null };
type Form = { name: string; email: string; password: string; roleId: string; allAreas: boolean; areas: string[] };
type Confirm = { kind: 'suspend' | 'reactivate' | 'reset' | 'unlock'; account: Account };
const READABLE = /[^\s?�]/u;
const ADMIN = 'system_admin';

export default function UsersPage({ request, user, notify }: PageProps) {
  const { t, language } = useI18n();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const [form, setForm] = useState<Form>({ name: '', email: '', password: '', roleId: '', allAreas: false, areas: [] });
  const [formErrors, setFormErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [secret, setSecret] = useState<{ name: string; password: string } | null>(null);
  const { copied, copy } = useCopy();
  const n = (value: number) => formatNumber(value, { maximumFractionDigits: 0 });
  const roleName = (role: RoleSummary) => (language === 'en' ? role.nameEn : role.nameAr) || role.key;
  const areaName = (area: Area) => (language === 'en' && area.nameEn) || area.name;

  const load = useCallback(() => {
    setError('');
    Promise.all([request<Account[]>('/admin/users'), request<Role[]>('/admin/roles'), request<Area[]>('/neighborhoods')])
      .then(([list, roleList, areaList]) => {
        setAccounts(list);
        setRoles(roleList);
        setAreas(areaList);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : t('admin.error.server')));
  }, [request, t]);
  useEffect(() => {
    load();
  }, [load]);

  const fieldRole = roles.find((role) => role.key === 'field_engineer');
  const open = (target: Account | 'new') => {
    setEditing(target);
    setFormErrors({});
    setFormError('');
    setForm(
      target === 'new'
        ? { name: '', email: '', password: '', roleId: fieldRole?.id ?? roles[0]?.id ?? '', allAreas: false, areas: [] }
        : {
            name: target.name,
            email: target.email,
            password: '',
            roleId: target.roles[0]?.id ?? '',
            allAreas: target.allAreas,
            areas: target.neighborhoods.map((area) => area.id),
          },
    );
  };
  const check = (key: keyof Form, values: Form): string => {
    if (key === 'name') return values.name.trim().length < 2 || !READABLE.test(values.name) ? t('console.users.nameRule') : '';
    if (key === 'email' && editing === 'new') return /^\S+@\S+\.\S+$/.test(values.email.trim()) ? '' : t('console.users.emailRule');
    if (key === 'password' && editing === 'new') return tooShort(values.password) ? t('access.password.tooShort') : '';
    if (key === 'roleId') return values.roleId ? '' : t('access.users.chooseRole');
    return '';
  };
  const self = (account: Account) => account.id === user?.id;
  const isAdmin = (account: Account) => account.roles.some((role) => role.key === ADMIN);
  const activeAdmins = (accounts ?? []).filter((account) => account.isActive && isAdmin(account)).length;
  const editingSelf = editing !== null && editing !== 'new' && self(editing);
  const selectedRole = roles.find((role) => role.id === form.roleId);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const found = { name: check('name', form), email: check('email', form), password: check('password', form), roleId: check('roleId', form) };
    setFormErrors(found);
    const first = (Object.keys(found) as (keyof typeof found)[]).find((key) => found[key]);
    if (first) {
      document.getElementById(`user-${first}`)?.focus();
      return;
    }
    setBusy(true);
    setFormError('');
    const scope = { allAreas: form.allAreas, neighborhoodIds: form.allAreas ? [] : form.areas };
    try {
      if (editing === 'new') {
        await request('/admin/users', {
          method: 'POST',
          body: JSON.stringify({ name: form.name.trim(), email: form.email.trim(), password: form.password, roleIds: [form.roleId], ...scope }),
        });
        notify(t('admin.notice.userCreated'));
      } else if (editing) {
        await request(`/admin/users/${encodeURIComponent(editing.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: form.name.trim(), ...(editingSelf ? {} : { roleIds: [form.roleId] }), ...scope }),
        });
        notify(t('admin.notice.saved'));
      }
      setEditing(null);
      load();
    } catch (reason) {
      const raw = String((reason as { raw?: string }).raw ?? '');
      const policy = Object.entries(PASSWORD_FIELD_ERRORS).find(([text]) => raw.includes(text));
      if (policy) {
        setFormErrors((old) => ({ ...old, password: t(policy[1]) }));
        document.getElementById('user-password')?.focus();
      } else setFormError(reason instanceof Error ? reason.message : t('admin.error.createUser'));
    } finally {
      setBusy(false);
    }
  };

  const run = async ({ kind, account }: Confirm) => {
    setBusy(true);
    const name = displayName(account);
    try {
      const path = `/admin/users/${encodeURIComponent(account.id)}/${kind === 'reset' ? 'reset-password' : kind}`;
      const result = await request<{ temporaryPassword?: string }>(path, { method: 'POST', body: kind === 'reset' ? '{}' : undefined });
      if (kind === 'reset' && result.temporaryPassword) setSecret({ name, password: result.temporaryPassword });
      else notify(t(kind === 'suspend' ? 'console.users.suspended' : kind === 'reactivate' ? 'console.users.activated' : 'access.users.unlocked', { name }));
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.updateUser'));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const list = accounts ?? [];
  const counts = {
    total: list.length,
    admins: list.filter(isAdmin).length,
    active: list.filter((account) => account.isActive).length,
    attention: list.filter((account) => account.locked || !account.isActive).length,
  };
  const scopeLabel = (account: Account) =>
    account.allAreas
      ? t('access.users.allAreas')
      : account.neighborhoods.length
        ? account.neighborhoods.map(areaName).join(language === 'en' ? ', ' : '، ')
        : null;
  const stateBadge = (account: Account) =>
    !account.isActive ? (
      <Badge>{t('admin.users.suspended')}</Badge>
    ) : account.locked ? (
      <Badge tone="danger">{t('access.users.locked')}</Badge>
    ) : account.mustChangePassword ? (
      <Badge tone="warning">{t('access.users.mustChange')}</Badge>
    ) : (
      <Badge tone="success">{t('admin.users.active')}</Badge>
    );
  const confirmCopy: Record<
    Confirm['kind'],
    {
      title: 'console.users.suspendTitle' | 'console.users.activateTitle' | 'access.users.resetTitle' | 'access.users.unlockTitle';
      body: 'console.users.suspendBody' | 'console.users.activateBody' | 'access.users.resetBody' | 'access.users.unlockBody';
      action: 'admin.users.suspend' | 'admin.users.activate' | 'access.users.reset' | 'access.users.unlock';
    }
  > = {
    suspend: { title: 'console.users.suspendTitle', body: 'console.users.suspendBody', action: 'admin.users.suspend' },
    reactivate: { title: 'console.users.activateTitle', body: 'console.users.activateBody', action: 'admin.users.activate' },
    reset: { title: 'access.users.resetTitle', body: 'access.users.resetBody', action: 'access.users.reset' },
    unlock: { title: 'access.users.unlockTitle', body: 'access.users.unlockBody', action: 'access.users.unlock' },
  };
  const lastAdmin = (account: Account) => isAdmin(account) && account.isActive && activeAdmins <= 1;

  return (
    <div className={styles.listColumn}>
      <header className={styles.pageHeader}>
        <div>
          <h1>{t('admin.section.users')}</h1>
          <p>{t('access.users.description')}</p>
        </div>
        <div className={styles.headerActions}>
          <IconButton icon="refresh" label={t('admin.refresh')} onClick={load} variant="outline" side="bottom-end" />
          <button type="button" className={button('primary')} onClick={() => open('new')} disabled={!roles.length}>
            <Icon name="userPlus" />
            {t('admin.users.create')}
          </button>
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

      <Collapsible id="users.kpi" persist level={2} title={t('console.users.summary')} className={styles.kpiBlock}>
        <dl className={styles.kpis}>
          {(
            [
              ['console.users.total', counts.total],
              ['console.users.admins', counts.admins],
              ['admin.users.active', counts.active],
              ['access.users.attention', counts.attention],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className={styles.kpi}>
              <dt>{t(label)}</dt>
              <dd>{accounts ? <bdi className={styles.kpiValue}>{n(value)}</bdi> : <Skeleton width={48} height={24} />}</dd>
            </div>
          ))}
        </dl>
      </Collapsible>

      <section className={styles.tableCard} aria-label={t('admin.users.caption')}>
        <div className={styles.tableScroll} aria-busy={!accounts}>
          <table className={styles.table}>
            <caption className={styles.srOnly}>{t('admin.users.caption')}</caption>
            <thead>
              <tr>
                <th scope="col" className={styles.expandHead}>
                  <span className={styles.srOnly}>{t('console.table.details')}</span>
                </th>
                <th scope="col" className={styles.nameHead}>
                  {t('admin.users.user')}
                </th>
                <th scope="col">{t('admin.users.role')}</th>
                <th scope="col" className={styles.hideNarrow}>
                  {t('access.users.neighborhoods')}
                </th>
                <th scope="col" className={styles.hideNarrow}>
                  {t('admin.field.status')}
                </th>
                <th scope="col" className={cx(styles.hideNarrow, styles.numHead)}>
                  {t('admin.users.lastLogin')}
                </th>
                <th scope="col" className={styles.actionsHead}>
                  <span className={styles.srOnly}>{t('admin.table.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {!accounts
                ? Array.from({ length: 4 }, (_, index) => (
                    <tr key={index} className={styles.skeletonRow} aria-hidden="true">
                      <td />
                      <th scope="row">
                        <Skeleton width="50%" />
                        <Skeleton width="40%" height={10} />
                      </th>
                      <td>
                        <Skeleton width={64} />
                      </td>
                      <td className={styles.hideNarrow}>
                        <Skeleton width={80} />
                      </td>
                      <td className={styles.hideNarrow}>
                        <Skeleton width={56} />
                      </td>
                      <td className={styles.hideNarrow}>
                        <Skeleton width={90} />
                      </td>
                      <td />
                    </tr>
                  ))
                : list.map((account) => {
                    const isOpen = expanded.has(account.id),
                      name = displayName(account),
                      scope = scopeLabel(account);
                    return (
                      <Fragment key={account.id}>
                        <tr className={styles.row} data-open={isOpen ? 'true' : undefined} data-deleted={account.isActive ? undefined : 'true'}>
                          <td className={styles.expandCell}>
                            <button
                              type="button"
                              className={styles.expandButton}
                              aria-expanded={isOpen}
                              aria-controls={`user-row-${account.id}`}
                              aria-label={t('console.table.expandRow', { name })}
                              onClick={() =>
                                setExpanded((old) => {
                                  const next = new Set(old);
                                  if (next.has(account.id)) next.delete(account.id);
                                  else next.add(account.id);
                                  return next;
                                })
                              }
                            >
                              <Icon name="chevronDown" className={styles.rowChevron} />
                            </button>
                          </td>
                          <th scope="row" className={styles.nameCell}>
                            <span className={styles.userCell}>
                              <span className={styles.avatar} aria-hidden="true">
                                {initials(account)}
                              </span>
                              <span>
                                <span className={styles.rowTitle}>
                                  {name}
                                  {self(account) && <span className={ui.muted}> {t('console.users.you')}</span>}
                                </span>
                                <small>
                                  <bdi dir="ltr">{account.email}</bdi>
                                </small>
                              </span>
                            </span>
                          </th>
                          <td>
                            {account.roles.length ? (
                              account.roles.map((role) => (
                                <Badge key={role.id} tone={role.key === ADMIN ? 'accent' : 'neutral'}>
                                  {roleName(role)}
                                </Badge>
                              ))
                            ) : (
                              <span className={ui.muted}>{t('access.role.none')}</span>
                            )}
                          </td>
                          <td className={styles.hideNarrow}>{scope ?? <span className={ui.muted}>{t('access.users.noAreas')}</span>}</td>
                          <td className={styles.hideNarrow}>{stateBadge(account)}</td>
                          <td className={cx(styles.hideNarrow, styles.num)}>
                            {account.lastLoginAt ? formatDate(account.lastLoginAt) : <span className={ui.muted}>{t('admin.users.neverSignedIn')}</span>}
                          </td>
                          <td className={styles.actionsCell}>
                            <IconButton icon="edit" label={t('console.users.editNamed', { name })} onClick={() => open(account)} size="sm" side="bottom-end" />
                            {account.locked && (
                              <IconButton
                                icon="lock"
                                label={t('access.users.unlockNamed', { name })}
                                onClick={() => setConfirm({ kind: 'unlock', account })}
                                size="sm"
                                side="bottom-end"
                              />
                            )}
                            <IconButton
                              icon="refresh"
                              label={t('access.users.resetNamed', { name })}
                              onClick={() => setConfirm({ kind: 'reset', account })}
                              size="sm"
                              side="bottom-end"
                              disabled={self(account)}
                            />
                            <IconButton
                              icon={account.isActive ? 'logout' : 'restore'}
                              label={t(account.isActive ? 'console.users.suspendNamed' : 'console.users.activateNamed', { name })}
                              onClick={() => setConfirm({ kind: account.isActive ? 'suspend' : 'reactivate', account })}
                              size="sm"
                              side="bottom-end"
                              disabled={self(account) || (account.isActive && lastAdmin(account))}
                              className={account.isActive ? styles.dangerIcon : undefined}
                            />
                          </td>
                        </tr>
                        {isOpen && (
                          <tr id={`user-row-${account.id}`} className={styles.detailRow}>
                            <td colSpan={7}>
                              <div className={styles.rowDetails}>
                                <dl>
                                  <div>
                                    <dt>{t('admin.login.email')}</dt>
                                    <dd>
                                      <bdi dir="ltr" className={styles.code}>
                                        {account.email}
                                      </bdi>
                                    </dd>
                                  </div>
                                  <div>
                                    <dt>{t('admin.users.role')}</dt>
                                    <dd>{account.roles.map(roleName).join(language === 'en' ? ', ' : '، ') || <Empty />}</dd>
                                  </div>
                                  <div>
                                    <dt>{t('access.users.neighborhoods')}</dt>
                                    <dd>{scope ?? t('access.users.noAreas')}</dd>
                                  </div>
                                  <div>
                                    <dt>{t('admin.field.status')}</dt>
                                    <dd>{stateBadge(account)}</dd>
                                  </div>
                                  {account.locked && account.lockedUntil && (
                                    <div>
                                      <dt>{t('access.users.lockedUntil')}</dt>
                                      <dd>
                                        <span className={styles.date}>{formatDateTime(account.lockedUntil)}</span>
                                      </dd>
                                    </div>
                                  )}
                                  <div>
                                    <dt>{t('admin.users.lastLogin')}</dt>
                                    <dd>
                                      {account.lastLoginAt ? (
                                        <span className={styles.date}>{formatDate(account.lastLoginAt)}</span>
                                      ) : (
                                        t('admin.users.neverSignedIn')
                                      )}
                                    </dd>
                                  </div>
                                  <div>
                                    <dt>{t('console.users.created')}</dt>
                                    <dd>{account.createdAt ? <span className={styles.date}>{formatDate(account.createdAt)}</span> : <Empty />}</dd>
                                  </div>
                                </dl>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
              {accounts && !list.length && (
                <tr>
                  <td colSpan={7} className={styles.emptyCell}>
                    <div className={styles.emptyState}>
                      <strong>{t('admin.users.emptyTitle')}</strong>
                      <p>{t('admin.users.emptyBody')}</p>
                      <button type="button" className={button('primary')} onClick={() => open('new')}>
                        <Icon name="userPlus" />
                        {t('admin.users.create')}
                      </button>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <footer className={styles.pager}>
          <span className={ui.muted}>{t('console.users.count', { count: list.length })}</span>
        </footer>
      </section>

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        busy={busy}
        title={editing === 'new' ? t('admin.users.formTitle') : t('console.users.editTitle')}
        size="md"
      >
        <form onSubmit={save} className={styles.sheetForm} noValidate>
          <div className={ui.field}>
            <label htmlFor="user-name">{t('admin.users.name')}</label>
            <input
              id="user-name"
              className={ui.input}
              autoComplete="name"
              value={form.name}
              aria-invalid={formErrors.name ? true : undefined}
              aria-describedby="user-name-help"
              onChange={(event) => {
                setForm((old) => ({ ...old, name: event.target.value }));
                setFormErrors((old) => ({ ...old, name: '' }));
              }}
              onBlur={() => setFormErrors((old) => ({ ...old, name: check('name', form) }))}
            />
            <small id="user-name-help" data-error={formErrors.name ? '' : undefined}>
              {formErrors.name}
            </small>
          </div>
          {editing === 'new' ? (
            <>
              <div className={ui.field}>
                <label htmlFor="user-email">{t('admin.login.email')}</label>
                <input
                  id="user-email"
                  className={ui.input}
                  type="email"
                  dir="ltr"
                  autoComplete="off"
                  value={form.email}
                  aria-invalid={formErrors.email ? true : undefined}
                  aria-describedby="user-email-help"
                  onChange={(event) => {
                    setForm((old) => ({ ...old, email: event.target.value }));
                    setFormErrors((old) => ({ ...old, email: '' }));
                  }}
                  onBlur={() => setFormErrors((old) => ({ ...old, email: check('email', form) }))}
                />
                <small id="user-email-help" data-error={formErrors.email ? '' : undefined}>
                  {formErrors.email}
                </small>
              </div>
              <div className={ui.field}>
                <label htmlFor="user-password">{t('access.users.initialPassword')}</label>
                <input
                  id="user-password"
                  className={ui.input}
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={form.password}
                  aria-invalid={formErrors.password ? true : undefined}
                  aria-describedby="user-password-help"
                  onChange={(event) => {
                    setForm((old) => ({ ...old, password: event.target.value }));
                    setFormErrors((old) => ({ ...old, password: '' }));
                  }}
                  onBlur={() => setFormErrors((old) => ({ ...old, password: check('password', form) }))}
                />
                <small id="user-password-help" data-error={formErrors.password ? '' : undefined}>
                  {formErrors.password || t('access.users.initialPasswordHelp', { min: PASSWORD_MIN })}
                </small>
              </div>
            </>
          ) : (
            editing && (
              <div className={ui.field}>
                <span className={ui.fieldLabel}>{t('admin.login.email')}</span>
                <bdi dir="ltr" className={styles.code}>
                  {editing.email}
                </bdi>
              </div>
            )
          )}
          <div className={ui.field}>
            <label htmlFor="user-roleId">{t('admin.users.role')}</label>
            <Select
              id="user-roleId"
              value={form.roleId}
              disabled={editingSelf}
              aria-describedby="user-role-help"
              onChange={(event) => setForm((old) => ({ ...old, roleId: event.target.value }))}
              options={roles.map((role) => ({ value: role.id, label: roleName(role) }))}
            />
            <small id="user-role-help" data-error={formErrors.roleId ? '' : undefined}>
              {formErrors.roleId ||
                (editingSelf
                  ? t('console.users.ownRole')
                  : selectedRole
                    ? ((language === 'en' ? selectedRole.descriptionEn : selectedRole.descriptionAr) ?? '')
                    : '')}
            </small>
          </div>
          <fieldset className={access.area}>
            <legend>{t('access.users.neighborhoods')}</legend>
            <label className={access.toggle}>
              <input type="checkbox" checked={form.allAreas} onChange={(event) => setForm((old) => ({ ...old, allAreas: event.target.checked }))} />
              {t('access.users.allAreasOption')}
            </label>
            <div className={access.choices} aria-disabled={form.allAreas ? 'true' : undefined} role="group" aria-label={t('access.users.neighborhoods')}>
              {areas.map((area) => (
                <label key={area.id} className={access.choice}>
                  <input
                    type="checkbox"
                    disabled={form.allAreas}
                    checked={form.allAreas || form.areas.includes(area.id)}
                    onChange={(event) =>
                      setForm((old) => ({ ...old, areas: event.target.checked ? [...old.areas, area.id] : old.areas.filter((id) => id !== area.id) }))
                    }
                  />
                  {areaName(area)}
                </label>
              ))}
              {!areas.length && <span className={ui.muted}>{t('access.users.noNeighborhoods')}</span>}
            </div>
            <small className={ui.muted}>{t('access.users.areasHelp')}</small>
          </fieldset>
          {formError && <Banner tone="danger">{formError}</Banner>}
          <div className={styles.sheetActions}>
            <button type="button" className={button('secondary')} onClick={() => setEditing(null)} disabled={busy}>
              {t('common.cancel')}
            </button>
            <button type="submit" className={button('primary')} disabled={busy} aria-busy={busy}>
              {busy ? t('common.saving') : editing === 'new' ? t('admin.users.submit') : t('admin.form.saveChanges')}
            </button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={confirm !== null}
        busy={busy}
        title={confirm ? t(confirmCopy[confirm.kind].title, { name: displayName(confirm.account) }) : ''}
        body={confirm ? t(confirmCopy[confirm.kind].body) : ''}
        confirmLabel={confirm ? t(confirmCopy[confirm.kind].action) : ''}
        tone={confirm?.kind === 'suspend' || confirm?.kind === 'reset' ? 'danger' : 'neutral'}
        onConfirm={() => {
          if (confirm) void run(confirm);
        }}
        onCancel={() => setConfirm(null)}
      />

      <Dialog open={secret !== null} onClose={() => setSecret(null)} variant="center" title={t('access.users.tempTitle', { name: secret?.name ?? '' })}>
        <p>{t('access.users.tempBody')}</p>
        <div className={access.secret}>
          <bdi dir="ltr">{secret?.password}</bdi>
          <button type="button" className={button('secondary', 'sm')} onClick={() => secret && void copy(secret.password)}>
            <Icon name={copied ? 'check' : 'copy'} />
            {t(copied ? 'console.copied' : 'access.users.copyPassword')}
          </button>
        </div>
        <div className={styles.sheetActions}>
          <button type="button" className={button('primary')} onClick={() => setSecret(null)}>
            {t('access.users.tempDone')}
          </button>
        </div>
      </Dialog>
    </div>
  );
}
