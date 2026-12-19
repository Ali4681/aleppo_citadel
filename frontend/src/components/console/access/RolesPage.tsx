'use client';
/**
 * Roles & permissions (roles.manage): one card per role with its user count, and a slide-over with the permission
 * checklist grouped by area, so new roles are made here without code. Built-in roles cannot be deleted; the system
 * administrator role always holds every permission (its list is shown locked). A role with users cannot be deleted.
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import styles from '../register/register.module.css';
import access from './access.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, Icon, IconButton, Skeleton, button, ui } from '../ui';
import { Select } from '../Select';
import Dialog, { ConfirmDialog } from '../../admin/Dialog';
import { useI18n } from '@/i18n/react';
import type { MessageKey } from '@/i18n/translate';
import { formatNumber } from '@/i18n/format';

type PermissionRow = { key: string; area: string; nameEn: string; nameAr: string };
type Role = {
  id: string;
  key: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  isSystem: boolean;
  landing: string;
  permissions: string[];
  userCount: number;
};
type Form = { key: string; nameAr: string; nameEn: string; descriptionAr: string; descriptionEn: string; landing: string; permissions: string[] };
const AREA_LABEL: Record<string, MessageKey> = {
  overview: 'access.area.overview',
  data: 'access.area.data',
  fields: 'access.area.fields',
  workflow: 'access.area.workflow',
  reports: 'access.area.reports',
  admin: 'access.area.admin',
  utilities: 'access.area.utilities',
};
const LANDINGS = ['dashboard', 'buildings', 'review', 'costs', 'heritage', 'map', 'edits'] as const;
const LANDING_LABEL: Record<(typeof LANDINGS)[number], MessageKey> = {
  dashboard: 'console.nav.dashboard',
  buildings: 'admin.section.buildings',
  review: 'access.nav.review',
  costs: 'access.nav.costs',
  heritage: 'access.nav.heritage',
  map: 'console.nav.map3d',
  edits: 'edits.nav',
};
const ADMIN = 'system_admin';
const EMPTY: Form = {
  key: '',
  nameAr: '',
  nameEn: '',
  descriptionAr: '',
  descriptionEn: '',
  landing: 'dashboard',
  permissions: ['dashboard.view', 'map.view'],
};

export default function RolesPage({ request, notify }: PageProps) {
  const { t, language } = useI18n();
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [permissions, setPermissions] = useState<PermissionRow[]>([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [formError, setFormError] = useState('');
  const [keyError, setKeyError] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Role | null>(null);

  const load = useCallback(() => {
    setError('');
    Promise.all([request<Role[]>('/admin/roles'), request<PermissionRow[]>('/admin/permissions')])
      .then(([roleList, permissionList]) => {
        setRoles(roleList);
        setPermissions(permissionList);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : t('admin.error.server')));
  }, [request, t]);
  useEffect(() => {
    load();
  }, [load]);

  const areas = useMemo(() => {
    const groups = new Map<string, PermissionRow[]>();
    for (const permission of permissions) groups.set(permission.area, [...(groups.get(permission.area) ?? []), permission]);
    return [...groups];
  }, [permissions]);
  const name = (role: Pick<Role, 'nameAr' | 'nameEn' | 'key'>) => (language === 'en' ? role.nameEn : role.nameAr) || role.key;
  const label = (permission: PermissionRow) => (language === 'en' ? permission.nameEn : permission.nameAr);
  const locked = editing !== null && editing !== 'new' && editing.key === ADMIN;

  const open = (target: Role | 'new') => {
    setEditing(target);
    setFormError('');
    setKeyError('');
    setForm(
      target === 'new'
        ? EMPTY
        : {
            key: target.key,
            nameAr: target.nameAr,
            nameEn: target.nameEn,
            descriptionAr: target.descriptionAr ?? '',
            descriptionEn: target.descriptionEn ?? '',
            landing: target.landing,
            permissions: target.permissions,
          },
    );
  };
  const toggle = (key: string, on: boolean) =>
    setForm((old) => ({ ...old, permissions: on ? [...new Set([...old.permissions, key])] : old.permissions.filter((item) => item !== key) }));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (editing === 'new' && !/^[a-z][a-z0-9_]{2,39}$/.test(form.key)) {
      setKeyError(t('access.roles.keyRule'));
      document.getElementById('role-key')?.focus();
      return;
    }
    if (form.nameAr.trim().length < 2 || form.nameEn.trim().length < 2) {
      setFormError(t('access.roles.nameRule'));
      return;
    }
    setBusy(true);
    setFormError('');
    const body = {
      nameAr: form.nameAr.trim(),
      nameEn: form.nameEn.trim(),
      descriptionAr: form.descriptionAr.trim(),
      descriptionEn: form.descriptionEn.trim(),
      landing: form.landing,
      ...(locked ? {} : { permissions: form.permissions }),
    };
    try {
      if (editing === 'new') await request('/admin/roles', { method: 'POST', body: JSON.stringify({ key: form.key, ...body }) });
      else if (editing) await request(`/admin/roles/${encodeURIComponent(editing.id)}`, { method: 'PATCH', body: JSON.stringify(body) });
      notify(t(editing === 'new' ? 'access.roles.created' : 'admin.notice.saved', { name: form.nameEn }));
      setEditing(null);
      load();
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : t('admin.error.save'));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (role: Role) => {
    setBusy(true);
    try {
      await request(`/admin/roles/${encodeURIComponent(role.id)}`, { method: 'DELETE' });
      notify(t('access.roles.deleted', { name: name(role) }));
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.action'));
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  };

  return (
    <div className={styles.listColumn}>
      <header className={styles.pageHeader}>
        <div>
          <h1>{t('access.nav.roles')}</h1>
          <p>{t('access.roles.description')}</p>
        </div>
        <div className={styles.headerActions}>
          <IconButton icon="refresh" label={t('admin.refresh')} onClick={load} variant="outline" side="bottom-end" />
          <button type="button" className={button('primary')} onClick={() => open('new')} disabled={!permissions.length}>
            <Icon name="plus" />
            {t('access.roles.create')}
          </button>
        </div>
      </header>
      {error && (
        <Banner tone="danger" onDismiss={() => setError('')}>
          {error}
        </Banner>
      )}

      <div className={access.roleCards}>
        {!roles
          ? Array.from({ length: 6 }, (_, index) => (
              <div key={index} className={access.roleCard}>
                <Skeleton width="60%" height={18} />
                <Skeleton width="90%" />
                <Skeleton width="40%" />
              </div>
            ))
          : roles.map((role) => (
              <article key={role.id} className={access.roleCard} aria-labelledby={`role-${role.id}`}>
                <h3 id={`role-${role.id}`}>
                  {name(role)}
                  {role.isSystem && <Badge>{t('access.roles.builtIn')}</Badge>}
                </h3>
                <p>{(language === 'en' ? role.descriptionEn : role.descriptionAr) || t('access.roles.noDescription')}</p>
                <div className={access.roleMeta}>
                  <span>{t('access.roles.permissionCount', { count: role.permissions.length })}</span>
                  <span aria-hidden="true">·</span>
                  <span>{t('access.roles.userCount', { count: role.userCount })}</span>
                  <bdi dir="ltr" className={styles.code}>
                    {role.key}
                  </bdi>
                </div>
                <div className={access.roleActions}>
                  <button type="button" className={button('secondary', 'sm')} onClick={() => open(role)}>
                    <Icon name="edit" />
                    {t('access.roles.edit')}
                  </button>
                  {!role.isSystem && (
                    <button
                      type="button"
                      className={button('dangerGhost', 'sm')}
                      onClick={() => setRemoving(role)}
                      disabled={role.userCount > 0}
                      title={role.userCount ? t('access.error.roleInUse') : undefined}
                    >
                      <Icon name="trash" />
                      {t('access.roles.delete')}
                    </button>
                  )}
                </div>
              </article>
            ))}
      </div>

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        busy={busy}
        size="lg"
        title={editing === 'new' ? t('access.roles.create') : t('access.roles.editTitle', { name: editing ? name(editing) : '' })}
      >
        <form onSubmit={save} className={styles.sheetForm} noValidate>
          {editing === 'new' && (
            <div className={ui.field}>
              <label htmlFor="role-key">{t('access.roles.key')}</label>
              <input
                id="role-key"
                className={ui.input}
                dir="ltr"
                value={form.key}
                aria-invalid={keyError ? true : undefined}
                aria-describedby="role-key-help"
                onChange={(event) => {
                  setForm((old) => ({ ...old, key: event.target.value.toLowerCase() }));
                  setKeyError('');
                }}
              />
              <small id="role-key-help" data-error={keyError ? '' : undefined}>
                {keyError || t('access.roles.keyHelp')}
              </small>
            </div>
          )}
          <div className={styles.formGrid}>
            <div className={ui.field}>
              <label htmlFor="role-name-ar">{t('access.roles.nameAr')}</label>
              <input
                id="role-name-ar"
                className={ui.input}
                dir="rtl"
                value={form.nameAr}
                onChange={(event) => setForm((old) => ({ ...old, nameAr: event.target.value }))}
              />
            </div>
            <div className={ui.field}>
              <label htmlFor="role-name-en">{t('access.roles.nameEn')}</label>
              <input
                id="role-name-en"
                className={ui.input}
                dir="ltr"
                value={form.nameEn}
                onChange={(event) => setForm((old) => ({ ...old, nameEn: event.target.value }))}
              />
            </div>
            <div className={ui.field}>
              <label htmlFor="role-desc-ar">{t('access.roles.descriptionAr')}</label>
              <textarea
                id="role-desc-ar"
                className={ui.input}
                dir="rtl"
                rows={2}
                value={form.descriptionAr}
                onChange={(event) => setForm((old) => ({ ...old, descriptionAr: event.target.value }))}
              />
            </div>
            <div className={ui.field}>
              <label htmlFor="role-desc-en">{t('access.roles.descriptionEn')}</label>
              <textarea
                id="role-desc-en"
                className={ui.input}
                dir="ltr"
                rows={2}
                value={form.descriptionEn}
                onChange={(event) => setForm((old) => ({ ...old, descriptionEn: event.target.value }))}
              />
            </div>
            <div className={ui.field}>
              <label htmlFor="role-landing">{t('access.roles.landing')}</label>
              <Select
                id="role-landing"
                value={form.landing}
                onChange={(event) => setForm((old) => ({ ...old, landing: event.target.value }))}
                options={LANDINGS.map((value) => ({ value, label: t(LANDING_LABEL[value]) }))}
              />
            </div>
          </div>
          {locked && <Banner tone="info">{t('access.error.adminRoleLocked')}</Banner>}
          <section className={access.permTable} aria-labelledby="role-permissions-title">
            <div className={access.permHead}>
              <div>
                <h3 id="role-permissions-title">{t('access.roles.permissionsTitle')}</h3>
                <p>{t('access.roles.permissionsHelp')}</p>
              </div>
              <div className={access.permTools}>
                <span className={access.permTotal} aria-live="polite">
                  {t('access.roles.selectedOf', {
                    count: locked ? permissions.length : form.permissions.filter((key) => permissions.some((item) => item.key === key)).length,
                    total: permissions.length,
                  })}
                </span>
                {!locked && (
                  <>
                    <button
                      type="button"
                      className={button('ghost', 'sm')}
                      onClick={() => setForm((old) => ({ ...old, permissions: permissions.map((item) => item.key) }))}
                    >
                      {t('access.roles.selectAll')}
                    </button>
                    <button type="button" className={button('ghost', 'sm')} onClick={() => setForm((old) => ({ ...old, permissions: [] }))}>
                      {t('access.roles.clearAll')}
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className={access.permScroll}>
              <table className={access.perms}>
                <caption className={styles.srOnly}>{t('access.roles.permissionsTitle')}</caption>
                <thead>
                  <tr>
                    <th scope="col" className={access.permCheck}>
                      <span className={styles.srOnly}>{t('access.roles.selectAll')}</span>
                    </th>
                    <th scope="col">{t('access.roles.permission')}</th>
                    <th scope="col">{t('access.roles.permissionKey')}</th>
                  </tr>
                </thead>
                {areas.map(([area, items]) => {
                  const areaName = t(AREA_LABEL[area] ?? 'access.area.data');
                  const on = items.filter((item) => locked || form.permissions.includes(item.key)).length;
                  return (
                    <tbody key={area}>
                      <tr className={access.permArea}>
                        <td className={access.permCheck}>
                          <input
                            type="checkbox"
                            aria-label={t('access.roles.selectArea', { area: areaName })}
                            disabled={locked}
                            checked={on === items.length}
                            ref={(input) => {
                              if (input) input.indeterminate = on > 0 && on < items.length;
                            }}
                            onChange={(event) => {
                              const keys = items.map((item) => item.key);
                              setForm((old) => ({
                                ...old,
                                permissions: event.target.checked
                                  ? [...new Set([...old.permissions, ...keys])]
                                  : old.permissions.filter((key) => !keys.includes(key)),
                              }));
                            }}
                          />
                        </td>
                        <th scope="rowgroup" colSpan={2}>
                          <span>{areaName}</span>
                          <span className={access.permAreaCount}>{t('access.roles.areaCount', { count: on, total: items.length })}</span>
                        </th>
                      </tr>
                      {items.map((permission) => {
                        const checked = locked || form.permissions.includes(permission.key);
                        const id = `perm-${permission.key.replace(/[^a-z0-9]/gi, '-')}`;
                        return (
                          <tr
                            key={permission.key}
                            className={access.permRow}
                            data-checked={checked ? 'true' : undefined}
                            data-locked={locked ? 'true' : undefined}
                            onClick={(event) => {
                              if (locked || (event.target as HTMLElement).closest('input,label')) return;
                              toggle(permission.key, !checked);
                            }}
                          >
                            <td className={access.permCheck}>
                              <input
                                id={id}
                                type="checkbox"
                                checked={checked}
                                disabled={locked}
                                onChange={(event) => toggle(permission.key, event.target.checked)}
                              />
                            </td>
                            <td>
                              <label htmlFor={id}>{label(permission)}</label>
                            </td>
                            <td>
                              <bdi dir="ltr" className={access.permKey}>
                                {permission.key}
                              </bdi>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  );
                })}
              </table>
            </div>
          </section>
          {formError && <Banner tone="danger">{formError}</Banner>}
          <div className={styles.sheetActions}>
            <button type="button" className={button('secondary')} onClick={() => setEditing(null)} disabled={busy}>
              {t('common.cancel')}
            </button>
            <button type="submit" className={button('primary')} disabled={busy} aria-busy={busy}>
              {busy ? t('common.saving') : editing === 'new' ? t('access.roles.create') : t('admin.form.saveChanges')}
            </button>
          </div>
          <p className={ui.muted}>{t('access.roles.appliesNote', { count: formatNumber(editing && editing !== 'new' ? editing.userCount : 0) })}</p>
        </form>
      </Dialog>

      <ConfirmDialog
        open={removing !== null}
        busy={busy}
        title={t('access.roles.deleteTitle', { name: removing ? name(removing) : '' })}
        body={t('access.roles.deleteBody')}
        confirmLabel={t('access.roles.delete')}
        onConfirm={() => {
          if (removing) void remove(removing);
        }}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
