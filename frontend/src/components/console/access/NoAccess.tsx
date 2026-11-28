'use client';
/** Shown for a section the signed-in user's role does not include (a typed or shared URL): no data, a way home. */
import styles from './access.module.css';
import { Icon, button } from '../ui';
import { useI18n } from '@/i18n/react';

export default function NoAccess({ section, onHome }: { section: string; onHome: () => void }) {
  const { t } = useI18n();
  return <div className={styles.noAccess} role="region" aria-labelledby="no-access-title">
    <span className={styles.noAccessMark} aria-hidden="true"><Icon name="lock" /></span>
    <h1 id="no-access-title">{t('access.noAccess.title')}</h1>
    <p>{t('access.noAccess.body', { section })}</p>
    <p>{t('access.noAccess.help')}</p>
    <button type="button" className={button('primary')} onClick={onHome}>{t('access.noAccess.home')}</button>
  </div>;
}
