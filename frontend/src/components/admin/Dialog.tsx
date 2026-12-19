'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import styles from './Dialog.module.css';
import { useI18n } from '@/i18n/react';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  eyebrow?: ReactNode;
  children: ReactNode;
  /** 'sheet' slides in from the inline-start edge (right in Arabic, left in English) for long forms; 'center' is for short confirmations. */
  variant?: 'sheet' | 'center';
  /** Element that receives focus on open; defaults to the first field, or Cancel in confirmations. */
  initialFocus?: React.RefObject<HTMLElement | null>;
  /** Blocks Escape and backdrop close while a save is in flight. */
  busy?: boolean;
  size?: 'md' | 'lg';
  /** Shown under the title, e.g. the record's copyable ID. */
  headerExtra?: ReactNode;
};

/** Modal surface: focus moves in on open, Tab stays inside, Escape and backdrop close, focus returns to the trigger. */
export default function Dialog({
  open,
  onClose,
  title,
  eyebrow,
  children,
  variant = 'sheet',
  initialFocus,
  busy = false,
  size = 'md',
  headerExtra,
}: DialogProps) {
  const { t } = useI18n();
  const panel = useRef<HTMLElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement as HTMLElement | null;
    const node = panel.current;
    const target =
      initialFocus?.current ??
      node?.querySelector<HTMLElement>('[data-autofocus]') ??
      node?.querySelector<HTMLElement>('input:not([readonly]),select,textarea') ??
      node?.querySelector<HTMLElement>(FOCUSABLE);
    target?.focus({ preventScroll: true });
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        if (!busyRef.current) closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0],
        last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = previousOverflow;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [open, initialFocus]);

  if (!open) return null;
  return (
    <div
      className={`${styles.backdrop} ${variant === 'center' ? styles.centered : ''}`}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        ref={panel}
        className={`${styles.panel} ${variant === 'sheet' ? styles.sheet : styles.center} ${size === 'lg' ? styles.lg : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className={styles.header}>
          <div>
            {eyebrow && <span className={styles.eyebrow}>{eyebrow}</span>}
            <h2 id={titleId}>{title}</h2>
            {headerExtra && <div className={styles.headerExtra}>{headerExtra}</div>}
          </div>
          <button type="button" className={styles.close} onClick={onClose} disabled={busy} aria-label={t('common.close')} data-tooltip={t('common.close')}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </header>
        <div className={styles.body} data-dialog-body>
          {children}
        </div>
      </section>
    </div>
  );
}

type ConfirmProps = {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  tone?: 'danger' | 'neutral';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** Named-entity confirmation: Cancel is focused first, so Enter never triggers the destructive action. */
export function ConfirmDialog({ open, title, body, confirmLabel, tone = 'danger', busy = false, onConfirm, onCancel }: ConfirmProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  const { t } = useI18n();
  return (
    <Dialog open={open} onClose={onCancel} title={title} variant="center" initialFocus={cancel} busy={busy}>
      <div className={styles.confirmBody}>{body}</div>
      <div className={styles.actions}>
        <button ref={cancel} type="button" className={styles.secondary} onClick={onCancel} disabled={busy}>
          {t('common.cancel')}
        </button>
        <button type="button" className={tone === 'danger' ? styles.danger : styles.primary} onClick={onConfirm} disabled={busy} aria-busy={busy}>
          {busy ? t('common.working') : confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
