'use client';
/**
 * Graphite & Olive primitives (DESIGN.md §8, §11). Every console screen is built from these: icons, icon buttons with
 * real tooltips, kbd, status and count badges, the damage chip and meter, banners, the collapsible section, skeletons
 * and the dismiss behaviour shared by menus and popovers.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import styles from './ui.module.css';
import ViewerIcon from '../ViewerIcon';
import type { ViewerIconName } from '@/lib/map/viewer-icons';
import { DAMAGE_LABEL, damageColor, damageLevel, parseDamagePercent } from '@/lib/damage';
import { useI18n } from '@/i18n/react';
import { formatPercent } from '@/i18n/format';
import { useStoredState } from './storage';

export const cx = (...names: Array<string | false | null | undefined>) => names.filter(Boolean).join(' ');

/** Shared field and text classes for console modules (input, field, mono, muted, figure). */
export const ui = styles;

/** Button classes: one filled primary per view; secondary outlined; ghost quiet; danger only to confirm a destructive dialog. */
export const button = (variant: 'primary' | 'secondary' | 'ghost' | 'dangerGhost' | 'danger' = 'secondary', size?: 'sm') =>
  cx(styles.button, styles[variant === 'ghost' ? 'ghostButton' : variant], size === 'sm' && styles.sm);

/** mirror: directional marks drawn for RTL (chevrons, sign-out) flip in LTR. Maps, logos and charts never flip. */
export function Icon({ name, mirror, className }: { name: ViewerIconName; mirror?: boolean; className?: string }) {
  return (
    <span className={cx(styles.icon, mirror && styles.mirror, className)} aria-hidden="true">
      <ViewerIcon name={name} />
    </span>
  );
}

/** Platform-aware modifier: ⌘ on macOS, Ctrl elsewhere. Starts as Ctrl so the server render matches. */
export function useModifierLabel() {
  const [label, setLabel] = useState('Ctrl');
  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) setLabel('⌘');
  }, []);
  return label;
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={cx(styles.kbd, className)} dir="ltr">
      {children}
    </kbd>
  );
}

/** A shortcut such as Ctrl K / ⌘ K. keys are written without the modifier. */
export function Shortcut({ keys, modifier = true }: { keys: string; modifier?: boolean }) {
  const mod = useModifierLabel();
  return <Kbd>{modifier ? `${mod} ${keys}` : keys}</Kbd>;
}

type Side = 'bottom' | 'top' | 'start' | 'end' | 'bottom-end' | 'bottom-start';

/**
 * Square icon button. aria-label carries the name; the tooltip repeats it (with the shortcut) on hover after 800ms
 * and on keyboard focus at once. It is aria-hidden because the label already names the button.
 */
export function IconButton({
  icon,
  label,
  onClick,
  shortcut,
  side = 'bottom',
  variant = 'ghost',
  size = 'md',
  pressed,
  expanded,
  controls,
  haspopup,
  disabled,
  mirror,
  className,
  buttonRef,
  badge,
}: {
  icon: ViewerIconName;
  label: string;
  onClick?: () => void;
  shortcut?: string;
  side?: Side;
  variant?: 'ghost' | 'outline';
  size?: 'sm' | 'md';
  pressed?: boolean;
  expanded?: boolean;
  controls?: string;
  haspopup?: 'menu' | 'dialog' | 'listbox';
  disabled?: boolean;
  mirror?: boolean;
  className?: string;
  buttonRef?: RefObject<HTMLButtonElement | null>;
  badge?: boolean;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={cx(styles.iconButton, styles[variant], size === 'sm' && styles.small, className)}
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      aria-expanded={expanded}
      aria-controls={controls}
      aria-haspopup={haspopup}
      aria-keyshortcuts={shortcut ? `Control+${shortcut} Meta+${shortcut}` : undefined}
      disabled={disabled}
    >
      <Icon name={icon} mirror={mirror} />
      {badge && <span className={styles.liveDot} aria-hidden="true" />}
      <span className={styles.tip} data-side={side} aria-hidden="true">
        {label}
        {shortcut && <Shortcut keys={shortcut} />}
      </span>
    </button>
  );
}

export type Tone = 'success' | 'danger' | 'warning' | 'info' | 'neutral' | 'accent';

/** An empty value: a short hairline for the eye and "Not recorded" for screen readers (no dash in copy, Hallmark 19). */
export function Empty() {
  const { t } = useI18n();
  return (
    <span className={styles.empty}>
      <span className={styles.srOnly}>{t('console.notRecorded')}</span>
    </span>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={styles.badge} data-tone={tone}>
      {children}
    </span>
  );
}

export function Count({ value, active }: { value: string; active?: boolean }) {
  return <span className={cx(styles.count, active && styles.countActive)}>{value}</span>;
}

/** Swatch + percent (mono) + level name; "Not assessed" in muted text. Damage colours never change with the theme. */
export function DamageChip({ value, compact }: { value: unknown; compact?: boolean }) {
  const { t } = useI18n();
  const percent = parseDamagePercent(value);
  if (percent === null) return <span className={styles.muted}>{t('damage.unassessed')}</span>;
  const level = damageLevel(percent);
  const color = damageColor(percent);
  return (
    <span className={styles.damageChip}>
      {color ? <i className="damage-edge" style={{ background: color }} aria-hidden="true" /> : <i className={styles.intact} aria-hidden="true" />}
      <bdi className={styles.figure}>{formatPercent(Math.round(percent))}</bdi>
      {!compact && <span>{t(DAMAGE_LABEL[level.tone])}</span>}
    </span>
  );
}

export function DamageMeter({ percent }: { percent: number }) {
  const { t } = useI18n();
  const level = damageLevel(percent);
  const rounded = Math.round(percent);
  return (
    <div
      className={styles.meter}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={rounded}
      aria-label={t('map.info.damage')}
      aria-valuetext={t('damage.valueText', { percent: formatPercent(rounded), level: t(DAMAGE_LABEL[level.tone]) })}
    >
      <span className="damage-edge" style={{ inlineSize: `${Math.max(rounded, 0)}%`, background: damageColor(percent) ?? 'transparent' }} />
    </div>
  );
}

export function Banner({
  tone,
  children,
  onDismiss,
  action,
  title,
}: {
  tone: 'danger' | 'info' | 'warning' | 'success';
  children: ReactNode;
  onDismiss?: () => void;
  action?: ReactNode;
  title?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className={styles.banner} data-tone={tone} role={tone === 'danger' ? 'alert' : undefined}>
      <Icon name={tone === 'danger' || tone === 'warning' ? 'alert' : tone === 'success' ? 'check' : 'info'} />
      <div className={styles.bannerText}>
        {title && <strong>{title}</strong>}
        <div>{children}</div>
      </div>
      {action}
      {onDismiss && <IconButton icon="close" label={t('admin.banner.dismiss')} onClick={onDismiss} size="sm" side="bottom" />}
    </div>
  );
}

/**
 * A secondary block that opens and closes: a heading button with aria-expanded (Enter/Space), a chevron that rotates,
 * and a region that fades in. Height never animates (DESIGN.md §7). persist keeps the choice in localStorage.
 * Pass open/onOpenChange to control it from an accordion with "expand all".
 */
export function Collapsible({
  id,
  title,
  children,
  level = 3,
  defaultOpen = true,
  persist = false,
  open: controlled,
  onOpenChange,
  meta,
  actions,
  className,
  bodyClassName,
  variant = 'plain',
}: {
  id: string;
  title: ReactNode;
  children: ReactNode;
  level?: 2 | 3 | 4;
  defaultOpen?: boolean;
  persist?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
  bodyClassName?: string;
  variant?: 'plain' | 'section';
}) {
  const [stored, setStored] = useStoredState<boolean>(`console.collapse.${id}`, defaultOpen);
  const [local, setLocal] = useState(defaultOpen);
  const open = controlled ?? (persist ? stored : local);
  const uid = useId();
  const toggle = () => {
    const next = !open;
    if (onOpenChange) onOpenChange(next);
    else if (persist) setStored(next);
    else setLocal(next);
  };
  const Heading = `h${level}` as 'h2' | 'h3' | 'h4';
  return (
    <section className={cx(styles.collapsible, styles[variant], className)} data-open={open ? 'true' : 'false'}>
      <div className={styles.collapsibleHead}>
        <Heading className={styles.collapsibleTitle}>
          <button type="button" id={`${uid}-button`} aria-expanded={open} aria-controls={`${uid}-region`} onClick={toggle} className={styles.collapsibleButton}>
            <Icon name="chevronDown" className={styles.chevron} />
            <span>{title}</span>
            {meta && <span className={styles.collapsibleMeta}>{meta}</span>}
          </button>
        </Heading>
        {actions && <div className={styles.collapsibleActions}>{actions}</div>}
      </div>
      <div id={`${uid}-region`} role="region" aria-labelledby={`${uid}-button`} hidden={!open} className={cx(styles.collapsibleBody, bodyClassName)}>
        {children}
      </div>
    </section>
  );
}

/** "Expand all" / "Collapse all" for groups of three or more sections. */
export function ExpandAll({ allOpen, onChange }: { allOpen: boolean; onChange: (open: boolean) => void }) {
  const { t } = useI18n();
  return (
    <button type="button" className={styles.textButton} onClick={() => onChange(!allOpen)}>
      <Icon name={allOpen ? 'fold' : 'unfold'} />
      {t(allOpen ? 'console.collapseAll' : 'console.expandAll')}
    </button>
  );
}

export function Skeleton({ width = '100%', height = 12, className }: { width?: string | number; height?: number; className?: string }) {
  return <span className={cx(styles.skeleton, className)} style={{ inlineSize: width, blockSize: height }} aria-hidden="true" />;
}

/**
 * Closes a menu or popover on Escape and on a pointer press outside it; Escape returns focus to the trigger.
 * Arrow keys move between [role=menuitem] / [data-roving] items inside the panel (Home and End jump).
 */
export function useDismiss(open: boolean, close: () => void, panel: RefObject<HTMLElement | null>, trigger?: RefObject<HTMLElement | null>) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRef.current();
        trigger?.current?.focus();
        return;
      }
      if (!panel.current?.contains(document.activeElement)) return;
      const items = Array.from(panel.current.querySelectorAll<HTMLElement>('[role=menuitem]:not([disabled]),[data-roving]'));
      if (!items.length) return;
      const index = items.indexOf(document.activeElement as HTMLElement);
      const next =
        event.key === 'ArrowDown' ? index + 1 : event.key === 'ArrowUp' ? index - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : null;
      if (next === null) return;
      event.preventDefault();
      items[(next + items.length) % items.length].focus();
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || trigger?.current?.contains(target)) return;
      closeRef.current();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open, panel, trigger]);
}

/** Keeps Tab inside a modal surface (drawer, sheet, palette) while it is open. */
export function useFocusTrap(active: boolean, panel: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !panel.current) return;
      const focusable = Array.from(
        panel.current.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!focusable.length) return;
      const first = focusable[0],
        last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active, panel]);
}

/** Copies text and reports success for a short "Copied" state. */
export function useCopy() {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }, []);
  return { copied, copy };
}
