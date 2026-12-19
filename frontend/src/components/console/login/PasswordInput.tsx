'use client';
/**
 * The password field of the signed-out screens (sign in, update your password): an LTR input with a show/hide button
 * inside it at the page's inline-end (right in English, left in Arabic). The field reserves the button's room so the
 * dots never run under it; the button is a real 40px button (44px on touch) with a translated label and aria-pressed.
 * Each field keeps its own shown/hidden state.
 */
import { useState, type InputHTMLAttributes, type Ref } from 'react';
import styles from './login.module.css';
import { Icon, cx, ui } from '../ui';
import { useI18n } from '@/i18n/react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'dir' | 'className'> & { id: string; inputRef?: Ref<HTMLInputElement>; className?: string };

export default function PasswordInput({ id, inputRef, className, ...input }: Props) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  return (
    <div className={cx(styles.password, className)}>
      <input id={id} ref={inputRef} className={ui.input} type={visible ? 'text' : 'password'} dir="ltr" spellCheck={false} autoCapitalize="off" {...input} />
      <button
        type="button"
        className={styles.reveal}
        aria-pressed={visible}
        aria-controls={id}
        aria-label={t('console.login.showPassword')}
        onClick={() => setVisible((value) => !value)}
      >
        <Icon name={visible ? 'eyeOff' : 'eye'} />
      </button>
    </div>
  );
}
