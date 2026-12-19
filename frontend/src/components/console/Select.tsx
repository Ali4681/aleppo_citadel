'use client';
/**
 * Graphite & Olive select (DESIGN.md §8): the one dropdown of the console, in place of the native <select> whose OS
 * menu (white list, blue highlight) ignores the theme.
 *
 * - Trigger: a role=combobox button styled as ui.input, so label htmlFor, getElementById(id).focus() and the field
 *   helpers keep working. Focus stays on it while the menu is open (aria-activedescendant), except in long lists,
 *   where it moves into the search box.
 * - Menu: a popover="manual" in the top layer, so drawers and sheets never clip it, but still a DOM child of the
 *   field, so a parent dialog's "click outside" and focus-trap checks see option clicks as inside.
 * - onChange gets { target: { value, name } } like the native event; onBlur fires only when focus leaves the whole
 *   control. With a name, a visually hidden native <select> (same name, value, required) posts the value with its form
 *   and takes part in native validation, sending focus to the trigger when invalid. Without one, required only sets
 *   aria-required and keeps the placeholder from clearing the value.
 * - placeholder: the muted "Choose…" row. Not selectable; on an optional field that has a value it stays available
 *   to clear it, as the native "Choose…" option did. A real choice whose value is "" ("All types") is an option.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import styles from './select.module.css';
import { Icon, cx, ui } from './ui';
import { useI18n } from '@/i18n/react';
import { toLatinDigits } from '@/i18n/format';
import { useAnchoredPopover } from './popover';

export type SelectOption = { value: string; label: string; badge?: string; disabled?: boolean };
export type SelectChangeEvent = { target: { value: string; name: string } };

const SEARCH_AFTER = 8;

type Props = {
  id?: string;
  name?: string;
  value: string;
  options: SelectOption[];
  onChange?: (event: SelectChangeEvent) => void;
  onBlur?: () => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  /** Extra class for the field wrapper (e.g. a fixed width). */
  className?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
  'aria-describedby'?: string;
  'aria-label'?: string;
};

const fold = (text: string) =>
  toLatinDigits(text)
    .toLocaleLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g, '');

export function Select({ id, name, value, options, onChange, onBlur, placeholder, required, disabled, className, ...aria }: Props) {
  const { t } = useI18n();
  const auto = useId();
  const triggerId = id ?? `select-${auto}`;
  const listId = `${triggerId}-listbox`;
  const optionId = (index: number) => `${triggerId}-option-${index}`;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [labelId, setLabelId] = useState<string | undefined>();

  const selected = options.find((option) => option.value === value);
  const hasValue = value !== '' && !!selected;
  /** The placeholder row clears an optional field; it is never a choice on a required or empty one. */
  const clearable = !!placeholder && !required && hasValue && !options.some((option) => option.value === '');
  const searchable = options.length > SEARCH_AFTER;

  /** Rows in menu order; the placeholder row, when there is one, comes first. */
  const rows = useMemo(() => {
    const needle = fold(query.trim());
    const list: Array<SelectOption & { placeholder?: boolean }> = [];
    if (placeholder && !needle && !options.some((option) => option.value === ''))
      list.push({ value: '', label: placeholder, placeholder: true, disabled: !clearable });
    for (const option of options) if (!needle || fold(`${option.label} ${option.badge ?? ''}`).includes(needle)) list.push(option);
    return list;
  }, [options, placeholder, query, clearable]);
  const enabled = (index: number) => index >= 0 && index < rows.length && !rows[index].disabled;

  const step = useCallback(
    (from: number, delta: number) => {
      if (!rows.length) return -1;
      let index = from;
      for (let tries = 0; tries < rows.length; tries++) {
        index = Math.min(rows.length - 1, Math.max(0, index + delta));
        if (enabled(index)) return index;
        if ((delta > 0 && index === rows.length - 1) || (delta < 0 && index === 0)) break;
      }
      return enabled(from) ? from : -1;
    },
    [rows],
  );
  const edge = (end: boolean) => (end ? step(rows.length, -1) : step(-1, 1));

  const commit = (next: string) => {
    if (next !== value) onChange?.({ target: { value: next, name: name ?? '' } });
  };

  const show = () => {
    if (disabled || open) return;
    setQuery('');
    setOpen(true);
  };
  const close = (refocus = true) => {
    if (refocus && document.activeElement !== trigger.current && root.current?.contains(document.activeElement)) trigger.current?.focus();
    setOpen(false);
  };
  const choose = (index: number) => {
    if (!enabled(index)) return;
    commit(rows[index].value);
    close();
  };

  /** Starting row each time the menu opens or the filter changes: the selected one, else the first enabled. */
  useEffect(() => {
    if (!open) return;
    const current = rows.findIndex((row) => !row.placeholder && row.value === value && !row.disabled);
    setActive(current >= 0 && !query ? current : edge(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, rows]);

  /** The label that names the field also names the list. */
  useEffect(() => {
    if (!open || aria['aria-label']) return;
    const label = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(triggerId)}"]`);
    if (!label) return;
    if (!label.id) label.id = `${triggerId}-label`;
    setLabelId(label.id);
  }, [open, triggerId, aria['aria-label']]);

  const { place, position } = useAnchoredPopover(open, trigger, menu);
  useLayoutEffect(() => {
    if (open) position();
  }, [open, rows.length, position]);
  /** Long lists: focus moves into the search box once the menu is placed (a hidden element cannot take focus). */
  const placed = !!place;
  useEffect(() => {
    if (open && placed && searchable) search.current?.focus({ preventScroll: true });
  }, [open, placed, searchable]);

  /** Keep the active row in view. */
  useEffect(() => {
    if (!open || active < 0) return;
    document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active]);

  /**
   * While open: Escape closes only the menu. Window capture runs before the document listeners of the drawers and
   * dialogs around it, which would otherwise close too. A press outside the field closes without moving focus.
   */
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      close();
    };
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close(false);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  /** Type-ahead over labels: repeated presses of one letter cycle; a pause of 600 ms starts a new word. */
  const typeAhead = (char: string) => {
    const now = Date.now(),
      memo = typed.current;
    memo.text = now - memo.at > 600 ? char : memo.text + char;
    memo.at = now;
    const needle = fold(memo.text);
    const cycle = needle.length > 1 && needle.split('').every((c) => c === needle[0]) ? needle[0] : needle;
    const list = open ? rows : options.map((option) => ({ ...option, placeholder: false }));
    const from = open ? active : list.findIndex((row) => row.value === value);
    for (let offset = 1; offset <= list.length; offset++) {
      const index = (from + offset + list.length) % list.length;
      const row = list[index];
      if (row.disabled || row.placeholder || !fold(row.label).startsWith(cycle)) continue;
      if (open) setActive(index);
      else commit(row.value);
      return;
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (disabled) return;
    const { key } = event;
    const inSearch = event.currentTarget === search.current;
    if (!open) {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
        event.preventDefault();
        show();
        return;
      }
      if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        typeAhead(key);
      }
      return;
    }
    if (key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => (event.altKey ? index : step(index, 1)));
    } else if (key === 'ArrowUp') {
      event.preventDefault();
      if (event.altKey) choose(active);
      else setActive((index) => step(index < 0 ? rows.length : index, -1));
    } else if (key === 'Home' && !inSearch) {
      event.preventDefault();
      setActive(edge(false));
    } else if (key === 'End' && !inSearch) {
      event.preventDefault();
      setActive(edge(true));
    } else if (key === 'PageDown') {
      event.preventDefault();
      setActive((index) => step(index, 10));
    } else if (key === 'PageUp') {
      event.preventDefault();
      setActive((index) => step(index, -10));
    } else if (key === 'Enter' || (key === ' ' && !inSearch)) {
      event.preventDefault();
      if (active >= 0) choose(active);
      else close();
    } else if (key === 'Tab') {
      // Back on the trigger before the browser moves focus, so Tab lands on the field after it.
      if (inSearch) trigger.current?.focus();
      setOpen(false);
    } else if (!inSearch && key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      typeAhead(key);
    }
  };

  /** onBlur only when focus leaves trigger, search and list together, as a native select's blur would. */
  const onFieldBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && root.current?.contains(next)) return;
    if (open) {
      setOpen(false);
    }
    onBlur?.();
  };

  const invalid = aria['aria-invalid'] === true || aria['aria-invalid'] === 'true';
  const activeId = open && active >= 0 ? optionId(active) : undefined;

  return (
    <div ref={root} className={cx(styles.field, className)} data-open={open || undefined} onBlur={onFieldBlur}>
      <button
        ref={trigger}
        id={triggerId}
        type="button"
        role="combobox"
        className={cx(ui.input, styles.trigger)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={searchable ? undefined : activeId}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={aria['aria-describedby']}
        aria-label={aria['aria-label']}
        disabled={disabled}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => {
          if (event.key === ' ') event.preventDefault();
        }}
        onClick={() => (open ? close() : show())}
      >
        <span className={styles.value}>
          {hasValue ? (
            <>
              <span className={styles.label}>{selected!.label}</span>
              {selected!.badge && <span className={styles.badge}>{selected!.badge}</span>}
            </>
          ) : selected ? (
            <span className={styles.label}>{selected.label}</span>
          ) : (
            <span className={cx(styles.label, styles.placeholder)}>{placeholder ?? ''}</span>
          )}
        </span>
        <Icon name="chevronDown" className={styles.chevron} />
      </button>

      {name && (
        <select
          className={styles.native}
          name={name}
          required={required}
          disabled={disabled}
          value={value}
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => commit(event.target.value)}
          onFocus={() => trigger.current?.focus()}
          onInvalid={() => trigger.current?.focus()}
        >
          <option value="" />
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}

      {open && (
        <div ref={menu} popover="manual" className={styles.menu} style={place?.style} data-placed={place ? (place.above ? 'above' : 'below') : undefined}>
          {searchable && (
            <div className={styles.search}>
              <Icon name="search" />
              <input
                ref={search}
                type="text"
                role="combobox"
                dir="auto"
                autoComplete="off"
                spellCheck={false}
                aria-expanded="true"
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={activeId}
                aria-label={t('admin.form.searchOptions')}
                placeholder={t('admin.form.searchOptions')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onKeyDown}
              />
            </div>
          )}
          <ul id={listId} role="listbox" className={styles.list} aria-labelledby={labelId} aria-label={aria['aria-label']}>
            {rows.map((row, index) => {
              const isSelected = !row.placeholder && row.value === value;
              return (
                <li
                  key={row.placeholder ? 'placeholder' : `v:${row.value}`}
                  id={optionId(index)}
                  role="option"
                  className={cx(styles.option, row.placeholder && styles.placeholderRow)}
                  aria-selected={isSelected}
                  aria-disabled={row.disabled || undefined}
                  data-active={index === active || undefined}
                  onPointerDown={(event) => event.preventDefault()}
                  onPointerMove={() => {
                    if (!row.disabled && index !== active) setActive(index);
                  }}
                  onClick={() => choose(index)}
                >
                  <span className={styles.label}>{row.label}</span>
                  {row.badge && <span className={styles.badge}>{row.badge}</span>}
                  {isSelected && <Icon name="check" className={styles.check} />}
                </li>
              );
            })}
            {!rows.length && (
              <li role="presentation" className={styles.empty}>
                {t('admin.form.noResults')}
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
