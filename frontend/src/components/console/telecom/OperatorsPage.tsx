'use client';
/**
 * Telecom operators (operators.manage; system administrators and the telecom company): the managed list that towers
 * belong to. Add, edit (names, short code, colour, logo, status, order, notes), deactivate and, with records.delete,
 * delete and restore. Deleting is refused while towers use the operator, so the delete dialog offers to move them to
 * another operator first. Every change goes through the API and its change log.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import styles from '../register/register.module.css';
import own from './telecom.module.css';
import type { PageProps } from '../AdminConsole';
import { Badge, Banner, IconButton, Icon, Skeleton, button, cx, ui } from '../ui';
import { Select } from '../Select';
import Dialog, { ConfirmDialog } from '../../admin/Dialog';
import { useI18n } from '@/i18n/react';
import { formatNumber, toLatinDigits } from '@/i18n/format';
import type { MessageKey } from '@/i18n/translate';
import { OPERATOR_COLORS, operatorColorToken, operatorName, type Operator, type OperatorColor, type OperatorList, type OperatorStatus } from '@/lib/telecom';

const MAX_LOGO_BYTES = 200 * 1024;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
type Form = { nameEn: string; nameAr: string; code: string; color: OperatorColor; status: OperatorStatus; sortOrder: string; notes: string };
type Errors = Partial<Record<keyof Form | 'logo', string>>;
const EMPTY: Form = { nameEn: '', nameAr: '', code: '', color: 'blue', status: 'ACTIVE', sortOrder: '', notes: '' };

export default function OperatorsPage({ request, can, notify }: PageProps) {
  const { t, language } = useI18n();
  const removable = can('records.delete');
  const [list, setList] = useState<Operator[] | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Operator | 'new' | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState('');
  const [logo, setLogo] = useState<{ file: File; preview: string } | 'remove' | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<Operator | null>(null);
  const [target, setTarget] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const n = (value: number) => formatNumber(value, { maximumFractionDigits: 0 });
  const nameOf = useCallback((operator: Operator) => toLatinDigits(operatorName(operator, language) || operator.code), [language]);

  const load = useCallback(() => {
    setError('');
    request<OperatorList>(`/telecom/operators${showDeleted && removable ? '?includeDeleted=true' : ''}`)
      .then((result) => setList(result.data))
      .catch((reason: Error) => setError(reason.message));
  }, [removable, request, showDeleted]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(
    () => () => {
      if (logo && logo !== 'remove') URL.revokeObjectURL(logo.preview);
    },
    [logo],
  );

  const live = useMemo(() => (list ?? []).filter((operator) => !operator.deletedAt), [list]);

  /* ---------- the form ---------- */
  const check = (key: keyof Form, value: Form): string => {
    if ((key === 'nameEn' || key === 'nameAr') && !value[key].trim()) return t('telecom.operators.error.required');
    if (key === 'code' && !/^[A-Za-z0-9]{2,8}$/.test(value.code.trim())) return t('telecom.operators.error.code');
    if (key === 'sortOrder' && value.sortOrder.trim() && !/^\d{1,4}$/.test(toLatinDigits(value.sortOrder.trim()))) return t('telecom.operators.error.order');
    return '';
  };
  const open = (operator: Operator | 'new') => {
    setEditing(operator);
    setErrors({});
    setFormError('');
    setLogo(null);
    setForm(
      operator === 'new'
        ? { ...EMPTY, color: OPERATOR_COLORS.find((color) => !live.some((item) => item.color === color)) ?? 'blue' }
        : {
            nameEn: operator.nameEn,
            nameAr: operator.nameAr,
            code: operator.code,
            color: operator.color,
            status: operator.status,
            sortOrder: String(operator.sortOrder),
            notes: operator.notes ?? '',
          },
    );
  };
  const field = (key: keyof Form) => ({
    value: form[key],
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': `operator-${key}-help`,
    onChange: (event: { target: { value: string } }) => {
      const value = event.target.value;
      setForm((old) => ({ ...old, [key]: value }));
      setErrors((old) => ({ ...old, [key]: '' }));
    },
    onBlur: () => setErrors((old) => ({ ...old, [key]: check(key, form) })),
  });
  const pickLogo = (file: File | undefined) => {
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) {
      setErrors((old) => ({ ...old, logo: t('telecom.operators.error.logoType') }));
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setErrors((old) => ({ ...old, logo: t('telecom.operators.error.logoSize') }));
      return;
    }
    setErrors((old) => ({ ...old, logo: '' }));
    setLogo({ file, preview: URL.createObjectURL(file) });
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const found: Errors = {};
    for (const key of ['nameEn', 'nameAr', 'code', 'sortOrder'] as const) {
      const message = check(key, form);
      if (message) found[key] = message;
    }
    setErrors(found);
    if (Object.values(found).some(Boolean) || !editing) return;
    setBusy(true);
    setFormError('');
    const body = {
      nameEn: form.nameEn.trim(),
      nameAr: form.nameAr.trim(),
      code: form.code.trim().toUpperCase(),
      color: form.color,
      status: form.status,
      notes: form.notes.trim() || null,
      ...(form.sortOrder.trim() ? { sortOrder: Number(toLatinDigits(form.sortOrder.trim())) } : {}),
    };
    try {
      const saved =
        editing === 'new'
          ? await request<Operator>('/telecom/operators', { method: 'POST', body: JSON.stringify(body) })
          : await request<Operator>(`/telecom/operators/${editing.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      if (logo === 'remove') await request(`/telecom/operators/${saved.id}/logo`, { method: 'DELETE' });
      else if (logo) {
        const data = new FormData();
        data.append('logo', logo.file);
        await request(`/telecom/operators/${saved.id}/logo`, { method: 'POST', body: data });
      }
      notify(t(editing === 'new' ? 'telecom.operators.created' : 'telecom.operators.saved', { name: nameOf(saved) }));
      setEditing(null);
      load();
    } catch (reason) {
      const raw = reason as Error & { code?: string; body?: { field?: string } };
      if (raw.code === 'OPERATOR_CODE_TAKEN') setErrors((old) => ({ ...old, code: t('telecom.operators.error.codeTaken') }));
      else if (raw.code === 'LOGO_TYPE') setErrors((old) => ({ ...old, logo: t('telecom.operators.error.logoType') }));
      else if (raw.code === 'LOGO_TOO_LARGE' || (reason as { status?: number }).status === 413)
        setErrors((old) => ({ ...old, logo: t('telecom.operators.error.logoSize') }));
      else setFormError(raw.message);
      load();
    } finally {
      setBusy(false);
    }
  };

  /* ---------- row actions ---------- */
  const act = async (operator: Operator, path: string, init: RequestInit, done: MessageKey) => {
    try {
      await request(path, init);
      notify(t(done, { name: nameOf(operator) }));
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.server'));
      load();
    }
  };
  const toggleStatus = (operator: Operator) =>
    act(
      operator,
      `/telecom/operators/${operator.id}`,
      { method: 'PATCH', body: JSON.stringify({ status: operator.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }) },
      operator.status === 'ACTIVE' ? 'telecom.operators.deactivated' : 'telecom.operators.activated',
    );
  const restore = (operator: Operator) => act(operator, `/telecom/operators/${operator.id}/restore`, { method: 'POST' }, 'telecom.operators.restored');
  /** Swaps the order with the neighbour (two edits, both in the change log). */
  const move = async (operator: Operator, step: -1 | 1) => {
    const index = live.findIndex((item) => item.id === operator.id),
      other = live[index + step];
    if (!other) return;
    const [a, b] = other.sortOrder === operator.sortOrder ? [index + step, index] : [other.sortOrder, operator.sortOrder];
    try {
      await request(`/telecom/operators/${operator.id}`, { method: 'PATCH', body: JSON.stringify({ sortOrder: a }) });
      await request(`/telecom/operators/${other.id}`, { method: 'PATCH', body: JSON.stringify({ sortOrder: b }) });
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('admin.error.server'));
      load();
    }
  };
  const startDelete = (operator: Operator) => {
    setDeleting(operator);
    setTarget(live.find((item) => item.id !== operator.id && item.status === 'ACTIVE')?.id ?? '');
  };
  const towersOf = (operator: Operator) => operator.towers?.total ?? 0;
  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      if (towersOf(deleting)) {
        const moved = await request<{ moved: number }>(`/telecom/operators/${deleting.id}/reassign`, {
          method: 'POST',
          body: JSON.stringify({ toOperatorId: target }),
        });
        const to = live.find((item) => item.id === target);
        notify(t('telecom.operators.reassigned', { count: moved.moved, from: nameOf(deleting), to: to ? nameOf(to) : '' }));
      }
      await request(`/telecom/operators/${deleting.id}`, { method: 'DELETE' });
      notify(t('telecom.operators.deleted', { name: nameOf(deleting) }));
      setDeleting(null);
    } catch (reason) {
      setError(
        (reason as { code?: string }).code === 'OPERATOR_IN_USE'
          ? t('telecom.operators.error.inUse')
          : reason instanceof Error
            ? reason.message
            : t('admin.error.server'),
      );
      setDeleting(null);
    } finally {
      setBusy(false);
      load();
    }
  };

  const swatch = (color: string): CSSProperties => ({ background: `var(${operatorColorToken(color)})` });
  const logoBox = (operator: Pick<Operator, 'logo' | 'code' | 'color'>, name: string, preview?: string | null) => (
    <span className={own.logo} style={{ '--op': `var(${operatorColorToken(operator.color)})` } as CSSProperties}>
      {(preview ?? operator.logo) ? (
        <img src={(preview ?? operator.logo)!} alt={t('telecom.operators.logoAlt', { name })} />
      ) : (
        <bdi dir="ltr" aria-hidden="true">
          {operator.code.slice(0, 3)}
        </bdi>
      )}
    </span>
  );
  const targets = deleting ? live.filter((item) => item.id !== deleting.id) : [];
  const editingOperator = editing && editing !== 'new' ? editing : null;
  const currentLogo = logo === 'remove' ? null : logo ? logo.preview : (editingOperator?.logo ?? null);

  return (
    <div className={styles.page}>
      <div className={styles.listColumn}>
        <header className={styles.pageHeader}>
          <div>
            <h1>{t('telecom.nav.operators')}</h1>
            <p>{t('telecom.operators.description')}</p>
          </div>
          <div className={styles.headerActions}>
            <IconButton icon="refresh" label={t('admin.refresh')} onClick={load} variant="outline" side="bottom-end" />
            <button type="button" className={button('primary')} onClick={() => open('new')}>
              <Icon name="plus" />
              {t('telecom.operators.add')}
            </button>
          </div>
        </header>
        <Banner tone="info">{t('telecom.operators.inactiveNote')}</Banner>
        {error && (
          <Banner tone="danger" onDismiss={() => setError('')}>
            {error}
          </Banner>
        )}

        <section className={styles.tableCard} aria-label={t('telecom.operators.table')}>
          {removable && (
            <div className={own.filters}>
              <label className={own.check}>
                <input type="checkbox" checked={showDeleted} onChange={(event) => setShowDeleted(event.target.checked)} />
                {t('telecom.operators.showDeleted')}
              </label>
            </div>
          )}
          <div className={styles.tableScroll} aria-busy={!list}>
            <table className={styles.table}>
              <caption className={styles.srOnly}>{t('telecom.operators.table')}</caption>
              <thead>
                <tr>
                  <th scope="col" className={styles.nameHead}>
                    {t('telecom.operators.field.operator')}
                  </th>
                  <th scope="col">{t('telecom.operators.field.color')}</th>
                  <th scope="col">{t('telecom.operators.field.status')}</th>
                  <th scope="col" className={styles.numHead}>
                    {t('telecom.operators.field.towers')}
                  </th>
                  <th scope="col" className={styles.hideNarrow}>
                    {t('telecom.operators.field.order')}
                  </th>
                  <th scope="col" className={styles.actionsHead}>
                    <span className={styles.srOnly}>{t('admin.table.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {!list
                  ? Array.from({ length: 3 }, (_, index) => (
                      <tr key={index} className={styles.skeletonRow} aria-hidden="true">
                        {Array.from({ length: 6 }, (__, cell) => (
                          <td key={cell}>
                            <Skeleton width="60%" />
                          </td>
                        ))}
                      </tr>
                    ))
                  : list.map((operator) => {
                      const name = nameOf(operator),
                        other = toLatinDigits(language === 'ar' ? operator.nameEn : operator.nameAr),
                        index = live.findIndex((item) => item.id === operator.id);
                      return (
                        <tr key={operator.id} className={cx(styles.row, operator.deletedAt && own.deletedRow)}>
                          <th scope="row" className={styles.nameCell}>
                            <span className={own.operatorCell}>
                              {logoBox(operator, name)}
                              <span>
                                <span className={styles.rowTitle}>{name}</span>
                                <small>
                                  {other && other !== name ? (
                                    <>
                                      <bdi lang={language === 'ar' ? 'en' : 'ar'}>{other}</bdi> ·{' '}
                                    </>
                                  ) : null}
                                  <bdi dir="ltr" className={own.code}>
                                    {operator.code}
                                  </bdi>
                                </small>
                              </span>
                            </span>
                          </th>
                          <td>
                            <span className={own.operator}>
                              <span className={own.dot} style={swatch(operator.color)} aria-hidden="true" />
                              {t(`telecom.operators.color.${operator.color}` as MessageKey)}
                            </span>
                          </td>
                          <td>
                            {operator.deletedAt ? (
                              <Badge tone="danger">{t('telecom.status.deleted')}</Badge>
                            ) : (
                              <Badge tone={operator.status === 'ACTIVE' ? 'success' : 'neutral'}>{t(`telecom.operators.status.${operator.status}`)}</Badge>
                            )}
                          </td>
                          <td className={styles.num}>
                            <bdi className={styles.figure}>{n(towersOf(operator))}</bdi>
                            <small className={ui.muted}>
                              {' '}
                              {t('telecom.operators.towersNote', { active: n(operator.towers?.active ?? 0), total: n(towersOf(operator)) })}
                            </small>
                          </td>
                          <td className={styles.hideNarrow}>
                            {!operator.deletedAt && (
                              <span className={own.order}>
                                <IconButton
                                  icon="chevronUp"
                                  label={t('telecom.operators.moveUp', { name })}
                                  onClick={() => void move(operator, -1)}
                                  size="sm"
                                  disabled={index <= 0}
                                />
                                <IconButton
                                  icon="chevronDown"
                                  label={t('telecom.operators.moveDown', { name })}
                                  onClick={() => void move(operator, 1)}
                                  size="sm"
                                  disabled={index < 0 || index >= live.length - 1}
                                />
                              </span>
                            )}
                          </td>
                          <td className={styles.actionsCell}>
                            {operator.deletedAt ? (
                              removable && (
                                <IconButton
                                  icon="restore"
                                  label={t('telecom.operators.restore', { name })}
                                  onClick={() => void restore(operator)}
                                  size="sm"
                                  side="bottom-end"
                                />
                              )
                            ) : (
                              <>
                                <IconButton
                                  icon="edit"
                                  label={t('telecom.operators.edit', { name })}
                                  onClick={() => open(operator)}
                                  size="sm"
                                  side="bottom-end"
                                />
                                <IconButton
                                  icon={operator.status === 'ACTIVE' ? 'eyeOff' : 'eye'}
                                  label={t(operator.status === 'ACTIVE' ? 'telecom.operators.deactivate' : 'telecom.operators.activate', { name })}
                                  onClick={() => void toggleStatus(operator)}
                                  size="sm"
                                  side="bottom-end"
                                />
                                {removable && (
                                  <IconButton
                                    icon="trash"
                                    label={t('telecom.operators.delete', { name })}
                                    onClick={() => startDelete(operator)}
                                    size="sm"
                                    side="bottom-end"
                                    className={styles.dangerIcon}
                                  />
                                )}
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                {list && !list.length && (
                  <tr>
                    <td colSpan={6} className={styles.emptyCell}>
                      <div className={styles.emptyState}>
                        <strong>{t('telecom.operators.emptyTitle')}</strong>
                        <p>{t('telecom.operators.emptyBody')}</p>
                        <button type="button" className={button('primary')} onClick={() => open('new')}>
                          <Icon name="plus" />
                          {t('telecom.operators.add')}
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        busy={busy}
        title={editing === 'new' ? t('telecom.operators.newTitle') : editingOperator ? t('telecom.operators.editTitle', { name: nameOf(editingOperator) }) : ''}
        size="md"
      >
        <form onSubmit={save} className={styles.sheetForm} noValidate>
          <div className={own.twoCols}>
            <div className={ui.field}>
              <label htmlFor="operator-nameAr">{t('telecom.operators.field.nameAr')}</label>
              <input id="operator-nameAr" className={ui.input} dir="rtl" lang="ar" autoComplete="off" {...field('nameAr')} />
              <small id="operator-nameAr-help" data-error={errors.nameAr ? '' : undefined}>
                {errors.nameAr}
              </small>
            </div>
            <div className={ui.field}>
              <label htmlFor="operator-nameEn">{t('telecom.operators.field.nameEn')}</label>
              <input id="operator-nameEn" className={ui.input} dir="ltr" lang="en" autoComplete="off" {...field('nameEn')} />
              <small id="operator-nameEn-help" data-error={errors.nameEn ? '' : undefined}>
                {errors.nameEn}
              </small>
            </div>
            <div className={ui.field}>
              <label htmlFor="operator-code">{t('telecom.operators.field.code')}</label>
              <input
                id="operator-code"
                className={ui.input}
                dir="ltr"
                autoComplete="off"
                maxLength={8}
                {...field('code')}
                onChange={(event) => {
                  const value = event.target.value.toUpperCase();
                  setForm((old) => ({ ...old, code: value }));
                  setErrors((old) => ({ ...old, code: '' }));
                }}
              />
              <small id="operator-code-help" data-error={errors.code ? '' : undefined}>
                {errors.code || t('telecom.operators.field.codeHelp')}
              </small>
            </div>
            <div className={ui.field}>
              <label htmlFor="operator-sortOrder">{t('telecom.operators.field.order')}</label>
              <input id="operator-sortOrder" className={ui.input} dir="ltr" inputMode="numeric" autoComplete="off" {...field('sortOrder')} />
              <small id="operator-sortOrder-help" data-error={errors.sortOrder ? '' : undefined}>
                {errors.sortOrder}
              </small>
            </div>
          </div>
          <fieldset className={ui.field}>
            <legend className={ui.fieldLabel}>{t('telecom.operators.field.color')}</legend>
            <div className={own.colors} role="radiogroup" aria-describedby="operator-color-help">
              {OPERATOR_COLORS.map((color) => (
                <label key={color}>
                  <input
                    type="radio"
                    name="operator-color"
                    value={color}
                    checked={form.color === color}
                    onChange={() => setForm((old) => ({ ...old, color }))}
                  />
                  <span className={own.swatch} style={swatch(color)} aria-hidden="true" />
                  {t(`telecom.operators.color.${color}` as MessageKey)}
                </label>
              ))}
            </div>
            <small id="operator-color-help">{t('telecom.operators.field.colorHelp')}</small>
          </fieldset>
          <div className={ui.field}>
            <span className={ui.fieldLabel} id="operator-logo-label">
              {t('telecom.operators.field.logo')}
            </span>
            <div className={own.logoRow}>
              {logoBox({ logo: currentLogo, code: form.code || '?', color: form.color }, form.nameEn || form.code, currentLogo)}
              <input
                ref={fileInput}
                id="operator-logo"
                className={own.fileInput}
                type="file"
                accept={LOGO_TYPES.join(',')}
                aria-labelledby="operator-logo-label"
                aria-describedby="operator-logo-help"
                tabIndex={-1}
                onChange={(event) => {
                  pickLogo(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
              <button type="button" className={button('secondary', 'sm')} onClick={() => fileInput.current?.click()}>
                <Icon name="plus" />
                {t(currentLogo ? 'telecom.operators.replaceLogo' : 'telecom.operators.uploadLogo')}
              </button>
              {currentLogo && (
                <button type="button" className={button('ghost', 'sm')} onClick={() => setLogo(editingOperator?.logo ? 'remove' : null)}>
                  <Icon name="trash" />
                  {t('telecom.operators.removeLogo')}
                </button>
              )}
            </div>
            <small id="operator-logo-help" data-error={errors.logo ? '' : undefined}>
              {errors.logo || t('telecom.operators.field.logoHelp')}
            </small>
          </div>
          <div className={ui.field}>
            <label htmlFor="operator-status">{t('telecom.operators.field.status')}</label>
            <Select
              id="operator-status"
              value={form.status}
              onChange={(event) => setForm((old) => ({ ...old, status: event.target.value as OperatorStatus }))}
              options={(['ACTIVE', 'INACTIVE'] as const).map((value) => ({ value, label: t(`telecom.operators.status.${value}`) }))}
            />
            <small>{form.status === 'INACTIVE' ? t('telecom.operators.inactiveNote') : ''}</small>
          </div>
          <div className={ui.field}>
            <label htmlFor="operator-notes">{t('telecom.operators.field.notes')}</label>
            <textarea
              id="operator-notes"
              className={ui.input}
              dir="auto"
              rows={3}
              value={form.notes}
              onChange={(event) => setForm((old) => ({ ...old, notes: event.target.value }))}
            />
          </div>
          {formError && <Banner tone="danger">{formError}</Banner>}
          <div className={styles.sheetActions}>
            <button type="button" className={button('secondary')} onClick={() => setEditing(null)} disabled={busy}>
              {t('telecom.operators.cancel')}
            </button>
            <button type="submit" className={button('primary')} disabled={busy} aria-busy={busy}>
              {busy ? t('common.saving') : t('telecom.operators.save')}
            </button>
          </div>
        </form>
      </Dialog>

      {deleting && towersOf(deleting) > 0 ? (
        <Dialog
          open
          onClose={() => setDeleting(null)}
          busy={busy}
          variant="center"
          title={t('telecom.operators.inUseTitle', { name: nameOf(deleting), count: towersOf(deleting) })}
        >
          <p>{t('telecom.operators.inUseBody')}</p>
          {targets.length ? (
            <div className={ui.field}>
              <label htmlFor="operator-target">{t('telecom.operators.reassignTo')}</label>
              <Select
                id="operator-target"
                value={target}
                onChange={(event) => setTarget(event.target.value)}
                options={targets.map((item) => ({
                  value: item.id,
                  label: `${nameOf(item)}${item.status === 'ACTIVE' ? '' : ` (${t('telecom.operators.status.INACTIVE')})`}`,
                }))}
              />
            </div>
          ) : (
            <Banner tone="warning">{t('telecom.operators.noTarget')}</Banner>
          )}
          <div className={styles.sheetActions}>
            <button type="button" className={button('secondary')} onClick={() => setDeleting(null)} disabled={busy}>
              {t('telecom.operators.cancel')}
            </button>
            <button type="button" className={button('danger')} disabled={busy || !target} aria-busy={busy} onClick={() => void confirmDelete()}>
              {t('telecom.operators.reassignAndDelete')}
            </button>
          </div>
        </Dialog>
      ) : (
        <ConfirmDialog
          open={deleting !== null}
          busy={busy}
          title={deleting ? t('telecom.operators.deleteTitle', { name: nameOf(deleting) }) : ''}
          body={t('telecom.operators.deleteBody')}
          confirmLabel={t('telecom.operators.confirmDelete')}
          tone="danger"
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
