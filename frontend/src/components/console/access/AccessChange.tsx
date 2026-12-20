'use client';
/**
 * The security log's access events (who gained or lost which role or neighbourhood, and the permissions a role gained
 * or lost): what was added and removed, why when it was not a direct edit, and the full lists before and after.
 * The API stores names as they were at the time (backend src/security/access-changes.ts).
 */
import styles from './access.module.css';
import { useI18n } from '@/i18n/react';
import { dataLabel } from '@/i18n/translate';
import { isolate } from '@/i18n/format';

export type ChangeItem = { id?: string; key?: string; name?: string; nameAr?: string | null; nameEn?: string | null };
export type AccessTarget =
  { kind: 'user'; id: string; email: string; name: string } | { kind: 'role'; id: string; key: string; nameAr: string; nameEn: string };
export type AccessChangeData = {
  kind: 'roles' | 'areas' | 'permissions';
  target: AccessTarget;
  added: ChangeItem[];
  removed: ChangeItem[];
  before: ChangeItem[];
  after: ChangeItem[];
  allAreas?: { before: boolean; after: boolean };
  cause?: string;
};

/** An item's name in the interface language: Arabic or English name, then the plain name, then the key. */
export const itemLabel = (item: ChangeItem, language: string) =>
  (language === 'en' ? item.nameEn || item.name || item.nameAr : item.nameAr || item.name || item.nameEn) || item.key || item.id || '';

/** The access change an event carries, if it has one. */
export function changeOf(details: Record<string, unknown> | null): AccessChangeData | null {
  const change = details?.change as AccessChangeData | undefined;
  return change && Array.isArray(change.added) && Array.isArray(change.removed) ? change : null;
}

function Items({ items, language, tone }: { items: ChangeItem[]; language: string; tone?: 'added' | 'removed' }) {
  return (
    <ul className={styles.changeItems} data-tone={tone}>
      {items.map((item, index) => (
        <li key={item.id ?? item.key ?? index}>
          <bdi>{itemLabel(item, language)}</bdi>
        </li>
      ))}
    </ul>
  );
}

const ROLE_FIELDS = ['nameAr', 'nameEn', 'descriptionAr', 'descriptionEn', 'landing'] as const;
type RoleFields = Partial<Record<(typeof ROLE_FIELDS)[number], string | null>>;

/** A role's own fields (name, description, start page) that a ROLE_UPDATED event changed, each as before → after. */
export function RoleFieldChanges({ before, after }: { before: RoleFields; after: RoleFields }) {
  const { t } = useI18n();
  const changed = ROLE_FIELDS.filter((field) => (before[field] ?? '') !== (after[field] ?? ''));
  if (!changed.length) return null;
  const value = (text: string | null | undefined) => (text ? isolate(text) : t('access.security.none'));
  return (
    <dl className={styles.roleFields}>
      {changed.map((field) => (
        <div key={field}>
          <dt>{t(`access.roles.${field}`)}</dt>
          <dd>{t('access.security.fieldChange', { before: value(before[field]), after: value(after[field]) })}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function AccessChange({ change }: { change: AccessChangeData }) {
  const { t, language } = useI18n();
  const flag = change.allAreas && change.allAreas.before !== change.allAreas.after ? change.allAreas : null;
  const onOff = (value: boolean) => t(value ? 'access.security.on' : 'access.security.off');
  return (
    <div className={styles.change}>
      {change.cause && <span className={styles.changeCause}>{dataLabel('access.security.cause', change.cause)}</span>}
      {change.added.length > 0 && (
        <div className={styles.changeRow}>
          <span className={styles.changeLabel}>{t('access.security.added')}</span>
          <Items items={change.added} language={language} tone="added" />
        </div>
      )}
      {change.removed.length > 0 && (
        <div className={styles.changeRow}>
          <span className={styles.changeLabel}>{t('access.security.removed')}</span>
          <Items items={change.removed} language={language} tone="removed" />
        </div>
      )}
      {flag && <span>{t('access.security.allAreasChange', { before: onOff(flag.before), after: onOff(flag.after) })}</span>}
      <details className={styles.changeLists}>
        <summary>{t('access.security.beforeAfter')}</summary>
        <dl>
          <dt>{t('access.security.before')}</dt>
          <dd>
            {change.allAreas?.before && <span>{t('access.security.allAreas')}</span>}
            {change.before.length ? <Items items={change.before} language={language} /> : !change.allAreas?.before && t('access.security.none')}
          </dd>
          <dt>{t('access.security.after')}</dt>
          <dd>
            {change.allAreas?.after && <span>{t('access.security.allAreas')}</span>}
            {change.after.length ? <Items items={change.after} language={language} /> : !change.allAreas?.after && t('access.security.none')}
          </dd>
        </dl>
      </details>
    </div>
  );
}
